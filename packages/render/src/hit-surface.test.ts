import { describe, expect, it } from "vitest";
import { G } from "@sidereal/content/construction-grammar";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { deriveInterior } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { objectMaterial, SURFACE_FEEL } from "@sidereal/content/weapon-feel";
import { castPrefabBeam, prefabBeamModel } from "@sidereal/sim/prefab-beam";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { createHitSurface, createWallQuery } from "./hit-surface";

const catalog = defaultPrefabComponentCatalog();
const EXPECTED: Record<string, string[]> = {
  wall: ["wall"],
  glass: ["glass"],
  hull: ["hull"],
  hatch: ["door"],
};

describe("face of an accepted hit", () => {
  it("finds what the server's own cast hit, in every ship", () => {
    const seen = new Set<string>();
    let hits = 0,
      agreed = 0;
    for (const ship of PREFAB_SHIPS) {
      const model = prefabBeamModel(ship, catalog);
      const designs = new Map(
        prefabShipObjects(ship, catalog).map((o) => [
          o.id,
          o.componentId ?? o.designId,
        ]),
      );
      const surface = createHitSurface(model, (id) => designs.get(id));
      const [ox, oy] = prefabOrigin(ship);
      const floors = deriveInterior(ship, 0, catalog).floors;
      for (const [i, f] of floors.entries()) {
        const from: [number, number] = [
          -(f.cell[1] + 0.5 - oy),
          f.cell[0] + 0.5 - ox,
        ];
        // Inside furniture nobody can stand and shoot.
        for (let k = 0; k < 5; k++) {
          const angle = i * 0.7 + k * 1.297,
            slope = [0, 0, -0.12, -0.3, 0.05][k];
          const hit = castPrefabBeam(model, from, angle, 30, undefined, slope);
          const height = 1.3 + slope * hit.distanceM;
          if (hit.kind === "none" || hit.distanceM < 0.4 || height < 0.05)
            continue;
          hits++;
          const face = surface(from, hit.point, height);
          const wanted =
            hit.kind === "object"
              ? [objectMaterial(designs.get(hit.targetId))]
              : EXPECTED[hit.kind];
          if (!face) continue;
          expect(face.normal.length()).toBeCloseTo(1, 5);
          // Always towards the shooter.
          const run = Math.sin(angle) * face.normal.x;
          const rise = slope * face.normal.y;
          expect(run - Math.cos(angle) * face.normal.z + rise).toBeLessThan(0);
          if (wanted.includes(face.material)) agreed++;
          seen.add(face.material);
        }
      }
    }
    expect(hits).toBeGreaterThan(1500);
    // Corners where two faces meet may go either way.
    expect(agreed / hits).toBeGreaterThan(0.97);
    for (const m of ["hull", "wall", "glass", "crate", "machine", "soft"])
      expect(seen).toContain(m);
    // Every ship, some thousand casts: more than the usual time on a busy machine.
  }, 20_000);

  const box = {
    prefabId: "t",
    segments: [
      // A wall at 45 degrees.
      {
        id: "w",
        kind: "wall" as const,
        a: [2, 6] as [number, number],
        b: [6, 2] as [number, number],
        halfM: 0,
      },
    ],
    hull: [],
    bow: [],
    objects: [
      {
        id: "crate",
        polygon: [
          [-1, 3],
          [-1, 4],
          [1, 4],
          [1, 3],
        ] as [number, number][],
        z: [G.deck.floorTopTexels / 16, G.deck.floorTopTexels / 16 + 0.5] as [
          number,
          number,
        ],
      },
    ],
    bounds: [-9, -9, 9, 9] as [number, number, number, number],
  };
  const at = createHitSurface(box, () => "cargo.standard.medium");

  it("gives an angled wall its own direction, not the ship's axes", () => {
    const { normal, material } = at([0, 0], [4, 4], 1.2)!;
    expect(material).toBe("wall");
    expect(normal.x).toBeCloseTo(-Math.SQRT1_2);
    expect(normal.z).toBeCloseTo(Math.SQRT1_2);
  });
  it("tells the side of a crate from its top and from the deck", () => {
    expect(at([0, 0], [0, 3], 0.3)).toMatchObject({ material: "crate" });
    expect(at([0, 0], [0, 3], 0.3)!.normal.z).toBeCloseTo(1);
    expect(at([0, 0], [0.2, 3.5], 0.5)!.normal.y).toBe(1);
    expect(at([0, 0], [0, 2], 0)).toMatchObject({ material: "floor" });
  });
  it("does not guess where nothing stands", () => {
    expect(at([0, 0], [0, 2], 1.2)).toBeUndefined();
    expect(at([0, 0], [0, 0], 1.2)).toBeUndefined();
  });
});

it("tells loose pieces how far the next wall is, in every ship", () => {
  let walls = 0;
  for (const ship of PREFAB_SHIPS) {
    const model = prefabBeamModel(ship, catalog);
    const wall = createWallQuery(model);
    const [ox, oy] = prefabOrigin(ship);
    for (const [i, f] of deriveInterior(ship, 0, catalog).floors.entries()) {
      const from: [number, number] = [
        -(f.cell[1] + 0.5 - oy),
        f.cell[0] + 0.5 - ox,
      ];
      const angle = i * 0.7;
      const hit = castPrefabBeam(model, from, angle, 30);
      if (
        hit.kind !== "wall" &&
        hit.kind !== "hull" &&
        (hit.kind !== "glass" || hit.targetId.includes(":"))
      )
        continue;
      if (hit.distanceM < 0.2) continue;
      walls++;
      const way = [
        (hit.point[0] - from[0]) / hit.distanceM,
        (hit.point[1] - from[1]) / hit.distanceM,
      ] as const;
      const room = wall(from, way, 30);
      // A piece stops on this side of what stops a beam, and not far from it.
      expect(room, `${ship.id} ${i}`).toBeLessThan(hit.distanceM + 1e-6);
      expect(wall(from, way, 0.01)).toBeLessThanOrEqual(0.01);
    }
  }
  expect(walls).toBeGreaterThan(100);
});

it("leaves no mark on anything that moves or gives way", () => {
  for (const m of ["door", "body", "armor", "drone", "shield", "soft"] as const)
    expect(SURFACE_FEEL[m].mark).toBe("none");
});
