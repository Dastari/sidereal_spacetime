import { aimIsFresh } from "@sidereal/sim/combat";
import { expect, test, vi } from "vitest";
import { createCombatInput, type CombatInputState } from "./combat-input";

test("aim permission is rechecked before firing after an asynchronous heartbeat", async () => {
  let release!: () => void;
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 1n,
      energy: 50,
      shotCost: 4,
      cooldownMs: 100,
    },
  };
  const fire = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.5,
    sendAim: () => new Promise<void>((resolve) => (release = resolve)),
    fire,
    error: () => {},
  });
  input.trigger(true);
  state.blocked = true;
  release();
  await Promise.resolve();
  await Promise.resolve();
  expect(fire).not.toHaveBeenCalled();
  input.dispose();
});

test("held fire respects reported energy and cooldown without modifying balances", async () => {
  let time = 0;
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 1n,
      energy: 4,
      shotCost: 4,
      cooldownMs: 100,
    },
  };
  const fire = vi.fn(async () => {}),
    sendAim = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.5,
    sendAim,
    fire,
    error: () => {},
    now: () => time,
  });
  input.trigger(true);
  await Promise.resolve();
  await Promise.resolve();
  expect(fire).toHaveBeenCalledTimes(1);
  expect(state.weapon?.energy).toBe(4);
  await input.tick();
  expect(fire).toHaveBeenCalledTimes(1);
  time = 101;
  state.weapon!.energy = 0;
  await input.tick();
  expect(fire).toHaveBeenCalledTimes(1);
  state.active = false;
  await input.tick();
  expect(sendAim).toHaveBeenLastCalledWith(false, 0.5);
  input.dispose();
});

test("a released tap survives an asynchronous aim heartbeat exactly once", async () => {
  let release!: () => void;
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 1n,
      energy: 50,
      shotCost: 4,
      cooldownMs: 0,
    },
  };
  const fire = vi.fn(async () => {});
  const sendAim = vi.fn(
    () => new Promise<void>((resolve) => (release = resolve)),
  );
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.5,
    sendAim,
    fire,
    error: () => {},
  });
  input.trigger(true);
  input.trigger(false);
  release();
  await Promise.resolve();
  await Promise.resolve();
  expect(fire).toHaveBeenCalledExactlyOnceWith("gun", 1n, 0.5);
  const next = input.tick();
  release();
  await next;
  expect(fire).toHaveBeenCalledTimes(1);
  input.dispose();
});

test("cancelled taps and weapon switches cannot replay a pending shot", async () => {
  for (const cancel of [true, false]) {
    let release!: () => void;
    const state: CombatInputState = {
      active: true,
      allowed: true,
      blocked: false,
      weapon: {
        itemId: "gun",
        revision: 1n,
        energy: 50,
        shotCost: 4,
        cooldownMs: 0,
      },
    };
    const fire = vi.fn(async () => {});
    const presentStance = vi.fn();
    const input = createCombatInput({
      state: () => state,
      aim: () => 0.5,
      presentStance,
      sendAim: () => new Promise<void>((resolve) => (release = resolve)),
      fire,
      error: () => {},
    });
    input.trigger(true);
    input.trigger(false);
    if (cancel) input.cancel();
    else {
      const previous = state.weapon!;
      state.weapon = undefined;
      await input.tick();
      state.weapon = { ...previous, itemId: "other" };
      await input.tick();
      expect(presentStance.mock.calls).toEqual([[true]]);
    }
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(fire).not.toHaveBeenCalled();
    input.dispose();
  }
});

test("deduplicates unchanged combat aim updates within deadband and resends on angle or active transitions", async () => {
  let angle = 0.5;
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
  };
  const sendAim = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => angle,
    sendAim,
    fire: vi.fn(async () => {}),
    error: () => {},
  });
  await input.tick();
  expect(sendAim).toHaveBeenCalledTimes(1);
  // Identical angle and sub-deadband jitter do not resend.
  await input.tick();
  angle = 0.501;
  await input.tick();
  expect(sendAim).toHaveBeenCalledTimes(1);
  // Meaningful angle change sends immediately.
  angle = 0.55;
  await input.tick();
  expect(sendAim).toHaveBeenCalledTimes(2);
  expect(sendAim).toHaveBeenLastCalledWith(true, 0.55);
  // Deactivating sends once, then stays silent.
  state.active = false;
  await input.tick();
  await input.tick();
  expect(sendAim).toHaveBeenCalledTimes(3);
  expect(sendAim).toHaveBeenLastCalledWith(false, 0.55);
  input.dispose();
});

