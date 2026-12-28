/**
 * The wild gate (#248): loose generators of scrap in a circle, which throw lightning into its
 * middle until a hole opens there. Nothing holds them together. Look approved by the owner on
 * 25 December 2026. Where they hang is said in `@sidereal/content/jump-gates`.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Material } from "@babylonjs/core/Materials/material";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { GateLook, GatePod } from "@sidereal/content/jump-gates";
import { setMeshRole } from "../mesh-roles";
import {
  createStationGeometry,
  type Point3,
  type StationGlow,
  type StationSink,
  type StationSlot,
} from "../station/geometry";
import {
  STATION_OUTSIDE_ROW,
  type createStationMaterials,
} from "../station/materials";
import type { StationKit } from "../station-kit/kit-file";
import { add, cross, dot, framed, QUAD, type Frame } from "./frame";

const RAD = Math.PI / 180,
  /** The middle of the circle over the plane the ships fly in, metres. */
  HEART: Point3 = [0, 0, 2],
  HOLE = 21,
  /** Turned round their barrel while the gate charges. */
  HORNS = 3;

const spin = (v: Point3, about: Point3, deg: number): Point3 => {
  const c = Math.cos(deg * RAD),
    s = Math.sin(deg * RAD);
  return add(
    add([v[0] * c, v[1] * c, v[2] * c], cross(about, v), s),
    about,
    dot(about, v) * (1 - c),
  );
};
/** The upright circle leans back round its middle: what is above it goes behind the gate, and what is below
 * it comes to the front. */
const leaning = (deg = 0) => {
  const c = Math.cos(deg * RAD),
    s = Math.sin(deg * RAD),
    turn = ([x, y, z]: Point3): Point3 => [x, y * c + z * s, z * c - y * s];
  return { turn, place: (p: Point3) => add(turn(add(p, HEART, -1)), HEART) };
};
/** In the upright circle: `y` leads away from the middle, `z` (its roof) towards the ship that comes in. */
function uprightFrame({ on, r, dy, roll, lean }: GatePod): Frame {
  const out: Point3 = [Math.cos(on * RAD), 0, Math.sin(on * RAD)],
    up = spin([0, -1, 0], out, roll),
    side = cross(out, up),
    y = spin(out, side, lean),
    z = spin(up, side, lean);
  return { o: [out[0] * r, dy, out[2] * r], x: cross(y, z), y, z };
}
function podFrame(pod: GatePod, leanDeg?: number): Frame {
  const { o, x, y, z } = uprightFrame(pod),
    { turn, place } = leaning(leanDeg);
  return { o: place(o), x: turn(x), y: turn(y), z: turn(z) };
}
const placeOf = (f: Frame, [x, y, z]: Point3) =>
  add(add(add(f.o, f.x, x), f.y, y), f.z, z);
/** The same generator, looking along the way the lightning goes. */
const along = (f: Frame, o: Point3): Frame => ({
  o: placeOf(f, o),
  x: f.x,
  y: f.z,
  z: [-f.y[0], -f.y[1], -f.y[2]],
});
const BOILER: Point3 = [0, 8, 2],
  tipOf = (pod: GatePod) => placeOf(uprightFrame(pod), [0, -12.4, 2]);

const LAYERS = ["solid", "glow", "signal"] as const,
  LONG = ["hull.pipes.4", "hull.radiator.4", "hull.patch.4"],
  SHORT = ["hull.vent.2", "hull.patch.4", "hull.pipes.4"];
