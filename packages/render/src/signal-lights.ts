import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import {
  enqueueWebGPUPipelinePrewarm,
  getWebGPUPipelinePrewarm,
} from "./webgpu-pipeline-prewarm";
import bar from "./signal-light-bar.json";

/**
 * Signal lights: what a lamp shows depends only on its state and the server's clock, so every
 * player sees the same blink and nothing is sent while it goes on.
 *
 * - off: no light (also for a vehicle that is dark or without power);
 * - patrol: a slow swap at less than half brightness;
 * - alarm: left and right in turn, three changes a second for all lamps together and never more;
 * - aim: steady right lamp, for a machine that is about to fire.
 */
export type SignalState = "off" | "patrol" | "alarm" | "aim";
/** Left, right and centre lamp, 0 to 1. */
export type SignalLevels = [left: number, right: number, centre: number];

const FLOOR = 0.12;
const BLINK = {
  patrol: { roundMs: 2400, rampMs: 350, top: 0.45 },
  // Three rounds in two seconds.
  alarm: { roundMs: 2000 / 3, rampMs: 80, top: 1 },
};

/** `reduced` is the player's "Reduced flashing" choice: the same meaning, without any blinking. */
export function signalLevels(
  state: SignalState,
  serverMs: number,
  reduced = false,
): SignalLevels {
  if (state === "off") return [0, 0, 0];
  if (state === "aim") return [0, 0.9, 0];
  if (reduced) return state === "patrol" ? [0, 0.55, 0] : [0.8, 0.8, 0.7];
  const { roundMs, rampMs, top } = BLINK[state];
  const at = ((serverMs % roundMs) + roundMs) % roundMs;
  const half = roundMs / 2;
  const lamp = (start: number) => {
    const t = at - start;
    const lit = Math.min(1, t / rampMs, (half - t) / rampMs);
    return FLOOR + (top - FLOOR) * Math.max(0, lit);
  };
  return [lamp(0), lamp(half), 0];
}

type Rgb = readonly [number, number, number];
/** Linear RGB. */
export interface SignalColours {
  left: Rgb;
  right: Rgb;
  centre: Rgb;
}
/** The Common Watch's lamps: red on the left, blue on the right, white between. */
export const WATCH_LAMPS: SignalColours = {
  left: [1, 0.0103, 0.0273],
  right: [0.00857, 0.063, 1],
  centre: [0.905, 0.93, 1],
};

const ROWS = ["patrol", "alarm", "aim"] as const;
const row = (state: SignalState) =>
  state === "off" ? 0 : ROWS.indexOf(state) + 1;
/** Brightness of a fully lit lens in the picture and in the glow around it. */
const LENS = 1.25,
  HALO = 1.1;

/** Lights each lens from its lamp number and its bar's state. */
class SignalPaint extends MaterialPluginBase {
  levels: SignalLevels[] = ROWS.map(() => [0, 0, 0]);
  constructor(
    material: PBRMaterial,
    private readonly colours: SignalColours,
  ) {
    super(material, "SignalPaint", 191, {}, true, true);
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "SignalPaint";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getAttributes(attributes: string[]) {
    attributes.push("signalLamp", "signalState");
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    const names = [
      "signalPatrol",
      "signalAlarm",
      "signalAim",
      "signalLeft",
      "signalRight",
      "signalCentre",
    ];
    return {
      ubo: names.map((name) => ({ name, size: 4, type: "vec4" })),
      fragment:
        language === ShaderLanguage.GLSL
          ? names.map((n) => `uniform vec4 ${n};`).join(" ")
          : "",
    };
  }
  override bindForSubMesh(
    buffer: UniformBuffer,
    scene: Scene,
    engine: AbstractEngine,
  ) {
    // The glow around the lamps is drawn in a pass of its own, where only light counts.
    const camera = scene.activeCamera;
    const glow = !!camera && engine.currentRenderPassId !== camera.renderPassId;
    const [patrol, alarm, aim] = this.levels;
    buffer.updateFloat4("signalPatrol", ...patrol, 0);
    buffer.updateFloat4("signalAlarm", ...alarm, 0);
    buffer.updateFloat4("signalAim", ...aim, 0);
    const { left, right, centre } = this.colours;
    buffer.updateFloat4("signalLeft", ...left, glow ? 1 : 0);
    buffer.updateFloat4("signalRight", ...right, 0);
    buffer.updateFloat4("signalCentre", ...centre, 0);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? "attribute signalLamp: f32;\nattribute signalState: f32;\nvarying vSignal: vec2f;"
          : "attribute float signalLamp; attribute float signalState; varying vec2 vSignal;",
        CUSTOM_VERTEX_MAIN_END: gpu
          ? "vertexOutputs.vSignal=vec2f(vertexInputs.signalLamp,vertexInputs.signalState);"
          : "vSignal=vec2(signalLamp,signalState);",
      };
    if (type !== "fragment") return null;
    const u = gpu ? "uniforms." : "",
      at = gpu ? "fragmentInputs.vSignal" : "vSignal",
      v3 = gpu ? "let" : "vec3",
      three = gpu ? "vec3f" : "vec3";
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: gpu
        ? "varying vSignal: vec2f;\nvar<private> signalLight: vec3f;"
        : "varying vec2 vSignal; vec3 signalLight;",
      // Lamps and states are whole numbers: each step is 1 for the matching one and 0 for the rest.
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        ${v3} signalIs=step(abs(${three}(${at}.x)-${three}(1.0,2.0,3.0)),${three}(0.5));
        ${v3} signalOn=step(abs(${three}(${at}.y)-${three}(1.0,2.0,3.0)),${three}(0.5));
        ${v3} signalLevel=${u}signalPatrol.rgb*signalOn.x+${u}signalAlarm.rgb*signalOn.y+${u}signalAim.rgb*signalOn.z;
        ${v3} signalTint=${u}signalLeft.rgb*signalIs.x+${u}signalRight.rgb*signalIs.y+${u}signalCentre.rgb*signalIs.z;
        signalLight=signalTint*dot(signalIs,signalLevel);
        surfaceAlbedo=mix(surfaceAlbedo,signalTint*0.035,step(0.5,${at}.x));
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `finalEmissive+=signalLight*${LENS.toFixed(2)};`,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: gpu
        ? `finalColor=mix(finalColor,vec4f(signalLight*${HALO.toFixed(2)},1.0),uniforms.signalLeft.w);`
        : `finalColor=mix(finalColor,vec4(signalLight*${HALO.toFixed(2)},1.0),signalLeft.w);`,
    };
  }
}

