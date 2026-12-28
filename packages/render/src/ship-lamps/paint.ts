import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { Material } from "@babylonjs/core/Materials/material";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { componentPaint } from "@sidereal/content/ship-component-paint";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";

export const PAINT_SLOTS = ["primary", "secondary", "trim", "accent"];
export const CHANNELS = ["lampRed", "lampGreen", "lampBlue"];
const paints = new Map<string, Float32Array[]>();

/** One row per colour channel. A negative entry keeps the model's own colour. */
export function lampPaint(component: string, theme: ShipThemeId) {
  const key = component + "/" + theme;
  let rows = paints.get(key);
  if (!rows) {
    const colours = PAINT_SLOTS.map((slot) =>
      componentPaint(theme, "module." + component, slot),
    );
    rows = CHANNELS.map((_, channel) =>
      Float32Array.from(colours, (colour) => colour?.[channel] ?? -1),
    );
    paints.set(key, rows);
  }
  return rows;
}

/** Bodies are opaque. The fourth vertex channel says which of this instance's
 * four paints belongs here. Metal and rubber keep the original vertex RGB. */
export class LampPaint extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, "LampPaint", 302, {}, true, true);
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "LampPaint";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getAttributes(attributes: string[]) {
    attributes.push(...CHANNELS);
  }
  override getCustomCode(type: string, language = ShaderLanguage.GLSL) {
    if (type !== "vertex") return null;
    const gpu = language === ShaderLanguage.WGSL;
    return {
      CUSTOM_VERTEX_DEFINITIONS: CHANNELS.map((name) =>
        gpu ? `attribute ${name}: vec4f;` : `attribute vec4 ${name};`,
      ).join("\n"),
      CUSTOM_VERTEX_UPDATE_POSITION: `
#if defined(VERTEXCOLOR) && defined(THIN_INSTANCES)
if (colorUpdated.a >= 2.0) {
  ${gpu ? "let slot = i32" : "int slot = int"}(colorUpdated.a - 2.0);
  ${gpu ? "let tint = vec3f(vertexInputs.lampRed[slot], vertexInputs.lampGreen[slot], vertexInputs.lampBlue[slot]);" : "vec3 tint = vec3(lampRed[slot], lampGreen[slot], lampBlue[slot]);"}
  if (tint.r >= 0.0) { colorUpdated = ${gpu ? "vec4f" : "vec4"}(tint, 1.0); }
}
#endif
`,
    };
  }
}
