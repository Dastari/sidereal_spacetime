import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

/** Mask just the emission of the original glass. Its dark backing, reflections
 * and silhouette stay put. The two air columns share one material and draw. */
export class InstrumentGlass extends MaterialPluginBase {
  cutoff = 0;

  constructor(material: PBRMaterial, mesh: AbstractMesh) {
    super(material, "InstrumentGlass", 186, {}, true, true);
    this.doNotSerialize = true;
    // The front and back bars on the original air unit have different
    // heights. Each straight glass has two rows of vertices. Mark its top
    // row once and let the GPU interpolate 0..1 on each face independently.
    const positions = mesh.getVerticesData("position")!;
    // Oxygen bottles carry stacked bars or a round dial. The entire face
    // spans one reservoir, including the two identical banks on a MD tank.
    if (material.name === "scr_blue@mid") {
      const ys = Float32Array.from(
        { length: positions.length / 3 },
        (_, i) => positions[3 * i + 1],
      );
      const bottom = Math.min(...ys),
        span = Math.max(...ys) - bottom;
      mesh.setVerticesData(
        "glassHeight",
        ys.map((y) => (span ? (y - bottom) / span : 0)),
        false,
        1,
      );
      return;
    }
    const indices = mesh.getIndices()!;
    const tops = new Set<number>();
    for (let i = 0; i < indices.length; i += 3) {
      const a = positions[3 * indices[i] + 1];
      const b = positions[3 * indices[i + 1] + 1];
      const c = positions[3 * indices[i + 2] + 1];
      const top = Math.max(a, b, c);
      // Ignore horizontal caps and the small status lamp on the tank foot.
      if (top - Math.min(a, b, c) > 0.05) tops.add(top);
    }
    const heights = new Float32Array(positions.length / 3);
    for (let i = 0; i < heights.length; i++)
      heights[i] = Number(tops.has(positions[3 * i + 1]));
    mesh.setVerticesData("glassHeight", heights, false, 1);
  }
  override getAttributes(attributes: string[]) {
    attributes.push("glassHeight");
  }
  override getClassName() {
    return "InstrumentGlass";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [{ name: "glassLevel", size: 1, type: "float" }],
      fragment:
        language === ShaderLanguage.GLSL ? "uniform float glassLevel;" : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat("glassLevel", this.cutoff);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    const varying = gpu ? "varying vGlassY: f32;" : "varying float vGlassY;";
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS:
          (gpu
            ? "attribute glassHeight: f32;\n"
            : "attribute float glassHeight;\n") + varying,
        CUSTOM_VERTEX_MAIN_END: gpu
          ? "vertexOutputs.vGlassY = vertexInputs.glassHeight;"
          : "vGlassY = glassHeight;",
      };
    if (type !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varying,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: gpu
        ? "finalEmissive *= step(fragmentInputs.vGlassY, uniforms.glassLevel);"
        : "finalEmissive *= step(vGlassY, glassLevel);",
    };
  }
}