export interface SignalBar {
  /** Places the model: x across with +x the left lamp, forward -y, z up, metres. It stands at z = 0. */
  matrix: Matrix;
  state: SignalState;
}

/**
 * All light bars of one colour set in a scene, on ships, posts and gates alike, in one draw call.
 * Call `set` when bars come, go, move or change state, and `update` once a frame.
 */
export function createSignalBars(scene: Scene, colours: SignalColours) {
  const mesh = new Mesh("signal-light-bars", scene);
  const data = new VertexData();
  data.positions = bar.positions.map((v) => v * bar.scale);
  data.normals = bar.normals.map((v) => v / 127);
  data.indices = bar.indices;
  data.applyToMesh(mesh);
  mesh.setVerticesData("signalLamp", Float32Array.from(bar.lamps), false, 1);
  const material = new PBRMaterial("signal-light-bars", scene);
  material.albedoColor.set(0.02, 0.023, 0.03);
  material.metallic = 0.1;
  material.roughness = 0.38;
  mesh.material = material;
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.isPickable = false;
  mesh.isVisible = false;
  mesh.metadata = { role: "effect", signalLamps: true };
  const paint = new SignalPaint(material, colours);

  // Seed a 1-slot thin-instance buffer while hidden so WebGPU can prewarm
  // both main and glow pipelines during first-view before any lamp turns on.
  let matrices = Float32Array.from(Matrix.IdentityReadOnly.asArray()),
    states = new Float32Array(1);
  mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
  mesh.thinInstanceSetBuffer("signalState", states, 1, false);
  mesh.thinInstanceCount = 1;
  enqueueWebGPUPipelinePrewarm(scene, mesh, "first-view");
  let warmStartedMs: number | undefined;
  let warmDone = false;
  const glows = new Set<GlowLayer>();
  return {
    mesh,
    set(bars: readonly SignalBar[]) {
      if (!bars.length) {
        mesh.isVisible = false;
        mesh.thinInstanceCount = 0;
        return;
      }
      const grown = matrices.length < 16 * bars.length;
      if (grown) {
        matrices = new Float32Array(16 * bars.length);
        states = new Float32Array(bars.length);
      }
      for (const [i, b] of bars.entries()) {
        b.matrix.copyToArray(matrices, 16 * i);
        states[i] = row(b.state);
      }
      if (grown) {
        mesh.thinInstanceSetBuffer("matrix", matrices, 16, false);
        mesh.thinInstanceSetBuffer("signalState", states, 1, false);
      } else {
        mesh.thinInstanceBufferUpdated("matrix");
        mesh.thinInstanceBufferUpdated("signalState");
      }
      mesh.thinInstanceCount = bars.length;
      mesh.thinInstanceRefreshBoundingInfo(false);
      if (!warmDone) {
        const prewarm = getWebGPUPipelinePrewarm(scene);
        if (prewarm?.supported) {
          warmStartedMs ??= performance.now();
          if (
            !prewarm.ensureMeshReady([mesh], "scene") &&
            performance.now() - warmStartedMs < 1500
          ) {
            mesh.isVisible = false;
            return;
          }
        }
        warmDone = true;
      }
      mesh.isVisible = true;
    },
    update(serverMs: number, reduced: boolean) {
      paint.levels = ROWS.map((s) => signalLevels(s, serverMs, reduced));
    },
    /** Adds the soft light around the lamps. The lamps share one mesh, so it draws itself there. */
    glowIn(layer: GlowLayer) {
      if (glows.has(layer)) return;
      glows.add(layer);
      layer.addIncludedOnlyMesh(mesh);
      layer.referenceMeshToUseItsOwnMaterial(mesh);
      enqueueWebGPUPipelinePrewarm(scene, mesh, "first-view");
    },
    dispose() {
      for (const layer of glows) {
        layer.unReferenceMeshFromUsingItsOwnMaterial(mesh);
        layer.removeIncludedOnlyMesh(mesh);
      }
      mesh.dispose();
      material.dispose();
    },
  };
}