/** A house of plates, 4 m wide, with kit walls all round. `kit`: undefined for the far version. */
function house(sink: StationSink, d: number, kit?: StationKit) {
  const x = 2,
    y = d / 2;
  sink.box("dark", [-x, -y, -0.4], [x, y, 4.6]);
  sink.box("primary", [-x - 0.35, -y - 0.35, 4.45], [x + 0.35, y + 0.35, 4.85]);
  sink.box("secondary", [-x - 0.4, -y - 0.4, -0.9], [x + 0.4, y + 0.4, -0.4]);
  for (const [cx, cy] of [
    [-x, -y],
    [x, -y],
    [x, y],
    [-x, y],
  ] as const)
    sink.box("trim", [cx - 0.55, cy - 0.55, -0.7], [cx + 0.55, cy + 0.55, 5]);
  if (!kit) {
    // Its walls in the paint they mostly show.
    sink.box("primary", [-x - 0.12, -y - 0.12, 0.3], [x + 0.12, y + 0.12, 3.9]);
    return;
  }
  const walls = d > 8 ? LONG : SHORT;
  let k = 0;
  for (const [ox, oy, turn, length] of [
    [-x, -y, 0, 4],
    [x, -y, Math.PI / 2, d],
    [x, y, Math.PI, 4],
    [-x, y, -Math.PI / 2, d],
  ] as const)
    for (let at = 0; at < length; at += 4) {
      const id = walls[k++ % walls.length]!,
        side = sink.at(ox, oy, 0, turn);
      for (const layer of LAYERS)
        kit.stamp(side, id, at, 0, 0, 0, { lod: 0, layer });
    }
  const top = sink.at(0, 0, 4.85);
  kit.stamp(top, "roof.radiator.4x4", -2, d > 8 ? 1.6 : -2, 0, 0, { lod: 0 });
  if (d > 8) kit.stamp(top, "roof.machine.4x4", -2, -4, 0, 0, { lod: 0 });
}
/** The three horns that throw the lightning, round the barrel, which leads along `z`. */
function horns(sink: StationSink) {
  for (let k = 0; k < HORNS; k++) {
    const a = Math.PI / 2 + (k * 2 * Math.PI) / HORNS,
      c = Math.cos(a) * 3.9,
      s = Math.sin(a) * 3.9;
    sink.box("trim", [c - 0.45, s - 0.45, 12], [c + 0.45, s + 0.45, 18.4]);
    sink.box("metal", [c - 0.25, s - 0.25, 18.4], [c + 0.25, s + 0.25, 20.4]);
  }
}
/** One generator, without its horns. `kit`: undefined for the far version. */
export function podBody(
  sink: StationSink,
  pod: GatePod,
  i: number,
  leanDeg?: number,
  kit?: StationKit,
) {
  const frame = podFrame(pod, leanDeg),
    f = framed(sink, frame),
    axis = framed(sink, along(frame, BOILER)),
    sides = kit ? 14 : 8,
    drum = (
      on: StationSink,
      slot: StationSlot,
      z: number,
      r: number,
      h: number,
      topRadius = r,
    ) => on.drum(slot, [0, 0, z], r, h, { sides, topRadius });
  drum(axis, "primary", 0, 4.2, 13);
  drum(axis, "dark", 13, 3.4, 1.6);
  drum(axis, "accent", 1.4, 4.6, 1.3);
  drum(axis, "trim", 6.2, 4.7, 0.7);
  drum(axis, "accent", 10.6, 4.6, 1.3);
  drum(axis, "emit_a", 8.2, 4.32, 0.5);
  // The barrel with its hoops.
  drum(axis, "metal", 14.6, 1.6, 4, 0.9);
  drum(axis, "trim", 15, 2.7, 0.6);
  drum(axis, "accent", 16.5, 2.35, 0.6);
  drum(axis, "trim", 18, 2, 0.6);
  drum(axis, "emit_a", 18.6, 1, 0.5, 0.5);
  axis.lamp?.([0, 3, 19], 14, "emit_a");
  // Two wings, never the same twice: patched machinery from old stations.
  for (const side of [-1, 1]) {
    const own = (i + (side > 0 ? 1 : 0)) % 3,
      beam = (y: number) =>
        f.box(
          "metal",
          [Math.min(side * 3, side * 7), y, 1],
          [Math.max(side * 3, side * 7), y + 1, 2.4],
        );
    beam(-2.6);
    beam(3.2);
    if (own) {
      house(f.at(side * 8.2, own - 1, -0.6), own === 1 ? 12 : 8, kit);
      continue;
    }
    for (const z of [0, 3.4]) {
      const tank = framed(sink, along(frame, [side * 8.4, 6.6, z]));
      drum(tank, "primary", 0, 1.75, 9.4);
      drum(tank, "accent", 3, 1.9, 0.9);
      drum(tank, "trim", 9.4, 1.3, 0.8, 0.7);
    }
  }
  f.box("secondary", [-1.6, -3.4, 5.4], [1.6, 5.4, 6.6]);
  kit?.stamp(f.at(0, 2, 6.6), "roof.dish.2", -1, -1, 0, 0, { lod: 0 });
  // Old ship engines keep it in its place.
  for (const x of [-2.1, 2.1]) {
    const engine = framed(sink, {
      o: placeOf(frame, [x, 8, 2]),
      x: frame.x,
      y: [-frame.z[0], -frame.z[1], -frame.z[2]],
      z: frame.y,
    });
    drum(engine, "metal", 0, 1.5, 1.6);
    drum(engine, "trim", 1.6, 1.5, 1.5, 2);
    drum(engine, "emit_a", 3.12, 1.55, 0.05);
  }
}

