/** (#3024) Brings the marks into every solid material of a scene. See `code.ts` for how they are drawn. */
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  BEFORE_LIGHTS,
  FUNCTIONS,
  GLOBALS,
  markCode,
  markReader,
  PANE_HOLES,
} from "./code";

export const PLUGIN = "SurfaceMarks";
export interface MarkPictures {
  readonly data: BaseTexture;
  readonly atlas: BaseTexture;
  readonly deep: boolean;
}
/** Never on these: people, the ground outside, the sky and what only glows. */
const NONE = new Set([
  "crew",
  "remote",
  "planet",
  "environment",
  "effect",
  "proxy",
]);
export const takesMarks = ({ metadata }: Pick<AbstractMesh, "metadata">) =>
  (metadata?.marks as boolean | undefined) ?? !NONE.has(metadata?.role);

const texts = new Map<boolean, Record<string, string>>();
function build(gpu: boolean): Record<string, string> {
  const v2 = gpu ? "vec2f" : "vec2",
    v3 = gpu ? "vec3f" : "vec3";
  return {
    CUSTOM_FRAGMENT_DEFINITIONS: [
      "#ifdef SURFACE_MARKS",
      gpu
        ? "var markData: texture_2d<f32>;\nvar markAtlasSampler: sampler; var markAtlas: texture_2d_array<f32>;"
        : "uniform highp sampler2D markData;\nuniform highp sampler2DArray markAtlas;",
      ...GLOBALS.map((g) => (gpu ? `var<private> ${g}: f32;` : `float ${g};`)),
      gpu ? "var<private> markGlow: vec3f;" : "vec3 markGlow;",
      markReader(gpu),
      markCode(FUNCTIONS, gpu),
      "#endif",
    ].join("\n"),
    CUSTOM_FRAGMENT_MAIN_BEGIN: markCode(PANE_HOLES, gpu),
    CUSTOM_FRAGMENT_BEFORE_LIGHTS: markCode(BEFORE_LIGHTS, gpu),
    CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
#ifdef SURFACE_MARKS
metallicRoughness=mix(metallicRoughness,${v2}(markMetal,markRough),markGone);
#endif`,
    // A lit panel is dark where it is hit.
    CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
#ifdef SURFACE_MARKS
finalEmissive=finalEmissive*${v3}(markDim)+markGlow;
#endif`,
  };
}

export class SurfaceMarksPlugin extends MaterialPluginBase {
  constructor(
    material: Material,
    private readonly pictures: MarkPictures,
  ) {
    // After everything that finds the colour of a surface (up to 191: skins, coatings, patterns). The baked
    // light of a room (186) was already multiplied with that colour, so `code.ts` does it again.
    super(
      material,
      PLUGIN,
      192,
      {
        SURFACE_MARKS: false,
        SURFACE_MARKS_DEEP: false,
        SURFACE_PANES: false,
      },
      false,
      false,
    );
    this.doNotSerialize = true;
    this._pluginManager._addPlugin(this);
    this._enable(true);
  }
  override getClassName() {
    return PLUGIN;
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override prepareDefines(
    defines: MaterialDefines,
    _scene: Scene,
    mesh: AbstractMesh,
  ) {
    // Panes of glass are drawn among the effects, but they are hit like walls.
    defines.SURFACE_PANES = !!mesh.material?.needAlphaBlendingForMesh(mesh);
    defines.SURFACE_MARKS = takesMarks(mesh) || defines.SURFACE_PANES;
    defines.SURFACE_MARKS_DEEP = defines.SURFACE_MARKS && this.pictures.deep;
  }
  override getSamplers(samplers: string[]) {
    samplers.push("markData", "markAtlas");
  }
  /** Not in `getActiveTextures`: who copies, joins or ends a material counts those as its own. */
  override hasTexture(texture: BaseTexture) {
    return texture === this.pictures.data || texture === this.pictures.atlas;
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.setTexture("markData", this.pictures.data);
    buffer.setTexture("markAtlas", this.pictures.atlas);
  }
  override getCustomCode(type: string, language = ShaderLanguage.GLSL) {
    if (type !== "fragment") return null;
    const gpu = language === ShaderLanguage.WGSL;
    let text = texts.get(gpu);
    if (!text) texts.set(gpu, (text = build(gpu)));
    return { ...text };
  }
}
