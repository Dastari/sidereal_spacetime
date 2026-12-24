import { EDITABLE_PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ROOM_TYPE_IDS } from "@sidereal/content/construction-grammar";
import {
  blankShipPrefab,
  deriveInterior,
  deckApproachZones,
  planRectsOverlap,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { readWayfarerAuthoredStudy } from "@sidereal/content/wayfarer-authored-study";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { orbitalWalls } from "./orbital-walls";
import { every } from "@sidereal/content/test-every";

const load = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../../assets/runtime/ship-study/wayfarer-authored-r001/${name}.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
const study = readWayfarerAuthoredStudy(
  load("manifest"),
  load("layout"),
  load("descriptor"),
);
const pieces = new Map(study.pieces.map((p) => [p.id, p]));
const catalog = defaultPrefabComponentCatalog();
const doc = blankShipPrefab("test.s.walls", "Wall study");
doc.rooms.push({
  id: "rest",
  label: "Lounge",
  type: "lounge",
  deck: 0,
  rect: [0, 0, 4, 4],
});
doc.edges.push({
  id: "door",
  type: "door.standard",
  a: [4, 1],
  b: [4, 3],
  deck: 0,
});
doc.edges.push({ id: "glass", type: "window", a: [4, 0], b: [4, 1], deck: 0 });
doc.mounts.push({
  id: "panel",
  component: "console.navigation.sm",
  at: [6, 2],
  attach: "interior",
  normal: "aft",
});
const dressed = dressShip(doc, { catalog });
const walls = (seed: number) => orbitalWalls(doc, dressed, pieces, seed);

it("decorates with stable per-room seeds, preserving blank rooms and authored ship data", () => {
  const original = structuredClone(doc);
  const first = walls(12);
  expect(first.length).toBeGreaterThan(2);
  expect(first).toEqual(walls(12));
  expect(first).not.toEqual(walls(13));
  expect(
    orbitalWalls(doc, dressed, pieces, (r) => (r === "rest" ? 12 : null)),
  ).toEqual(first.filter((row) => row.region === "rest"));
  expect(orbitalWalls(doc, dressed, pieces, () => null)).toEqual([]);
  expect(orbitalWalls(doc, dressed, new Map(), 12)).toEqual([]);
  expect(doc).toEqual(original);
});

it("keeps transformed authored bounds off the floor and clear of doors, glass, furniture, components and one another", () => {
  const inside = deriveInterior(doc, 0, catalog);
  const turns = new Set<number>();
  const seen = new Set<string>();
  expect(dressed.components.length).toBeGreaterThan(0);
  for (let seed = 0; seed < 20; seed++) {
    const blocked = deckApproachZones(
      inside.doors,
      inside.station?.at ?? null,
      () => true,
    ).map((s) => s.rect);
    for (const { placement } of dressed.components)
      blocked.push(placement.rect);
    for (const {
      at: [x, y],
      size: [w, h],
    } of dressed.objects)
      blocked.push([x, y, x + w, y + h]);
    blocked.push([3.75, 0, 4.25, 1]);
    for (const row of walls(seed)) {
      seen.add(row.piece);
      const p = pieces.get(row.piece)!;
      const m = row.matrix;
      const [lo, hi] = [p.boundsMin, p.boundsMax].map((x) =>
        m
          .slice(0, 3)
          .map((r) => r[0] * x[0] + r[1] * x[1] + r[2] * x[2] + r[3]),
      );
      const r: [number, number, number, number] = [
        Math.min(lo[0], hi[0]),
        Math.min(lo[1], hi[1]),
        Math.max(lo[0], hi[0]),
        Math.max(lo[1], hi[1]),
      ];
      expect(lo[2]).toBeGreaterThan(0.1875 + 0.34);
      expect(hi[2]).toBeLessThan(1.75);
      expect(blocked.some((b) => planRectsOverlap(b, r))).toBe(false);
      blocked.push(r);
      // Original +Y, rotated into the room. The back must touch its lining.
      const a = m[0][1] !== 0 ? 0 : 1;
      const dir = Math.sign(m[a][1]);
      turns.add(a * 3 + dir);
      const back = r[dir > 0 ? a : a + 2];
      expect(
        [0.125, 0.1875, 0.25].some(
          (d) => Math.abs(Math.round(back) + d * dir - back) < 1e-6,
        ),
      ).toBe(true);
    }
  }
  expect(turns.size).toBe(4);
  expect(seen.has("prop.props_lounge.poster_goodcrew")).toBe(true);
  expect(seen.has("prop.props_bridge.cockpit_side_panel")).toBe(true);
});

it("selects real study pieces for every room type and limits density", () =>
  every(ROOM_TYPE_IDS, (type) => {
    const d: ShipPrefabDocumentV1 = {
      ...doc,
      rooms: [{ ...doc.rooms[0], type, rect: [0, 0, 8, 4] }],
      edges: [],
      mounts: [],
    };
    const rows = orbitalWalls(d, dressShip(d, { catalog }), pieces, 8);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(6);
    for (const row of rows) expect(pieces.has(row.piece)).toBe(true);
  }));

it("clips oversized room stamps to the true hull and keeps glazing and wall controls uncovered", () => {
  const d = blankShipPrefab("test.s.clipped", "Clipped");
  d.rooms = [{ ...d.rooms[0], type: "corridor", rect: [-4, -4, 16, 8] }];
  d.edges.push({ id: "canopy", type: "canopy", a: [0, 0], b: [8, 0], deck: 0 });
  d.logic = {
    devices: [
      { kind: "button", id: "button", at: [4.5, 4], normal: "starboard" },
    ],
    links: [],
  };
  const scene = dressShip(d, { catalog });
  const inside = deriveInterior(d, 0, catalog);
  expect(inside.exteriorWalls.filter((w) => w.type === "canopy").length).toBe(
    8,
  );
  for (let seed = 0; seed < 8; seed++) {
    const rows = orbitalWalls(d, scene, pieces, seed);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const { boundsMin: a, boundsMax: b } = pieces.get(row.piece)!;
      const [x, y] = row.matrix
        .slice(0, 2)
        .map(
          (r) => (r[0] * (a[0] + b[0])) / 2 + (r[1] * (a[1] + b[1])) / 2 + r[3],
        );
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(8);
      expect(y).toBeGreaterThan(0.45);
      expect(y).toBeLessThan(4);
      expect(Math.max(Math.abs(x - 4.5), Math.abs(y - 4))).toBeGreaterThan(0.8);
    }
  }
});

