/** The exported models against the numbers the rules use. */
import { existsSync, readFileSync } from "node:fs";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import {
  BELT_HALF_WIDTH_M,
  BELT_Z_M,
  BELT_UNDER_M,
  ITEM_MAX_M,
  LEVEL_M,
  LOAD_CLEAR_M,
  MACHINE_HEIGHT_M,
  PIECE_KINDS,
  STORE,
  TANK,
  STRAIGHT_LOOKS,
  rampHeight,
} from "@sidereal/content/conveyor";
import {
  MACHINE_SIZES,
  machineModelPath,
  transportFor,
} from "@sidereal/content/factory";
import { batchMesh, conveyorMaterials, crateShape } from "./assets";
import { displayedLane } from "./floor-view";
import { createFloor } from "@sidereal/sim/factory-floor";
import { LINE_DESIGNS } from "@sidereal/sim/factory-line-designs";
import { createMachine } from "./machines";
import type { PlantStatus } from "@sidereal/sim/factory-floor";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";

const library = "assets/art-library/";
type Gltf = {
  nodes: {
    name: string;
    mesh?: number;
    translation?: number[];
    rotation?: number[];
    scale?: number[];
    children?: number[];
  }[];
  meshes: {
    primitives: { attributes: { POSITION: number }; indices: number }[];
  }[];
  accessors: { min: number[]; max: number[]; count: number }[];
};
function read(path: string): Gltf {
  const data = readFileSync(library + path);
  return JSON.parse(
    data.subarray(20, 20 + data.readUInt32LE(12)).toString("utf8"),
  );
}
/** Renderer space bounds of the named parts: x forward, y up, z right. */
function bounds(gltf: Gltf, start: string) {
  const min = [1e9, 1e9, 1e9],
    max = [-1e9, -1e9, -1e9];
  let found = 0;
  for (const n of gltf.nodes) {
    if (n.mesh === undefined || !n.name.startsWith(start)) continue;
    found++;
    for (const p of gltf.meshes[n.mesh].primitives) {
      const a = gltf.accessors[p.attributes.POSITION];
      for (let i = 0; i < 3; i++) {
        const at = n.translation?.[i] ?? 0;
        min[i] = Math.min(min[i], a.min[i] + at);
        max[i] = Math.max(max[i], a.max[i] + at);
      }
    }
  }
  expect(found, start).toBeGreaterThan(0);
  return { min, max };
}
const pieces = read("conveyor/r002/pieces.glb");
const looks = new Set(
  pieces.nodes
    .filter((n) => n.name.includes(":"))
    .map((n) => n.name.split(":")[0]),
);

