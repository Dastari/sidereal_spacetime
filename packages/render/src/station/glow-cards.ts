/**
 * Soft light round the lamps of a station: one flat card for each lamp, all of
 * them in one additive draw. No glow pass and no second drawing of the station.
 * Walls hide the cards by depth like any other mesh.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { Buffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import {
  type Matrix,
  Vector3,
  Vector4,
} from "@babylonjs/core/Maths/math.vector";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  bindShipOpening,
  hidesShip,
  SHIP_OPENING_GLSL,
  SHIP_OPENING_WGSL,
  SHIP_OPENING_UNIFORMS,
} from "../see-player";
import { setMeshRole } from "../mesh-roles";
import type { Point3, StationGlow, StationSlot } from "./geometry";

const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec3 lamp;
attribute vec3 color;
attribute float line;
uniform vec4 alarm;
uniform mat4 worldView;
uniform mat4 projection;
varying vec3 place;
varying vec2 vAt;
varying vec3 vLamp;
varying vec3 vTint;
void main(){
  vec4 view=worldView*vec4(position,1.0);
  float lift=0.08;
  // Round lamps turn to the camera, strips lie on their plate.
  if(lamp.z<0.0){
    view.xy+=uv;
    lift=0.25;
  }
  // Nearer to the eye on the same line of sight, so relief does not cut it.
  view.xyz*=max(0.0,1.0-lift/length(view.xyz));
  gl_Position=projection*view;
  place=position;
  vAt=uv;
  vLamp=vec3(lamp.xy,abs(lamp.z));
  // 1: a light line of a room without alarm; 2: with it; 3: what it throws round itself then.
  vec3 red=alarm.rgb*max(color.r,max(color.g,color.b));
  vTint=line>2.5?red*alarm.a:line>1.5?mix(color,red,alarm.a):color;
}`;
const fragmentSource = `
precision highp float;
uniform float power;
${SHIP_OPENING_GLSL}
varying vec3 place;
varying vec2 vAt;
varying vec3 vLamp;
varying vec3 vTint;
void main(){
  float away=length(max(abs(vAt)-vLamp.xy,vec2(0.0)))/vLamp.z;
  float soft=max(0.0,1.0-away);
  float light=0.4*soft*soft*soft+0.14*soft*soft;
  // The lamp itself turns whiter.
  float core=0.2*smoothstep(0.8,1.0,soft)*max(vTint.r,max(vTint.g,vTint.b));
  gl_FragColor=vec4((vTint*light+vec3(core))*power*(1.0-openedForShip(place)),0.0);
}`;

const STRIDE = 12;
/** Metres the light reaches round a strip, and more for a thick one. */
const STRIP_REACH_M = 0.42,
  ROUND_REACH_M = 0.45,
  /** Strips thinner than this, metres, shine less: lines in a floor. */
  FULL_WIDTH_M = 0.06,
  /** The faction's own light lines are thin but shine as much as a lamp. */
  LINE_WIDTH_M = 0.035,
  /** Strips closer than this shine as one, without bright spots between. */
  JOIN_M = 0.4;

