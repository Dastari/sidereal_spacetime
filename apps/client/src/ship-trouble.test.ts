import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  planRectToShip,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import {
  createHandRepairClock,
  droneRepair,
  shipTroubles,
} from "./ship-trouble";
import { nearestRoom } from "./ship-repair-fit";

const doc = prefabById("fed.s.wren")!,
  prefab = { doc, catalog: prefabComponentCatalogFor("ship-components-v1@4") };
const broken = (prefix: string) => {
  const mount = doc.mounts.find((m) => m.component.startsWith(prefix))!;
  return { objectId: `mount:${mount.id}`, componentId: mount.component, hp: 0 };
};
const beside = (objectId: string) => {
  const { min, max } = prefabShipObjects(doc, prefab.catalog).find(
    (o) => o.id === objectId,
  )!;
  const [low, , high] = planRectToShip(doc, [min[0], min[1], max[0], max[1]]);
  return { x: (low![0] + high![0]) / 2, y: (low![1] + high![1]) / 2 };
};
/** Four holes, half a metre apart, along x = 1 m. */
const holes = [0, 8, 16, 24].map((vy) => ({
  id: `cell-${vy}`,
  deckIndex: 0,
  vx: 16,
  vy,
  vz: 16,
  integrity: 0,
}));
const nothing = { prefab, parts: [], cells: [], rooms: [], routes: [] };

test("what to fix first: the air where one stands, reactor, helm, then lesser parts and cut lines", () => {
  const room = nearestRoom(1, 0.5, 0, doc)!,
    reactor = broken("reactor."),
    helm = broken("console.navigation."),
    engine = broken("thrust-block.");
  const all = {
    ...nothing,
    parts: [engine, helm, reactor, { ...reactor, objectId: "mount:gone" }],
    cells: holes,
    rooms: [{ compartmentId: room.id, pressureKpa: 80 }],
    routes: [
      { routeId: "a", networkKind: "power", severed: true },
      { routeId: "b", networkKind: "power", severed: false },
    ],
  };
  const order = (at: { x: number; y: number }) =>
    shipTroubles({ ...all, at }).map((t) => t.id);
  expect(order({ x: 1, y: 0.5 })).toEqual([
    `room:${room.id}`,
    reactor.objectId,
    helm.objectId,
    engine.objectId,
    "route:a",
  ]);
  const list = shipTroubles({ ...all, at: { x: 1, y: 0.5 } });
  expect(list[0]).toMatchObject({
    danger: true,
    losingAir: true,
    patch: "cell-8",
    detail: expect.stringContaining("Losing air, 80 kPa"),
  });
  // Too far away to work on it, until somebody stands there.
  const at = beside(reactor.objectId);
  expect(
    shipTroubles({ ...all, at }).find((t) => t.id === reactor.objectId)?.patch,
  ).toBe(reactor.objectId);
  expect(
    shipTroubles({ ...all, at: { x: 90, y: 90 } }).some((t) => t.patch),
  ).toBe(false);
});

test("a ship without its reactor says what feeds it now", () => {
  const reactor = broken("reactor.");
  const words = (grid?: { generationW: number; energyJ: number }) =>
    shipTroubles({ ...nothing, parts: [reactor], grid })[0]!.detail;
  expect(words({ generationW: 46_500, energyJ: 9e6 })).toMatch(
    /^Power from the station/,
  );
  expect(words({ generationW: 0, energyJ: 9e6 })).toMatch(/^Battery only/);
  expect(words({ generationW: 0, energyJ: 0 })).toMatch(/^No power on the/);
});

test("one hole is a warning while life support keeps up", () => {
  const room = nearestRoom(1, 0.5, 0, doc)!;
  const [only] = shipTroubles({
    ...nothing,
    cells: [holes[0]!, { ...holes[1]!, integrity: 0.4 }],
    rooms: [{ compartmentId: room.id, pressureKpa: 101.3 }],
  });
  expect(only).toMatchObject({ danger: false });
  expect(only!.title).toContain("hole in the hull");
  expect(only!.losingAir).toBeUndefined();
});

