import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "@sidereal/render/native-shaders";
import {
  getWebGPUPipelinePrewarm,
  prewarmDrawPipeline,
} from "@sidereal/render/webgpu-pipeline-prewarm";
import { Buffer } from "@babylonjs/core/Buffers/buffer";
import { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import { Material } from "@babylonjs/core/Materials/material";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { Layer } from "@babylonjs/core/Layers/layer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { LINE_DASH, LINE_STRIDE, LINE_WIDTH, LineStrips } from "./line-pen";

const NAME = "interfaceLines";
const PARTS = [
  ["position", 0, 2],
  ["edge", 2, 2],
  ["run", 4, 3],
  ["tone", 7, 4],
] as const;

/* `view` is the size of the interface, pixels per unit and half a line. How
 * much of a pixel lies within the line gives the same soft edge as a canvas. */
const HALF = (LINE_WIDTH / 2).toFixed(4),
  ON = LINE_DASH[0].toFixed(1),
  PERIOD = (LINE_DASH[0] + LINE_DASH[1]).toFixed(1);
ShaderStore.ShadersStore[NAME + "VertexShader"] = `precision highp float;
attribute vec2 position; attribute vec2 edge; attribute vec3 run; attribute vec4 tone;
uniform vec4 view;
varying vec3 vRun; varying vec4 vTone;
void main() {
  float reach = ${HALF} + 1.0 / view.z;
  vec2 p = (position + edge * reach) / view.xy;
  vRun = vec3(run.x * reach, run.yz) * vec3(view.z, view.z, 1.0);
  vTone = tone;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;
ShaderStore.ShadersStore[NAME + "PixelShader"] = `precision highp float;
uniform vec4 view;
varying vec3 vRun; varying vec4 vTone;
float share(float at, float first, float last) {
  return max(0.0, min(at + 0.5, last) - max(at - 0.5, first));
}
void main() {
  float a = 1.0;
  if (vRun.z < 1.5) a = share(vRun.x, -${HALF} * view.z, ${HALF} * view.z);
  if (vRun.z > 0.5 && vRun.z < 1.5) {
    float period = ${PERIOD} * view.z, on = ${ON} * view.z, t = mod(vRun.y, period);
    a *= share(t, 0.0, on) + share(t, period, period + on);
  }
  gl_FragColor = vec4(vTone.rgb, vTone.a * a);
}`;
ShaderStore.ShadersStoreWGSL[NAME + "VertexShader"] = /* wgsl */ `
attribute position: vec2f;
attribute edge: vec2f;
attribute run: vec3f;
attribute tone: vec4f;
uniform view: vec4f;
varying vRun: vec3f;
varying vTone: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let reach = ${HALF} + 1.0 / uniforms.view.z;
  let p = (vertexInputs.position + vertexInputs.edge * reach) / uniforms.view.xy;
  vertexOutputs.vRun = vec3f(vertexInputs.run.x * reach, vertexInputs.run.yz) * vec3f(uniforms.view.zz, 1.0);
  vertexOutputs.vTone = vertexInputs.tone;
  vertexOutputs.position = vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;
ShaderStore.ShadersStoreWGSL[NAME + "PixelShader"] = /* wgsl */ `
uniform view: vec4f;
varying vRun: vec3f;
varying vTone: vec4f;
fn share(at: f32, first: f32, last: f32) -> f32 {
  return max(0.0, min(at + 0.5, last) - max(at - 0.5, first));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let run = fragmentInputs.vRun;
  var a = 1.0;
  if (run.z < 1.5) {
    a = share(run.x, -${HALF} * uniforms.view.z, ${HALF} * uniforms.view.z);
    if (run.z > 0.5) {
      let period = ${PERIOD} * uniforms.view.z;
      let on = ${ON} * uniforms.view.z;
      let t = run.y - period * floor(run.y / period);
      a *= share(t, 0.0, on) + share(t, period, period + on);
    }
  }
  fragmentOutputs.color = vec4f(fragmentInputs.vTone.rgb, fragmentInputs.vTone.a * a);
}`;
const partsOf = (buffer: Buffer) =>
  Object.fromEntries(
    PARTS.map(([kind, offset, size]) => [
      kind,
      buffer.createVertexBuffer(kind, offset, size, LINE_STRIDE),
    ]),
  );
/** Lines as triangles, drawn between the 3D picture and the canvases of the
 * interface. A change sends a few kilobytes, not the area it covers. */
export class LineLayer extends Layer {
  readonly pen = new LineStrips();
  private buffer?: Buffer;
  private room = 0;
  private corners = 0;
  private size: [number, number] = [1, 1];
  private wrapper?: DrawWrapper;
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
  /** Sends what the pen drew and tells how many bytes that were. */
  send(width: number, height: number) {
    const { data, count } = this.pen;
    this.size = [width, height];
    this.corners = count;
    if (!count) return 0;
    if (!this.buffer || count > this.room) {
      this.buffer?.dispose();
      this.room = data.length / LINE_STRIDE;
      this.buffer = new Buffer(
        this.scene.getEngine(),
        data,
        true,
        LINE_STRIDE,
        false,
      );
      return data.byteLength;
    }
    this.buffer.updateDirectly(
      data.subarray(0, count * LINE_STRIDE),
      0,
      undefined,
    );
    return count * LINE_STRIDE * 4;
  }
  override isReady() {
    const wrapper = (this.wrapper ??= new DrawWrapper(this.scene.getEngine()));
    const engine = this.scene.getEngine();
    wrapper.effect ??= engine.createEffect(
      NAME,
      {
        attributes: PARTS.map(([kind]) => kind),
        uniformsNames: ["view"],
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
    return !!wrapper.effect?.isReady();
  }
  /** Start compiling the line shader and asynchronously prewarm its WebGPU
   * pipeline on the first render tick where the effect is ready, so switching
   * to flight/top-down view never builds the pipeline synchronously. */
  prepare(): () => void {
    if (this.warmed || this.prepObserver || this.scene.isDisposed)
      return () => {};
    const engine = this.scene.getEngine();
    if (
      !engine ||
      typeof engine.createEffect !== "function" ||
      typeof (engine as { createDrawContext?: unknown }).createDrawContext !==
        "function"
    )
      return () => {};
    this.isReady();
    const stop = () => {
      if (!this.prepObserver) return;
      this.scene.onAfterRenderObservable.remove(this.prepObserver);
      this.prepObserver = undefined;
    };
    const tryWarm = () => {
      if (this.warmed || this.scene.isDisposed) return stop();
      if (!this.isReady()) return;
      const effect = this.wrapper?.effect;
      if (!effect) return;
      const engine = this.scene.getEngine();
      if (!engine.isWebGPU) {
        this.warmed = true;
        return stop();
      }
      const prewarmer = getWebGPUPipelinePrewarm(this.scene);
      if (prewarmer) {
        const snap = prewarmer.snapshot();
        if (!snap.prewarmEnabled) {
          this.warmed = true;
          return stop();
        }
        // Defer while the loading cover is still active so load time is unaffected.
        if (!snap.firstFrameReady) return;
      }
      const buf = new Buffer(
        engine,
        new Float32Array(3 * LINE_STRIDE),
        true,
        LINE_STRIDE,
        false,
      );
      const mesh = new Mesh(NAME + "-warm", this.scene);
      mesh.setEnabled(false);
      try {
        for (const vb of Object.values(partsOf(buf))) {
          mesh.setVerticesBuffer(vb);
        }
        const sampleCount =
          (engine as { _mainPassSampleCount?: number })._mainPassSampleCount ??
          1;
        const jobs = prewarmDrawPipeline(this.scene, {
          mesh,
          effect,
          alphaMode: this.alphaBlendingMode,
          depthTest: false,
          depthWrite: false,
          cullEnabled: false,
          cullFace: 1,
          frontFace: 1,
          sampleCount,
        });
        // Defer while the loading cover is still active so load time is unaffected.
        if (jobs === undefined) return;
        this.warmed = true;
        stop();
        void Promise.allSettled(jobs);
      } catch {
        // Fall back to normal draw if the device cannot prewarm.
        this.warmed = true;
        stop();
      } finally {
        mesh.dispose();
        buf.dispose();
      }
    };
    this.prepObserver = this.scene.onAfterRenderObservable.add(tryWarm);
    return stop;
  }
  override render() {
    if (!this.isEnabled || !this.corners || !this.buffer || !this.isReady())
      return;
    this.warmed = true;
    const engine = this.scene.getEngine(),
      wrapper = this.wrapper!,
      effect = wrapper.effect!,
      [w, h] = this.size;
    this.onBeforeRenderObservable.notifyObservers(this);
    engine.enableEffect(wrapper);
    engine.setState(false);
    effect.setFloat4("view", w, h, engine.getRenderWidth() / w, 0);
    engine.bindBuffers(this.parts(), null, effect);
    engine.setAlphaMode(this.alphaBlendingMode);
    engine.drawArraysType(Material.TriangleFillMode, 0, this.corners);
    engine.setAlphaMode(0);
    this.onAfterRenderObservable.notifyObservers(this);
  }
  private made?: { of: Buffer; parts: ReturnType<typeof partsOf> };
  private parts() {
    if (this.made?.of !== this.buffer)
      this.made = { of: this.buffer!, parts: partsOf(this.buffer!) };
    return this.made!.parts;
  }
  override _rebuild() {
    super._rebuild();
    this.buffer = undefined;
    this.send(...this.size);
  }
  override dispose() {
    if (this.prepObserver) {
      this.scene.onAfterRenderObservable.remove(this.prepObserver);
      this.prepObserver = undefined;
    }
    this.buffer?.dispose();
    this.buffer = undefined;
    super.dispose();
  }
}
