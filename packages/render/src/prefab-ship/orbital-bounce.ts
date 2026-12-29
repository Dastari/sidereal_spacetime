import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Playback } from "../orbital-motion";
import { DARK_ROOM, toDark } from "./running-dark";

const receivers = new WeakSet<AbstractMesh>();
/** A piece that was cut out of a mesh takes the light of the cabin as that does. */
export function bouncesLike(whole: AbstractMesh, piece: AbstractMesh) {
  if (receivers.has(whole)) receivers.add(piece);
}
// Pack four channels for cool, warm, monitor and
// ambient visibility. The independent supply/display envelopes are uniforms.
// This keeps the bake valid across a hit, brownout or dark computer.
export class CabinBounce extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    readonly controls: Playback,
  ) {
    super(material, "CabinBounce", 186, { CABIN_BOUNCE: false }, true, false);
    this.doNotSerialize = true;
    // Update cabin uniforms via hardBindForSubMesh when power, dark or palette
    // values change so static interior materials can stay frozen in steady state.
    this.registerForExtraEvents = true;
    this._enable(true);
  }
  override getClassName() {
    return "CabinBounce";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override prepareDefines(
    defines: MaterialDefines & {
      CABIN_BOUNCE?: boolean;
    },
    _scene: unknown,
    mesh: AbstractMesh,
  ) {
    defines.CABIN_BOUNCE =
      receivers.has(mesh) && mesh.isVerticesDataPresent("cabinWeights");
  }
  override getAttributes(
    attributes: string[],
    _scene: unknown,
    mesh: AbstractMesh,
  ) {
    if (receivers.has(mesh) && mesh.isVerticesDataPresent("cabinWeights"))
      attributes.push("cabinWeights");
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: "cabinWarm", size: 3, type: "vec3" },
        { name: "cabinCool", size: 3, type: "vec3" },
        { name: "cabinCeiling", size: 1, type: "float" },
        { name: "cabinDisplay", size: 1, type: "float" },
      ],
      vertex:
        language === ShaderLanguage.GLSL
          ? "uniform vec3 cabinWarm, cabinCool; uniform float cabinDisplay, cabinCeiling;"
          : "",
    };
  }
  warm: readonly number[] = [0, 0, 0];
  cool: readonly number[] = [0, 0, 0];
  private lastBuf: UniformBuffer | null = null;
  private lastCeiling = NaN;
  private lastWr = NaN;
  private lastWg = NaN;
  private lastWb = NaN;
  private lastCr = NaN;
  private lastCg = NaN;
  private lastCb = NaN;
  private lastDisplay = NaN;
  private applyUniforms(buffer: UniformBuffer, force: boolean) {
    const c = this.controls;
    const power = c.state === "off" ? 0 : (c.supply ?? 1);
    // Diffuse ceiling panels and emergency floor lights share the ship's
    // supply envelope. The bake already carries contact and normal shading.
    const dark = c.darkRooms ?? 0,
      low = c.low ?? DARK_ROOM.low,
      // Without power the emergency strips still glow on cells of their own.
      dim = Math.max(power, DARK_ROOM.cells * (c.unlit ?? 0));
    const ceiling = toDark(0.19 + 0.89 * power, DARK_ROOM.ceiling, dark);
    const wr = toDark(
      this.warm[0] * power,
      low[0]! * DARK_ROOM.warm * dim,
      dark,
    );
    const wg = toDark(
      this.warm[1] * power,
      low[1]! * DARK_ROOM.warm * dim,
      dark,
    );
    const wb = toDark(
      this.warm[2] * power,
      low[2]! * DARK_ROOM.warm * dim,
      dark,
    );
    const cr = toDark(
      this.cool[0] * power,
      low[0]! * DARK_ROOM.cool * dim,
      dark,
    );
    const cg = toDark(
      this.cool[1] * power,
      low[1]! * DARK_ROOM.cool * dim,
      dark,
    );
    const cb = toDark(
      this.cool[2] * power,
      low[2]! * DARK_ROOM.cool * dim,
      dark,
    );
    const display = c.state === "off" ? 0 : (c.display ?? power);
    if (
      !force &&
      buffer.useUbo &&
      buffer.isSync &&
      this.lastBuf === buffer &&
      this.lastCeiling === ceiling &&
      this.lastWr === wr &&
      this.lastWg === wg &&
      this.lastWb === wb &&
      this.lastCr === cr &&
      this.lastCg === cg &&
      this.lastCb === cb &&
      this.lastDisplay === display
    )
      return;
    this.lastBuf = buffer;
    this.lastCeiling = ceiling;
    this.lastWr = wr;
    this.lastWg = wg;
    this.lastWb = wb;
    this.lastCr = cr;
    this.lastCg = cg;
    this.lastCb = cb;
    this.lastDisplay = display;
    buffer.updateFloat("cabinCeiling", ceiling);
    buffer.updateFloat3("cabinWarm", wr, wg, wb);
    buffer.updateFloat3("cabinCool", cr, cg, cb);
    buffer.updateFloat("cabinDisplay", display);
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    this.applyUniforms(buffer, true);
  }
  override hardBindForSubMesh(buffer: UniformBuffer) {
    this.applyUniforms(buffer, false);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const wgsl = language === ShaderLanguage.WGSL;
    const u = wgsl ? "uniforms." : "",
      v = wgsl ? "vertexOutputs." : "",
      f = wgsl ? "fragmentInputs." : "";
    const varying = wgsl
      ? "varying vCabinLight: vec4f;"
      : "varying vec4 vCabinLight;";
    const guard = (code: string) =>
      `#ifdef CABIN_BOUNCE
${code}
#endif
`;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: guard(
          varying +
            "\n" +
            (wgsl
              ? "attribute cabinWeights: vec4f;"
              : "attribute vec4 cabinWeights;"),
        ),
        CUSTOM_VERTEX_MAIN_END: guard(`
        ${wgsl ? "let cabin = vertexInputs.cabinWeights" : "vec4 cabin = cabinWeights"};
        ${v}vCabinLight = ${wgsl ? "vec4f" : "vec4"}(
          (1.0 - step(0.99, cabin.a)) * ${u}cabinCeiling * ${wgsl ? "vec3f" : "vec3"}(0.89,0.94,1.0) +
          cabin.r * ${u}cabinCool + cabin.g * ${u}cabinWarm +
          cabin.b * ${u}cabinDisplay * ${wgsl ? "vec3f" : "vec3"}(0.02,0.56,1.0), cabin.a);
        if (cabin.a < 0.0) {
          ${v}vCabinLight = ${wgsl ? "vec4f" : "vec4"}(
            (1.0-step(0.99,-cabin.a)) * ${u}cabinCeiling *
            (${wgsl ? "vec3f" : "vec3"}(1.85,0.15,0.13) +
             (cabin.r+cabin.g)*${wgsl ? "vec3f" : "vec3"}(2.8,0.08,0.02)),cabin.a);
        }`),
      };
    if (type === "fragment")
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: guard(varying),
        // Leave Babylon's vertex colour, alpha and palette path untouched.
        // Sample pigment before the metallic workflow removes specular energy.
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: guard(`
          surfaceAlbedo *= abs(${f}vCabinLight.a);
          ${wgsl ? "var cabinDiffuse: vec3f" : "vec3 cabinDiffuse"} = ${f}vCabinLight.rgb * surfaceAlbedo;`),
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: guard(
          `if (${f}vCabinLight.a < -0.99) {
            finalEmissive = ${wgsl ? "vec3f" : "vec3"}(1.0,0.012,0.003) *
              max(max(finalEmissive.r,finalEmissive.g),finalEmissive.b);
          }
          finalEmissive += cabinDiffuse;`,
        ),
      };
    return null;
  }
}
const plugins = new WeakMap<PBRMaterial, CabinBounce>();
export function bindCabinBounce(
  mesh: AbstractMesh,
  material: PBRMaterial,
  controls: Playback,
  warm: readonly number[],
  cool: readonly number[],
) {
  receivers.add(mesh);
  let plugin = plugins.get(material);
  if (!plugin) {
    plugin = new CabinBounce(material, controls);
    plugins.set(material, plugin);
  }
  plugin.warm = warm;
  plugin.cool = cool;
}

// PBR receivers keep their baked weights. A palette switch only changes the
// light colours, and never walks or reuploads the static vertex buffers.
export function tintCabinBounce(
  material: PBRMaterial,
  warm: readonly number[],
  cool: readonly number[],
) {
  const plugin = plugins.get(material);
  if (plugin) {
    plugin.warm = warm;
    plugin.cool = cool;
  }
}

// Material cloning deliberately skips non-serializable plugins. Preserve the
// colour decoding and shared power controls on the separated cabin paint.
export function copyCabinBounce(
  mesh: AbstractMesh,
  source: PBRMaterial,
  copy: PBRMaterial,
) {
  const plugin = plugins.get(source);
  if (plugin && receivers.has(mesh))
    bindCabinBounce(mesh, copy, plugin.controls, plugin.warm, plugin.cool);
}