test("a stationary aim and tiny movement stay drawn across server expiry, then release once", async () => {
  let t = 0,
    updated = -1n;
  const state = { active: true, allowed: true, blocked: false };
  const sendAim = vi.fn(async (active: boolean) => {
    if (active) updated = BigInt(t * 1000);
  });
  const input = createCombatInput({
    state: () => state,
    now: () => t,
    aim: () => 1 + 0.001 * Math.sin(t),
    sendAim,
    fire: vi.fn(),
    error: vi.fn(),
  });
  for (t = 0; t < 2000; t += 50) {
    await input.tick();
    expect(aimIsFresh(true, updated, BigInt((t + 50) * 1000))).toBe(true);
  }
  expect(sendAim.mock.calls.length).toBeLessThan(40);
  state.blocked = true;
  await input.tick();
  await input.tick();
  expect(sendAim.mock.calls.filter(([active]) => !active)).toHaveLength(1);
});

test("atomic fire uses the current cursor after a turn during an outstanding refresh", async () => {
  let angle = 0.1;
  let finish!: () => void;
  const fire = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => ({
      active: true,
      allowed: true,
      blocked: false,
      weapon: {
        itemId: "held",
        revision: 7n,
        energy: 5,
        shotCost: 1,
        cooldownMs: 90,
      },
    }),
    aim: () => angle,
    sendAim: () => new Promise<void>((resolve) => (finish = resolve)),
    fire,
    error: vi.fn(),
  });
  input.trigger(true);
  angle = -2.7;
  finish();
  await Promise.resolve();
  expect(fire).toHaveBeenCalledExactlyOnceWith("held", 7n, -2.7);
});

test("local stance survives a stalled heartbeat, a full turn, centre crossing and pauses over the HUD", async () => {
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
  };
  let angle: number | undefined = 0;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const presentStance = vi.fn();
  const sendAim = vi.fn(() => wait);
  const input = createCombatInput({
    state: () => state,
    aim: () => angle,
    presentStance,
    sendAim,
    fire: vi.fn(),
    error: vi.fn(),
  });
  const first = input.tick();
  for (let i = 0; i <= 60; i++) {
    angle = Math.atan2(
      Math.sin((i / 60) * Math.PI * 2),
      Math.cos((i / 60) * Math.PI * 2),
    );
    await input.tick();
  }
  expect(sendAim).toHaveBeenCalledTimes(1);
  release();
  await first;
  angle = undefined;
  await input.tick();
  expect(sendAim).toHaveBeenLastCalledWith(false, 0);
  angle = 1;
  await input.tick();
  state.pointerBlocked = true;
  await input.tick();
  expect(sendAim).toHaveBeenLastCalledWith(false, 1);
  expect(presentStance.mock.calls).toEqual([[true], [false]]);
  state.blocked = true;
  await input.tick();
  state.blocked = false;
  state.pointerBlocked = false;
  await input.tick();
  state.allowed = false;
  await input.tick();
  input.dispose();
  expect(presentStance.mock.calls).toEqual([[true], [false], [true], [false]]);
});

test("reset clears held trigger, pending click, stance and aim on disconnect without sending stale stop-aim", async () => {
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "rifle-1",
      revision: 1n,
      energy: 10,
      shotCost: 1,
      cooldownMs: 100,
    },
  };
  const sendAim = vi.fn(async () => {});
  const fire = vi.fn(async () => {});
  const presentStance = vi.fn();
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.4,
    presentStance,
    sendAim,
    fire,
    error: vi.fn(),
  });
  await input.tick();
  expect(sendAim).toHaveBeenCalledTimes(1);
  input.trigger(true);
  await Promise.resolve();
  expect(fire).toHaveBeenCalledTimes(1);

  // Disconnect drops allowed state and resets combat input immediately.
  state.allowed = false;
  input.reset();
  await input.tick();
  // Must NOT send setCombatAim(false) on a disconnected socket.
  expect(sendAim).toHaveBeenCalledTimes(1);
  expect(presentStance).toHaveBeenLastCalledWith(false);

  // Reconnect with trigger no longer held must NOT fire a stale shot.
  state.allowed = true;
  await input.tick();
  expect(fire).toHaveBeenCalledTimes(1);
  expect(sendAim).toHaveBeenCalledTimes(2);
  expect(sendAim).toHaveBeenLastCalledWith(true, 0.4);
  input.dispose();
});

