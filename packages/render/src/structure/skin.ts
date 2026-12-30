/**
 * The detail maps of ship and station structure (issue #509): depth, dirt and worn
 * edges of the plates, drawn by `scripts/ship_structure_atlas.py`. Two pictures for
 * every ship; the paint of the faction comes from the corners of the mesh.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Scene } from "@babylonjs/core/scene";
import { keepForScene } from "../molded-plastic";

const SKIN_ROOT = "/assets/ship-structure/r002/";
export const SKIN_URLS = ["relief", "paint"].map(
  (name) => `${SKIN_ROOT}${name}.webp`,
);
export interface SkinOptions {
  /** Without them the plates are plain paint. */
  off?: boolean;
  /** The maps at half their size. */
  small?: boolean;
}
const chosen = new WeakMap<Scene, SkinOptions>(),
  loaded = new WeakMap<Scene, Texture[]>();
export function configureShipSkin(scene: Scene, options: SkinOptions) {
  chosen.set(scene, options);
}
export const shipSkinOptions = (scene: Scene): SkinOptions =>
  chosen.get(scene) ?? {};

function maps(scene: Scene) {
  let list = loaded.get(scene);
  if (!list) {
    const { small } = shipSkinOptions(scene);
    const ends: (() => void)[] = [];
    list = ["relief", "paint"].map((name) => {
      const map = new Texture(
        `${SKIN_ROOT}${name}${small ? "-1024" : ""}.webp`,
        scene,
        false,
        true,
        Texture.TRILINEAR_SAMPLINGMODE,
      );
      map.name = `ship-structure:${name}`;
      map.gammaSpace = false;
      map.wrapU = map.wrapV = Texture.CLAMP_ADDRESSMODE;
      // Plates are seen at a low angle from the deck.
      map.anisotropicFilteringLevel = 4;
      ends.push(keepForScene(map));
      return map;
    });
    loaded.set(scene, list);
    scene.onDisposeObservable.addOnce(() => {
      for (const end of ends) end();
      loaded.delete(scene);
    });
  }
  return list as [Texture, Texture];
}

