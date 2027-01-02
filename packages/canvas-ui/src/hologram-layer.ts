import { Buffer, type VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Layer } from "@babylonjs/core/Layers/layer";
import { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import { Material } from "@babylonjs/core/Materials/material";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { useNativeShaders } from "@sidereal/render/native-shaders";
import {
  getWebGPUPipelinePrewarm,
  prewarmDrawPipeline,
} from "@sidereal/render/webgpu-pipeline-prewarm";
import {
  HOLOGRAM_LAYERS,
  LINE_FLOATS,
  PANEL_FLOATS,
  type HologramPicture,
} from "./hologram-model";

/* Everything here is light that adds up, so nothing has to be sorted and there is no depth. Only the
 * dark ground under it is opaque. */
const NAME = "interfaceHologram";
/** Shared by both languages. `deck`: two columns of heights, two of light. `look`: time, the room
 * under the pointer, the chosen room, how much of the furniture shows. `size`: pixels of the view, pixels
 * per unit, how much of the fine lines shows. `frame`: from the picture to its place in the view. */
const UNIFORMS = ["eye", "deck", "reveal", "look", "size", "frame"];
const PANEL = [
  ["position", 0, 4],
  ["sheet", 4, 4],
  ["tone", 8, 4],
  ["room", 12, 1],
] as const;
const LINE = [
  ["start", 0, 4],
  ["goal", 4, 4],
  ["tone", 8, 4],
  ["kind", 12, 4],
] as const;

const GLSL_HEAD = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform mat4 eye; uniform mat4 deck; uniform vec4 reveal; uniform vec4 look; uniform vec4 size; uniform vec4 frame;
`;
const GLSL_DECK = `
float ofDeck(float layer, int first) {
  int i = int(layer + 0.5);
  int column = i / 4;
  return deck[first + column][i - column * 4];
}
vec4 placed(vec4 p) { return vec4(p.xy * frame.xy + frame.zw * p.w, p.zw); }
`;
ShaderStore.ShadersStore[NAME + "PanelVertexShader"] = `${GLSL_HEAD}
attribute vec4 position; attribute vec4 sheet; attribute vec4 tone; attribute float room;
varying vec4 vSheet; varying vec4 vTone; varying vec4 vAt; varying float vLight;
${GLSL_DECK}
void main() {
  vSheet = sheet; vTone = tone; vAt = vec4(position.xyz, room); vLight = 1.0;
  if (tone.w < -0.5) { gl_Position = placed(vec4(position.xy, 0.5, 1.0)); return; }
  vLight = ofDeck(position.w, 2) * (abs(tone.w - 2.0) < 0.5 ? look.w : 1.0);
  vAt.z += ofDeck(position.w, 0);
  gl_Position = vLight < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : placed(eye * vec4(vAt.xyz, 1.0));
}`;
ShaderStore.ShadersStore[NAME + "PanelPixelShader"] = `${GLSL_HEAD}
varying vec4 vSheet; varying vec4 vTone; varying vec4 vAt; varying float vLight;
void main() {
  vec2 f = fwidth(vSheet.xy);
  float kind = vTone.w;
  if (kind < -0.5) {
    float far = length(vSheet.xy * vec2(0.9, 1.15) - vec2(0.0, 0.1));
    gl_FragColor = vec4(mix(vec3(0.016, 0.052, 0.115), vec3(0.004, 0.014, 0.036), smoothstep(0.0, 1.15, far)), 1.0);
    return;
  }
  float edge = reveal.z - distance(vAt.xy, reveal.xy);
  if (edge < 0.0) discard;
  vec2 e = min(vSheet.xy, vSheet.zw - vSheet.xy);
  float d = min(e.x, e.y), k;
  if (kind < 0.5 || kind > 2.5) {
    k = 0.055 + 0.20 * exp(-d * 0.55) + 0.10 * exp(-d * 0.16);
    vec2 g = abs(fract(vSheet.xy / 4.0 + 0.5) - 0.5) * 4.0;
    float fine = 1.0 - smoothstep(0.25, 0.9, max(f.x, f.y));
    k += fine * 0.10 * max(1.0 - smoothstep(0.0, f.x * 1.4, g.x), 1.0 - smoothstep(0.0, f.y * 1.4, g.y));
    if (kind > 2.5) k += 0.16 * step(0.62, fract((vSheet.x + vSheet.y) / 4.0));
  } else if (kind < 1.5) {
    k = mix(0.26, 0.035, pow(clamp(vSheet.y / vSheet.w, 0.0, 1.0), 0.6)) * (0.9 + 0.1 * sin(vAt.z * 9.0 - look.x * 1.6));
  } else k = 0.05 + 0.34 * (1.0 - smoothstep(0.0, max(f.x, f.y) * 1.6 + 0.03, d));
  float hot = step(abs(vAt.w - look.y), 0.5), chosen = step(abs(vAt.w - look.z), 0.5);
  k *= 1.0 + hot * 1.3 + chosen * (1.5 + 0.5 * sin(look.x * 3.0));
  k += 0.55 * exp(-edge * 0.22) * reveal.w * (kind < 1.5 ? 1.0 : 0.3);
  gl_FragColor = vec4(mix(vTone.rgb, vec3(0.75, 0.93, 1.0), 0.04 + 0.25 * hot) * k * vLight, 1.0);
}`;
ShaderStore.ShadersStore[NAME + "LineVertexShader"] = `${GLSL_HEAD}
attribute vec2 position; attribute vec4 start; attribute vec4 goal; attribute vec4 tone; attribute vec4 kind;
varying vec4 vRun; varying vec4 vTone; varying vec4 vAt;
${GLSL_DECK}
void main() {
  float a = ofDeck(start.w, 2), b = ofDeck(goal.w, 2), light = max(a, b);
  if (abs(start.w - goal.w) > 0.5) light = mix(min(a, b), light, 0.12);
  if (kind.y > 2.5 || (kind.y > 0.5 && kind.y < 1.5)) light = 1.0;
  if (kind.y < 0.5 && kind.w > 0.5) light *= mix(0.2, 1.0, size.w);
  vec3 p = vec3(start.xy, start.z + ofDeck(start.w, 0)), q = vec3(goal.xy, goal.z + ofDeck(goal.w, 0));
  vec4 ca = eye * vec4(p, 1.0), cb = eye * vec4(q, 1.0);
  float near = 0.5, t0 = 0.0, t1 = 1.0;
  vRun = vec4(0.0); vTone = tone; vAt = vec4(0.0);
  if ((ca.w < near && cb.w < near) || light < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (ca.w < near) { t0 = (near - ca.w) / (cb.w - ca.w); ca = mix(ca, cb, t0); }
  else if (cb.w < near) { t1 = (near - ca.w) / (cb.w - ca.w); cb = mix(ca, cb, t1); }
  ca = placed(ca); cb = placed(cb);
  vec2 run = (cb.xy / cb.w - ca.xy / ca.w) * size.xy * 0.5;
  float long_ = length(run), width = kind.x * size.z, half_ = width * 2.7 + 2.0;
  vec2 along = long_ > 0.0001 ? run / long_ : vec2(1.0, 0.0);
  vec4 c = mix(ca, cb, position.x);
  vec2 off = vec2(-along.y, along.x) * (position.y * half_) + along * ((position.x * 2.0 - 1.0) * width * 0.5);
  c.xy += off / (size.xy * 0.5) * c.w;
  gl_Position = c;
  float metres = distance(p, q), part = mix(t0, t1, position.x);
  vRun = vec4(position.y * half_, width * 0.5, kind.w + metres * part, metres / max(long_, 1.0));
  vTone.w *= light;
  vAt = vec4(mix(p, q, part).xy, kind.yz);
}`;
ShaderStore.ShadersStore[NAME + "LinePixelShader"] = `${GLSL_HEAD}
varying vec4 vRun; varying vec4 vTone; varying vec4 vAt;
void main() {
  float d = abs(vRun.x), kind = vAt.z;
  float k = (1.0 - smoothstep(vRun.y - 0.5, vRun.y + 0.6, d) + exp(-max(d - vRun.y, 0.0) / (vRun.y * 1.3 + 0.6)) * 0.34) * vTone.w;
  if (kind > 0.5 && kind < 1.5) {
    float f = fract(vRun.z / max(6.0, vRun.w * 26.0 * size.z) - look.x * 0.9);
    k *= 0.75 + 0.75 * smoothstep(0.45, 0.6, f) * (1.0 - smoothstep(0.88, 1.0, f));
  }
  if (kind > 1.5 && kind < 2.5) k *= step(0.45, fract(vRun.z / 3.0));
  k *= 1.0 + step(abs(vAt.w - look.y), 0.5) * 0.7 + step(abs(vAt.w - look.z), 0.5) * 0.9;
  if (kind < 2.5) {
    float edge = reveal.z - distance(vAt.xy, reveal.xy);
    if (edge < 0.0) discard;
    k *= 1.0 + 1.6 * exp(-edge * 0.2) * reveal.w;
  }
  gl_FragColor = vec4(vTone.rgb * k, 1.0);
}`;

const WGSL_HEAD = /* wgsl */ `
uniform eye: mat4x4f;
uniform deck: mat4x4f;
uniform reveal: vec4f;
uniform look: vec4f;
uniform size: vec4f;
uniform frame: vec4f;
`;
const WGSL_DECK = /* wgsl */ `
fn ofDeck(layer: f32, first: i32) -> f32 {
  let i = i32(layer + 0.5);
  let column = uniforms.deck[first + i / 4];
  return column[i % 4];
}
fn placed(p: vec4f) -> vec4f { return vec4f(p.xy * uniforms.frame.xy + uniforms.frame.zw * p.w, p.zw); }
`;
ShaderStore.ShadersStoreWGSL[NAME + "PanelVertexShader"] =
  /* wgsl */ `${WGSL_HEAD}
attribute position: vec4f;
attribute sheet: vec4f;
attribute tone: vec4f;
attribute room: f32;
varying vSheet: vec4f;
varying vTone: vec4f;
varying vAt: vec4f;
varying vLight: f32;
${WGSL_DECK}
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let p = vertexInputs.position;
  let kind = vertexInputs.tone.w;
  vertexOutputs.vSheet = vertexInputs.sheet;
  vertexOutputs.vTone = vertexInputs.tone;
  if (kind < -0.5) {
    vertexOutputs.vAt = vec4f(p.xyz, vertexInputs.room);
    vertexOutputs.vLight = 1.0;
    vertexOutputs.position = placed(vec4f(p.xy, 0.5, 1.0));
  } else {
    let light = ofDeck(p.w, 2) * select(1.0, uniforms.look.w, abs(kind - 2.0) < 0.5);
    let at = vec3f(p.xy, p.z + ofDeck(p.w, 0));
    vertexOutputs.vAt = vec4f(at, vertexInputs.room);
    vertexOutputs.vLight = light;
    vertexOutputs.position = select(placed(uniforms.eye * vec4f(at, 1.0)), vec4f(2.0, 2.0, 2.0, 1.0), light < 0.004);
  }
}`;
ShaderStore.ShadersStoreWGSL[NAME + "PanelPixelShader"] =
  /* wgsl */ `${WGSL_HEAD}
varying vSheet: vec4f;
varying vTone: vec4f;
varying vAt: vec4f;
varying vLight: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let sheet = fragmentInputs.vSheet;
  let tone = fragmentInputs.vTone;
  let at = fragmentInputs.vAt;
  let f = fwidth(sheet.xy);
  let kind = tone.w;
  let time = uniforms.look.x;
  if (kind < -0.5) {
    let away = length(sheet.xy * vec2f(0.9, 1.15) - vec2f(0.0, 0.1));
    fragmentOutputs.color = vec4f(mix(vec3f(0.016, 0.052, 0.115), vec3f(0.004, 0.014, 0.036), smoothstep(0.0, 1.15, away)), 1.0);
  } else {
    let edge = uniforms.reveal.z - distance(at.xy, uniforms.reveal.xy);
    if (edge < 0.0) { discard; }
    let e = min(sheet.xy, sheet.zw - sheet.xy);
    let d = min(e.x, e.y);
    var k = 0.0;
    if (kind < 0.5 || kind > 2.5) {
      k = 0.055 + 0.20 * exp(-d * 0.55) + 0.10 * exp(-d * 0.16);
      let g = abs(fract(sheet.xy / 4.0 + 0.5) - 0.5) * 4.0;
      let fine = 1.0 - smoothstep(0.25, 0.9, max(f.x, f.y));
      k += fine * 0.10 * max(1.0 - smoothstep(0.0, f.x * 1.4, g.x), 1.0 - smoothstep(0.0, f.y * 1.4, g.y));
      if (kind > 2.5) { k += 0.16 * step(0.62, fract((sheet.x + sheet.y) / 4.0)); }
    } else if (kind < 1.5) {
      k = mix(0.26, 0.035, pow(clamp(sheet.y / sheet.w, 0.0, 1.0), 0.6)) * (0.9 + 0.1 * sin(at.z * 9.0 - time * 1.6));
    } else {
      k = 0.05 + 0.34 * (1.0 - smoothstep(0.0, max(f.x, f.y) * 1.6 + 0.03, d));
    }
    let hot = step(abs(at.w - uniforms.look.y), 0.5);
    let chosen = step(abs(at.w - uniforms.look.z), 0.5);
    k *= 1.0 + hot * 1.3 + chosen * (1.5 + 0.5 * sin(time * 3.0));
    k += 0.55 * exp(-edge * 0.22) * uniforms.reveal.w * select(0.3, 1.0, kind < 1.5);
    fragmentOutputs.color = vec4f(mix(tone.rgb, vec3f(0.75, 0.93, 1.0), 0.04 + 0.25 * hot) * k * fragmentInputs.vLight, 1.0);
  }
}`;
ShaderStore.ShadersStoreWGSL[NAME + "LineVertexShader"] =
  /* wgsl */ `${WGSL_HEAD}
