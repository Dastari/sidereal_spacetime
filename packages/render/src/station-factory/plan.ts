/** What a player is about to build (#699): the real pieces as blue light, red
 * where they cannot be or will be taken away, on the metre grid of the room. */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Crane } from "@sidereal/content/gantry";
import type { StationPoint } from "@sidereal/content/station-plan";
import { craneReach } from "@sidereal/sim/crane";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import { surfaceM } from "@sidereal/sim/conveyor-layout";
import { createFloor } from "@sidereal/sim/factory-floor";
import { machineModelPath } from "@sidereal/content/factory";
import type { Product } from "@sidereal/content/industry-core";
import type { loadPieceShapes, loadStock } from "../conveyor/assets";
import { createFloorView } from "../conveyor/floor-view";
import { drawOverhead } from "./overhead";
import { createMachine } from "../conveyor/machines";

type Stop = { at: StationPoint; width: number; depth: number; height: number };
export type LinePlan = {
  route?: { crane: Crane; from?: Stop; to?: Stop };
  deckId: string;
  /** Corner of the layouts, in metres of the ship. */
  x: number;
  y: number;
  /** The room it is built in, in metres of the ship: its whole floor shows meanwhile. */
  room?: { x0: number; y0: number; x1: number; y1: number };
  /** The belts that are drawn now lie on this level; its grid shows. */
  level?: number;
  /** Cells where nothing can stand: past the hull, or under other things. */
  closed?: readonly { x: number; y: number }[];
  /** New pieces. */
  add: FactoryLayout;
  /** Pieces that go, or that cannot be here. */
  not: FactoryLayout;
  /** The machines that tanks of either stand at. */
  hosts?: FactoryLayout["machines"];
};
type Models = {
  shapes: Awaited<ReturnType<typeof loadPieceShapes>>;
  stock: Awaited<ReturnType<typeof loadStock>>;
};

const grid = {
  vertexSource: `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec2 p;
void main() {
  p = position.xz;
  gl_Position = worldViewProjection * vec4(position, 1.);
}`,
  fragmentSource: `
precision highp float;
varying vec2 p;
uniform vec2 halfSize;
void main() {
  vec2 inset = p + halfSize;
  vec2 far = abs(fract(inset + .5) - .5);
  float line = min(far.x, far.y);
  vec2 rim = halfSize - abs(p);
  float edge = 1. - smoothstep(.02, .05, min(rim.x, rim.y));
  float light = (1. - smoothstep(.008, .026, line)) * .5 + exp(-26. * line) * .14;
  gl_FragColor = vec4(.35, .82, 1., clamp(light + edge * .4, 0., .85));
}`,
};

const empty = (layout: FactoryLayout) =>
  !layout.pieces.length &&
  !layout.machines.length &&
  !layout.stores.length &&
  !layout.tanks?.length &&
  !layout.overhead?.length;
/** What the drawing of a line asks of a tank; the plan has no goods. */
const WATER: Product = {
  ...{ id: "distilled-water", name: "", category: "", model: "" },
  ...{ massKg: 1, costCredits: 0, tier: 1 },
};

