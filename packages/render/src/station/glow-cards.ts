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
import type { Point3, StationGlow } from "./geometry";
import {
  GLOW_CARD_STRIDE as STRIDE,
  joinStationGlows,
  stationGlowCards,
} from "./glow-cards-core";

export { joinStationGlows, stationGlowCards };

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
      for (let i = 0; i < cards; i++) {
        // Seen from its front only: a lamp behind a wall does not peek over it.
        const base = i * 4,
          o = i * 6;
        indices[o] = base;
        indices[o + 1] = base + 2;
        indices[o + 2] = base + 1;
        indices[o + 3] = base;
        indices[o + 4] = base + 3;
        indices[o + 5] = base + 2;
      }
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
