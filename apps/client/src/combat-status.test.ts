import { expect, test, vi } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { setItemPresentationSource } from "@sidereal/content/item-presentation";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { combatNote, createReloadClock } from "./combat-status";
import { createCombatInput, type CombatInputState } from "./combat-input";

test("R reloads a reloadable, not-full weapon at most once a second", async () => {
  let time = 0;
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 3n,
      energy: 40,
      shotCost: 10,
      cooldownMs: 250,
      capacity: 120,
      canReload: true,
    },
  };
  const reload = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => 0,
    sendAim: async () => {},
    fire: async () => {},
    reload,
    error: () => {},
    now: () => time,
  });
  expect(await input.reload()).toBe(true);
  expect(reload).toHaveBeenCalledWith("gun", 3n);
  expect(await input.reload()).toBe(false);
  time = 1500;
  state.weapon!.energy = 120;
  expect(await input.reload()).toBe(false); // full
  state.weapon!.energy = 0;
  state.weapon!.canReload = false;
  expect(await input.reload()).toBe(false); // baton, grenade
  input.dispose();
});

test("pulling the trigger on an empty weapon reloads it instead of firing", async () => {
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 1n,
      energy: 2,
      shotCost: 10,
      cooldownMs: 0,
      capacity: 100,
      canReload: true,
    },
  };
  const fire = vi.fn(async () => {}),
    reload = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.5,
    sendAim: async () => {},
    fire,
    reload,
    error: () => {},
  });
  input.trigger(true);
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(fire).not.toHaveBeenCalled();
  input.dispose();
});

test("a running reload holds fire (the view reports a reloading weapon as full)", async () => {
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 2n,
      energy: 100,
      shotCost: 10,
      cooldownMs: 0,
      capacity: 100,
      canReload: true,
      reloading: true,
    },
  };
  const fire = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => 0.5,
    sendAim: async () => {},
    fire,
    error: () => {},
  });
  input.trigger(true);
  await input.tick();
  expect(fire).not.toHaveBeenCalled();
  state.weapon!.reloading = false;
  await input.tick();
  expect(fire).toHaveBeenCalledTimes(1);
  input.dispose();
});

test("Half Load stops the reload of the last magazine, though no spare is left", async () => {
  const state: CombatInputState = {
    active: true,
    allowed: true,
    blocked: false,
    weapon: {
      itemId: "gun",
      revision: 3n,
      energy: 100,
      shotCost: 10,
      cooldownMs: 250,
      capacity: 100,
      canReload: false,
      canStopReload: true,
    },
  };
  const reload = vi.fn(async () => {});
  const input = createCombatInput({
    state: () => state,
    aim: () => 0,
    sendAim: async () => {},
    fire: async () => {},
    reload,
    error: () => {},
  });
  expect(await input.reload()).toBe(false);
  state.weapon!.reloading = true;
  expect(await input.reload()).toBe(true);
  expect(reload).toHaveBeenCalledExactlyOnceWith("gun", 3n);
  input.dispose();
});

test("a reload lasts as long as this gun needs, and ends when it is stopped early", () => {
  const weapon = (energy: number) => ({
    ...{ itemId: "gun", definitionId: "rifle" },
    energy,
  });
  const action = (sequence: bigint, until: bigint) => ({
    ...{ definitionId: "rifle", reloadSequence: sequence },
    reloadUntilMicros: until,
  });
  const clock = createReloadClock();
  expect(clock.read(action(1n, 5n), weapon(20), 1000)).toBeUndefined();
  expect(clock.read(action(2n, 90n), weapon(120), 1000)).toEqual({
    ...{ from: 20, startedAt: 1000, until: 3000 },
  });
  expect(clock.now(2999)).toBe(true);
  // Stopped: the same reload, with an earlier end. The gun can fire at once.
  expect(clock.read(action(2n, 40n), weapon(60), 1500)).toBeUndefined();
  expect(clock.now(1500)).toBe(false);
  // A gun with faster reload on its roll is ready sooner.
  setItemPresentationSource({
    item: ({ definitionId }) => inventoryDefinition(definitionId),
    weapon: ({ id, definitionId }) => ({
      ...LAB_WEAPONS[definitionId]!,
      reloadMs: id === "gun" ? 1600 : 2000,
    }),
  });
  expect(clock.read(action(3n, 200n), weapon(120), 5000)?.until).toBe(6600);
  setItemPresentationSource(null);
});

test("the HUD says the weapon mode, or 'not yet usable' for held tools", () => {
  expect(combatNote("rifle", undefined)).toBe("R reload");
  expect(combatNote("grenade", undefined)).toMatch(/Throw/);
  expect(combatNote("baton", undefined)).toMatch(/Melee/);
  expect(combatNote(undefined, inventoryDefinition("repair-tool"))).toMatch(
    /Tool · not yet usable/,
  );
  expect(combatNote(undefined, inventoryDefinition("medkit"))).toBe(
    "Use it from a quick slot",
  );
  expect(combatNote(undefined, inventoryDefinition("medgun"))).toMatch(
    /Medical · not yet usable/,
  );
  expect(combatNote(undefined, undefined)).toBeUndefined();
});