/** One colour of the plan. */
function createGhost(
  scene: Scene,
  parent: TransformNode,
  color: Color3,
  { shapes, stock }: Models,
  url: (path: string) => string,
  theme: string,
  onMesh: (mesh: AbstractMesh) => void,
  changed: () => void,
) {
  const light = new StandardMaterial("line plan", scene);
  light.diffuseColor = color;
  light.emissiveColor = color.scale(0.32);
  light.specularColor = new Color3(0.2, 0.2, 0.2);
  light.alpha = 0.62;
  light.needDepthPrePass = true;
  light.backFaceCulling = false;
  // It stands in the same place as a piece that will be taken away.
  light.zOffset = -1;
  const paint = (mesh: AbstractMesh) => {
    mesh.material = light;
    mesh.isPickable = false;
    mesh.receiveShadows = false;
    onMesh(mesh);
  };
  const root = new TransformNode("line plan", scene);
  root.parent = parent;
  const view = createFloorView(scene, shapes, stock, new Map(), () => [
    1, 1, 1,
  ]);
  view.track((mesh) => {
    mesh.parent = root;
    paint(mesh);
  });
  /** Models by file, reused while the pointer moves. */
  type Copy = {
    path: string;
    hall: TransformNode;
    model?: Awaited<ReturnType<typeof createMachine>>;
  };
  const copies: Copy[] = [];
  let gone = false;
  let overhead: ReturnType<typeof drawOverhead>,
    overheadKey = "";
  function copyOf(path: string, spot: FactoryLayout["machines"][number]) {
    const hall = new TransformNode("line plan machine", scene);
    hall.parent = root;
    const copy: Copy = { path, hall };
    copies.push(copy);
    void createMachine(
      scene,
      url,
      theme,
      { ...spot, x: 0, y: 0, turns: 0 },
      hall,
      true,
    ).then((model) => {
      if (gone) return model.dispose();
      copy.model = model;
      model.meshes.forEach(paint);
      model.update(0, "off", 0, 1);
      changed();
    }, console.error);
    return copy;
  }
  return {
    show(layout: FactoryLayout, hosts: LinePlan["hosts"] = []) {
      root.setEnabled(!empty(layout));
      const key = JSON.stringify(layout.overhead ?? []);
      if (key !== overheadKey) {
        overheadKey = key;
        overhead?.dispose();
        overhead = drawOverhead(scene, root, layout, (mesh) => {
          paint(mesh);
          changed();
        });
      }
      const { machines, tanks = [] } = layout;
      const fed = hosts.filter(
        ({ id }, i) =>
          tanks.some(({ machine }) => machine === id) &&
          hosts.findIndex((host) => host.id === id) === i,
      );
      view.setFloor(
        createFloor(
          new Map([[WATER.id, WATER]]),
          { ...layout, machines: fed },
          Object.fromEntries(fed.map(({ id }) => [id, WATER.id])),
          {
            ...Object.fromEntries(
              layout.stores.map(({ id }) => [id, { stock: {}, capacity: 0 }]),
            ),
          },
          undefined,
          Object.fromEntries(
            tanks.map(({ id }) => [id, { product: WATER.id, stock: 0 }]),
          ),
        ),
      );
      view.update(0, 0);
      const free = new Set(copies);
      for (const spot of machines) {
        const path = machineModelPath(
          spot.facility,
          theme,
          spot.size,
          spot.technology,
          true,
        );
        const copy =
          [...free].find((one) => one.path === path) ?? copyOf(path, spot);
        free.delete(copy);
        copy.hall.setEnabled(true);
        copy.hall.position.set(spot.x, 0, -spot.y);
        copy.hall.rotation.y = (spot.turns * Math.PI) / 2;
      }
      for (const { hall } of free) hall.setEnabled(false);
    },
    dispose() {
      gone = true;
      overhead?.dispose();
      view.dispose();
      for (const { model } of copies) model?.dispose();
      root.dispose();
      light.dispose();
    },
  };
}

/** A single translucent mesh, rebuilt only when the selected route changes.
 * The arrow and the rims must stay visible through the bridge and the load. */