/** Finished shapes of a wild gate, hidden: every gate of this look copies them (#1694). */
export type KeptShapes = Map<
  string,
  { mesh: Mesh; glows: readonly StationGlow[] }
>;
function kept(
  shapes: KeptShapes,
  name: string,
  make: () => { mesh: Mesh; glows: readonly StationGlow[] },
) {
  let shape = shapes.get(name);
  if (!shape) {
    shapes.set(name, (shape = make()));
    shape.mesh.setEnabled(false);
  }
  return shape;
}
/** The same triangles again. With a role, its paints can rest: they stay as they are (`static-material-freeze.ts`). */
export function copyOf(mesh: Mesh, root: TransformNode, material: Material) {
  const copy = setMeshRole(mesh.clone(mesh.name, root), "hull");
  copy.material = material;
  copy.isPickable = false;
  copy.setEnabled(true);
  return copy;
}
type LampColor = ReturnType<typeof createStationMaterials>["lampColor"];

function finish(
  scene: Scene,
  name: string,
  geometry: ReturnType<typeof createStationGeometry>,
  lampColor: LampColor,
) {
  // Their lamps light the plates round them.
  if (geometry.lamps.length)
    geometry.light(
      geometry.lamps.map(({ at, watts, slot, row }) => ({
        at,
        watts,
        color: lampColor(slot, row),
      })),
      1,
    );
  return { mesh: geometry.build(name, scene)!, glows: geometry.glows };
}
/** Makes the shapes of a wild gate, a little with each step, so that no picture waits for all of them. */
export function* makeWildShapes(
  scene: Scene,
  shapes: KeptShapes,
  look: Pick<GateLook, "pods" | "leanDeg">,
  kit: StationKit,
  lampColor: LampColor,
): Generator<void, void> {
  const { pods = [], leanDeg } = look;
  for (const [name, pieces] of [
    ["jump-gate-pods", kit],
    ["jump-gate-pods-far", undefined],
  ] as const) {
    const geometry = createStationGeometry(STATION_OUTSIDE_ROW);
    for (const [i, pod] of pods.entries()) {
      podBody(geometry, pod, i, leanDeg, pieces);
      if (pieces) yield;
    }
    kept(shapes, name, () => finish(scene, name, geometry, lampColor));
    yield;
  }
  stormShape(scene, shapes, look);
  yield;
}

/** The generators of a gate, near and far, and their horns, once `makeWildShapes` is done. */
export function createPods(
  scene: Scene,
  root: TransformNode,
  { pods = [], leanDeg }: Pick<GateLook, "pods" | "leanDeg">,
  { solid, lampColor }: ReturnType<typeof createStationMaterials>,
  shapes: KeptShapes,
) {
  const { mesh, glows } = shapes.get("jump-gate-pods")!,
    near = copyOf(mesh, root, solid),
    far = copyOf(shapes.get("jump-gate-pods-far")!.mesh, root, solid),
    // Small, and never shared: where they are in their turn belongs to the triangles.
    barrel = createStationGeometry(STATION_OUTSIDE_ROW);
  horns(barrel);
  const turning = finish(scene, "jump-gate-horns", barrel, lampColor).mesh,
    frames = pods.map((pod) => along(podFrame(pod, leanDeg), BOILER)),
    matrices = new Float32Array(16 * pods.length);
  setMeshRole(turning, "equipment").parent = root;
  turning.material = solid;
  turning.isPickable = false;
  far.setEnabled(false);
  let angle = 0,
    last: number | undefined;
  function place() {
    frames.forEach(({ o, x, y, z }, i) => {
      // Every second one turns the other way. Station metres become (x, z, -y) in the scene.
      const a = i % 2 ? -angle : angle,
        c = Math.cos(a),
        s = Math.sin(a),
        across = add(add([0, 0, 0], x, c), y, s),
        up = add(add([0, 0, 0], y, c), x, -s);
      matrices.set(
        [
          ...[across[0], across[2], -across[1], 0],
          ...[z[0], z[2], -z[1], 0],
          ...[-up[0], -up[2], up[1], 0],
          ...[o[0], o[2], -o[1], 1],
        ],
        16 * i,
      );
    });
  }
  place();
  turning.thinInstanceSetBuffer("matrix", matrices, 16, false);
  return {
    glows,
    /** True when another version is shown now. */
    showFar(wanted: boolean) {
      if (far.isEnabled(false) === wanted) return false;
      far.setEnabled(wanted);
      near.setEnabled(!wanted);
      return true;
    },
    isFar: () => far.isEnabled(false),
    turn(power: number, seconds: number) {
      const passed =
        last === undefined ? 0 : Math.min(0.1, Math.max(0, seconds - last));
      last = seconds;
      if (power <= 0.01 || !passed) return;
      angle += passed * power * 5;
      place();
      turning.thinInstanceBufferUpdated("matrix");
    },
  };
}

