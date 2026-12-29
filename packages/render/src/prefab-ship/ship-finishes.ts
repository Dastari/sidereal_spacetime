import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  MOLDED_FINISH_KEY,
  SURFACE_FINISHES,
  type SurfaceFamily,
} from "../molded-plastic";
import { plainSurface } from "./ship-palette";

/** The solid surfaces that can share one material. The first one is the material's own finish. */
const SOLID = [
  "plastic-light",
  "plastic-dark",
  "plastic-colour",
  "metal",
  "rubber",
  "fabric",
  // Of people: see crew/joined-body.ts.
  "skin",
] as const satisfies readonly SurfaceFamily[];
/** Names that other code looks up to light, spin or dim a part keep their own material. */
const OWN = /^(emit_|scr_|SR_tex|glass|core|alarm|trace|ion|rotor|screen)/;

/** Row of the finish table for a kind of surface; the first for one that has none. */
export const finishRow = (family: SurfaceFamily) =>
  Math.max(0, (SOLID as readonly SurfaceFamily[]).indexOf(family));
/** Which row of the finish table a surface uses, or undefined if it needs its own material. */
export function solidFinish(material: PBRMaterial, family: SurfaceFamily) {
  const row = (SOLID as readonly SurfaceFamily[]).indexOf(family);
  return row >= 0 &&
    !OWN.test(material.name) &&
    !material.clearCoat.isEnabled &&
    material.metadata?.[MOLDED_FINISH_KEY] === family &&
    plainSurface(material)
    ? row
    : undefined;
}
/** Surfaces with different culling or blending settings never share. */
export const solidKey = (m: PBRMaterial) =>
  JSON.stringify([
    "solid",
    m.backFaceCulling,
    m.twoSidedLighting,
    m.transparencyMode,
    m.alphaMode,
    m.unlit,
  ]);
/** The two terms of Babylon's shader that have no hook of their own. */
export const REFLECTANCE = {
  gloss: "metallicReflectanceFactors\\.a;",
  base: "reflectivityColor\\.a\\*outParams\\.specularWeight;",
};

/** One material for all solid surfaces of the moving parts: each vertex names its finish. */
export class ShipFinishes extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, "ShipFinishes", 187, {}, true, true);
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "ShipFinishes";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    const v4 = gpu ? "vec4f" : "vec4",
      v3 = gpu ? "vec3f" : "vec3";
    const guard = (code: string) => `#ifdef VERTEXCOLOR\n${code}\n#endif\n`;
    const varyings = guard(
      gpu
        ? "varying vShipFinish: vec4f;\nvarying vShipReflect: vec3f;"
        : "varying vec4 vShipFinish; varying vec3 vShipReflect;",
    );
    if (type === "vertex") {
      const n = SOLID.length,
        own = SURFACE_FINISHES[SOLID[0]];
      const rows = (values: (name: SurfaceFamily) => number[], v: string) =>
        SOLID.map((f) => `${v}(${values(f).map((x) => x.toFixed(6))})`).join();
      // Metal, roughness, then studio and highlight strength relative to the material's own.
      const finish = rows((name) => {
        const f = SURFACE_FINISHES[name];
        return [
          f.metallic,
          f.roughness,
          f.environment / own.environment,
          f.specular / own.specular,
        ];
      }, v4);
      // Reflectance, 1 where the theme's gloss applies, index of refraction.
      const reflect = rows((name) => {
        const { ior } = SURFACE_FINISHES[name];
        return [
          ((ior - 1) / (ior + 1)) ** 2,
          name.startsWith("plastic") ? 1 : 0,
          ior,
        ];
      }, v3);
      const out = gpu ? "vertexOutputs." : "";
      return {
        CUSTOM_VERTEX_DEFINITIONS: varyings,
        CUSTOM_VERTEX_MAIN_END: guard(
          (gpu
            ? `var shipFinish = array<vec4f,${n}>(${finish});
               var shipReflect = array<vec3f,${n}>(${reflect});
               let shipRow = clamp(i32(round((1.0-vertexInputs.color.a)*16.0)),0,${n - 1});`
            : `vec4 shipFinish[${n}] = vec4[${n}](${finish});
               vec3 shipReflect[${n}] = vec3[${n}](${reflect});
               int shipRow = clamp(int(floor((1.0-color.a)*16.0+0.5)),0,${n - 1});`) +
            `\n${out}vShipFinish=shipFinish[shipRow];\n${out}vShipReflect=shipReflect[shipRow];`,
        ),
      };
    }
    if (type !== "fragment") return null;
    const f = gpu ? "fragmentInputs." : "";
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varyings,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
        ${gpu ? "var shipF0: f32" : "float shipF0"}=reflectivityColor.a;
        ${gpu ? "var shipGloss: f32" : "float shipGloss"}=1.0;
        ${guard(`metallicRoughness=${f}vShipFinish.xy;
        shipF0=${f}vShipReflect.x; shipGloss=${f}vShipReflect.y; ior=${f}vShipReflect.z;`)}`,
      [`!${REFLECTANCE.gloss}`]:
        "mix(1.0,metallicReflectanceFactors.a,shipGloss);",
      [`!${REFLECTANCE.base}`]: "shipF0*outParams.specularWeight;",
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: guard(`#ifdef REFLECTION
        finalIrradiance*=${f}vShipFinish.z;
        finalRadianceScaled*=${f}vShipFinish.z;
#endif
#ifdef SPECULARTERM
        finalSpecularScaled*=${f}vShipFinish.w;
#endif`),
    };
  }
}
/** Babylon's clone leaves plugins like this one out, and the copy would be plain plastic. */
export function cloneShipMaterial(source: PBRMaterial, name = source.name) {
  const copy = source.clone(name);
  if (hasShipFinishes(source)) new ShipFinishes(copy);
  // The detail maps of ship structure and the one surface material, which this small file does not load.
  for (const name of ["ShipSkin", "Surface"]) {
    const plugin = source.pluginManager?.getPlugin(name) as
      { putOn?(material: PBRMaterial): unknown } | null | undefined;
    plugin?.putOn?.(copy);
  }
  return copy;
}
export const hasShipFinishes = (material: PBRMaterial) =>
  !!material.pluginManager?.getPlugin("ShipFinishes");