const length = (v: Point3) => Math.hypot(v[0], v[1], v[2]);
const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Strips that go on in the next piece become one card. */
export function joinStationGlows(
  glows: readonly StationGlow[],
): readonly StationGlow[] {
  const out: StationGlow[] = [],
    lines = new Map<
      string,
      {
        first: StationGlow;
        along: Point3;
        v: Point3;
        parts: [number, number][];
      }
    >();
  for (const glow of glows) {
    const long = length(glow.u);
    if (glow.round || long < length(glow.v)) {
      out.push(glow);
      continue;
    }
    let along = glow.u.map((n) => n / long) as Point3,
      v = glow.v;
    if ((along.find((n) => Math.abs(n) > 1e-3) ?? 1) < 0) {
      along = along.map((n) => -n) as Point3;
      v = v.map((n) => -n) as Point3;
    }
    const middle = dot(glow.at, along),
      key = [
        glow.slot,
        glow.row,
        ...along.map((n) => Math.round(n * 200)),
        ...glow.at.map((n, k) => Math.round((n - along[k]! * middle) * 25)),
        ...v.map((n) => Math.round(n * 100)),
      ].join(),
      line = lines.get(key);
    const part: [number, number] = [middle - long, middle + long];
    if (line) line.parts.push(part);
    else lines.set(key, { first: glow, along, v, parts: [part] });
  }
  for (const { first, along, v, parts } of lines.values()) {
    parts.sort((a, b) => a[0] - b[0]);
    const add = ([from, to]: [number, number]) => {
      const middle = dot(first.at, along),
        by = (from + to) / 2 - middle;
      out.push({
        ...first,
        at: first.at.map((n, k) => n + along[k]! * by) as Point3,
        u: along.map((n) => (n * (to - from)) / 2) as Point3,
        v,
      });
    };
    let now = parts[0]!;
    for (const part of parts.slice(1))
      if (part[0] - now[1] < JOIN_M) now = [now[0], Math.max(now[1], part[1])];
      else {
        add(now);
        now = part;
      }
    add(now);
  }
  return out;
}

/** The same lamps after a move, such as from the frame of a wing to the station's. */
export const movedStationGlows = (
  glows: readonly StationGlow[],
  move: Matrix,
): StationGlow[] => {
  const point = (v: Point3) =>
      Vector3.TransformCoordinates(Vector3.FromArray(v), move).asArray(),
    along = (v: Point3) =>
      Vector3.TransformNormal(Vector3.FromArray(v), move).asArray();
  return glows.map((glow) => ({
    ...glow,
    at: point(glow.at) as Point3,
    u: along(glow.u) as Point3,
    v: along(glow.v) as Point3,
  }));
};

/** Four corners for each card, ready for the one mesh that draws them. */
export function stationGlowCards(
  glows: readonly StationGlow[],
  colorOf: (slot: StationSlot, row: number) => readonly number[],
  /** Metres that the lamps stand above the mesh. */
  up = 0,
): Float32Array {
  const joined = joinStationGlows(glows),
    out = new Float32Array(joined.length * 4 * STRIDE);
  joined.forEach(({ at, u, v, round, slot, row }, card) => {
    const [hu, hv] = [length(u), length(v)],
      power = round
        ? 1
        : Math.min(
            1,
            (Math.min(hu, hv) * 2) /
              (slot === "emit_a" ? LINE_WIDTH_M : FULL_WIDTH_M),
          ) ** 0.8,
      reach = round
        ? ROUND_REACH_M + 1.4 * Math.max(hu, hv)
        : STRIP_REACH_M * power + 1.4 * Math.min(hu, hv, 0.2),
      // A round lamp is a dot that shines `reach` metres past its rim.
      half = round ? [hu * 0.5, hv * 0.5] : [hu, hv],
      [x, y] = [half[0]! + reach, half[1]! + reach],
      color = colorOf(slot, row).map((part) => part * power);
    [
      [-x, -y],
      [x, -y],
      [x, y],
      [-x, y],
    ].forEach(([a, b], corner) => {
      const place = at.map((n, k) =>
        round ? n : n + (u[k]! / hu) * a! + (v[k]! / hv) * b!,
      );
      out.set(
        [
          place[0]!,
          place[1]! + up,
          place[2]!,
          a!,
          b!,
          half[0]!,
          half[1]!,
          round ? -reach : reach,
          ...color,
          slot === "emit_a" || slot === "emit_b" ? 1 : 0,
        ],
        (card * 4 + corner) * STRIDE,
      );
    });
  });
  return out;
}

/** How far the red of an alarm reaches round a light line, metres, and how strong it is there
 * against the line itself. */
const ALARM_REACH_M = 1.7,
  ALARM_POOL = 0.5;