function drawRoute(
  scene: Scene,
  root: TransformNode,
  { crane, from, to }: NonNullable<LinePlan["route"]>,
) {
  const positions: number[] = [],
    indices: number[] = [],
    colors: number[] = [];
  const blue = new Color3(0.15, 0.75, 1),
    gold = new Color3(1, 0.62, 0.08);
  function stroke(
    [x, y]: StationPoint,
    [u, v]: StationPoint,
    z: number,
    color: Color3,
    width: number,
    endZ = z,
  ) {
    const length = Math.hypot(u - x, v - y);
    if (!length) return;
    const dx = (y - v) / length,
      dy = (u - x) / length;
    const n = positions.length / 3;
    for (const k of [-2, -0.5, 0.5, 2]) {
      const a = dx * k * width,
        b = dy * k * width;
      positions.push(x + a, z, -y - b, u + a, endZ, -v - b);
      for (let j = 0; j < 2; j++)
        colors.push(color.r, color.g, color.b, Math.abs(k) > 1 ? 0 : 0.92);
    }
    for (let i = n; i < n + 6; i += 2)
      indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
  }
  function rim(
    x: number,
    y: number,
    u: number,
    v: number,
    z: number,
    color: Color3,
    w: number,
  ) {
    stroke([x, y], [u, y], z, color, w);
    stroke([u, y], [u, v], z, color, w);
    stroke([u, v], [x, v], z, color, w);
    stroke([x, v], [x, y], z, color, w);
  }
  const reach = craneReach(crane);
  if (reach.center) {
    const [x, y] = reach.center;
    for (const r of [reach.inner, reach.outer]) {
      const point = (i: number): StationPoint => [
        x + r * Math.cos((i * Math.PI) / 48),
        y + r * Math.sin((i * Math.PI) / 48),
      ];
      for (let i = 0; i < 96; i++)
        stroke(point(i), point(i + 1), 0.04, blue, 0.035);
    }
  } else rim(reach.x0, reach.y0, reach.x1, reach.y1, 0.04, blue, 0.035);
  function mark({ at: [x, y], width, depth, height }: Stop, color: Color3) {
    rim(
      x - width / 2,
      y - depth / 2,
      x + width / 2,
      y + depth / 2,
      height + 0.04,
      color,
      0.055,
    );
  }
  if (from) mark(from, blue);
  if (to) mark(to, gold);
  if (from && to) {
    const [x, y] = from.at,
      [u, v] = to.at,
      dist = Math.hypot(u - x, v - y);
    if (dist) {
      const z = from.height + 0.08,
        h = to.height + 0.08;
      stroke(from.at, to.at, z, blue, 0.08, h);
      const dx = (u - x) / dist,
        dy = (v - y) / dist,
        a = Math.min(0.34, dist * 0.32);
      for (const k of [-0.62, 0.62])
        stroke(
          [u - a * (dx + k * dy), v - a * (dy - k * dx)],
          to.at,
          h + ((z - h) * a) / dist,
          gold,
          0.09,
          h,
        );
    }
  }
  const mesh = new Mesh("crane order", scene),
    data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = true;
  const ink = new StandardMaterial("crane order", scene);
  ink.disableLighting = true;
  ink.emissiveColor = Color3.White();
  ink.disableDepthWrite = true;
  ink.depthFunction = Constants.ALWAYS;
  ink.backFaceCulling = false;
  mesh.material = ink;
  mesh.isPickable = false;
  mesh.metadata = { role: "effect" };
  mesh.parent = root;
  return mesh;
}

