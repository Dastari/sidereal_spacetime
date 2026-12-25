import { expect, test, vi } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { combatNote, reloadOf, trackReload } from "./combat-status";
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

test("the HUD says reloading, the weapon mode, or 'not yet usable' for held tools", () => {
  const until = { current: 0 },
    seen = { current: undefined as bigint | undefined };
  const action = { definitionId: "rifle", reloadSequence: 1n };
  trackReload(action, until, seen, 1000); // baseline
  expect(until.current).toBe(0);
  trackReload({ ...action, reloadSequence: 2n }, until, seen, 1000);
  expect(until.current).toBe(3000);
  expect(reloadOf("rifle", action, until.current, 2000)).toEqual({
    until: 3000,
    ms: 2000,
  });
  expect(reloadOf("rifle", action, until.current, 3000)).toBeUndefined();
  expect(reloadOf("shotgun", action, until.current, 2000)).toBeUndefined();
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
