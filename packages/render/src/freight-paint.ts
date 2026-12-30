import "@babylonjs/core/Meshes/thinInstanceMesh";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { FREIGHT_LIVERIES, freightLook } from "@sidereal/content/freight-look";
import { freightPrints } from "./freight-print";

export const freightMaterial = "Freight powder coat";
/** One pair for each copy: its livery, counted from 1, and its company. 0: the colours of the model. */
const LOOK = "freightLook";

/** The roles of `scripts/art_library/freight.py`. */
const ROLE = { enamel: 1, second: 2, name: 3, sheet: 9 } as const;
const srgb = (hex: string) =>
  [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));

/** Gives each case its own colours and company in one draw for all of a size. */
class FreightPaint extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private readonly prints: BaseTexture,
  ) {
    super(material, "FreightPaint", 187, {}, true, true);
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "FreightPaint";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getAttributes(attributes: string[]) {
    attributes.push(LOOK);
    if (!attributes.includes("uv")) attributes.push("uv");
  }
  override getSamplers(samplers: string[]) {
    samplers.push("freightPrints");
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.setTexture("freightPrints", this.prints);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? `attribute ${LOOK}: vec2f;
#ifndef UV1
attribute uv: vec2f;
#endif
varying vFreight: vec4f;`
          : `attribute vec2 ${LOOK};
#ifndef UV1
attribute vec2 uv;
#endif
varying vec4 vFreight;`,
        CUSTOM_VERTEX_MAIN_END: gpu
          ? `vertexOutputs.vFreight=vec4f(vertexInputs.uv,vertexInputs.${LOOK});`
          : `vFreight=vec4(uv,${LOOK});`,
      };
    if (type !== "fragment") return null;
    const at = gpu ? "fragmentInputs.vFreight" : "vFreight",
      f = gpu ? "let" : "float",
      v2 = gpu ? "vec2f" : "vec2",
      v3 = gpu ? "vec3f" : "vec3",
      dx = gpu ? "dpdx" : "dFdx",
      dy = gpu ? "dpdy" : "dFdy",
      set = (name: string, type: string) =>
        gpu ? `var ${name}: ${type}f` : `${type} ${name}`,
      colour = (hex: string) => `${v3}(${srgb(hex).join(",")})`,
      choose = FREIGHT_LIVERIES.map(
        ({ enamel, second, ink, inkOnSecond }, i) =>
          `if(freightLivery==${i + 1}.0){freightA=${colour(enamel)};freightB=${colour(second)};freightInkA=${colour(ink)};freightInkB=${colour(inkOnSecond)};}`,
      ).join("\n");
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: gpu
        ? "varying vFreight: vec4f;\nvar freightPrintsSampler: sampler;\nvar freightPrints: texture_2d<f32>;"
        : "varying vec4 vFreight; uniform sampler2D freightPrints;",
      // A print lies on enamel, on the second colour or on a dark part, three or two of a kind in a row.
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        // A whole number may come out of the corners a little too low, and beside a print the place goes on.
        ${f} freightRole=floor(${at}.x+0.01);
        ${f} freightPart=clamp(${at}.x-freightRole,0.0,1.0);
        ${f} freightLivery=floor(${at}.z+0.5);
        ${f} freightCompany=floor(${at}.w+0.5);
        ${f} freightPrinted=step(${ROLE.name - 0.5},freightRole);
        ${f} freightU=clamp((freightPart-0.05)/0.9,0.0,1.0);
        ${f} freightSheet=step(${ROLE.sheet - 0.5},freightRole);
        ${f} freightKind=floor((freightRole-${ROLE.name}.0)*0.5+0.01);
        ${f} freightShort=freightRole-${ROLE.name}.0-2.0*freightKind;
        ${gpu ? "let" : "vec2"} freightOwn=${v2}(
          (freightCompany-2.0*floor(freightCompany*0.5)+freightU*mix(1.0,0.25,freightShort))*0.5,
          (floor(freightCompany*0.5)+${at}.y)*0.125);
        ${gpu ? "let" : "vec2"} freightAt=mix(${v2}(0.97,0.97),mix(freightOwn,${v2}(freightU,${at}.y),freightSheet),freightPrinted);
        // How fine the sheet lies here follows from the corners, not from the places, which jump at an edge.
        ${gpu ? "let" : "vec2"} freightScale=mix(${v2}(0.5*mix(1.0,0.25,freightShort),0.125),${v2}(1.0),freightSheet)/${v2}(0.9,1.0);
        ${f} freightShape=${gpu ? "textureSampleGrad(freightPrints,freightPrintsSampler," : "textureGrad(freightPrints,"}freightAt,${dx}(${at}.xy)*freightScale,${dy}(${at}.xy)*freightScale).a*freightPrinted;
        ${f} freightGround=mix(freightRole,mix(freightKind,freightRole-${ROLE.sheet}.0,freightSheet)+1.0,freightPrinted);
        ${set("freightA", "vec3")}=${v3}(0.0);
        ${set("freightB", "vec3")}=${v3}(0.0);
        ${set("freightInkA", "vec3")}=${v3}(1.0);
        ${set("freightInkB", "vec3")}=${v3}(1.0);
        ${choose}
        if(freightLivery>0.5){
          ${f} freightWear=freightPart*(1.0-freightPrinted);
          // On a print the colour of the corners is the shade.
          ${f} freightShade=mix(1.0-${at}.y,pow(max(surfaceAlbedo.r,0.0),${(1 / 2.2).toFixed(4)}),freightPrinted);
          if(freightGround==1.0){surfaceAlbedo=pow(mix(mix(freightA,${v3}(0.96,0.98,1.0),freightWear),freightInkA,freightShape)*freightShade,${v3}(2.2));}
          else if(freightGround==2.0){surfaceAlbedo=pow(mix(mix(freightB,${v3}(0.96,0.98,1.0),freightWear),freightInkB,freightShape)*freightShade,${v3}(2.2));}
          else if(freightShape>0.0){surfaceAlbedo=mix(surfaceAlbedo,${v3}(0.9,0.93,0.97),freightShape);}
        }
      `,
    };
  }
}

/** Once for the mesh of a size, before its first picture. */
export function finishFreight(mesh: Mesh) {
  const material = mesh.material as PBRMaterial | null;
  if (material?.name !== freightMaterial || !mesh.getVertexBuffer("uv")) return;
  // Without a canvas for the prints a case keeps the colours of its model.
  if (!globalThis.document && !globalThis.OffscreenCanvas) return;
  if (!material.pluginManager?.getPlugin("FreightPaint"))
    new FreightPaint(material, freightPrints(mesh.getScene()));
}

const dressed = new WeakMap<Mesh, string>();
/** The looks of the copies, in the order of their places. */
export function dressFreight(mesh: Mesh, ids: readonly string[]) {
  if (mesh.material?.name !== freightMaterial || !ids.length) return;
  const all = ids.join();
  if (dressed.get(mesh) === all) return;
  dressed.set(mesh, all);
  const looks = new Float32Array(ids.length * 2);
  ids.forEach((id, i) => {
    const { livery, company } = freightLook(id);
    looks[i * 2] = livery + 1;
    looks[i * 2 + 1] = company;
  });
  mesh.thinInstanceSetBuffer(LOOK, looks, 2, true);
}
/** The same look for a piece of one case, which is no copy. */
export function dressPiece(piece: Mesh, id: string) {
  const { livery, company } = freightLook(id),
    looks = new Float32Array(piece.getTotalVertices() * 2);
  for (let v = 0; v < looks.length; v += 2) {
    looks[v] = livery + 1;
    looks[v + 1] = company;
  }
  piece.setVerticesData(LOOK, looks, false, 2);
}
