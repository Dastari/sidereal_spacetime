import { cabinLighting } from "../cabin-lighting";
import { tintShipPaint } from "./ship-palette";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { playback } from "../orbital-motion";
import { type CabinBounce, tintCabinBounce } from "./orbital-bounce";
import { it, expect } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { bakeOrbitalDeckLighting, berthDye } from "./orbital-deck-light";

function fixtures(scene: Scene) {
  return (
    piece: string,
    role: string,
    material: string,
    positions: number[],
  ) => {
    const m = new Mesh(piece, scene);
    m.setVerticesData("position", positions);
    m.setIndices([0, 1, 2]);
    m.material = new StandardMaterial(material, scene);
    m.metadata = {
      role,
      authoredStudy: {
        placementRanges: [
          { role, piece, object: piece, indexStart: 0, indexCount: 3 },
        ],
      },
    };
    return m;
  };
}

it("bakes local lamp colour and static foot contacts without new lights, meshes, or cumulative tint", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const source = fixtures(scene);
  const floor = source(
    "floor.square.plate",
    "floor",
    "deck",
    [0, 0.1875, 0, 1.8, 0.1875, 0, 5, 0.1875, 0],
  );
  const lamp = source(
    "wall.straight.a",
    "wall",
    "emit_b",
    [-0.1, 1.25, 0, 0.1, 1.25, 0, 0, 1.3, 0],
  );
  const desk = source(
    "prop.props_quarters.desk_set",
    "equipment",
    "primary",
    [1.7, 0.1875, 0, 1.9, 0.1875, 0, 1.7, 0.98, 0.2],
  );
  const enginePart = source(
    "engine.pod",
    "equipment",
    "primary",
    [0, 0, 0, 1, 0, 0, 1, 1, 0],
  );
  const meshes = [floor, lamp, desk, enginePart];
  bakeOrbitalDeckLighting(meshes, "federation");
  const original = Array.from(floor.getVerticesData("color")!);
  expect(original[0]).toBeGreaterThan(original[1]);
  expect(original[1]).toBeGreaterThan(original[2]);
  expect(original[4]).toBeLessThan(0.5);
  expect(original.slice(-4)).toEqual([1, 1, 1, 1]);
  expect(lamp.isVerticesDataPresent("color")).toBe(false);
  expect(enginePart.isVerticesDataPresent("color")).toBe(false);
  bakeOrbitalDeckLighting(meshes, "riftjack");
  expect(floor.getVerticesData("color")![1]).toBeLessThan(original[1]);
  bakeOrbitalDeckLighting(meshes, "federation");
  expect(Array.from(floor.getVerticesData("color")!)).toEqual(original);
  expect(scene.meshes.length).toBe(4);
  expect(scene.lights.length).toBe(0);
  scene.dispose();
  engine.dispose();
});