const VERTEX = `precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
attribute vec4 part;
uniform mat4 worldViewProjection;
uniform vec3 eye;
uniform vec3 across;
uniform vec3 upward;
varying vec2 at;
varying vec4 what;
void main(){
  vec3 p=position;
  // Lightning turns its broad side to the camera, and so do the round lights.
  if(part.x>1.5){
    vec3 side=cross(normal,eye-position);
    p+=side/max(length(side),0.0001)*uv.x*part.y;
  }else if(part.x>0.0){
    p+=(across*uv.x+upward*uv.y)*part.y;
  }
  at=uv;
  what=part;
  gl_Position=worldViewProjection*vec4(p,1.0);
}`;
/** Pictures of each stroke that follow each other. */
const FLASHES = 4;
/** `what.x`: 0 the hole, 1 the light in the middle, 2 lightning while it charges, 3 lightning round the hole.
 * `what.z`: which picture of the stroke, or 1 for the light of the open gate. `what.w`: a number of its own. */
const FRAGMENT = `precision highp float;
varying vec2 at;
varying vec4 what;
uniform vec3 tint;
uniform float power;
uniform float time;
uniform float wind;
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);
}
float cloud(vec2 p){return noise(p)*0.55+noise(p*2.1+3.0)*0.3+noise(p*4.3+7.0)*0.15;}
float bump(float d,float w){return exp(-d*d/(w*w));}
void main(){
  vec3 white=vec3(1.0),light=vec3(0.0);
  float open=smoothstep(0.48,0.8,power);
  float r=length(at),a=r>0.001?atan(at.y,at.x):0.0;
  if(what.x<0.5){
    // Space is drawn in: arms wind up towards a dark middle with a bright edge. The hole grows.
    r/=max(0.02,smoothstep(0.46,1.0,power));
    vec2 v=vec2(cos(a),sin(a))*r;
    float turn=a*3.0+9.0*log(r+0.06)+wind;
    float arms=pow(0.5+0.5*sin(turn+3.0*cloud(v*3.0)),3.0);
    float fine=pow(0.5+0.5*sin(turn*4.0+6.0*cloud(v*6.0+2.0)),7.0);
    float fall=1.0-smoothstep(0.75,1.0,r),eye=smoothstep(0.1,0.17,r);
    light=tint*(arms*0.75+0.14)*fall*eye+mix(tint,white,0.65)*(fine*0.55*fall*eye*(1.2-r)+bump(r-0.17,0.05)*1.6);
    light+=mix(tint,white,0.5)*bump(r-0.965,0.02)*0.9;
    light*=0.95*open;
  }else if(what.x<1.5){
    float glow=exp(-r*r*26.0)*2.4+exp(-r*4.2)*0.9;
    float ray=pow(noise(vec2(a*5.0,1.0+time*0.7)),2.0)*exp(-r*3.4)*1.2;
    float shell=bump(r-0.36,0.012)*0.7+bump(r-0.55,0.01)*0.4;
    light=(tint*(glow*0.8+ray+shell)+white*exp(-r*r*90.0)*2.0)*(1.0-smoothstep(0.8,1.0,r));
    light*=what.z>0.5?0.35*open:0.85*smoothstep(0.08,0.4,power)*(1.0-open);
  }else{
    float d=abs(at.x);
    light=(tint*(exp(-d*d*9.0)*0.8+exp(-d*3.0)*0.25)*(1.0-d)+white*exp(-d*d*120.0)*1.1);
    // One picture of the stroke fades into the next; together they are always as bright.
    float now=mod(time*(4.0+3.0*what.w)+floor(what.w*${FLASHES}.0),${FLASHES}.0),off=abs(now-what.z);
    light*=smoothstep(0.2,0.8,1.0-min(off,${FLASHES}.0-off));
    // While it charges, one generator after the other begins.
    light*=what.x>2.5?1.15*open:0.8*smoothstep(0.1,0.16,power-0.14*floor(what.w*3.0))*(1.0-open);
  }
  gl_FragColor=vec4(light,1.0);
}`;