const marked = new WeakMap<Float32Array, Float32Array>();
/** The same cards in a room with an alarm, and a wide soft one under each light line. */
export function alarmGlowCards(cards: Float32Array): Float32Array {
  let out = marked.get(cards);
  if (out) return out;
  const size = 4 * STRIDE,
    pools: number[] = [];
  out = cards.slice();
  for (let at = 0; at < cards.length; at += size) {
    if (!cards[at + STRIDE - 1]) continue;
    for (let c = 1; c <= 4; c++) out[at + c * STRIDE - 1] = 2;
    const reach = cards[at + 7]!;
    if (reach < 0) continue;
    const corner = (c: number) => at + c * STRIDE,
      [x, y] = [-cards[at + 3]!, -cards[at + 4]!],
      wide = [
        (x - reach + ALARM_REACH_M) / x,
        (y - reach + ALARM_REACH_M) / y,
      ] as const;
    for (let c = 0; c < 4; c++) {
      const from = corner(c),
        [a, b] = [cards[from + 3]! / x, cards[from + 4]! / y];
      for (let k = 0; k < 3; k++) {
        const [p0, p1, p3] = [0, 1, 3].map((n) => cards[corner(n) + k]!) as [
          number,
          number,
          number,
        ];
        pools.push(
          (p1 + p3) / 2 +
            ((p1 - p0) / 2) * a * wide[0] +
            ((p3 - p0) / 2) * b * wide[1],
        );
      }
      pools.push(a * x * wide[0], b * y * wide[1]);
      pools.push(cards[from + 5]!, cards[from + 6]!, ALARM_REACH_M);
      for (let k = 8; k < 11; k++) pools.push(cards[from + k]! * ALARM_POOL);
      pools.push(3);
    }
  }
  const all = new Float32Array(out.length + pools.length);
  all.set(out);
  all.set(pools, out.length);
  marked.set(cards, all);
  return all;
}

