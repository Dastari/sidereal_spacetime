/**
 * (#3024) Lets every solid material of a scene draw marks. Its program is the one without them until a part of a mesh is
 * asked to carry some (`pieces.ts`). See `code.ts` for how they are drawn.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  BEFORE_LIGHTS,
  EARLY,
  FUNCTIONS,
  GLOBALS,
  markCode,
  markReader,
  NEARER,
  PANE_HOLES,
} from "./code";

export const PLUGIN = "SurfaceMarks";
/** `marks`: only its marks, a piece in front of the whole. `holes`: glass, but none where a pane is broken. */
export interface Asked {
  marks?: boolean;
  holes?: boolean;
  /** Force plain (non-parallax) shader for the universal ready fallback overlay. */
  plain?: boolean;
}
export interface MarkPictures {
  readonly data: BaseTexture;
  /** Placeholder before the real atlas loads, then the 72-slot atlas cache. */
  atlas?: BaseTexture;
  deep: boolean;
  /** What a part of a mesh is drawn with; most have nothing. */
  readonly asked: WeakMap<SubMesh, Asked>;
}
/** Never on these: people, the ground outside, the sky and what only glows. */
const NONE = new Set(["crew", "planet", "environment", "effect", "proxy"]);
export const takesMarks = ({ metadata }: Pick<AbstractMesh, "metadata">) =>
  (metadata?.marks as boolean | undefined) ?? !NONE.has(metadata?.role);

const vertexText = (gpu: boolean) => {
  const place = gpu ? "vertexOutputs.position" : "gl_Position";
  return {
    CUSTOM_VERTEX_MAIN_END: `
#ifdef SURFACE_MARKS
${place}.z=${place}.z-${NEARER}*${place}.w;
#endif`,
  };
};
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
    CUSTOM_FRAGMENT_MAIN_BEGIN: markCode(PANE_HOLES + EARLY, gpu),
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
    // The glass itself was drawn before.
    CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
#ifdef SURFACE_ON_GLASS
finalColor.a=markCover;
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
        SURFACE_ON_GLASS: false,
      },
      false,
      false,
    );
    this.doNotSerialize = true;
    // A drawing that was recorded may be played again without asking.
    this._bindsMaterialValuesOnly = true;
    this._pluginManager._addPlugin(this);
    this._enable(true);
  }
  override getClassName() {
    return PLUGIN;
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override prepareDefines(defines: MaterialDefines) {
    if (this._material.metadata?.markFallback) {
      defines.UV1 = false;
      defines.UV2 = false;
      defines.UV3 = false;
      defines.UV4 = false;
      defines.UV5 = false;
      defines.UV6 = false;
      defines.TANGENT = false;
      defines.VERTEXCOLOR = false;
      defines.VERTEXALPHA = false;
      defines.SPECULARAA = false;
      defines.NONUNIFORMSCALING = false;
    }
  }
  /** The only call that knows which part of a mesh it is about; the program is chosen right after it. */
  override isReadyForSubMesh(
    defines: MaterialDefines,
    _scene: Scene,
    _engine: AbstractEngine,
    part: SubMesh,
  ) {
    const asked = this.pictures.asked.get(part),
      marks = !!asked?.marks,
      holes = !!asked?.holes,
      deep = marks && !asked?.plain && this.pictures.deep,
      mesh = part.getMesh(),
      onGlass = marks && !!mesh.material?.needAlphaBlendingForMesh(mesh);
    if (
      defines.SURFACE_MARKS !== marks ||
      defines.SURFACE_MARKS_DEEP !== deep ||
      defines.SURFACE_PANES !== holes ||
      defines.SURFACE_ON_GLASS !== onGlass
    ) {
      defines.SURFACE_MARKS = marks;
      defines.SURFACE_MARKS_DEEP = deep;
      defines.SURFACE_PANES = holes;
      defines.SURFACE_ON_GLASS = onGlass;
      defines.markAsUnprocessed();
    }
    return true;
  }
  override getSamplers(samplers: string[]) {
    samplers.push("markData", "markAtlas");
  }
  /** Not in `getActiveTextures`: who copies, joins or ends a material counts those as its own. */
  override hasTexture(texture: BaseTexture) {
    return texture === this.pictures.data || texture === this.pictures.atlas;
  }
  override bindForSubMesh(
    buffer: UniformBuffer,
    _scene: Scene,
    _engine: AbstractEngine,
    part: SubMesh,
  ) {
    const { asked, data, atlas } = this.pictures;
    if (!atlas || !asked.get(part)?.marks) return;
    buffer.setTexture("markData", data);
    buffer.setTexture("markAtlas", atlas);
  }
  override getCustomCode(type: string, language = ShaderLanguage.GLSL) {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex") return vertexText(gpu);
    if (type !== "fragment") return null;
    let text = texts.get(gpu);
    if (!text) texts.set(gpu, (text = build(gpu)));
    return { ...text };
  }
}