const random = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
interface Stroke {
  from: Point3;
  to: Point3;
  wide: number;
  wild: number;
  forks: number;
  open: boolean;
}
/** From generator to generator, to the edge of the hole and, while it charges, into the middle. */
function strokesOf(pods: readonly GatePod[]): Stroke[] {
  const tips = pods.map(tipOf),
    edge = (from: Point3, r: number): Point3 => {
      const up = from[2] - HEART[2],
        d = Math.hypot(from[0], up);
      return [(from[0] / d) * r, 0, HEART[2] + (up / d) * r];
    },
    order = pods
      .map((_, i) => i)
      .sort(
        (a, b) => ((pods[a]!.on + 360) % 360) - ((pods[b]!.on + 360) % 360),
      );
  return [
    ...tips.flatMap((from, i): Stroke[] => [
      ...(i % 2
        ? []
        : [{ from, to: HEART, wide: 0.8, wild: 2.6, forks: 1, open: false }]),
      { from, to: edge(from, 9), wide: 1.4, wild: 1.8, forks: 3, open: true },
      { from, to: edge(from, 14), wide: 0.7, wild: 3, forks: 1, open: true },
    ]),
    // Not across a wide gap, where nothing would hold it.
    ...order.flatMap((a, k): Stroke[] => {
      const b = order[(k + 1) % order.length]!,
        gap = (pods[b]!.on - pods[a]!.on + 720) % 360;
      return gap > 95
        ? []
        : [
            {
              ...{ from: tips[a]!, to: tips[b]!, wide: 0.9, wild: 2.4 },
              ...{ forks: 1, open: true },
            },
          ];
    }),
  ];
}

const stormShape = (
  scene: Scene,
  shapes: KeptShapes,
  look: Pick<GateLook, "pods" | "leanDeg">,
) =>
  kept(shapes, "jump-gate-storm", () => ({
    mesh: stormMesh(scene, look),
    glows: [],
  }));
