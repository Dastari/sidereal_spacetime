import { expect, test } from "vitest";
import {
  DEFAULT_FIELD_RESPAWN_SECONDS,
  newAsteroidField,
  newSystemMap,
  type AsteroidField,
} from "@sidereal/content/system-map";
import {
  estimateFieldStats,
  fieldDensityAt,
  fieldRocksInCell,
  relocatedFieldRock,
} from "./asteroid-fields";
import {
  editSystemMap,
  plainSystemMap,
  readSystemCommands,
} from "./system-draft";
import { generateMapFields, validateSystemMap } from "./system-map";

function ringAroundPlanet(): {
  doc: ReturnType<typeof newSystemMap>;
  field: AsteroidField;
} {
  const doc = newSystemMap("sys-1", [
    {
      id: "planet-1",
      name: "Vesper",
      kind: "planet",
      x: 5000,
      y: 2000,
      height: -120,
      radius: 40,
      appearance: "rocky-r001",
      seed: 1,
    },
  ]);
  doc.radius = 50_000;
  const field: AsteroidField = {
    ...newAsteroidField("ring-1", 0, 0),
    procedural: true,
    shape: "ring",
    anchorBodyId: "planet-1",
    innerRadius: 1500,
    outerRadius: 3500,
    arcStartRad: 0,
    arcSweepRad: Math.PI,
    depth: 40,
    density: 60,
    edgeFalloff: 0.3,
    minRadius: 2,
    maxRadius: 14,
    sizeDistribution: "small-heavy",
    seed: 42,
    dangerLevel: 45,
    policeLevel: 30,
    respawnSeconds: DEFAULT_FIELD_RESPAWN_SECONDS,
    resources: [],
    materials: [
      {
        materialId: "iron-ore",
        chancePct: 80,
        richness: { small: 8, medium: 20, large: 48 },
      },
      {
        materialId: "phase-quartz",
        chancePct: 25,
        richness: { small: 3, medium: 8, large: 18 },
      },
    ],
    finds: [
      {
        kind: "loot-crate",
        chancePct: 12,
        rarity: "rare",
        minLevel: 4,
        maxLevel: 8,
      },
      {
        kind: "wreck",
        chancePct: 8,
        rarity: "uncommon",
        minLevel: 3,
        maxLevel: 6,
      },
    ],
  };
  doc.fields = [field];
  return { doc, field };
}

