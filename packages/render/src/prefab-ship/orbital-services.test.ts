import { expect, it } from "vitest";
import { EDITABLE_PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import {
  blankShipPrefab,
  deriveInterior,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { dressShip } from "@sidereal/sim/ship-dresser";
import {
  orbitalServicePlan,
  orbitalServices,
  type ServiceTile,
} from "./orbital-services";

const catalog = defaultPrefabComponentCatalog();
const directions = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const pins: Record<string, number[]> = {
  "utility.hub": [],
  "utility.terminal": [2],
  "utility.elbow": [2, 1],
  "utility.branch": [2, 0, 1],
  "utility.straight": [2, 0],
  "utility.junction": [0, 1, 2, 3],
};
function checkNetwork(tiles: ServiceTile[]) {
  const index = new Map(tiles.map((t) => [[t.x, t.y].join(), t]));
  expect(index.size).toBe(tiles.length);
  const visited = new Set<ServiceTile>();
  for (const root of tiles) {
    if (visited.has(root)) continue;
    const pending = [root];
    let twiceEdges = 0,
      count = 0;
    while (pending.length) {
      const c = pending.pop()!;
      if (visited.has(c)) continue;
      visited.add(c);
      count++;
      let degree = 0;
      for (let i = 0; i < 4; i++) {
        if (!(c.mask & (1 << i))) continue;
        const [dx, dy] = directions[i];
        const neighbour = index.get([c.x + dx, c.y + dy].join());
        expect(
          neighbour?.mask && neighbour.mask & (1 << ((i + 2) % 4)),
        ).toBeTruthy();
        pending.push(neighbour!);
        degree++;
      }
      if (degree < 2) expect(c.ports.length).toBeGreaterThan(0);
      twiceEdges += degree;
    }
    expect(twiceEdges).toBe(2 * (count - 1));
  }
  return visited.size;
}

it("matches all sixteen reciprocal connection patterns to Blender tile rotations without mirroring", () => {
  const doc = blankShipPrefab("test.s.trays", "Trays");
  const dressed = dressShip(doc, { catalog }),
    interior = deriveInterior(doc, 0, catalog);
  dressed.components = [];
  dressed.objects = [];
  for (let mask = 0; mask < 16; mask++) {
    const offsets = [[0, 0], ...directions.filter((_, i) => mask & (1 << i))];
    doc.rooms = offsets.map(([x, y], i) => ({
      id: "room" + i,
      type: "cargo",
      label: "Hold",
      deck: 0,
      rect: [x, y, x + 1, y + 1],
    }));
    interior.floors = offsets.map(([x, y], i) => ({
      ...interior.floors[0],
      room: "room" + i,
      cell: [x, y],
    }));
    const row = orbitalServices(doc, dressed, interior).find(
      (r) => r.object === "service:0,0",
    )!;
    const [a, b, z] = row.matrix;
    expect(a[0] * b[1] - b[0] * a[1]).toBe(1);
    expect(z[3]).toBeGreaterThan(0);
    expect(z[3] + 0.16).toBeLessThan(0.1875);
    for (const r of [a, b]) expect(0.5 * (r[0] + r[1]) + r[3]).toBe(0.5);
    let actual = 0;
    for (const pin of pins[row.piece]) {
      const [x, y] = directions[pin];
      const dir = directions.findIndex(
        ([dx, dy]) => dx === x * a[0] + y * a[1] && dy === x * b[0] + y * b[1],
      );
      actual |= 1 << dir;
    }
    expect(actual).toBe(mask);
  }
});

it("keeps every fleet conduit on supported floor and reciprocal at each edge", () => {
  for (const doc of EDITABLE_PREFAB_SHIPS) {
    const dressed = dressShip(doc, { catalog }),
      interior = deriveInterior(doc, 0, catalog);
    const allowed = new Set(
      interior.floors.filter((f) => !f.partial).map((f) => f.cell.join()),
    );
    const tiles = orbitalServicePlan(doc, dressed, interior);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every((t) => allowed.has([t.x, t.y].join()))).toBe(true);
    expect(checkNetwork(tiles)).toBe(tiles.length);
  }
});

it("connects real room, equipment, control and door taps without changing the draft or its dressing", () => {
  const doc = prefabById("fed.s.wren")!;
  const dressed = dressShip(doc, { catalog }),
    interior = deriveInterior(doc, 0, catalog);
  const before = JSON.stringify([doc, dressed, interior]);
  const tiles = orbitalServicePlan(doc, dressed, interior);
  const taps = new Map(
    tiles.flatMap((tile) =>
      tile.ports.map((port) => [port.id, port.channels] as const),
    ),
  );
  expect(taps.get("mount:reactor")).toContain("power");
  expect(taps.get("mount:life")).toContain("air");
  expect(taps.get("mount:coolant")).toContain("coolant");
  expect(taps.get("mount:helm")).toContain("data");
  expect(taps.has("button:btn-hall")).toBe(true);
  expect(taps.has("door:d-bridge")).toBe(true);
  for (const r of doc.rooms) expect(taps.get("room:" + r.id)).toContain("air");
  expect(JSON.stringify([doc, dressed, interior])).toBe(before);
  expect(
    orbitalServicePlan(doc, dressed, {
      ...interior,
      floors: [...interior.floors].reverse(),
    }),
  ).toEqual(tiles);
});

it("detours around a stair opening and never bridges disconnected floor islands", () => {
  const doc: ShipPrefabDocumentV1 = blankShipPrefab("test.s.trunk", "Trunk");
  doc.rooms = [
    { ...doc.rooms[0], id: "left", type: "cargo", rect: [0, 0, 2, 4] },
    { ...doc.rooms[0], id: "centre", type: "corridor", rect: [2, 0, 6, 4] },
    { ...doc.rooms[0], id: "right", type: "cargo", rect: [6, 0, 8, 4] },
  ];
  const dressed = dressShip(doc, { catalog }),
    interior = deriveInterior(doc, 0, catalog);
  const tiles = orbitalServicePlan(doc, dressed, interior, [2, 1]);
  expect(tiles.some((t) => t.x >= 2 && t.x < 6 && t.y >= 1 && t.y < 3)).toBe(
    false,
  );
  expect(tiles.some((t) => t.x === 4)).toBe(true);
  checkNetwork(tiles);
  const islands = orbitalServicePlan(doc, dressed, {
    ...interior,
    floors: interior.floors.filter(({ cell: [x] }) => x < 2 || x >= 6),
  });
  expect(islands.map((t) => t.mask)).toEqual([0, 0]);
  expect(orbitalServices(doc, dressed, { ...interior, floors: [] })).toEqual(
    [],
  );
});

it("rebuilds reciprocal branch and end caps from manual cells without crossing the hull or lift opening", () => {
  const doc = blankShipPrefab("test.s.manual", "Manual");
  doc.rooms[0].rect = [0, 0, 8, 4];
  const dressed = dressShip(doc, { catalog });
  const interior = deriveInterior(doc, 0, catalog);
  const original = orbitalServicePlan(doc, dressed, interior, [2, 1]);
  const edits = new Map(
    original.map((t) => [[t.x, t.y].join(), false] as const),
  ) as Map<string, boolean>;
  for (const key of ["0,0", "1,0", "1,1", "2,0", "2,1", "-1,0", "9999,0"])
    edits.set(key, true);
  const plan = () => orbitalServicePlan(doc, dressed, interior, [2, 1], edits);
  const shape = () =>
    orbitalServices(doc, dressed, interior, [2, 1], edits).map((t) => [
      t.object,
      t.piece,
    ]);
  expect(shape()).toEqual([
    ["service:0,0", "utility.terminal"],
    ["service:1,0", "utility.branch"],
    ["service:1,1", "utility.terminal"],
    ["service:2,0", "utility.terminal"],
  ]);
  expect(plan().map((c) => c.mask)).toEqual([1, 7, 8, 4]);
  edits.set("1,0", false);
  expect(plan().map((c) => c.mask)).toEqual([0, 0, 0]);
  edits.clear();
  expect(plan()).toEqual(original);
});