it("bounds costs across editable prefabs", () => {
  for (const ship of EDITABLE_PREFAB_SHIPS) {
    const rows = orbitalWalls(ship, dressShip(ship, { catalog }), pieces, 31);
    expect(rows.length).toBeLessThanOrEqual(40);
    expect(
      rows.reduce((n, r) => n + pieces.get(r.piece)!.triangles, 0),
    ).toBeLessThanOrEqual(48000);
    expect(new Set(rows.map((r) => r.object)).size).toBe(rows.length);
  }
});

it("fits a treatment rail above the long side of a bed, never on a blank, obstructed or opted-out wall", () => {
  const ship = EDITABLE_PREFAB_SHIPS.find((s) => s.id === "fed.m.crest")!;
  const scene = dressShip(ship, { catalog });
  const kit = new Map(pieces);
  const id = "medical.infusion";
  kit.set(id, {
    id,
    file: id + ".glb",
    frame: "piece-local",
    materials: [],
    sha256: "",
    triangles: 800,
    boundsMin: [-0.425, 0, 0],
    boundsMax: [0.425, 0.194, 0.451],
  });
  const rails = (
    d = scene,
    seed: number | ((room: string) => number | null) = 1,
  ) => orbitalWalls(ship, d, kit, seed).filter((r) => r.piece === id);
  const first = rails();
  expect(first).toHaveLength(1);
  expect(first[0].object).toBe("wall:med:5.5,0:1");
  const [a, b, c] = first[0].matrix;
  expect(a[3]).toBe(5.5);
  expect(b[3]).toBeCloseTo(0.25);
  expect(c[3]).toBeGreaterThan((3 + 14) / 16);
  expect(c[3] + 0.451 * c[2]).toBeLessThan(1.565);
  expect(rails(scene, (room) => (room === "med" ? null : 1))).toEqual([]);
  const bed = scene.objects.find(
    (o) => o.designId === "shipyard.equipment.medical-bed",
  )!;
  expect(
    rails({ ...scene, objects: scene.objects.filter((o) => o !== bed) }),
  ).toEqual([]);
  expect(
    rails({
      ...scene,
      objects: [
        ...scene.objects,
        {
          ...bed,
          designId: "shipyard.equipment.wall-locker",
          heightTexels: 24,
        },
      ],
    }),
  ).toEqual([]);
  for (const r of orbitalWalls(ship, scene, kit, 1))
    expect(r.object).not.toMatch(/^wall:q[12]:(5|9)\.5,10:3$/);
});