test("a broken window can be chosen for repair by hand from close to it", () => {
  const pane = {
      ...{ targetId: "wall-3", kind: "glass", weaponId: "compact-pistol" },
      ...{ x: 2, y: 1, z: 1.3, nx: 1, ny: 0, nz: 0, atMs: 5, expiresMs: 0 },
    },
    seen = (hits: number, x: number, expiresMs = 0) =>
      shipTroubles({
        ...nothing,
        at: { x, y: 1 },
        damage: [{ id: "row", panes: [{ ...pane, hits, expiresMs }] }],
      });
  expect(seen(1, 1)).toEqual([]);
  expect(seen(3, 1)[0]!.patch).toMatch(/^pane:/);
  expect(seen(3, 30)[0]!.far).toBe(true);
  // The staff of a station replace theirs.
  expect(seen(3, 1, 9)).toEqual([]);
});

test("broken glass of one kind and state groups into one line aimed at the nearest pane", () => {
  const base = {
    kind: "glass",
    weaponId: "compact-pistol",
    z: 1.3,
    nx: 1,
    ny: 0,
    nz: 0,
    atMs: 5,
    expiresMs: 0,
  };
  const items = shipTroubles({
    ...nothing,
    at: { x: 0, y: 0 },
    damage: [
      {
        id: '["s","d","r",""]#1',
        panes: [
          { ...base, targetId: "screen:a", x: 10, y: 0, hits: 3 },
          { ...base, targetId: "screen:b", x: 8, y: 0, hits: 3 },
          { ...base, targetId: "screen:c", x: 0.5, y: 0, hits: 3 },
          { ...base, targetId: "screen:h", x: 6, y: 0, hits: 2 },
        ],
      },
      {
        id: '["s","d","r",""]#2',
        panes: [
          { ...base, targetId: "screen:d", x: 4, y: 0, hits: 3 },
          { ...base, targetId: "screen:e", x: 5, y: 0, hits: 3 },
          { ...base, targetId: "screen:f", x: 7, y: 0, hits: 3 },
          { ...base, targetId: "screen:g", x: 9, y: 0, hits: 3 },
          { ...base, targetId: "screen:i", x: 11, y: 0, hits: 2 },
          { ...base, targetId: "wall-3", x: 5, y: 0, hits: 3 },
        ],
      },
    ],
  });
  expect(items.map((i) => i.title)).toEqual([
    "Screens: 7 broken",
    "Window: broken",
    "Screens: 2 cracked",
  ]);
  // Nearest broken screen (screen:c at 0.5 m) is patchable directly, one glass at a time.
  expect(items[0]!.patch).toContain("screen:c");
  expect(items[0]!.far).toBeUndefined();
  expect(items[1]!.far).toBe(true);
  expect(items[2]!.far).toBe(true);
});

test("the clock of a repair runs from its arrival and tells once how it ended", () => {
  let now = 1000;
  // A device clock that is an hour wrong.
  const clock = createHandRepairClock(
    () => now,
    () => 3_600_000_000n,
  );
  const idle = {
    characterId: "me",
    targetId: "",
    kits: 0,
    startedMicros: 0n,
    finishMicros: 0n,
    sequence: 4n,
    outcome: "moved",
  };
  // An old end is no news.
  expect(clock.read(idle, "me")).toEqual({});
  now = 2000;
  const work = {
    ...idle,
    targetId: "mount:reactor",
    startedMicros: 50_000_000n,
    finishMicros: 62_000_000n,
  };
  expect(clock.read(work, "me").work).toEqual({
    label: "Patching",
    startedAt: 2000,
    finishAt: 14000,
  });
  now = 14000;
  // A patch is not a repair: the card says what the rest takes.
  expect(clock.read({ ...idle, sequence: 5n, outcome: "done" }, "me")).toEqual({
    ended: {
      at: 14000,
      text: "Patched. Full repair needs patch kits",
      good: true,
    },
  });
  clock.read({ ...work, kits: 3, sequence: 5n, startedMicros: 70n }, "me");
  expect(
    clock.read({ ...idle, sequence: 6n, outcome: "done" }, "me").ended?.text,
  ).toBe("Repair finished");
});

