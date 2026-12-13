import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
import {
  blankShipPrefab,
  deckApproachZones,
  deriveInterior,
  planRectsOverlap,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { EDITABLE_PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { readWayfarerAuthoredStudy } from "@sidereal/content/wayfarer-authored-study";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { orbitalDressing, resolveOrbitalDecor } from "./orbital-dressing";

const catalog = defaultPrefabComponentCatalog();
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
const suggest = (doc: ShipPrefabDocumentV1, seed = 1) =>
  orbitalDressing(
    doc,
    dressShip(doc, { catalog }),
    deriveInterior(doc, 0, catalog),
    pieces,
    () => seed,
  );

it("dresses unoccupied rooms deterministically, gives each its main fixture and respects the off switch", () => {
  const doc = blankShipPrefab("test.s.decor", "Decor");
  doc.rooms = [
    {
      id: "lounge",
      type: "lounge",
      deck: 0,
      label: "Rest",
      rect: [0, 0, 4, 4],
    },
    {
      id: "cabin",
      type: "quarters",
      deck: 0,
      label: "Cabin",
      rect: [4, 0, 8, 4],
    },
  ];
  const interior = deriveInterior(doc, 0, catalog);
  const empty = { ...dressShip(doc, { catalog }), objects: [] };
  const original = structuredClone(doc);
  const render = (seed: number | null) =>
    orbitalDressing(doc, empty, interior, pieces, () => seed);
  const first = render(1);
  expect(render(1)).toEqual(first);
  expect(render(2)).not.toEqual(first);
  expect(first.map((r) => r.piece)).toEqual(
    expect.arrayContaining([
      "prop.props_lounge.sofa_l",
      "prop.props_lounge.coffee_table",
      "prop.props_quarters.bunk_bed",
      "prop.props_quarters.desk_set",
    ]),
  );
  expect(render(null)).toEqual([]);
  expect(doc).toEqual(original);
});

it("fits a watch station into Crest's tapered helm away from the four unusable corners", () => {
  const rows = suggest(prefabById("fed.m.crest")!);
  expect(
    rows.some(
      (r) =>
        r.object.startsWith("decor:bridge:") && r.piece.includes("console"),
    ),
  ).toBe(true);
});

it.each([0, 1, 3, 99, 2147483647])(
  "keeps each fitted floor item for variation %i on supported cells, clear of other fixtures, wall accessories and approach zones",
  (seed) => {
    for (const doc of EDITABLE_PREFAB_SHIPS) {
      const interior = deriveInterior(doc, 0, catalog);
      const dressed = dressShip(doc, { catalog });
      const floor = new Set(
        interior.floors.filter((f) => !f.partial).map((f) => f.cell.join()),
      );
      const blocked = deckApproachZones(
        interior.doors,
        interior.station?.at ?? null,
        () => true,
      ).map((z) => z.rect);
      for (const { placement } of dressed.components)
        if (placement.mount.attach !== "top") blocked.push(placement.rect);
      for (const {
        at: [x, y],
        size: [w, h],
      } of dressed.objects)
        blocked.push([x, y, x + w, y + h]);
      const rows = orbitalDressing(doc, dressed, interior, pieces, () => seed);
      const objects = rows.filter((r) => r.object.startsWith("decor:"));
      expect(
        objects.reduce((n, o) => n + pieces.get(o.piece)!.triangles, 0),
      ).toBeLessThanOrEqual(56000);
      expect(new Set(rows.map((r) => r.object)).size).toBe(rows.length);
      for (const { piece, matrix } of [
        ...rows.filter((r) => r.object.startsWith("wall:")),
        ...objects,
      ]) {
        const p = pieces.get(piece)!;
        const [lo, hi] = [p.boundsMin, p.boundsMax].map((c) =>
          matrix.slice(0, 2).map((m) => m[0] * c[0] + m[1] * c[1] + m[3]),
        );
        const box: [number, number, number, number] = [
          Math.min(lo[0], hi[0]),
          Math.min(lo[1], hi[1]),
          Math.max(lo[0], hi[0]),
          Math.max(lo[1], hi[1]),
        ];
        expect(
          blocked.some((other) => planRectsOverlap(box, other)),
          doc.id + " " + piece,
        ).toBe(false);
        for (let x = Math.floor(box[0]); x < Math.ceil(box[2]); x++)
          for (let y = Math.floor(box[1]); y < Math.ceil(box[3]); y++)
            expect(floor.has([x, y].join())).toBe(true);
        blocked.push(box);
      }
    }
  },
);
it("limits client auto-dressing to surfaces, never inventing storage or floor furniture", () => {
  const doc = prefabById("fed.m.crest")!;
  const rows = orbitalDressing(
    doc,
    dressShip(doc, { catalog }),
    deriveInterior(doc, 0, catalog),
    pieces,
    () => 1,
    "surfaces",
  );
  expect(rows.some((r) => r.object.startsWith("wall:"))).toBe(true);
  expect(rows.some((r) => r.piece.startsWith("marking."))).toBe(true);
  expect(
    rows.every(
      (r) => r.object.startsWith("wall:") || r.piece.startsWith("marking."),
    ),
  ).toBe(true);
});

it("uses saved per-room surfaces in play even if the study was shuffled, and keeps copies stable", () => {
  const doc = structuredClone(prefabById("fed.m.crest")!);
  doc.rooms.find((r) => r.id === "lounge")!.dressingSeed = 0;
  doc.rooms.find((r) => r.id === "bridge")!.dressingSeed = null;
  const decor = { placement: "study" as const, seed: 17 };
  const play = resolveOrbitalDecor(doc, { gameplay: true, decor })!;
  expect(play.placement).toBe("surfaces");
  expect(play.seed("lounge")).toBe(0);
  expect(play.seed("bridge")).toBeNull();
  expect(play.seed("eng")).toBe(1);
  expect(resolveOrbitalDecor(doc, { decor })!.seed("eng")).toBe(17);
  expect(resolveOrbitalDecor(doc, { services: true, decor })).toBeUndefined();
  expect(resolveOrbitalDecor(doc, {})).toBeUndefined();
  const rows = (ship: typeof doc, settings: typeof play) =>
    orbitalDressing(
      ship,
      dressShip(ship, { catalog }),
      deriveInterior(ship, 0, catalog),
      pieces,
      settings.seed,
      settings.placement,
    );
  const live = rows(doc, play);
  expect(live.some((r) => r.object.startsWith("wall:lounge:"))).toBe(true);
  expect(
    live.some(
      (r) =>
        r.object.startsWith("wall:bridge:") || r.object.startsWith("decor:"),
    ),
  ).toBe(false);
  expect(
    rows(
      doc,
      resolveOrbitalDecor(doc, { decor: { placement: "surfaces", seed: 1 } })!,
    ),
  ).toEqual(live);
  const study = resolveOrbitalDecor(doc, { decor })!;
  expect(rows({ ...doc, id: "test.m.copy" }, study)).toEqual(rows(doc, study));
});

it.each([
  ["au.l.cathedral", "garden"],
  ["fed.l.bastion", "med"],
  ["fed.l.kestrel-fleet", "bridge"],
])(
  "reserves the locked %s layout when shuffling other rooms near the mesh limit",
  (ship, id) => {
    const doc = structuredClone(prefabById(ship)!);
    doc.rooms.find((r) => r.id === id)!.dressingSeed = 0;
    const dressed = dressShip(doc, { catalog }),
      interior = deriveInterior(doc, 0, catalog);
    const locked = (seed: number) => {
      const settings = resolveOrbitalDecor(doc, {
        decor: { placement: "study", seed },
      })!;
      return orbitalDressing(
        doc,
        dressed,
        interior,
        pieces,
        settings.seed,
      ).filter(
        (o) =>
          o.object.startsWith("wall:" + id + ":") ||
          o.object.startsWith("decor:" + id + ":"),
      );
    };
    const before = locked(1);
    expect(before.length).toBeGreaterThan(0);
    for (const preview of [2, 3, 4]) expect(locked(preview)).toEqual(before);
  },
);