it("lights a fitting the same way when it shares its mesh with a machine", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const source = fixtures(scene);
    const desk = [1.7, 0.1875, 0, 1.9, 0.1875, 0, 1.7, 0.98, 0.2],
      machine = [0.3, 0.1875, 0, 0.5, 0.1875, 0, 0.3, 0.98, 0.2];
    const room = () => [
      source(
        "floor.square.plate",
        "floor",
        "deck",
        [0, 0.1875, 0, 1.8, 0.1875, 0, 5, 0.1875, 0],
      ),
      source(
        "wall.straight.a",
        "wall",
        "emit_b",
        [1.6, 1.25, 0, 1.8, 1.25, 0, 1.7, 1.3, 0],
      ),
    ];
    const own = source("prop.props_quarters.desk_set", "equipment", "primary", [
      ...desk,
    ]);
    const alone = [...room(), own];
    bakeOrbitalDeckLighting(alone, "federation");

    const shared = source("engine.pod", "equipment", "primary", [
      ...machine,
      ...desk,
    ]);
    shared.setIndices([0, 1, 2, 3, 4, 5]);
    shared.metadata.authoredStudy.placementRanges.push({
      role: "equipment",
      piece: "prop.props_quarters.desk_set",
      object: "prop.props_quarters.desk_set",
      indexStart: 3,
      indexCount: 3,
    });
    const together = [...room(), shared];
    bakeOrbitalDeckLighting(together, "federation");

    const colours = Array.from(shared.getVerticesData("color")!);
    // The machine keeps its own look, the desk is lit as if it stood alone.
    expect(colours.slice(0, 12)).toEqual(Array(12).fill(1));
    expect(colours.slice(12)).toEqual(
      Array.from(own.getVerticesData("color")!),
    );
    expect(colours[12]).not.toBe(1);
    // Its foot also darkens the floor, as it does in a mesh of its own.
    expect(together[0].getVerticesData("color")).toEqual(
      alone[0].getVerticesData("color"),
    );
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("shades opposite contacts up to the cabinet top and preserves the exposed bevels", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const source = fixtures(scene);
    const wall = source(
      "wall.straight.a",
      "wall",
      "primary",
      [0, 0.1875, 0, 0, 1, 0, 0, 2, 0],
    );
    const locker = source(
      "prop.props_quarters.locker_lit",
      "room-content",
      "secondary",
      [0.05, 0.1875, 0, 0.05, 1, 0, 0.8, 1, 0],
    );
    const trim = source(
      "prop.props_quarters.locker_lit",
      "room-content",
      "trim",
      [0.8, 1, 0, 0.8, 1, 0, 0.8, 1, 0],
    );
    trim.setVerticesData("normal", [0, 1, 0, 1, 0, 0, 0, -1, 0]);
    const supports = bakeOrbitalDeckLighting(
      [wall, locker, trim],
      "federation",
    );
    expect(supports).toHaveLength(1);
    for (const mesh of [wall, locker]) {
      const colors = mesh.getVerticesData("color")!;
      expect(colors[0]).toBeLessThan(colors[4]);
      expect(colors[4]).toBeLessThan(0.6);
      expect(colors[8]).toBe(1);
    }
    const colors = trim.getVerticesData("color")!;
    expect(colors[0]).toBe(1);
    expect(colors[4]).toBeLessThan(colors[0]);
    expect(colors[8]).toBeLessThan(colors[4]);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it.each(["prop.props_bridge.wall_console", "module.console.navigation.sm"])(
  "keeps monitor bounce local to %s and ignores small crate indicators",
  (piece) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const source = fixtures(scene);
      const glass = source(
        piece,
        "equipment",
        "scr_blue@low",
        [-0.2, 1, 0, 0.2, 1, 0, 0, 1.1, 0],
      );
      const console = source(
        piece,
        "equipment",
        "metal",
        [0, 1, 0, 0, 1, 0.5, 0, 1, 1.5],
      );
      const status = source(
        "prop.props_workrooms.crate_small_white",
        "equipment",
        "emit_b@low",
        [0, 1, 1.4, 0, 1, 1.5, 0, 1, 1.6],
      );
      bakeOrbitalDeckLighting([glass, console, status], "riftjack");
      const colors = console.getVerticesData("color")!;
      expect(colors[2]).toBeGreaterThan(colors[1]);
      expect(colors[1]).toBeGreaterThan(colors[0]);
      expect(colors[2]).toBeGreaterThan(colors[6]);
      expect(colors[6]).toBeGreaterThan(1);
      expect(Array.from(colors.slice(-4))).toEqual([1, 1, 1, 1]);
      expect(glass.isVerticesDataPresent("color")).toBe(false);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  },
);

it("dyes only the crew cover and keeps binding lighter without tinting medical markings", () => {
  const cold = [0.05, 0.48, 1];
  const warm = [1, 0.28, 0.04];
  const cover = berthDye("fabric_blue", cold)!;
  expect(cover[2]).toBeGreaterThan(cover[0]);
  const red = berthDye("fabric_blue", warm)!;
  expect(red[0]).toBeGreaterThan(red[2]);
  expect(
    berthDye("x_quarters_blue_fold", cold)!.every((v, i) => v > cover[i]),
  ).toBe(true);
  for (const name of ["fabric_white", "x_lounge_can_red", "emit_a", "primary"])
    expect(berthDye(name, cold)).toBeUndefined();
});
it("shades lower covers independently across batched bunks and leaves unrelated authored colour intact", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const quilt = new Mesh("batched", scene);
    quilt.material = new StandardMaterial("fabric_blue", scene);
    // Both tiers are clear of the separate near-floor contact falloff.
    const layers = [0.65, 1.33, 1.33, 3.1, 4.6, 4.6];
    quilt.setVerticesData(
      "position",
      layers.flatMap((y, i) => [i, y, 0]),
    );
    quilt.setVerticesData(
      "normal",
      layers.flatMap((_, i) => (i % 3 === 2 ? [1, 0, 0] : [0, 1, 0])),
    );
    quilt.setIndices([0, 1, 2, 3, 4, 5]);
    quilt.metadata = {
      role: "equipment",
      authoredStudy: {
        placementRanges: [0, 3].map((indexStart) => ({
          piece: indexStart
            ? "module.crew-bunk.sm"
            : "prop.props_quarters.bunk_bed",
          object: "bunk" + indexStart,
          role: "equipment",
          indexStart,
          indexCount: 3,
        })),
      },
    };
    const custom = new Mesh("custom", scene);
    custom.metadata = quilt.metadata;
    custom.material = quilt.material;
    custom.setVerticesData("position", quilt.getVerticesData("position")!);
    custom.setIndices([0, 1, 2, 3, 4, 5]);
    custom.setVerticesData("color", new Float32Array(24).fill(0.25));
    bakeOrbitalDeckLighting([quilt, custom], "federation");
    const values = Array.from(quilt.getVerticesData("color")!);
    expect(values.slice(0, 12)).toEqual(values.slice(12));
    expect(values[0]).toBeLessThan(values[4]);
    expect(values[8]).toBeLessThan(values[4]);
    expect(values[7]).toBe(1);
    expect(custom.getVerticesData("color")![0]).toBe(0.25);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it.each([-1, 1])(
  "lights the cabin face only on a mirrored belt (outboard %s)",
  (sign) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const make = fixtures(scene);
      const piece = "belt.rib";
      // Both sides were batched into one amber slot. The exterior lamp is
      // brighter and lower, but must contribute nothing to the neighbouring tile.
      const lamp = make(piece, "hull", "emit_b", [
        sign * 0.24,
        1.7,
        -0.3,
        sign * 0.24,
        1.7,
        0.3,
        sign * 0.24,
        1.8,
        0,
        -sign * 0.42,
        0.1,
        -0.1,
        -sign * 0.42,
        0.1,
        0.1,
        -sign * 0.42,
        0.2,
        0,
      ]);
      lamp.setIndices([0, 1, 2, 3, 4, 5]);
      lamp.metadata.authoredStudy.placementRanges[0].indexCount = 6;
      const floor = make("floor.square.plate", "floor", "deck", [
        sign * 0.55,
        0.1875,
        0,
        -sign * 0.35,
        0.1875,
        0,
        sign * 3,
        0.1875,
        0,
      ]);
      const mat = new PBRMaterial("deck", scene);
      floor.material = mat;
      const controls = playback();
      bakeOrbitalDeckLighting([lamp, floor], "federation", {
        plan: {
          instances: [
            {
              piece,
              object: piece,
              role: "hull",
              view: "deck",
              region: "main",
              matrix: [
                [1, 0, 0, 3],
                [0, sign, 0, 8],
                [0, 0, 2, 0],
                [0, 0, 0, 1],
              ],
            },
          ],
        },
        origin: [3, 8],
        controls,
      });
      expect(floor.isVerticesDataPresent("color")).toBe(false);
      const weights = floor.getVerticesData("cabinWeights")!;
      expect(weights[1]).toBeGreaterThan(0.3);
      expect(weights[5]).toBe(0);
      expect(weights[9]).toBe(0);
      expect(weights[0]).toBe(0);
      expect(floor.hasVertexAlpha).toBe(false);
      expect(lamp.isVerticesDataPresent("color")).toBe(false);
      const plugin = mat.pluginManager?.getPlugin("CabinBounce") as CabinBounce;
      expect(plugin.controls).toBe(controls);
      tintCabinBounce(mat, [1, 0.1, 0.2], [0.9, 0.5, 0]);
      expect(plugin.warm).toEqual([1, 0.1, 0.2]);
      expect(floor.getVerticesData("cabinWeights")).toBe(weights);
      expect(scene.lights.length).toBe(0);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  },
);

it("keeps painted decks lit through palette writes and separation from flight paint", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const floor = fixtures(scene)(
      "floor.panel",
      "floor",
      "deck",
      [0, 0, 0, 1, 0, 0, 1, 0, 1],
    );
    const outer = new Mesh("hull", scene);
    const paint = new PBRMaterial("deck", scene);
    floor.material = outer.material = paint;
    floor.metadata.paintSpans = [
      { name: "deck", start: 0, colour: [0.1, 0.2, 0.3] },
    ];
    const controls = playback();
    bakeOrbitalDeckLighting([floor], "federation", {
      plan: { instances: [] },
      origin: [0, 0],
      controls,
    });
    const bake = floor.getVerticesData("cabinWeights")!;
    expect(bake[3]).toBeCloseTo(0.91);
    tintShipPaint(floor, () => [0.5, 0.7, 1]);
    expect(floor.getVerticesData("color")![0]).toBe(0.5);
    expect(floor.getVerticesData("cabinWeights")).toBe(bake);
    const lighting = cabinLighting(scene, []);
    lighting.structure([floor]);
    lighting.update(true);
    expect(floor.material).not.toBe(outer.material);
    const plugin = floor.material.pluginManager!.getPlugin(
      "CabinBounce",
    ) as CabinBounce;
    expect(plugin.controls).toBe(controls);
    const attrs: string[] = [];
    plugin.getAttributes(attrs, scene, floor);
    expect(attrs).toEqual(["cabinWeights"]);
    const uniforms = {
      updateFloat: (name: string, value: number) => {
        if (name === "cabinCeiling") ceiling = value;
      },
      updateFloat3: () => {},
    };
    let ceiling = 0;
    plugin.bindForSubMesh(uniforms as never);
    expect(ceiling).toBeGreaterThan(1);
    controls.state = "off";
    plugin.bindForSubMesh(uniforms as never);
    expect(ceiling).toBeGreaterThan(0);
    expect(ceiling).toBeLessThan(0.3);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