class SkinDefines {
  SHIPSKIN = false;
  SKINWINDOW = false;
}
export class ShipSkin extends MaterialPluginBase {
  /** Paint of dark metal and of stripes in the maps. Linear. */
  private readonly relief: Texture;
  private readonly paint: Texture;
  constructor(
    material: PBRMaterial,
    private readonly options: SkinOptions = shipSkinOptions(
      material.getScene(),
    ),
    /** Paint of dark metal and of stripes in the maps, linear. A copy of the
     * material shares them. */
    readonly dark: [number, number, number] = [0.02, 0.022, 0.03],
    readonly second: [number, number, number] = [0.4, 0.02, 0.03],
    /** Every copy says which part of its picture it shows (`skinWindow`: factor and
     * shift, across and up): a leaf that is half in its wall is not squeezed. */
    private readonly windowed = false,
  ) {
    super(material, "ShipSkin", 189, new SkinDefines(), true, true);
    this.doNotSerialize = true;
    [this.relief, this.paint] = maps(material.getScene());
  }
  /** For `cloneShipMaterial`. */
  putOn(material: PBRMaterial) {
    return new ShipSkin(
      material,
      this.options,
      this.dark,
      this.second,
      this.windowed,
    );
  }
  override getClassName() {
    return "ShipSkin";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override prepareDefines(defines: MaterialDefines) {
    defines.SHIPSKIN = true;
    defines.SKINWINDOW = this.windowed;
  }
  override isReadyForSubMesh() {
    return (
      this.relief.isReadyOrNotBlocking() && this.paint.isReadyOrNotBlocking()
    );
  }
  override getAttributes(attributes: string[]) {
    attributes.push("shipSkin");
    if (this.windowed) attributes.push("skinWindow");
  }
  override getSamplers(samplers: string[]) {
    samplers.push("skinRelief", "skinPaint");
  }
  override getActiveTextures(textures: Texture[]) {
    textures.push(this.relief, this.paint);
  }
  override hasTexture(texture: Texture) {
    return texture === this.relief || texture === this.paint;
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: "skinDark", size: 4, type: "vec4" },
        { name: "skinSecond", size: 4, type: "vec4" },
      ],
      fragment:
        language === ShaderLanguage.GLSL
          ? "uniform vec4 skinDark; uniform vec4 skinSecond;"
          : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat4("skinDark", ...this.dark, 1);
    buffer.updateFloat4("skinSecond", ...this.second, 1);
    buffer.setTexture("skinRelief", this.relief);
    buffer.setTexture("skinPaint", this.paint);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: `${
          gpu
            ? "attribute shipSkin: vec2f;\nvarying vSkin: vec2f;"
            : "attribute vec2 shipSkin; varying vec2 vSkin;"
        }
#ifdef SKINWINDOW
${gpu ? "attribute skinWindow: vec4f;" : "attribute vec4 skinWindow;"}
#endif
`,
        CUSTOM_VERTEX_MAIN_END: `
#ifdef SKINWINDOW
${
  gpu
    ? "vertexOutputs.vSkin=vertexInputs.shipSkin*vertexInputs.skinWindow.xy+vertexInputs.skinWindow.zw;"
    : "vSkin=shipSkin*skinWindow.xy+skinWindow.zw;"
}
#else
${gpu ? "vertexOutputs.vSkin=vertexInputs.shipSkin;" : "vSkin=shipSkin;"}
#endif
`,
      };
    if (type !== "fragment") return null;
    const [f, v2, v3, v4] = gpu
        ? ["f32", "vec2f", "vec3f", "vec4f"]
        : ["float", "vec2", "vec3", "vec4"],
      set = (kind: string, name: string, value: string) =>
        gpu ? `var ${name}: ${kind}=${value};` : `${kind} ${name}=${value};`,
      input = gpu ? "fragmentInputs." : "",
      uniform = gpu ? "uniforms." : "",
      ddx = gpu ? "dpdx" : "dFdx",
      ddy = gpu ? "dpdy" : "dFdy",
      read = (map: string, at: string) =>
        gpu
          ? `textureSample(${map},${map}Sampler,${at})`
          : `texture2D(${map},${at})`;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: gpu
        ? `varying vSkin: vec2f;
           var skinReliefSampler: sampler; var skinRelief: texture_2d<f32>;
           var skinPaintSampler: sampler; var skinPaint: texture_2d<f32>;
           var<private> skinRough: f32;`
        : `varying vec2 vSkin; uniform sampler2D skinRelief; uniform sampler2D skinPaint;
           float skinRough;`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        ${set(v2, "skinAt", `${input}vSkin`)}
        ${set(v2, "skinDu", `${ddx}(skinAt)`)}
        ${set(v2, "skinDv", `${ddy}(skinAt)`)}
        ${set(v3, "skinPx", `${ddx}(${input}vPositionW)`)}
        ${set(v3, "skinPy", `${ddy}(${input}vPositionW)`)}
        ${set(v3, "skinQx", "cross(skinPy,normalW)")}
        ${set(v3, "skinQy", "cross(normalW,skinPx)")}
        ${set(v3, "skinT", "skinQx*skinDu.x+skinQy*skinDv.x")}
        ${set(v3, "skinB", "skinQx*skinDu.y+skinQy*skinDv.y")}
        ${set(f, "skinL", `sign(dot(skinPx,skinQx))*${gpu ? "inverseSqrt" : "inversesqrt"}(max(max(dot(skinT,skinT),dot(skinB,skinB)),1e-20))`)}
        skinT=skinT*skinL; skinB=skinB*skinL;
        ${set(v4, "skinR", read("skinRelief", "skinAt"))}
        ${set(v4, "skinP", read("skinPaint", "skinAt"))}
        ${set(v2, "skinN", "skinR.xy*2.0-1.0")}
        ${set(v3, "skinFlat", "normalW")}
        normalW=normalize(skinT*skinN.x+skinB*skinN.y+normalW*sqrt(max(1.0-dot(skinN,skinN),0.05)));
        ${set(f, "skinBare", "min(skinP.g,skinP.b)")}
        ${set(f, "skinTone", "skinP.r*2.0")}
        // Marks and dirt need more strength on strong colours than on pale ones.
        skinTone=max(0.0,1.0+(skinTone-1.0)*(2.1-1.8*clamp(dot(surfaceAlbedo,${v3}(0.6)),0.0,0.6)))*skinR.a;
        // Where paint came off: half metal, half the paint below, so it stays quiet.
        ${set(v3, "skinWorn", `mix(surfaceAlbedo*1.7+${v3}(0.012),${v3}(0.2,0.2,0.21),0.3+0.55*clamp(dot(surfaceAlbedo,${v3}(0.6))-0.1,0.0,1.0))`)}
        surfaceAlbedo=mix(mix(surfaceAlbedo,${uniform}skinDark.rgb,skinP.g-skinBare),${uniform}skinSecond.rgb,skinP.b-skinBare);
        surfaceAlbedo=mix(surfaceAlbedo+${v3}(0.05*max(skinP.r*2.0-1.0,0.0)),skinWorn,skinBare)*skinTone;
        skinRough=skinP.a;
#ifdef CABIN_BOUNCE
        // The light of a room is baked for flat plates: from above, a little aslant.
        cabinDiffuse=${input}vCabinLight.rgb*surfaceAlbedo*clamp(1.0+1.3*dot(normalW-skinFlat,${v3}(0.3,0.85,0.43)),0.35,1.7);
#endif`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: gpu
        ? "metallicRoughness=vec2f(metallicRoughness.x,skinRough);"
        : "metallicRoughness.g=skinRough;",
    };
  }
}