attribute position: vec2f;
attribute start: vec4f;
attribute goal: vec4f;
attribute tone: vec4f;
attribute kind: vec4f;
varying vRun: vec4f;
varying vTone: vec4f;
varying vAt: vec4f;
${WGSL_DECK}
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let corner = vertexInputs.position;
  let start = vertexInputs.start;
  let goal = vertexInputs.goal;
  let kind = vertexInputs.kind;
  let a = ofDeck(start.w, 2);
  let b = ofDeck(goal.w, 2);
  var light = max(a, b);
  if (abs(start.w - goal.w) > 0.5) { light = mix(min(a, b), light, 0.12); }
  if (kind.y > 2.5 || (kind.y > 0.5 && kind.y < 1.5)) { light = 1.0; }
  if (kind.y < 0.5 && kind.w > 0.5) { light *= mix(0.2, 1.0, uniforms.size.w); }
  let p = vec3f(start.xy, start.z + ofDeck(start.w, 0));
  let q = vec3f(goal.xy, goal.z + ofDeck(goal.w, 0));
  var ca = uniforms.eye * vec4f(p, 1.0);
  var cb = uniforms.eye * vec4f(q, 1.0);
  let near = 0.5;
  var t0 = 0.0;
  var t1 = 1.0;
  if ((ca.w < near && cb.w < near) || light < 0.004) {
    vertexOutputs.vRun = vec4f(0.0);
    vertexOutputs.vTone = vec4f(0.0);
    vertexOutputs.vAt = vec4f(0.0);
    vertexOutputs.position = vec4f(2.0, 2.0, 2.0, 1.0);
  } else {
    if (ca.w < near) { t0 = (near - ca.w) / (cb.w - ca.w); ca = mix(ca, cb, t0); }
    else if (cb.w < near) { t1 = (near - ca.w) / (cb.w - ca.w); cb = mix(ca, cb, t1); }
    ca = placed(ca);
    cb = placed(cb);
    let run = (cb.xy / cb.w - ca.xy / ca.w) * uniforms.size.xy * 0.5;
    let long_ = length(run);
    let width = kind.x * uniforms.size.z;
    let half_ = width * 2.7 + 2.0;
    let along = select(vec2f(1.0, 0.0), run / max(long_, 0.0001), long_ > 0.0001);
    let c = mix(ca, cb, corner.x);
    let off = vec2f(-along.y, along.x) * (corner.y * half_) + along * ((corner.x * 2.0 - 1.0) * width * 0.5);
    let metres = distance(p, q);
    let part = mix(t0, t1, corner.x);
    vertexOutputs.position = vec4f(c.xy + off / (uniforms.size.xy * 0.5) * c.w, c.zw);
    vertexOutputs.vRun = vec4f(corner.y * half_, width * 0.5, kind.w + metres * part, metres / max(long_, 1.0));
    vertexOutputs.vTone = vec4f(vertexInputs.tone.rgb, vertexInputs.tone.w * light);
    vertexOutputs.vAt = vec4f(mix(p, q, part).xy, kind.yz);
  }
}`;
ShaderStore.ShadersStoreWGSL[NAME + "LinePixelShader"] =
  /* wgsl */ `${WGSL_HEAD}