test("an empty weapon clicks once per pull of the trigger, not once per tick", async () => {
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 1n,
      energy: 0,
      shotCost: 4,
      cooldownMs: 100,
    },
  };
  const empty = vi.fn(),
    fire = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.5,
    sendAim: async () => {},
    fire,
    empty,
    error: () => {},
  });
  const pull = async () => {
    input.trigger(true);
    await vi.waitFor(() => expect(empty).toHaveBeenCalled());
  };
  await pull();
  await input.tick();
  await input.tick();
  expect(empty).toHaveBeenCalledTimes(1);
  input.trigger(false);
  empty.mockClear();
  await pull();
  expect(empty).toHaveBeenCalledTimes(1);
  // While it reloads the hand is busy, and a menu blocks the trigger.
  input.trigger(false);
  empty.mockClear();
  state.weapon!.reloading = true;
  input.trigger(true);
  await input.tick();
  state.weapon!.reloading = false;
  state.blocked = true;
  await input.tick();
  expect(empty).not.toHaveBeenCalled();
  expect(fire).not.toHaveBeenCalled();
  input.dispose();
});

test("a gun that spins up asks once, holds its fire until the barrels are ready, and asks again after a rest", async () => {
  let time = 0;
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 1n,
      energy: 300,
      shotCost: 3,
      cooldownMs: 60,
      spinUpMs: 1000,
    },
  };
  const fire = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.5,
    sendAim: async () => {},
    fire,
    error: () => {},
    now: () => time,
  });
  const at = async (ms: number) => {
    time = ms;
    await input.tick();
    return fire.mock.calls.length;
  };
  input.trigger(true);
  await vi.waitFor(() => expect(fire).toHaveBeenCalledTimes(1));
  expect(await at(100)).toBe(1);
  expect(await at(990)).toBe(1);
  expect(await at(1000)).toBe(2);
  expect(await at(1060)).toBe(3);
  input.trigger(false);
  expect(await at(3000)).toBe(3);
  input.trigger(true);
  await vi.waitFor(() => expect(fire).toHaveBeenCalledTimes(4));
  expect(await at(3500)).toBe(4);
  expect(await at(4000)).toBe(5);
  input.dispose();
});

test("HUD and window capture keep the gun drawn without targeting or carrying a press back to the deck", async () => {
  let t = 0;
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 1n,
      energy: 2,
      shotCost: 1,
      cooldownMs: 0,
      canReload: true,
    },
  };
  const sendAim = vi.fn(async () => {}),
    holdWeapon = vi.fn(async () => {}),
    fire = vi.fn(async () => {}),
    reload = vi.fn(async () => {}),
    presentStance = vi.fn();
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.95,
    now: () => t,
    sendAim,
    holdWeapon,
    fire,
    reload,
    presentStance,
    error: vi.fn(),
  });
  await input.tick();
  state.pointerBlocked = true;
  await input.tick();
  expect(holdWeapon).toHaveBeenCalledTimes(1);
  expect(presentStance).toHaveBeenLastCalledWith(false);
  state.pointerBlocked = false;
  state.blocked = true;
  t += 110;
  await input.tick();
  expect(holdWeapon).toHaveBeenCalledTimes(2);
  expect(sendAim).toHaveBeenCalledTimes(1);
  input.trigger(true);
  expect(await input.reload()).toBe(false);
  state.blocked = false;
  await input.tick();
  expect(sendAim).toHaveBeenLastCalledWith(true, 0.95);
  expect(fire).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  state.blocked = true;
  await input.tick();
  state.active = false;
  await input.tick();
  expect(sendAim).toHaveBeenLastCalledWith(false, 0.95);
});