test("there is a model for every piece and every look", () => {
  for (const kind of PIECE_KINDS) {
    if (kind.startsWith("lift"))
      for (const part of [".base", ".shaft", ".top"])
        expect(looks).toContain(kind + part);
    else expect(looks).toContain(kind);
  }
  for (const look of STRAIGHT_LOOKS) expect(looks).toContain(look);
  for (const look of ["post", "store", "tank", "lift.plate"])
    expect(looks).toContain(look);
});
test("belts lie at the height and width the ports expect", () => {
  for (const look of [
    "straight:belt",
    "corner-left:belt",
    "splitter:belt0",
    "merger:belt3",
    "buffer:belt1",
  ]) {
    const belt = bounds(pieces, look + ":belt");
    expect(belt.max[1], look).toBeCloseTo(0, 2);
    expect(belt.max[2] - belt.min[2]).toBeLessThanOrEqual(1.001);
  }
  const straight = bounds(pieces, "straight:belt:belt");
  expect(straight.min[0]).toBeCloseTo(-0.5, 5);
  expect(straight.max[0]).toBeCloseTo(0.5, 5);
  expect(straight.max[2]).toBeLessThanOrEqual(BELT_HALF_WIDTH_M + 1e-3);
  const ramp = bounds(pieces, "ramp-up:belt:belt");
  expect(ramp.max[1]).toBeCloseTo(LEVEL_M * rampHeight(1), 2);
  expect(ramp.max[0]).toBeCloseTo(1.5, 4);
});
/** Belt surface of a look: top points with their place along the pattern. */
async function beltTops(look: string) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const { meshes } = await LoadAssetContainerAsync(
    new Uint8Array(readFileSync(library + "conveyor/r002/pieces.glb")),
    scene,
    { pluginExtension: ".glb" },
  );
  const tops = meshes
    .filter((m) => m.name === look + ":belt")
    .flatMap((m) => {
      m.computeWorldMatrix(true);
      const at = m.getVerticesData("position")!,
        up = m.getVerticesData("normal")!,
        uv = m.getVerticesData("uv")!;
      return Array.from({ length: at.length / 3 }, (_, i) => ({
        at: Vector3.TransformCoordinates(
          Vector3.FromArray(at, i * 3),
          m.getWorldMatrix(),
        ),
        up: Vector3.TransformNormal(
          Vector3.FromArray(up, i * 3),
          m.getWorldMatrix(),
        ).normalize(),
        // The exporter counts V downwards.
        along: 1 - uv[i * 2 + 1],
      }));
    })
    .filter((p) => p.up.y > 0.5);
  engine.dispose();
  return tops;
}
test("a chain of pieces is one unbroken belt: same edge, height, shade and pattern", async () => {
  const seams: [look: string, x: number, y: number, z: number, slot: number][] =
    [
      ["straight:belt", -0.5, 0, 0, 0],
      ["straight:belt", 0.5, 0, 0, 2],
      ["bridge:belt", 0.5, 0, 0, 2],
      ["feed-in:belt", 0.5, 0, 0, 2],
      ["corner-left:belt", -0.5, 0, 0, 0],
      ["corner-left:belt", 0, 0.5, 0, 2],
      ["corner-right:belt", -0.5, 0, 0, 0],
      ["corner-right:belt", 0, -0.5, 0, 2],
      ["ramp-up:belt", -0.5, 0, 0, 0],
      ["ramp-up:belt", 1.5, 0, LEVEL_M, 4],
      ["ramp-down:belt", -0.5, 0, LEVEL_M, 0],
      ["ramp-down:belt", 1.5, 0, 0, 4],
      ["splitter:belt0", -0.5, 0, 0, 0],
      ["splitter:belt1", 0.5, 0, 0, 1],
      ["splitter:belt2", 0, 0.5, 0, 1],
      ["merger:belt1", 0, 0.5, 0, 0],
      ["merger:belt3", 0.5, 0, 0, 1],
      ["buffer:belt0", -0.5, 0, 0, 0],
      ["buffer:belt1", 0.5, 0, 0, 2],
      ["lift-up.base:belt", -0.5, 0, 0, 0],
      ["lift-up.top:belt", 0.5, 0, 0, 1],
    ];
  const known = new Map<string, Awaited<ReturnType<typeof beltTops>>>();
  for (const [look, x, y, z, slot] of seams) {
    const name = look + " at " + [x, y];
    const tops = known.get(look) ?? (await beltTops(look));
    known.set(look, tops);
    // World Y is renderer -Z. The seam runs across the belt.
    const edge = tops.filter((p) =>
      Math.abs(y) === 0.5
        ? Math.abs(-p.at.z - y) < 1e-4
        : Math.abs(p.at.x - x) < 1e-4,
    );
    expect(edge.length, name).toBeGreaterThanOrEqual(2);
    const across = edge.map((p) => (Math.abs(y) === 0.5 ? p.at.x : p.at.z));
    expect(Math.min(...across), name).toBeCloseTo(-0.3, 3);
    expect(Math.max(...across), name).toBeCloseTo(0.3, 3);
    for (const p of edge) {
      expect(p.at.y, name).toBeCloseTo(z, 3);
      // Alike lit on both sides of the joint.
      expect(p.up.y, name).toBeGreaterThan(0.99);
      // A whole number of slots, so the chevrons meet.
      expect(p.along, name).toBeCloseTo(slot, 3);
    }
  }
});
test("nothing under a raised belt reaches into the level below", () => {
  for (const look of [
    "straight",
    "bridge",
    "corner-left",
    "corner-right",
    "splitter",
    "merger",
    "sorter",
    "buffer",
  ])
    for (const part of [":body", ":belt"])
      expect(
        bounds(pieces, look + part).min[1],
        look + part,
      ).toBeGreaterThanOrEqual(-BELT_UNDER_M - 1e-3);
});
test("legs end on the deck and a post is one level high", () => {
  for (const look of ["straight", "corner-left", "splitter"])
    expect(bounds(pieces, look + ":legs").min[1]).toBeCloseTo(-BELT_Z_M, 2);
  const post = bounds(pieces, "post:");
  expect(post.max[1] - post.min[1]).toBeCloseTo(LEVEL_M, 1);
  const store = bounds(pieces, "store:");
  expect(store.max[0] - store.min[0]).toBeLessThanOrEqual(STORE.widthM + 0.01);
  expect(store.max[1]).toBeLessThanOrEqual(STORE.heightM + 0.01);
  // The pipe of a tank ends on the port one metre away.
  const tank = bounds(pieces, "tank:");
  expect(tank.min[0]).toBeCloseTo(-1, 1);
  expect(tank.max[1]).toBeLessThanOrEqual(TANK.heightM);
});
test("every solid product has a belt model that fits the clearance", () => {
  const models = new Map<string, Gltf>();
  for (const file of ["stock-1.glb", "stock-2.glb", "stock-3.glb"]) {
    const gltf = read("conveyor/r003/" + file);
    for (const n of gltf.nodes)
      if (n.mesh !== undefined) models.set(n.name, gltf);
  }
  const missing = [...manufacturingCatalog().values()]
    .filter(
      (p) =>
        transportFor(p) === "belt" &&
        existsSync(library + "industry/r002/" + p.id + ".glb") &&
        !models.has(p.id),
    )
    .map((p) => p.id);
  // Fluids and gases go by pipe and need none.
  expect(missing).toEqual([]);
  expect(models.size).toBeGreaterThan(120);
  for (const [id, gltf] of models) {
    const n = gltf.nodes.find((n) => n.name === id)!;
    const a =
      gltf.accessors[gltf.meshes[n.mesh!].primitives[0].attributes.POSITION];
    for (const i of [0, 2]) {
      expect(a.max[i], id).toBeLessThanOrEqual(ITEM_MAX_M / 2);
      expect(a.min[i], id).toBeGreaterThanOrEqual(-ITEM_MAX_M / 2);
    }
    expect(a.min[1], id).toBeGreaterThanOrEqual(-0.005);
    expect(a.max[1], id).toBeLessThan(LOAD_CLEAR_M);
  }
});
/** Top of a whole model with its node tree applied. */
function heightOf(gltf: Gltf) {
  const child = new Set(gltf.nodes.flatMap((n) => n.children ?? []));
  let top = 0;
  const visit = (i: number, parent: Matrix) => {
    const n = gltf.nodes[i];
    const own = Matrix.Compose(
      Vector3.FromArray(n.scale ?? [1, 1, 1]),
      Quaternion.FromArray(n.rotation ?? [0, 0, 0, 1]),
      Vector3.FromArray(n.translation ?? [0, 0, 0]),
    ).multiply(parent);
    if (n.mesh !== undefined)
      for (const p of gltf.meshes[n.mesh].primitives) {
        const { min, max } = gltf.accessors[p.attributes.POSITION];
        for (let c = 0; c < 8; c++)
          top = Math.max(
            top,
            Vector3.TransformCoordinates(
              new Vector3(
                (c & 1 ? max : min)[0],
                (c & 2 ? max : min)[1],
                (c & 4 ? max : min)[2],
              ),
              own,
            ).y,
          );
      }
    for (const c of n.children ?? []) visit(c, own);
  };
  gltf.nodes.forEach((_, i) => child.has(i) || visit(i, Matrix.Identity()));
  return top;
}
test("machine heights used for clearance cover the exported machines", () => {
  const wrong: string[] = [];
  for (const [facility, height] of Object.entries(MACHINE_HEIGHT_M)) {
    const tops = MACHINE_SIZES.flatMap((size) => {
      const file = machineModelPath(
        facility as keyof typeof MACHINE_HEIGHT_M,
        "federation",
        size,
      );
      return existsSync(library + file) ? [heightOf(read(file))] : [];
    });
    const top = Math.max(...tops);
    if (top > height + 0.01 || top < height - 0.35)
      wrong.push(`${facility} is ${top.toFixed(2)} m, table says ${height}`);
  }
  expect(wrong).toEqual([]);
});
test("a larger machine keeps the parts of every lane", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const file = machineModelPath("recycler", "federation", "md");
  const gltf = read(file);
  const vertices = gltf.nodes
    .flatMap((n) =>
      n.mesh === undefined ? [] : gltf.meshes[n.mesh].primitives,
    )
    .reduce((sum, p) => sum + gltf.accessors[p.attributes.POSITION].count, 0);
  const machine = await createMachine(
    scene,
    (path) => "data:;base64," + readFileSync(library + path).toString("base64"),
    "federation",
    {
      id: "test",
      facility: "recycler",
      size: "md",
      x: 0,
      y: 0,
      turns: 0,
    } as never,
  );
  const lamps = (name: string) =>
    machine.meshes.filter((m) => m.name.startsWith(name));
  const shown = machine.meshes
    // The ready lamps a second time, in amber.
    .filter((m) => !lamps("GEO-wait").includes(m))
    .reduce((n, m) => n + m.getTotalVertices(), 0);
  expect(shown).toBe(vertices);

  // Each lane tells apart why it stands still.
  const burns = (status: PlantStatus) => {
    const seen = new Set<string>();
    for (let at = 20; at < 25; at += 0.05) {
      machine.update(at, status, 0.4, 8);
      for (const name of ["GEO-ready", "GEO-wait", "GEO-run", "GEO-alert"]) {
        const lit = lamps(name).filter((m) => m.scaling.x > 0.5).length;
        expect([0, 2]).toContain(lit);
        if (lit) seen.add(name.slice(4));
      }
    }
    return [...seen].join();
  };
  expect(burns("idle")).toBe("ready");
  expect(burns("starved")).toBe("wait");
  expect(burns("blocked")).toBe("wait");
  expect(burns("working")).toBe("run");
  expect(burns("damaged")).toBe("alert");
  scene.dispose();
  engine.dispose();
});
test("conveyor paint shows the outside of imported models", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const data = readFileSync(library + "conveyor/r002/pieces.glb");
  const container = await LoadAssetContainerAsync(new Uint8Array(data), scene, {
    pluginExtension: ".glb",
  });
  const imported = container.meshes.find((m) => m.material) as Mesh;
  const paint = conveyorMaterials(scene).plastic;
  const { mesh } = batchMesh("crate", crateShape(), scene, paint);
  expect(paint.sideOrientation).toBeNull();
  expect(mesh.sideOrientation).toBe(imported.sideOrientation);
  // The stand-in crate is wound like the imported models.
  const { positions: p, indices: t } = crateShape();
  const top = Math.max(...p!.filter((_, i) => i % 3 === 1));
  for (let i = 0; i < t!.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) =>
      Vector3.FromArray(p as number[], t![i + k] * 3),
    );
    if (Math.min(a.y, b.y, c.y) < top) continue;
    expect(b.subtract(a).cross(c.subtract(a)).y).toBeGreaterThan(0);
  }
  scene.dispose();
  engine.dispose();
});

test("the outside lamp follows a second lane when the first one is idle", () => {
  const { layout, orders } = LINE_DESIGNS[0]!;
  const { state } = createFloor(manufacturingCatalog(), layout, orders, {
    ore: { stock: {}, capacity: 100 },
    goods: { stock: {}, capacity: 100 },
  });
  const lanes = ["smelter", "smelter~2"];
  state.status.smelter = "idle";
  for (const status of [
    "starved",
    "blocked",
    "completed",
    "working",
  ] as const) {
    state.status["smelter~2"] = status;
    expect(displayedLane(state, lanes)).toBe("smelter~2");
  }
  state.status.smelter = "blocked";
  expect(displayedLane(state, lanes)).toBe("smelter~2");
  state.status["smelter~2"] = "starved";
  expect(displayedLane(state, lanes)).toBe("smelter");
});
