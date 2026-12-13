import { expect, it, vi } from "vitest";
import {
  buildConstructionDoors,
  createModulePreloader,
  createVersionedCache,
  createWorldLifecycleGuard,
} from "./shared-world-bridge";

it("caches versioned projections across unchanged frames and recomputes on version or source changes", () => {
  const compute = vi.fn((source: { items: number[] } | null) =>
    source ? source.items.map((n) => n * 2) : [],
  );
  const cache = createVersionedCache(compute);
  const a = { items: [1, 2] };
  const b = { items: [3] };

  const first = cache.get(a, 1);
  expect(first).toEqual([2, 4]);
  expect(cache.get(a, 1)).toBe(first);
  expect(cache.get(a, 1)).toBe(first);
  expect(compute).toHaveBeenCalledTimes(1);

  const updated = cache.get(a, 2);
  expect(updated).not.toBe(first);
  expect(compute).toHaveBeenCalledTimes(2);

  const swapped = cache.get(b, 2);
  expect(swapped).toEqual([6]);
  expect(compute).toHaveBeenCalledTimes(3);

  const empty = cache.get(null, 2);
  expect(empty).toEqual([]);
  expect(cache.get(null, 2)).toBe(empty);
  expect(compute).toHaveBeenCalledTimes(4);

  cache.reset();
  cache.get(null, 2);
  expect(compute).toHaveBeenCalledTimes(5);
});

it("projects construction doors in one pass with pressure seal precedence over airlock seals", () => {
  const doors = [
    { id: "d-inner", instanceId: "ship-1", deckId: "deck-1", fraction: 0.25 },
    { id: "d-outer", instanceId: "ship-1", deckId: "deck-1", fraction: 0.75 },
    { id: "d-plain", instanceId: "ship-1", deckId: "deck-1", fraction: 1 },
    { id: "d-other", instanceId: "ship-2", deckId: "deck-1", fraction: 0 },
  ];
  const pressures = [
    { doorId: "d-inner", sealRetraction: 0.4 },
    { doorId: "d-inner", sealRetraction: 0.9 },
  ];
  const airlocks = [
    {
      id: "ship-1",
      deckId: "deck-1",
      innerDoorId: "d-inner",
      outerDoorId: "d-outer",
      innerSealRetraction: 0.1,
      outerSealRetraction: 0.8,
    },
  ];
  expect(
    buildConstructionDoors(doors, pressures, airlocks, "ship-1", "deck-1"),
  ).toEqual([
    { openingId: "d-inner", fraction: 0.25, sealRetraction: 0.4 },
    { openingId: "d-outer", fraction: 0.75, sealRetraction: 0.8 },
    { openingId: "d-plain", fraction: 1, sealRetraction: undefined },
  ]);
  expect(
    buildConstructionDoors(doors, pressures, airlocks, "ship-1", "deck-9"),
  ).toEqual([]);
});

it("disposes gui and world at most once and handles late async resolution after cleanup", () => {
  const order: string[] = [];
  const gui = { dispose: vi.fn(() => order.push("gui")) };
  const world = { dispose: vi.fn(() => order.push("world")) };
  const guard = createWorldLifecycleGuard<typeof gui, typeof world>();

  expect(guard.attachGui(gui)).toBe(true);
  expect(guard.attachWorld(world)).toBe(true);
  guard.dispose();
  guard.dispose();
  expect(gui.dispose).toHaveBeenCalledTimes(1);
  expect(world.dispose).toHaveBeenCalledTimes(1);
  expect(order).toEqual(["gui", "world"]);

  // Late async attach after disposal immediately disposes the late instance once.
  const lateWorld = { dispose: vi.fn() };
  expect(guard.attachWorld(lateWorld)).toBe(false);
  expect(lateWorld.dispose).toHaveBeenCalledTimes(1);
});

it("shares one preloaded module promise and retries cleanly after a transient failure", async () => {
  let attempt = 0;
  const loader = vi.fn(async () => {
    attempt++;
    if (attempt === 1) throw new Error("network blip");
    return { ready: true };
  });
  const preloader = createModulePreloader(loader);

  preloader.preload();
  await Promise.resolve();
  await Promise.resolve();
  expect(loader).toHaveBeenCalledTimes(1);

  const p1 = preloader.load();
  const p2 = preloader.load();
  expect(p1).toBe(p2);
  await expect(p1).resolves.toEqual({ ready: true });
  expect(loader).toHaveBeenCalledTimes(2);
});