/** The hole, its light and the lightning, in one mesh and one draw. */
function stormMesh(
  scene: Scene,
  { pods = [], leanDeg }: Pick<GateLook, "pods" | "leanDeg">,
) {
  const positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    parts: number[] = [],
    indices: number[] = [],
    next = random(7),
    { turn, place } = leaning(leanDeg);
  // Everything here is drawn in the upright circle.
  const corner = (
    at: Point3,
    normal: Point3,
    uv: readonly [number, number],
    part: readonly [number, number, number, number],
  ) => {
    const [x, y, z] = place(at),
      [nx, ny, nz] = turn(normal);
    positions.push(x, z, -y);
    normals.push(nx, nz, -ny);
    uvs.push(...uv);
    parts.push(...part);
  };
  const face = () =>
    indices.push(...QUAD.map((k) => positions.length / 3 - 4 + k));
  const SQUARE = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  for (const [u, v] of SQUARE)
    corner(
      [u * HOLE, 0, HEART[2] + v * HOLE],
      [0, -1, 0],
      [u, v],
      [0, 0, 0, 0],
    );
  face();
  for (const [size, open] of [
    [13, 0],
    [27, 1],
  ] as const) {
    for (const uv of SQUARE) corner(HEART, [0, 0, 1], uv, [1, size, open, 0]);
    face();
  }
  function stroke(
    from: Point3,
    to: Point3,
    { wide, wild, forks, open }: Omit<Stroke, "from" | "to">,
    flash: number,
    own: number,
    steps = 6,
  ) {
    // Halved again and again, and every new point pushed aside: large bends, small teeth.
    let path = [from, to];
    for (let k = 0, push = wild * 1.5; k < steps; k++, push *= 0.56) {
      const finer = [path[0]!];
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1]!,
          b = path[i]!,
          aside = (share: number) => (next() - 0.5) * share * push;
        finer.push(
          [
            (a[0] + b[0]) / 2 + aside(2),
            (a[1] + b[1]) / 2 + aside(2),
            (a[2] + b[2]) / 2 + aside(1.6),
          ],
          b,
        );
      }
      path = finer;
    }
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!,
        b = path[i]!,
        way = add(b, a, -1),
        part = [open ? 3 : 2, wide, flash, own] as const;
      corner(a, way, [-1, 0], part);
      corner(a, way, [1, 0], part);
      corner(b, way, [1, 1], part);
      corner(b, way, [-1, 1], part);
      face();
    }
    for (let k = 0; k < forks; k++) {
      const at = path[Math.floor((0.15 + next() * 0.6) * path.length)]!,
        far = (m: number) => (next() - 0.5) * m;
      stroke(
        at,
        add(at, [far(20), far(20), far(12)]),
        { wide: wide * 0.5, wild: wild * 0.6, forks: 0, open },
        flash,
        own,
        steps - 1,
      );
    }
  }
  let charging = 0;
  for (const one of strokesOf(pods)) {
    // Which third it is in says when it begins.
    const own = one.open ? next() : (charging++ + next() * 0.9) / 3;
    for (let flash = 0; flash < FLASHES; flash++)
      stroke(one.from, one.to, one, flash, own);
  }
  const mesh = new Mesh("jump-gate-light", scene),
    data = new VertexData();
  Object.assign(data, { positions, normals, uvs, indices });
  data.applyToMesh(mesh);
  mesh.setVerticesData("part", parts, false, 4);
  return mesh;
}
export function createStorm(
  scene: Scene,
  root: TransformNode,
  look: Pick<GateLook, "pods" | "leanDeg">,
  colour: (power: number) => Color3,
  shapes: KeptShapes,
) {
  const material = new ShaderMaterial(
    "jump-gate-storm",
    scene,
    useNativeShaders(scene)
      ? nativeSource
      : { vertexSource: VERTEX, fragmentSource: FRAGMENT },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "normal", "uv", "part"],
      uniforms: [
        ...["worldViewProjection", "eye", "across", "upward"],
        ...["tint", "power", "time", "wind"],
      ],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_ADD;
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  const mesh = setMeshRole(
    copyOf(stormShape(scene, shapes, look).mesh, root, material),
    "effect",
  );
  const back = new Matrix(),
    vector = new Vector3();
  return {
    mesh,
    /** `out`: a ship comes out, so the arms unwind. */
    set(power: number, seconds: number, out = false) {
      mesh.setEnabled(power > 0.01);
      if (power <= 0.01) return;
      const camera = scene.activeCamera;
      if (camera) {
        mesh.computeWorldMatrix(true).invertToRef(back);
        material.setVector3(
          "eye",
          Vector3.TransformCoordinates(camera.globalPosition, back),
        );
        const view = camera.getWorldMatrix();
        for (const [name, axis] of [
          ["across", Vector3.RightReadOnly],
          ["upward", Vector3.UpReadOnly],
        ] as const)
          material.setVector3(
            name,
            Vector3.TransformNormal(
              Vector3.TransformNormal(axis, view),
              back,
            ).normalize(),
          );
      }
      const { r, g, b } = colour(power),
        // Kept small: the noise is not made for large numbers.
        time = seconds % 600;
      material.setVector3("tint", vector.set(r, g, b));
      material.setFloat("power", power);
      material.setFloat("time", time);
      material.setFloat("wind", (out ? -2.2 : 2.2) * time);
    },
    dispose() {
      material.dispose();
      mesh.dispose();
    },
  };
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute uv: vec2f;
attribute part: vec4f;
uniform worldViewProjection: mat4x4f;
uniform eye: vec3f;
uniform across: vec3f;
uniform upward: vec3f;
varying at: vec2f;
varying what: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  var p: vec3f = vertexInputs.position;
  if (vertexInputs.part.x > 1.5) {
    let side = cross(vertexInputs.normal, uniforms.eye - vertexInputs.position);
    p += side / max(length(side), 0.0001) * vertexInputs.uv.x * vertexInputs.part.y;
  } else if (vertexInputs.part.x > 0.0) {
    p += (uniforms.across * vertexInputs.uv.x + uniforms.upward * vertexInputs.uv.y) * vertexInputs.part.y;
  }
  vertexOutputs.at = vertexInputs.uv;
  vertexOutputs.what = vertexInputs.part;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(p, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying at: vec2f;
varying what: vec4f;
uniform tint: vec3f;
uniform power: f32;
uniform time: f32;
uniform wind: f32;
fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(41.3, 289.1))) * 43758.5);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), f.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), f.x), f.y);
}
fn cloud(p: vec2f) -> f32 {
  return noise(p) * 0.55 + noise(p * 2.1 + 3.0) * 0.3 + noise(p * 4.3 + 7.0) * 0.15;
}
fn bump(d: f32, w: f32) -> f32 {
  return exp(-d * d / (w * w));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let white = vec3f(1.0);
  var light: vec3f = vec3f(0.0);
  let open = smoothstep(0.48, 0.8, uniforms.power);
  var r: f32 = length(fragmentInputs.at);
  let a = select(0.0, atan2(fragmentInputs.at.y, fragmentInputs.at.x), r > 0.001);
  if (fragmentInputs.what.x < 0.5) {
    r /= max(0.02, smoothstep(0.46, 1.0, uniforms.power));
    let v = vec2f(cos(a), sin(a)) * r;
    let turn = a * 3.0 + 9.0 * log(r + 0.06) + uniforms.wind;
    let arms = pow(0.5 + 0.5 * sin(turn + 3.0 * cloud(v * 3.0)), 3.0);
    let fine = pow(0.5 + 0.5 * sin(turn * 4.0 + 6.0 * cloud(v * 6.0 + 2.0)), 7.0);
    let fall = 1.0 - smoothstep(0.75, 1.0, r);
    let eye = smoothstep(0.1, 0.17, r);
    light = uniforms.tint * (arms * 0.75 + 0.14) * fall * eye + mix(uniforms.tint, white, 0.65) * (fine * 0.55 * fall * eye * (1.2 - r) + bump(r - 0.17, 0.05) * 1.6);
    light += mix(uniforms.tint, white, 0.5) * bump(r - 0.965, 0.02) * 0.9;
    light *= 0.95 * open;
  } else if (fragmentInputs.what.x < 1.5) {
    let glow = exp(-r * r * 26.0) * 2.4 + exp(-r * 4.2) * 0.9;
    let ray = pow(noise(vec2f(a * 5.0, 1.0 + uniforms.time * 0.7)), 2.0) * exp(-r * 3.4) * 1.2;
    let shell = bump(r - 0.36, 0.012) * 0.7 + bump(r - 0.55, 0.01) * 0.4;
    light = (uniforms.tint * (glow * 0.8 + ray + shell) + white * exp(-r * r * 90.0) * 2.0) * (1.0 - smoothstep(0.8, 1.0, r));
    light *= select(0.85 * smoothstep(0.08, 0.4, uniforms.power) * (1.0 - open), 0.35 * open, fragmentInputs.what.z > 0.5);
  } else {
    let d = abs(fragmentInputs.at.x);
    light = (uniforms.tint * (exp(-d * d * 9.0) * 0.8 + exp(-d * 3.0) * 0.25) * (1.0 - d) + white * exp(-d * d * 120.0) * 1.1);
    let now = ((uniforms.time * (4.0 + 3.0 * fragmentInputs.what.w) + floor(fragmentInputs.what.w * ${FLASHES}.0)) - (${FLASHES}.0) * floor((uniforms.time * (4.0 + 3.0 * fragmentInputs.what.w) + floor(fragmentInputs.what.w * ${FLASHES}.0)) / (${FLASHES}.0)));
    let off = abs(now - fragmentInputs.what.z);
    light *= smoothstep(0.2, 0.8, 1.0 - min(off, ${FLASHES}.0 - off));
    light *= select(0.8 * smoothstep(0.1, 0.16, uniforms.power - 0.14 * floor(fragmentInputs.what.w * 3.0)) * (1.0 - open), 1.15 * open, fragmentInputs.what.x > 2.5);
  }
  fragmentOutputs.color = vec4f(light, 1.0);
}`,
};
