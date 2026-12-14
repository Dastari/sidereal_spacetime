import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";

type Finish =
  | "glacier"
  | "sandstone"
  | "regolith"
  | "mineral"
  | "corrosion"
  | "brine"
  | "water"
  | "reef"
  | "grass"
  | "canopy"
  | "coast"
  | "basalt"
  | "molten"
  | "geode"
  | "facet"
  | "fracture";

function geologyFinish(layout: string, role: string): Finish | undefined {
  if (
    layout === "single-glacial-cut-diagnostic" &&
    [
      "powder-snow",
      "pale-ice-edge",
      "cobalt-ice",
      "cyan-ice-face",
      "deep-ice",
    ].includes(role)
  )
    return "glacier";
  if (
    layout === "ocean-island-geology" ||
    layout === "temperate-native-continents"
  ) {
    if (role === "deep-cobalt") return "water";
    if (role.endsWith("shallow-turquoise") || role.endsWith("shelf-blue"))
      return "reef";
    if (role.endsWith("plateau-green")) return "grass";
    if (role === "canopy-bright" || role === "canopy-dark") return "canopy";
    if (
      role.endsWith("coastal-rock") ||
      role.endsWith("coastal-stratum") ||
      role.endsWith("cliff-shadow") ||
      role.endsWith("pale-beach")
    )
      return "coast";
  }
  if (
    layout === "desert-geology" &&
    [
      "sand-cream",
      "sand-peach",
      "mesa-rust",
      "canyon-burgundy",
      "mesa-cap",
      "sandstone-light",
    ].includes(role)
  )
    return "sandstone";
  if (layout === "rocky-crater-geology") {
    if (role === "warm-mineral") return "mineral";
    if (
      [
        "regolith-lilac",
        "sunlit-rim",
        "dark-cavity",
        "fractured-side",
        "pale-fracture",
      ].includes(role)
    )
      return "regolith";
  }
  if (
    layout === "connected-toxic-crust" &&
    [
      "toxic-dark-plateau",
      "weathered-olive-rock",
      "chimney-wall",
      "deep-chemical-cleft",
      "chimney-cap",
      "chemical-crust",
    ].includes(role)
  )
    return "corrosion";
  if (
    layout === "connected-toxic-crust" &&
    ["chemical-liquid", "chemical-shallow", "chemical-active"].includes(role)
  )
    return "brine";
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

/** Copy the exact shader key when prewarming the opaque refraction pass. */
export function copyNativeGeology(source: PBRMaterial, target: PBRMaterial) {
  const plugin = source.pluginManager?.getPlugin("NativeGeology");
  if (plugin instanceof NativeGeology) new NativeGeology(target, plugin.finish);
}

/** Local space follows the authored relief through rotation, scale and LOD.
 * No per-body updates, texture lookups or additional vertex streams. */
class NativeGeology extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    readonly finish: Finish,
  ) {
    super(
      material,
      "NativeGeology",
      184,
      { ["SIDEREAL_GEOLOGY_" + finish.toUpperCase()]: true },
      true,
      true,
    );
    // Babylon would otherwise parse this app-local plugin through its global
    // class registry, without the finish required to build its defines.
    this.doNotSerialize = true;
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
    // Register the full set then. Simple colour grades skip the vertex stage.
    if (this.finish === "molten" || this.finish === "fracture") {
      if (type !== "fragment") return null;
      const colour = {
        molten: `finalEmissive *= ${v}(1.6,0.12,0.01); finalDiffuse *= ${v}(1.0,0.13,0.04);`,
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
    const rim = `
      ${f} geoEdge = max(0.0, 1.0 - abs(dot(normalW,viewDirectionW)));
      ${f} geoRim = geoEdge * geoEdge * geoEdge;
    `;
    const grain = `
      ${vec} geoTile = floor(${stone}.xyz * 73.0);
      ${f} geoNoise = fract(dot(geoTile,geoTile.zxy * ${v}(1.73,2.31,0.79) + geoTile * 0.073 + ${v}(0.237,0.462,0.794))*0.391);
      ${f} geoFade = 1.0 - smoothstep(0.009,0.029,length(fwidth(${stone}.xyz)));
      ${f} geoGrain = (geoNoise - 0.5)*geoFade;
    `;
    const contrast =
      this.finish === "basalt"
        ? ""
        : `
       ${f} geoSun = smoothstep(0.008,0.24,dot(finalDiffuse,${v}(0.28,0.54,0.18)));
       finalColor = ${wgsl ? "vec4f" : "vec4"}(finalColor.rgb * (0.49 + 0.74*geoSun) + finalEmissive * 0.48 * (1.0 - geoSun), finalColor.a);
    `;
    // Two folded fields break up broad exposed faces with short terraces.
    // Keep the narrow lip on the high side of the cut and fade it below a
    // pixel. Sampling object positions makes seams and LOD changes continuous.
    const erosion = `
      ${vec} geoPlate = abs(fract(${stone}.xyz * ${v}(4.8,6.1,5.4) + ${stone}.yzx * 1.67) - ${v}(0.5));
      ${vec} geoRock = abs(fract(geoTile * ${v}(0.24,0.18,0.28) + geoPlate * 0.8) - ${v}(0.5));
      ${f} geoCut = dot(geoPlate,${v}(0.56,0.81,-0.38)) +
        dot(geoRock,${v}(0.34,0.29,-0.51)) + 0.14 * geoGrain;
      ${f} geoWidth = clamp(fwidth(geoCut) * 0.45,0.02,0.16);
      ${f} geoPit = (1.0-smoothstep(0.065-geoWidth,0.065+geoWidth,geoCut))*geoFade;
      ${f} geoLip = (1.0-smoothstep(0.012,0.048+geoWidth,abs(geoCut-0.134)))*geoFade;
    `;
    // The radial distance separates the tops from the low cliffs and
    // preserves individual strata as the camera moves across each chart.
    const finishes = {
      // Sampling along a unit radius carries a vertical run of blue ice
      // through the cut. The second, smaller grain breaks up snow on top.
      glacier: `${rim}${grain}
        ${f} geoTop = smoothstep(0.45,0.9,${stone}.w);
        ${f} geoHeight = smoothstep(0.87,1.07,length(${stone}.xyz));
        ${f} geoSnow = smoothstep(0.09,0.68,surfaceAlbedo.r) * (0.46 + 0.54 * geoTop);
        ${vec} geoBlock = floor(normalize(${stone}.xyz) * 44.0);
        ${f} geoChip = fract(dot(geoBlock,geoBlock.yzx*${v}(0.36,0.92,0.58) + ${v}(0.49,0.277,0.713)));
        ${f} geoBreak = geoFade * smoothstep(0.84,0.97,geoChip + 0.19 * geoGrain);
        finalDiffuse *= mix(${v}(0.033,0.54,1.43),${v}(1.08,0.87,1.49),geoSnow)
          * (1.0 + geoGrain * 0.32 - geoBreak * 0.84);
        finalEmissive += mix(${v}(0.002,0.11,0.58),${v}(0.15,0.092,0.29),geoSnow)
          * (0.011 + geoHeight * 0.48) * (0.91 + geoGrain * 0.19 - 0.69 * geoBreak);
        ${f} geoFrost = smoothstep(0.18,0.71,geoHeight + 0.12 * geoGrain) * geoTop * (1.0 - geoSnow);
        finalEmissive += ${v}(0.20,0.19,0.38) * geoFrost * (1.0 - 0.55 * geoBreak);
        finalEmissive += ${v}(0.017,0.68,1.62) * geoHeight * (geoRim + 1.5 * geoBreak * (1.0 - geoTop));`,
      sandstone: `${rim}${grain}${erosion}
        ${f} geoTop = smoothstep(0.37,0.9,${stone}.w);
        ${f} geoHeight = length(${stone}.xyz);
        ${f} geoBed = fract(geoHeight*31.0 + geoGrain * 0.11);
        ${f} geoShelves = smoothstep(1.006,1.063,geoHeight) * (1.0-smoothstep(1.12,1.24,geoHeight));
        ${vec} geoPebble = floor(${stone}.xyz * 32.0);
        ${f} geoOxide = fract(dot(geoPebble,geoPebble.yzx*${v}(0.36,0.92,0.58) + ${v}(0.49,0.277,0.713)));
        ${vec} geoLayer = abs(fract(${stone}.xyz * ${v}(2.55,2.11,3.05) + ${stone}.yzx*0.73)-${v}(0.5));
        ${f} geoDune = abs(fract(${stone}.y*2.32 + ${stone}.x*.22 + dot(geoLayer,${v}(.32,-.26,.38))+.049*geoGrain)-.5);
        ${f} geoSediment = (1.0-smoothstep(.093,.195,geoDune)) * (1.0-smoothstep(1.01,1.092,geoHeight));
        finalDiffuse *= mix(${v}(0.65,0.195,0.61),${v}(1.42,0.856,0.53),geoTop)
          * mix(${v}(1.0),${v}(0.745,0.092,0.179),geoShelves)
          * mix(${v}(1.0),${v}(0.73,0.139,0.222),geoSediment)
          * (1.05 + geoGrain * 0.25 + (geoBed-0.5)*(1.0-geoTop)*geoFade*0.62)
          * (1.0 - geoFade * 0.86 * smoothstep(0.835,1.005,geoOxide + 0.15*geoGrain));
        finalDiffuse *= ${v}(1.0) + geoLip * ${v}(0.34,0.3,0.16) - geoPit * ${v}(0.52,0.88,0.79);
        finalEmissive += ${v}(1.32,0.37,0.046)*geoRim*(0.07 + geoTop);
        finalEmissive += ${v}(0.013,0.002,0.032) * (0.23 + geoTop*0.63 + geoGrain*0.32);`,
      regolith: `${rim}${grain}${erosion}
        ${f} geoWall = 1.0 - smoothstep(0.42,0.87,${stone}.w);
        ${vec} geoVein = abs(fract(${stone}.xyz * ${v}(2.2,3.5,2.8) + ${stone}.yzx) - ${v}(0.5));
        ${f} geoOre = smoothstep(0.41,0.69,dot(geoVein,${v}(-0.57,0.95,0.82)) + 0.09*geoGrain);
        finalDiffuse *= ${v}(1.34,1.10,1.23)*(0.78 + geoGrain*0.38 + 0.65 * geoLip - 0.61 * geoPit);
        finalEmissive += ${v}(0.024,0.019,0.036) * geoLip * smoothstep(0.0,0.37,geoGrain);
        finalEmissive += ${v}(0.93,0.072,0.003) * geoWall * geoOre * smoothstep(0.93,1.005,length(${stone}.xyz));
        finalEmissive += ${v}(0.11,0.12,0.72)*geoRim*(0.13+${stone}.w);`,
      mineral: `${grain}
        finalDiffuse *= ${v}(1.0,0.23,0.03);
        finalEmissive += ${v}(2.36,0.29,0.003)*(0.72+geoGrain*0.92);`,
      corrosion: `${rim}${grain}
        ${vec} geoStain = abs(fract(${stone}.xyz*${v}(3.7,2.9,2.1) + ${stone}.zxy*1.6) - ${v}(0.5));
        ${f} geoWet = smoothstep(0.28,0.67,dot(geoStain,${v}(0.89,-0.43,1.12)) + 0.16*geoGrain);
        ${f} geoTop = smoothstep(0.19,0.86,${stone}.w);
        finalDiffuse *= ${v}(1.22,1.63,1.56)*(0.92 + geoGrain*0.82 + geoTop*0.8);
        finalEmissive += ${v}(0.27,0.66,0.004)*(geoRim * 0.38 + geoWet * (0.049 + geoTop * 0.57));`,
      brine: `${grain}
        ${vec} geoPool = floor(${stone}.xyz * 25.0) * 0.04;
        ${vec} geoSalt = abs(fract(geoPool * ${v}(3.6, 5.7, 3.0) + geoPool.yzx * 1.9) - ${v}(0.5));
        ${f} geoBloom = smoothstep(0.24,0.66,dot(geoSalt,${v}(0.68,0.94,-0.35)) + geoGrain * 0.22);
        finalDiffuse *= ${v}(0.66,0.9,1.0) * (0.67 + geoBloom * 0.62 + geoGrain * 0.26);
        finalEmissive += ${v}(0.26,0.41,0.001) * geoBloom * geoBloom;`,
      water: `${rim}${grain}
        finalDiffuse *= ${v}(0.052,2.14,1.47) * (0.76 + geoGrain * 0.37);
        finalEmissive += ${v}(0.006,0.54,1.35) * (1.28 * geoRim + max(0.0,geoGrain - 0.47)*5.8);
        finalEmissive += ${v}(0.72,1.54,1.97) * (geoRim * geoRim);`,
      reef: `${rim}${grain}
        finalDiffuse *= ${v}(0.11,1.34,1.54) * (1.0 + geoGrain * 0.62);
        finalEmissive += ${v}(0.002,0.43,0.63) * (0.7 + geoRim + geoGrain);`,
      grass: `${grain}
        finalDiffuse *= ${v}(0.61,1.04,0.53) * (0.86 + geoGrain * 0.49);
        finalEmissive += ${v}(0.046,0.057,0.001)*smoothstep(0.68,0.99,${stone}.w);
        finalEmissive += ${v}(0.26,0.63,0.006) * max(0.0,geoGrain-0.37);`,
      canopy: `${grain}
        ${f} geoSunLeaf = smoothstep(0.58,0.96,${stone}.w);
        finalDiffuse *= mix(${v}(0.024,0.54,0.31),${v}(0.55,1.88,0.078),geoSunLeaf)*(0.89 + geoGrain * 0.43);
        finalEmissive += ${v}(0.43,0.77,0.008) * geoSunLeaf * geoSunLeaf * (0.59 + geoGrain);`,
      coast: `${grain}
        finalDiffuse *= ${v}(1.55,1.18,0.91) * (0.94 + geoGrain * 0.95);
        finalEmissive += ${v}(0.07,0.035,0.009) * max(0.0,geoGrain);`,
      facet: `${rim}
        ${f} geoTip = smoothstep(1.1,1.39,length(${stone}.xyz));
        finalEmissive += surfaceAlbedo * ${v}(0.75,0.21,1.3) + ${v}(0.48,0.003,1.23) * (0.31*geoTip+1.15*geoRim);
        finalEmissive += ${v}(1.1,0.42,1.92) * geoTip * geoTip * (smoothstep(0.4,0.77,${stone}.w) * 0.47 + geoRim);`,
    };
    if (this.finish && this.finish !== "basalt" && this.finish !== "geode")
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: varying,
        CUSTOM_FRAGMENT_BEFORE_FOG:
          this.finish === "sandstone"
            ? contrast +
              `
            ${vec} geoShadow = mix(${v}(1.),${v}(0.66,0.31,0.53), (1.0-geoSun) * (geoShelves + (1.0 - geoShelves)*0.74*(1.0-geoTop)));
            finalColor = ${wgsl ? "vec4f" : "vec4"}(finalColor.rgb * geoShadow,finalColor.a);`
            : contrast,
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: finishes[this.finish],
      };
    const crystal = this.finish === "geode";
    // Taper the hot core inside each broad fault. Only allow secondary
    // cracks on one side of the fault to avoid bright four-way crossings.
    // Fade subpixel lines out as the projected planet shrinks.
    const spill = crystal ? "0.22,0.001,0.58" : "0.8,0.004,0.001";
    const hot = crystal ? "0.92,0.015,2.5" : "4.2,0.43,0.001";
    const surface = `
      ${vec} geoP = ${crystal ? `${stone}.zxy * 1.22 + ${v}(0.27,0.15,0.75)` : `${stone}.xyz * 0.87`};
      ${vec} geoFault = abs(fract(geoP.yzx * ${v}(5.6,6.7,6.15) + geoP.zxy * 1.6 + ${v}(0.1,0.47,0.25)) - ${v}(0.5));
      ${vec} geoCells = abs(fract(geoP * ${v}(2.05,2.08,1.68) + geoP.zxy * 0.92 + geoFault * 0.32) - ${v}(0.5));
      ${f} geoField = dot(geoCells, ${v}(1.0,-0.63,0.35)) - 0.173;
      ${f} geoBranch = dot(geoFault, ${v}(1.12,0.49,-0.38)) - 0.335 + geoField * 0.26;
      ${f} geoPixel = max(0.001, fwidth(geoField));
      ${f} geoWall = 1.0 - smoothstep(0.16,0.92,${stone}.w);
      ${f} geoLow = 1.0 - smoothstep(0.966,1.024,length(${stone}.xyz));
      ${f} geoGate = smoothstep(0.05,0.46,geoCells.y + geoFault.z * 0.32) * smoothstep(0.07,0.28,geoCells.z);
      ${f} geoWidth = 0.004 + 0.018 * geoGate * geoGate;
      ${f} geoCore = 1.0 - smoothstep(geoWidth * 0.15, geoWidth + geoPixel * 0.55, abs(geoField));
      ${f} geoSpill = 1.0 - smoothstep(0.01,0.21,abs(geoField));
      ${f} geoFork = 1.0 - smoothstep(0.0,0.015 + fwidth(geoBranch) * 0.5,abs(geoBranch));
      ${f} geoSpur = geoSpill * geoFork * smoothstep(-0.012,0.007,geoField);
      ${f} geoLight = geoGate * (1.0 - smoothstep(0.02,0.15,geoPixel));
      finalEmissive += ${v}(${spill}) *
        (geoSpill * geoSpill * geoGate + (0.065 + geoWall) * geoLow);
      finalEmissive += ${v}(${hot}) *
        geoLight * (geoCore + 0.61 * geoSpur);
    `;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varying,
      CUSTOM_FRAGMENT_BEFORE_FOG: contrast,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: crystal
        ? `${rim}${grain}
        finalDiffuse *= ${v}(0.71,0.46,1.02)*(0.82 + geoGrain + 0.42*smoothstep(0.02,0.16,finalDiffuse.b));
        finalEmissive += ${v}(0.16,0.001,0.38)*geoRim;
        ${surface}`
        : surface,
    };
  }
}
