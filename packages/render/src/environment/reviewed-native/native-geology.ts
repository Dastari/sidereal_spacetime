import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";

type Finish = "basalt" | "molten" | "geode" | "facet" | "fracture";

function geologyFinish(layout: string, role: string): Finish | undefined {
  if (layout === "volcanic-regional-geology") {
    if (
      ["basalt-dark", "basalt-cliff", "basalt-top", "sealed-rock"].includes(
        role,
      )
    )
      return "basalt";
    if (role === "molten-core" || role === "hot-vent") return "molten";
  }
  if (layout === "crystal-geology") {
    if (["dark-lilac-crust", "fracture-shadow", "cliff-edge"].includes(role))
      return "geode";
    if (role === "geode-fracture-magenta") return "fracture";
    if (
      [
        "crystal-violet",
        "crystal-magenta",
        "crystal-dark-facet",
        "crystal-bright-edge",
        "crystal-core-plane",
      ].includes(role)
    )
      return "facet";
  }
}

export function applyNativeGeology(
  material: PBRMaterial,
  layout: string,
  role: string,
) {
  const finish = geologyFinish(layout, role);
  if (finish) new NativeGeology(material, finish);
}

/** Local space follows the authored relief through rotation, scale and LOD.
 * No per-body updates, texture lookups or additional vertex streams. */
class NativeGeology extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private readonly finish: Finish,
  ) {
    super(
      material,
      "NativeGeology",
      184,
      { ["SIDEREAL_GEOLOGY_" + finish.toUpperCase()]: true },
      true,
      true,
    );
  }
  override getClassName() {
    return "NativeGeology";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const wgsl = language === ShaderLanguage.WGSL;
    const varying = wgsl
      ? "varying siderealStone: vec4f;"
      : "varying vec4 siderealStone;";
    const v = wgsl ? "vec3f" : "vec3";
    // The base constructor first enumerates injection keys before finish is assigned.
    // Register the full set then. Only rock surfaces interpolate local coordinates.
    if (this.finish && this.finish !== "basalt" && this.finish !== "geode") {
      if (type !== "fragment") return null;
      const colour = {
        molten: `finalEmissive *= ${v}(1.6,0.12,0.01); finalDiffuse *= ${v}(1.0,0.13,0.04);`,
        facet: `finalEmissive += surfaceAlbedo * ${v}(1.03,0.36,1.35);`,
        fracture: `finalEmissive *= ${v}(11.0,9.0,19.0);`,
      };
      return {
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: colour[this.finish],
      };
    }
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: varying,
        CUSTOM_VERTEX_MAIN_END: `${wgsl ? "vertexOutputs." : ""}siderealStone = ${wgsl ? "vec4f" : "vec4"}(positionUpdated, abs(dot(normalUpdated, normalize(positionUpdated))));`,
      };
    if (type !== "fragment") return null;
    const stone = wgsl ? "fragmentInputs.siderealStone" : "siderealStone";
    const vec = wgsl ? "let" : "vec3";
    const f = wgsl ? "let" : "float";
    const crystal = this.finish === "geode";
    // Intersect two folded fields. The coarser one supplies broad falloff and
    // a tapering core, while the finer branch dies out away from the fault.
    // Fade subpixel lines out as the projected planet shrinks.
    const spill = crystal ? "0.2,0.001,0.52" : "0.8,0.004,0.001";
    const hot = crystal ? "0.92,0.015,2.5" : "3.4,0.32,0.001";
    const surface = `
      ${vec} geoP = ${crystal ? `${stone}.zxy * 1.22 + ${v}(0.27,0.15,0.75)` : `${stone}.xyz * 0.87`};
      ${vec} geoFault = abs(fract(geoP.yzx * ${v}(5.8,7.3,6.1) + geoP.zxy * 2.6 + ${v}(0.1,0.47,0.25)) - ${v}(0.5));
      ${vec} geoCells = abs(fract(geoP * ${v}(2.1,2.25,1.8) + geoP.zxy * 1.25 + geoFault * 0.42) - ${v}(0.5));
      ${f} geoField = dot(geoCells, ${v}(1.0,-1.23,0.64)) - 0.116;
      ${f} geoBranch = dot(geoFault, ${v}(0.78,0.91,-1.14)) - 0.145;
      ${f} geoPixel = max(0.001, fwidth(geoField));
      ${f} geoWall = 1.0 - smoothstep(0.16,0.92,${stone}.w);
      ${f} geoLow = 1.0 - smoothstep(0.966,1.024,length(${stone}.xyz));
      ${f} geoGate = smoothstep(0.13,0.56,geoFault.x + geoCells.y * 0.35) * smoothstep(0.02,0.24,geoCells.z);
      ${f} geoWidth = 0.007 + 0.033 * geoGate * geoGate;
      ${f} geoCore = 1.0 - smoothstep(geoWidth * 0.15, geoWidth + geoPixel * 0.55, abs(geoField));
      ${f} geoSpill = 1.0 - smoothstep(0.01,0.28,abs(geoField));
      ${f} geoFork = 1.0 - smoothstep(0.0,0.015 + fwidth(geoBranch) * 0.5,abs(geoBranch));
      ${f} geoLight = geoGate * (1.0 - smoothstep(0.02,0.15,geoPixel));
      finalEmissive += ${v}(${spill}) *
        (geoSpill * geoSpill * geoGate + (0.065 + geoWall) * geoLow);
      finalEmissive += ${v}(${hot}) *
        geoLight * (geoCore + 0.7 * geoSpill * geoFork);
    `;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varying,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: surface,
    };
  }
}
