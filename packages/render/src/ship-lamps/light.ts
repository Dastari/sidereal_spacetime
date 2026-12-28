/** The lamps light everything that light falls on: rocks, hulls, stations, people. One plugin on every
 * material, always in the shader, so nothing is built when a lamp goes on. */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { RegisterMaterialPlugin } from "@babylonjs/core/Materials/materialPluginManager";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Scene } from "@babylonjs/core/scene";
import { lampShader } from "./shader";

const NAME = "ShipLamps";
/** Pictures of light and far bodies. */
const UNLIT_ROLES = new Set(["effect", "planet"]);
export const litByLamps = (
  mesh: Pick<AbstractMesh, "metadata">,
  material: object,
) =>
  !UNLIT_ROLES.has(mesh.metadata?.role) &&
  mesh.metadata?.shipLamps !== false &&
  !(material as { disableLighting?: boolean }).disableLighting &&
  !(material as { unlit?: boolean }).unlit;

class LampLight extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, NAME, 303, { SHIP_LAMPS: false });
    this.doNotSerialize = true;
    this._enable(true);
  }
  override getClassName() {
    return NAME;
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override prepareDefines(
    defines: MaterialDefines,
    _scene: Scene,
    mesh: AbstractMesh,
  ) {
    defines.SHIP_LAMPS = litByLamps(mesh, this._material);
    // The sun of the ships and that of the nearest globe differ in how finely shadows are read. No ship
    // throws one on a globe, so all globes read them the second way: half as many shaders.
    if (mesh.metadata?.role === "planet" && defines.SHADOWPCF0)
      defines.SHADOWLOWQUALITY0 = true;
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    if (type !== "fragment") return null;
    const gpu = language === ShaderLanguage.WGSL,
      count = gpu ? "scene.lampsCount.x" : "lampsCount.x",
      at = gpu ? "fragmentInputs.vPositionW" : "vPositionW",
      only = (code: string) => `
#ifdef SHIP_LAMPS
#ifdef NORMAL
${code}
#endif
#endif
`;
    // Over what the picture shows there already, so that it can stay below white.
    const add = (color: string, paint: string, gloss: string) =>
      only(
        `if (${count} > 0.0) { ${color} = ${gpu ? "vec4f" : "vec4"}(lampLight(${at}, normalW, viewDirectionW, ${paint}, ${gloss}, ${color}.rgb), ${color}.a); }`,
      );
    if (this._material.getClassName() === "StandardMaterial")
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: only(lampShader(gpu)),
        CUSTOM_FRAGMENT_BEFORE_FOG: add("color", "baseColor.rgb", "0.05"),
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: only(lampShader(gpu)),
      CUSTOM_FRAGMENT_BEFORE_FOG: add(
        "finalColor",
        "surfaceAlbedo",
        "0.3 * clamp(1.0 - roughness, 0.0, 1.0)",
      ),
    };
  }
}

const lit = new WeakSet<Scene>();
/** Call before the scene's first material is made. */
export function lightMaterials(scene: Scene) {
  lit.add(scene);
  // Registered per process, so other scenes are left alone.
  RegisterMaterialPlugin(NAME, (material) =>
    lit.has(material.getScene()) &&
    /^(PBR|Standard)Material$/.test(material.getClassName())
      ? new LampLight(material)
      : null,
  );
}