test("all five procedural shapes evaluate soft edges, generate deterministically per cell, and need zero static rows", () => {
  const { doc, field: ring } = ringAroundPlanet();
  expect(() => validateSystemMap(doc)).not.toThrow();
  // Procedural fields never materialize static rows in generateMapFields.
  expect(generateMapFields(doc)).toEqual([]);

  // Ring anchored to planet-1 (5000, 2000), upper half arc [0, PI]:
  // Mid-band inside arc has density 1; near outer edge tapers softly; outside arc is 0.
  expect(fieldDensityAt(ring, doc.bodies, 5000, 2000 + 2500, 0)).toBeCloseTo(
    1,
    5,
  );
  const nearEdge = fieldDensityAt(ring, doc.bodies, 5000, 2000 + 3400, 0);
  expect(nearEdge).toBeGreaterThan(0);
  expect(nearEdge).toBeLessThan(0.5);
  expect(fieldDensityAt(ring, doc.bodies, 5000, 2000 - 2500, 0)).toBe(0);

  // Deterministic per-cell generation: identical across calls, changes with seed.
  const cellA = fieldRocksInCell(ring, doc.bodies, 12, 11, {
    systemId: doc.id,
  });
  const cellB = fieldRocksInCell(ring, doc.bodies, 12, 11, {
    systemId: doc.id,
  });
  expect(cellA.length).toBeGreaterThan(0);
  expect(cellA).toEqual(cellB);
  expect(
    fieldRocksInCell({ ...ring, seed: 43 }, doc.bodies, 12, 11, {
      systemId: doc.id,
    }),
  ).not.toEqual(cellA);

  // Respawn relocation moves rock inside the field deterministically.
  const moved = relocatedFieldRock(ring, doc.bodies, cellA[0]!, 1);
  expect(moved.id).toBe(cellA[0]!.id);
  expect(
    Math.hypot(moved.x - cellA[0]!.x, moved.y - cellA[0]!.y),
  ).toBeGreaterThan(1);
  expect(
    fieldDensityAt(ring, doc.bodies, moved.x, moved.y, moved.height),
  ).toBeGreaterThan(0);

  // Disc, rotated ellipse, belt, and painted blob (with add, erase, density strokes):
  const disc: AsteroidField = {
    ...ring,
    id: "disc-1",
    shape: "disc",
    anchorBodyId: undefined,
    x: -4000,
    y: 0,
    outerRadius: 2000,
  };
  const ellipse: AsteroidField = {
    ...ring,
    id: "ellipse-1",
    shape: "ellipse",
    anchorBodyId: undefined,
    x: 0,
    y: -6000,
    width: 4000,
    length: 1200,
    rotationRad: Math.PI / 4,
  };
  const belt: AsteroidField = {
    ...ring,
    id: "belt-1",
    shape: "belt",
    anchorBodyId: undefined,
    x: 0,
    y: 8000,
    beltWidth: 900,
    vertices: [
      { x: -3000, y: 0 },
      { x: 0, y: 600 },
      { x: 3000, y: -200 },
    ],
  };
  const blob: AsteroidField = {
    ...ring,
    id: "blob-1",
    shape: "blob",
    anchorBodyId: undefined,
    x: -8000,
    y: 6000,
    strokes: [
      { x: 0, y: 0, radius: 1400, weight: 1, op: "add" },
      { x: 900, y: 200, radius: 1000, weight: 0.9, op: "add" },
      { x: 0, y: 0, radius: 400, weight: 1, op: "erase" },
      { x: 900, y: 200, radius: 700, weight: 1.8, op: "density" },
    ],
  };
  doc.fields = [ring, disc, ellipse, belt, blob];
  expect(() => validateSystemMap(doc)).not.toThrow();
  // Erase stroke carved a hole in the centre of the painted blob, while density brush boosted the lobe.
  expect(fieldDensityAt(blob, doc.bodies, -8000, 6000, 0)).toBe(0);
  expect(fieldDensityAt(blob, doc.bodies, -7100, 6200, 0)).toBeGreaterThan(1);

  // Estimate stats returns positive rock, material, and find projections for a thousands-rock ring.
  const largeRing: AsteroidField = {
    ...ring,
    outerRadius: 12_000,
    innerRadius: 4_000,
    arcSweepRad: Math.PI * 2,
    density: 40,
  };
  const stats = estimateFieldStats(largeRing, doc.bodies);
  expect(stats.estimatedRocks).toBeGreaterThan(2000);
  expect(stats.expectedUnitsPerCycle["iron-ore"]).toBeGreaterThan(0);
  expect(stats.expectedFindsPerCycle["loot-crate"]).toBeGreaterThan(0);
});

test("validation rejects unapproved materials, bad shapes/strokes, and draft commands preserve new fields", () => {
  const { doc, field } = ringAroundPlanet();

  // Set-aside or unknown material rejected.
  doc.fields = [
    {
      ...field,
      materials: [
        {
          materialId: "duralumin" as never,
          chancePct: 50,
          richness: { small: 5, medium: 10, large: 20 },
        },
      ],
    },
  ];
  expect(() => validateSystemMap(doc)).toThrow(
    "Unknown or duplicate field material",
  );

  // Unknown anchor body rejected.
  doc.fields = [{ ...field, anchorBodyId: "missing-planet" }];
  expect(() => validateSystemMap(doc)).toThrow("Anchor body");

  // Blob without an add stroke rejected.
  doc.fields = [
    {
      ...field,
      shape: "blob",
      anchorBodyId: undefined,
      strokes: [{ x: 0, y: 0, radius: 300, weight: 1, op: "erase" }],
    },
  ];
  expect(() => validateSystemMap(doc)).toThrow("at least one add stroke");

  // Draft round-trip preserves all procedural field keys cleanly.
  doc.fields = [field];
  const base = plainSystemMap({ ...doc, fields: [] });
  const commands = readSystemCommands([
    { do: "put", list: "fields", item: field },
  ]);
  const { document } = editSystemMap(base, commands);
  expect(document.fields).toHaveLength(1);
  expect(document.fields[0]!.materials).toEqual(field.materials);
  expect(document.fields[0]!.finds).toEqual(field.finds);
  expect(document.fields[0]!.dangerLevel).toBe(45);
  expect(document.fields[0]!.policeLevel).toBe(30);
});