varying vRun: vec4f;
varying vTone: vec4f;
varying vAt: vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let run = fragmentInputs.vRun;
  let at = fragmentInputs.vAt;
  let d = abs(run.x);
  let kind = at.z;
  var k = (1.0 - smoothstep(run.y - 0.5, run.y + 0.6, d) + exp(-max(d - run.y, 0.0) / (run.y * 1.3 + 0.6)) * 0.34) * fragmentInputs.vTone.w;
  if (kind > 0.5 && kind < 1.5) {
    let f = fract(run.z / max(6.0, run.w * 26.0 * uniforms.size.z) - uniforms.look.x * 0.9);
    k *= 0.75 + 0.75 * smoothstep(0.45, 0.6, f) * (1.0 - smoothstep(0.88, 1.0, f));
  }
  if (kind > 1.5 && kind < 2.5) { k *= step(0.45, fract(run.z / 3.0)); }
  k *= 1.0 + step(abs(at.w - uniforms.look.y), 0.5) * 0.7 + step(abs(at.w - uniforms.look.z), 0.5) * 0.9;
  if (kind < 2.5) {
    let edge = uniforms.reveal.z - distance(at.xy, uniforms.reveal.xy);
    if (edge < 0.0) { discard; }
    k *= 1.0 + 1.6 * exp(-edge * 0.2) * uniforms.reveal.w;
  }
  fragmentOutputs.color = vec4f(fragmentInputs.vTone.rgb * k, 1.0);
}`;

/** The dark ground: two triangles over the whole picture. */
const GROUND = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, -1],
  [1, 1],
  [-1, 1],
].flatMap(([x, y]) => [x!, y!, 0, 0, x!, y!, 1, 1, 0, 0, 0, -1, -99]);
const GROUND_CORNERS = GROUND.length / PANEL_FLOATS;
const CORNERS = [0, -1, 1, -1, 0, 1, 0, 1, 1, -1, 1, 1];
type Parts = Record<string, VertexBuffer>;
const partsOf = (
  buffer: Buffer,
  layout: typeof PANEL | typeof LINE,
  stride: number,
  instanced = false,
): Parts =>
  Object.fromEntries(
    layout.map(([kind, offset, size]) => [
      kind,
      buffer.createVertexBuffer(kind, offset, size, stride, instanced),
    ]),
  );
interface Strokes {
  buffer: Buffer;
  parts: Parts;
  count: number;
}

/** A hologram in a part of the interface: panels and glowing lines of light, drawn by the graphics
 * card between the 3D picture and the canvas of the interface, which is empty at that place. Turning it
 * changes a few numbers and copies no picture. */
export class HologramLayer extends Layer {
  private picture?: HologramPicture;
  /** Of the interface, in its own units. */
  private view: [number, number] = [1, 1];
  private sheets?: { buffer: Buffer; parts: Parts; count: number };
  private model?: HologramPicture["model"];
  private way?: HologramPicture["way"];
  private strokes?: Strokes;
  private wayStrokes?: Strokes;
  private corners?: { buffer: Buffer; part: VertexBuffer };
  private panel?: DrawWrapper;
  private line?: DrawWrapper;
  private readonly eye = new Float32Array(16);
  private readonly deck = new Float32Array(16);
  private warmed = false;
  private prepObserver?: Observer<Scene>;
  constructor(
    name: string,
    private readonly scene: Scene,
  ) {
    super(name, null, scene, false);
    this.applyPostProcess = false;
    this.isEnabled = false;
  }
  /** What to draw from now on, until `hide`. Tells the bytes that were sent for it. */
  show(picture: HologramPicture, width: number, height: number) {
    let sent = 0;
    this.picture = picture;
    this.view = [width, height];
    this.isEnabled = true;
    const engine = this.scene.getEngine();
    if (picture.model !== this.model) {
      this.model = picture.model;
      const { panels, lines } = picture.model,
        sheets = new Float32Array(GROUND.length + panels.length);
      sheets.set(GROUND);
      sheets.set(panels, GROUND.length);
      this.sheets?.buffer.dispose();
      const buffer = new Buffer(engine, sheets, false, PANEL_FLOATS, false);
      this.sheets = {
        buffer,
        parts: partsOf(buffer, PANEL, PANEL_FLOATS),
        count: sheets.length / PANEL_FLOATS,
      };
      this.strokes?.buffer.dispose();
      this.strokes = this.strokesOf(lines);
      sent += sheets.byteLength + lines.byteLength;
    }
    if (picture.way !== this.way) {
      this.way = picture.way;
      this.wayStrokes?.buffer.dispose();
      this.wayStrokes = picture.way && this.strokesOf(picture.way);
      sent += picture.way?.byteLength ?? 0;
    }
    return sent;
  }
  hide() {
    this.isEnabled = false;
  }
  private strokesOf(data: Float32Array): Strokes | undefined {
    if (!data.length) return undefined;
    const buffer = new Buffer(
      this.scene.getEngine(),
      data,
      false,
      LINE_FLOATS,
      false,
      true,
    );
    return {
      buffer,
      parts: {
        ...this.cornerPart(),
        ...partsOf(buffer, LINE, LINE_FLOATS, true),
      },
      count: data.length / LINE_FLOATS,
    };
  }
  private cornerPart() {
    if (!this.corners) {
      const buffer = new Buffer(
        this.scene.getEngine(),
        CORNERS,
        false,
        2,
        false,
      );
      this.corners = {
        buffer,
        part: buffer.createVertexBuffer("position", 0, 2, 2),
      };
    }
    return { position: this.corners.part };
  }
  private effectOf(kind: "Panel" | "Line", attributes: string[]) {
    const engine = this.scene.getEngine(),
      wrapper = new DrawWrapper(engine);
    wrapper.effect = engine.createEffect(
      NAME + kind,
      {
        attributes,
        uniformsNames: UNIFORMS,
        samplers: [],
        defines: "",
        fallbacks: null,
        onCompiled: null,
        onError: null,
        shaderLanguage: useNativeShaders(this.scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
      },
      engine,
    );
    return wrapper;
  }
  /** The scene asks all layers before it shows itself. Nobody waits for a map. */
  override isReady() {
    return true;
  }
  /** The shaders are there. The first question has them made. */
  ready() {
    this.panel ??= this.effectOf(
      "Panel",
      PANEL.map(([kind]) => kind),
    );
    this.line ??= this.effectOf("Line", [
      "position",
      ...LINE.map(([kind]) => kind),
    ]);
    return !!this.panel.effect?.isReady() && !!this.line.effect?.isReady();
  }
  /** Compiles the shaders, and on WebGPU the pipelines, once the game is on the screen: the first
   * opening of a map then waits for nothing. */
  prepare(): () => void {
    const engine = this.scene.getEngine();
    if (
      this.warmed ||
      this.prepObserver ||
      this.scene.isDisposed ||
      typeof engine?.createEffect !== "function" ||
      typeof (engine as { createDrawContext?: unknown }).createDrawContext !==
        "function"
    )
      return () => {};
    const stop = () => {
      if (!this.prepObserver) return;
      this.scene.onAfterRenderObservable.remove(this.prepObserver);
      this.prepObserver = undefined;
    };
    this.prepObserver = this.scene.onAfterRenderObservable.add(() => {
      if (this.warmed || this.scene.isDisposed) return stop();
      const prewarmer = engine.isWebGPU
        ? getWebGPUPipelinePrewarm(this.scene)
        : undefined;
      const state = prewarmer?.snapshot();
      // Nobody waits for a map before they see the game.
      if (state?.prewarmEnabled && !state.firstFrameReady) return;
      if (!this.ready()) return;
      if (!engine.isWebGPU || state?.prewarmEnabled === false || this.warm()) {
        this.warmed = true;
        stop();
      }
    });
    return stop;
  }
  /** False: not yet. */
  private warm() {
    const engine = this.scene.getEngine(),
      sheets = new Buffer(engine, GROUND, false, PANEL_FLOATS, false),
      lines = new Buffer(
        engine,
        new Float32Array(LINE_FLOATS),
        false,
        LINE_FLOATS,
        false,
        true,
      ),
      corners = new Buffer(engine, CORNERS, false, 2, false);
    const draw = (parts: Parts, wrapper: DrawWrapper, alphaMode: number) => {
      const mesh = new Mesh(NAME + "-warm", this.scene);
      mesh.setEnabled(false);
      try {
        for (const part of Object.values(parts)) mesh.setVerticesBuffer(part);
        return prewarmDrawPipeline(this.scene, {
          mesh,
          effect: wrapper.effect!,
          alphaMode,
          depthTest: false,
          depthWrite: false,
          cullEnabled: false,
          cullFace: 1,
          frontFace: 1,
          sampleCount:
            (engine as { _mainPassSampleCount?: number })
              ._mainPassSampleCount ?? 1,
        });
      } finally {
        mesh.dispose();
      }
    };
    try {
      const sheet = partsOf(sheets, PANEL, PANEL_FLOATS),
        jobs = [
          draw(sheet, this.panel!, Constants.ALPHA_DISABLE),
          draw(sheet, this.panel!, Constants.ALPHA_ONEONE),
          draw(
            {
              position: corners.createVertexBuffer("position", 0, 2, 2),
              ...partsOf(lines, LINE, LINE_FLOATS, true),
            },
            this.line!,
            Constants.ALPHA_ONEONE,
          ),
        ];
      if (jobs.some((job) => job === undefined)) return false;
      void Promise.allSettled(jobs.flat());
    } catch {
      // This device builds them at the first drawing.
    } finally {
      sheets.dispose();
      lines.dispose();
      corners.dispose();
    }
    return true;
  }
  override render() {
    const { picture, sheets } = this;
    if (!this.isEnabled || !picture || !sheets || !this.ready()) return;
    const engine = this.scene.getEngine(),
      across = engine.getRenderWidth(),
      down = engine.getRenderHeight(),
      [w, h] = this.view,
      zoom = across / w,
      { x, y, w: wide, h: high } = picture.rect;
    const left = Math.max(0, Math.round(x * zoom)),
      right = Math.min(across, Math.round((x + wide) * zoom)),
      top = Math.max(0, Math.round((y * down) / h)),
      foot = Math.min(down, Math.round(((y + high) * down) / h));
    if (right <= left || foot <= top) return;
    this.warmed = true;
    this.onBeforeRenderObservable.notifyObservers(this);
    this.eye.set(picture.eye);
    for (let i = 0; i < HOLOGRAM_LAYERS; i++) {
      this.deck[i] = picture.heights[i] ?? 0;
      this.deck[HOLOGRAM_LAYERS + i] = picture.light[i] ?? 0;
    }
    const now = performance.now(),
      { from } = picture,
      age = from && !picture.still ? (now - from.since) / 1000 : Infinity,
      shown = age * (from?.metresPerSecond ?? 1);
    engine.setState(false);
    engine.enableScissor(left, down - foot, right - left, foot - top);
    const use = (wrapper: DrawWrapper) => {
      engine.enableEffect(wrapper);
      const effect = wrapper.effect!;
      effect.setMatrices("eye", this.eye);
      effect.setMatrices("deck", this.deck);
      effect.setFloat4(
        "reveal",
        from?.x ?? 0,
        from?.y ?? 0,
        Number.isFinite(shown) && age < 3 ? shown : 1e6,
        Math.max(0, 1 - age / 2.2),
      );
      effect.setFloat4(
        "look",
        // A float keeps its fine steps only for a while.
        picture.still ? 0 : (now / 1000) % 3600,
        picture.hot ?? -50,
        picture.chosen ?? -50,
        picture.furniture,
      );
      effect.setFloat4("size", across, down, zoom, picture.fine);
      effect.setFloat4(
        "frame",
        wide / w,
        high / h,
        (2 * (x + wide / 2)) / w - 1,
        1 - (2 * (y + high / 2)) / h,
      );
      return effect;
    };
    const { ALPHA_DISABLE, ALPHA_ONEONE } = Constants,
      fill = Material.TriangleFillMode;
    try {
      const panel = use(this.panel!);
      engine.bindBuffers(sheets.parts, null, panel);
      // Without blending the engine would write depths as well, with a pipeline of its own.
      engine.setDepthWrite(false);
      engine.setAlphaMode(ALPHA_DISABLE, true);
      engine.drawArraysType(fill, 0, GROUND_CORNERS);
      engine.setAlphaMode(ALPHA_ONEONE);
      engine.drawArraysType(
        fill,
        GROUND_CORNERS,
        sheets.count - GROUND_CORNERS,
      );
      const line = use(this.line!);
      for (const strokes of [this.strokes, this.wayStrokes]) {
        if (!strokes) continue;
        engine.bindBuffers(strokes.parts, null, line);
        engine.drawArraysType(fill, 0, CORNERS.length / 2, strokes.count);
      }
      engine.unbindInstanceAttributes();
    } finally {
      engine.setAlphaMode(ALPHA_DISABLE);
      engine.disableScissor();
    }
    this.onAfterRenderObservable.notifyObservers(this);
  }
  private release() {
    this.sheets?.buffer.dispose();
    this.strokes?.buffer.dispose();
    this.wayStrokes?.buffer.dispose();
    this.corners?.buffer.dispose();
    this.sheets = this.strokes = this.wayStrokes = this.corners = undefined;
    this.model = this.way = undefined;
  }
  override _rebuild() {
    super._rebuild();
    const { picture, isEnabled } = this;
    this.release();
    if (picture) this.show(picture, ...this.view);
    this.isEnabled = isEnabled;
  }
  override dispose() {
    if (this.prepObserver)
      this.scene.onAfterRenderObservable.remove(this.prepObserver);
    this.prepObserver = undefined;
    this.release();
    super.dispose();
  }
}
