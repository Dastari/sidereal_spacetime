import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Light } from "@babylonjs/core/Lights/light";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  STATION_PLANS,
} from "@sidereal/content/prefabs";
import { deriveInterior, prefabOrigin } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { deckLampWalls, lampShadow, inLampShadow } from "./lamp-walls";
import { machineryMotion, playback } from "./orbital-motion";
import { createStationGeometry } from "./station/geometry";

it("blocks both directions through each solid wall on every ship deck", () => {
  const catalog = defaultPrefabComponentCatalog();
  const failures: string[] = [];
  for (const doc of [...PREFAB_SHIPS, ...SHIP_PLANS, ...STATION_PLANS]) {
    for (const { index } of doc.decks) {
      const interior = deriveInterior(doc, index, catalog);
      const [ox, oy] = prefabOrigin(doc);
      const walls = deckLampWalls(interior, [ox, oy]);
      // Work from the independent plan edges, not the list passed to the light.
      for (const { a, b, type } of [
        ...interior.partitions,
        ...interior.exteriorWalls,
        ...interior.exteriorSlopes
          .filter((e) => !e.glass)
          .map(({ a, b }) => ({ a, b, type: "wall.full" })),
      ]) {
        if (type !== "wall.full") continue;
        const x = oy - (a[1] + b[1]) / 2,
          z = ox - (a[0] + b[0]) / 2,
          length = Math.hypot(a[0] - b[0], a[1] - b[1]);
        for (const d of [-0.25, 0.25]) {
          const dx = (d * (a[0] - b[0])) / length,
            dz = (d * (b[1] - a[1])) / length;
          const blocked = lampShadow(walls, x + dx, z + dz, 1);
          if (
            !blocked ||
            !inLampShadow(blocked, x - dx, z - dz) ||
            inLampShadow(blocked, x + dx, z + dz)
          )
            failures.push(doc.id + " deck " + index + " at " + a);
        }
      }
    }
  }
  expect(failures).toEqual([]);
});

it("leaves the near face and a real opening lit even where a wall runs diagonally", () => {
  const blocked = lampShadow(
    [
      [0, 0, 1, 1],
      [3, 3, 2, 2],
    ],
    0,
    3,
    8,
  )!;
  expect(inLampShadow(blocked, 1, 1)).toBe(false);
  expect(inLampShadow(blocked, 3, 0)).toBe(false);
  expect(inLampShadow(blocked, 1, -2)).toBe(true);
  expect(inLampShadow(blocked, 5, 2)).toBe(true);
  // The Bastion's fitting and a floor vertex line up on a shared corner.
  const corner = lampShadow([[2, 7, 1, 7]], 0.99999997, 6.40625, 1.75)!;
  expect(inLampShadow(corner, 1, 8)).toBe(true);
  expect(inLampShadow(corner, 0.99, 8)).toBe(false);
  expect(lampShadow([[10, 0, 10, 1]], 0, 0, 1)).toBeUndefined();
});

it("gives a rotor a finite falloff even on a receiver that spans the wall", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const rotor = CreateBox("collar", { width: 0.2 }, scene);
    rotor.material = new PBRMaterial("rotor", scene);
    machineryMotion([rotor], playback(), undefined, [[0.5, -2, 0.5, 2]]);
    const light = scene.lights[0]!;
    expect(light.falloffType).toBe(Light.FALLOFF_GLTF);
    expect(light.range).toBeCloseTo(0.5 - light.getAbsolutePosition().x);
  } finally {
    engine.dispose();
  }
});

it("bakes a station lamp only onto the near plate, keeping ambient light on the other one", () => {
  const deck = createStationGeometry(0);
  for (const x of [-1, 1])
    deck.plate(
      "metal",
      [
        [x, 0],
        [x + 0.25, 0],
        [x + 0.25, 0.25],
        [x, 0.25],
      ],
      0,
    );
  const light = {
    at: [-1, 1, 0] as [number, number, number],
    watts: 2,
    color: [1, 1, 1] as const,
    shadow: lampShadow([[0, -2, 0, 2]], -1, 0, 8),
  };
  deck.light([light], 0.4);
  const colours = deck.shades();
  expect(colours[0]).toBeGreaterThan(0.4);
  expect(colours[16]).toBeCloseTo(0.4);
});

it("reuses only possible blockers across a cabin cell, including its edges", () => {
  const walls: [number, number, number, number][] = [
    [0, -1, 0, 0],
    [0, 1, 0, 2],
    [1, 1, 2, 2],
    [2, 7, 1, 7],
    [-1, 1, -2, -1],
  ];
  for (const [x, z] of [
    [-1, 0],
    [0.99999997, 6.40625],
  ] as const) {
    const direct = lampShadow(walls, x, z, 5)!;
    const indexed = lampShadow(walls, x, z, 5, true)!;
    for (let dx = -5; dx <= 5; dx += 0.125)
      for (let dz = -5; dz <= 5; dz += 0.125) {
        const px = x + dx,
          pz = z + dz;
        if (inLampShadow(indexed, px, pz) !== inLampShadow(direct, px, pz))
          throw Error("Different shadow at " + px + "," + pz);
      }
    const cells = indexed.cells!.walls;
    expect(cells.filter(Boolean).length).toBe(100);
    expect(cells.flat().length).toBeLessThan(100 * direct.runs.length);
  }
});