test("drones are offered only where there are some, and say what they wait for", () => {
  const at = {
      own: true,
      docked: false,
      mounts: [{ component: "reactor.md" }],
    },
    bay = { ...at, mounts: [{ component: "drone-bay.md" }] };
  expect(droneRepair(undefined, at)).toBeUndefined();
  expect(droneRepair(undefined, { ...at, docked: true })?.order).toBe("send");
  expect(droneRepair(undefined, bay)?.order).toBe("send");
  expect(droneRepair(undefined, { ...bay, own: false })).toBeUndefined();

  // At a berth the station does it for the sum on the button.
  const offer = {
    ...{ stationId: "s", stationName: "Keystone", goods: [], short: [] },
    ...{ repairs: 9, possible: 9, possibleCredits: 900, seconds: 60 },
  };
  const berth = { ...at, docked: true };
  expect(
    droneRepair(undefined, {
      ...berth,
      offer: { ...offer, affordable: 4, credits: 340, creditGap: 210 },
    }),
  ).toMatchObject({
    order: "pay",
    credits: 340,
    detail: "4 of 9 repairs. 5 left out. Need 210 cr more.",
  });
  expect(
    droneRepair(undefined, {
      ...berth,
      offer: {
        ...offer,
        repairs: 35,
        possible: 33,
        affordable: 33,
        credits: 10281,
        short: ["copper cathode"],
        excluded: [
          { name: "Fusion reactor LG", count: 2, missing: ["copper cathode"] },
        ],
      },
    }),
  ).toMatchObject({
    order: "pay",
    credits: 10281,
    title: "Partial repair",
    detail:
      "33 of 35 repairs. 2 left out. 2 × Fusion reactor LG need copper cathode.",
  });
  // Too poor: they still work with what the player brings.
  expect(
    droneRepair(undefined, {
      ...berth,
      offer: { ...offer, affordable: 0, credits: 0 },
    }),
  ).toMatchObject({ order: "send", detail: "9 still damaged. 900 cr for 9." });

  const queue = {
    currentStep: 1,
    totalSteps: 5,
    currentLabel: "Repair hull [6, 2]",
    status: "active",
    statusReason: "",
  };
  expect(droneRepair(queue, bay)).toMatchObject({
    detail: "Repair 2 of 5",
    order: "stop",
  });
  const short = {
    ...queue,
    status: "paused_missing_material",
    statusReason:
      "Waiting for 3 Hull alloy — buy at General store or Fuel and stores or smelt from Copper ore.",
  };
  expect(droneRepair(short, bay)).toMatchObject({
    detail: "3 Hull alloy — buy at General store",
    waiting: true,
    order: "resume",
  });
  // Begun at another station: only stopping it helps here.
  expect(
    droneRepair({ ...short, status: "paused_undocked" }, bay),
  ).toMatchObject({ waiting: true, order: "stop" });
  for (const currentLabel of [
    "Replace glass",
    "Mend surface",
    "Replace engine",
  ]) {
    expect(droneRepair({ ...queue, currentLabel }, bay)?.detail).toBe(
      "Repair 2 of 5",
    );
  }
  expect(
    droneRepair(
      {
        ...queue,
        currentLabel: "Replace engine",
        currentTargetJson: '{"kind":"replace","target":[0,1,2]}',
      },
      bay,
    ),
  ).toBeUndefined();
  // The same drones build: then this is no repair.
  expect(
    droneRepair({ ...queue, currentLabel: "Build hull [1, 1]" }, bay),
  ).toBeUndefined();
});