export function createLinePlan(
  scene: Scene,
  parent: TransformNode,
  models: () => Promise<Models>,
  url: (path: string) => string,
  theme: string,
  onMesh: (mesh: AbstractMesh) => void,
) {
  const root = new TransformNode("line plan", scene);
  root.parent = parent;
  let plan: LinePlan | undefined;
  let ghosts: ReturnType<typeof createGhost>[] = [];
  let floor:
    | { size: string; lift: (level: number) => void; dispose: () => void }
    | undefined;
  /** Counts what changed, for whoever keeps a picture of the scene. */
  let changes = 0;
  let loading = false;
  let gone = false;
  function ground(
    { x0, y0, x1, y1 }: FactoryLayout["bounds"],
    closed: NonNullable<LinePlan["closed"]>,
  ) {
    const shut = new Set(closed.map(({ x, y }) => `${x},${y}`));
    const size = [x0, y0, x1, y1, ...shut].join();
    if (floor?.size === size) return;
    floor?.dispose();
    const [w, d] = [x1 - x0, y1 - y0];
    const mesh = new Mesh("line grid", scene);
    const cells = new VertexData();
    const [positions, indices]: number[][] = [[], []];
    for (let x = x0; x < x1; x++)
      for (let y = y0; y < y1; y++) {
        if (shut.has(`${x},${y}`)) continue;
        const n = positions.length / 3;
        for (const [i, j] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ] as const)
          positions.push(x + i - x0 - w / 2, 0, d / 2 - (y + j - y0));
        indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
      }
    cells.positions = positions;
    cells.indices = indices;
    cells.applyToMesh(mesh);
    const ink = new ShaderMaterial(
      "line grid",
      scene,
      useNativeShaders(scene) ? gridWGSL : grid,
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
        attributes: ["position"],
        uniforms: ["worldViewProjection", "halfSize"],
        needAlphaBlending: true,
      },
    );
    ink.backFaceCulling = false;
    ink.setVector2("halfSize", { x: w / 2, y: d / 2 });
    ink.disableDepthWrite = true;
    mesh.material = ink;
    mesh.isPickable = false;
    mesh.metadata = { role: "effect" };
    mesh.parent = root;
    mesh.position.set((x0 + x1) / 2, 0, -(y0 + y1) / 2);
    floor = {
      size,
      lift: (level) => {
        mesh.position.y = level ? surfaceM(level) : 0.024;
      },
      dispose() {
        mesh.dispose();
        ink.dispose();
      },
    };
  }
  let route: Mesh | undefined;
  function paint() {
    changes++;
    route?.dispose(false, true);
    route = undefined;
    if (!plan) return;
    if (plan.route) {
      floor?.dispose();
      floor = undefined;
      route = drawRoute(scene, root, plan.route);
      onMesh(route);
    } else {
      ground(plan.add.bounds, plan.closed ?? []);
      floor!.lift(plan.level ?? 0);
    }
    if (ghosts.length) {
      ghosts[0]!.show(plan.add, plan.hosts);
      ghosts[1]!.show(plan.not, plan.hosts);
    } else if (!loading && !plan.route) {
      loading = true;
      void models().then((loaded) => {
        loading = false;
        if (gone) return;
        ghosts = [new Color3(0.05, 0.78, 1), new Color3(1, 0.16, 0.2)].map(
          (color) =>
            createGhost(
              scene,
              root,
              color,
              loaded,
              url,
              theme,
              onMesh,
              () => changes++,
            ),
        );
        paint();
      }, console.error);
    }
  }
  return {
    set(next: LinePlan | undefined) {
      if (next === plan) return;
      plan = next;
      paint();
    },
    get plan() {
      return plan;
    },
    /** Says how often it has changed. */
    update(height: number | undefined) {
      const show = !!plan && height !== undefined;
      if (root.isEnabled() !== show) {
        root.setEnabled(show);
        changes++;
      }
      if (show) root.position.set(plan!.x, height, -plan!.y);
      return changes;
    },
    dispose() {
      gone = true;
      floor?.dispose();
      route?.dispose(false, true);
      for (const ghost of ghosts) ghost.dispose();
      root.dispose();
    },
  };
}

const gridWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
varying p: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.p = vertexInputs.position.xz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.);
}`,
  fragmentSource: /* wgsl */ `
varying p: vec2f;
uniform halfSize: vec2f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let inset = fragmentInputs.p + uniforms.halfSize;
  let far = abs(fract(inset + .5) - .5);
  let line = min(far.x, far.y);
  let rim = uniforms.halfSize - abs(fragmentInputs.p);
  let edge = 1. - smoothstep(.02, .05, min(rim.x, rim.y));
  let light = (1. - smoothstep(.008, .026, line)) * .5 + exp(-26. * line) * .14;
  fragmentOutputs.color = vec4f(.35, .82, 1., clamp(light + edge * .4, 0., .85));
}`,
};