export function createStationGlow(
  scene: Scene,
  parent: TransformNode,
  /** The player's choice for glow. */
  enabled: () => boolean = () => true,
) {
  let mesh: Mesh | undefined,
    material: ShaderMaterial | undefined,
    buffer: Buffer | undefined,
    cards = 0,
    on = true,
    power = 1;
  const alarm = new Vector4(0, 0, 0, 0);
  const clear = () => {
    mesh?.dispose();
    buffer?.dispose();
    mesh = buffer = undefined;
    cards = 0;
  };
  const show = () => mesh?.setEnabled(on);
  return {
    /** The lamps in view. Call it when a room or a wall comes or goes. */
    set(parts: readonly Float32Array[]) {
      clear();
      const size = parts.reduce((n, part) => n + part.length, 0);
      if (!size) return;
      const vertices = new Float32Array(size);
      let at = 0;
      for (const part of parts) {
        vertices.set(part, at);
        at += part.length;
      }
      cards = size / STRIDE / 4;
      const indices = new Uint32Array(cards * 6);
      for (let i = 0; i < cards; i++)
        // Seen from its front only: a lamp behind a wall does not peek over it.
        indices.set(
          [0, 2, 1, 0, 3, 2].map((n) => n + i * 4),
          i * 6,
        );
      if (!material) {
        material = new ShaderMaterial(
          "station-glow",
          scene,
          useNativeShaders(scene)
            ? nativeSource
            : { vertexSource, fragmentSource },
          {
            shaderLanguage: useNativeShaders(scene)
              ? ShaderLanguage.WGSL
              : ShaderLanguage.GLSL,
            attributes: ["position", "uv", "lamp", "color", "line"],
            uniforms: [
              "worldView",
              "projection",
              "alarm",
              "power",
              ...SHIP_OPENING_UNIFORMS,
            ],
            needAlphaBlending: true,
          },
        );
        // A strip on a roof must fade with that roof or it floats across
        // the ship. Lamps inside the room keep their light.
        if (hidesShip(parent)) bindShipOpening(material);
        else material.setVector4("shipAt", Vector4.Zero());
        material.setVector4("alarm", alarm);
        material.setFloat("power", power);
        material.disableDepthWrite = true;
        // Only adds light; the picture's own alpha stays.
        material.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
      }
      mesh = setMeshRole(new Mesh("station-glow", scene), "effect");
      buffer = new Buffer(scene.getEngine(), vertices, false, STRIDE);
      mesh.setVerticesBuffer(buffer.createVertexBuffer("position", 0, 3));
      mesh.setVerticesBuffer(buffer.createVertexBuffer("uv", 3, 2));
      mesh.setVerticesBuffer(buffer.createVertexBuffer("lamp", 5, 3));
      mesh.setVerticesBuffer(buffer.createVertexBuffer("color", 8, 3));
      mesh.setVerticesBuffer(buffer.createVertexBuffer("line", 11, 1));
      mesh.setIndices(indices);
      mesh.material = material;
      mesh.isPickable = false;
      mesh.parent = parent;
      show();
    },
    /** How the lines of rooms with an alarm shine now; colour linear. */
    alarm(color: readonly number[], share: number) {
      alarm.set(color[0]!, color[1]!, color[2]!, share);
      material?.setVector4("alarm", alarm);
    },
    /** What the lamps give now, 0 to 1. */
    power(share: number) {
      power = share;
      material?.setFloat("power", share);
    },
    /** Follows the player's choice. True when that changed the picture. */
    sync() {
      if (on === enabled()) return false;
      on = !on;
      show();
      return !!mesh;
    },
    get mesh() {
      return mesh;
    },
    get cards() {
      return cards;
    },
    dispose() {
      clear();
      material?.dispose();
    },
  };
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
attribute lamp: vec3f;
attribute color: vec3f;
attribute line: f32;
uniform alarm: vec4f;
uniform worldView: mat4x4f;
uniform projection: mat4x4f;
varying place: vec3f;
varying vAt: vec2f;
varying vLamp: vec3f;
varying vTint: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  var view: vec4f = uniforms.worldView * vec4f(vertexInputs.position, 1.0);
  var lift: f32 = 0.08;
  if (vertexInputs.lamp.z < 0.0) {
    view = vec4f(view.xy+(vertexInputs.uv), view.zw);
    lift = 0.25;
  }
  view = vec4f(view.xyz*(max(0.0, 1.0 - lift / length(view.xyz))), view.w);
  vertexOutputs.position = uniforms.projection * view;
  vertexOutputs.place = vertexInputs.position;
  vertexOutputs.vAt = vertexInputs.uv;
  vertexOutputs.vLamp = vec3f(vertexInputs.lamp.xy, abs(vertexInputs.lamp.z));
  let red = uniforms.alarm.rgb * max(vertexInputs.color.r, max(vertexInputs.color.g, vertexInputs.color.b));
  vertexOutputs.vTint = select(select(vertexInputs.color, mix(vertexInputs.color, red, uniforms.alarm.a), vertexInputs.line > 1.5), red * uniforms.alarm.a, vertexInputs.line > 2.5);
}`,
  fragmentSource: /* wgsl */ `
uniform power: f32;
${SHIP_OPENING_WGSL}
varying place: vec3f;
varying vAt: vec2f;
varying vLamp: vec3f;
varying vTint: vec3f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let away = length(max(abs(fragmentInputs.vAt) - fragmentInputs.vLamp.xy, vec2f(0.0))) / fragmentInputs.vLamp.z;
  let soft = max(0.0, 1.0 - away);
  let light = 0.4 * soft * soft * soft + 0.14 * soft * soft;
  let core = 0.2 * smoothstep(0.8, 1.0, soft) * max(fragmentInputs.vTint.r, max(fragmentInputs.vTint.g, fragmentInputs.vTint.b));
  fragmentOutputs.color = vec4f((fragmentInputs.vTint * light + vec3f(core)) * uniforms.power * (1.0 - openedForShip(fragmentInputs.place)), 0.0);
}`,
};
