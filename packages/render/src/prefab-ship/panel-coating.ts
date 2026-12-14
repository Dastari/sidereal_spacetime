import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { PanelFinish } from "../atlas-paint";
import { createPanelAtlas } from "./panel-patterns";
import type { AuthoredRange } from "./wayfarer-authored-study";

// Seamless, multi-scale deposition field. The fourth channel is addressed
// independently in metres, so neighbouring copies of a plate age differently.
export function weatherField(data: Uint8Array, size: number) {
  let seed = 791;
  const noise = new Uint8Array(size * size);
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = seed >>> 24;
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (const period of [64, 16, 4, 1]) {
        const u = (x % period) / period,
          v = (y % period) / period;
        const i = x - (x % period),
          j = y - (y % period);
        const k = (i + period) % size,
          l = (j + period) % size;
        sum +=
          ((1 - u) * noise[j * size + i] + u * noise[j * size + k]) * (1 - v) +
          ((1 - u) * noise[l * size + i] + u * noise[l * size + k]) * v;
      }
      data[(y * size + x) * 4 + 3] = Math.round(sum * 0.25);
    }
}
let atlasBytes: Uint8Array | undefined;
function panelTexture(scene: Scene) {
  if (!atlasBytes) {
    const source = createPanelAtlas();
    const image = source
      .getContext("2d")!
      .getImageData(0, 0, source.width, source.height);
    atlasBytes = new Uint8Array(image.data.buffer);
    weatherField(atlasBytes, source.width);
  }
  const map = RawTexture.CreateRGBATexture(
    atlasBytes,
    1024,
    1024,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  map.name = "Structural panels / steel and weathering";
  map.wrapU = map.wrapV = Texture.WRAP_ADDRESSMODE;
  map.gammaSpace = false;
  return map;
}

export function panelRole(piece: string, material: string) {
  if (
    material === "deck" &&
    /^(station\.floor$|floor[._]|deck[._])/.test(piece)
  )
    return 1;
  if (
    ["primary", "secondary", "wall_dark"].includes(material) &&
    /^(station\.(wall|plating|facade|intake)$|(wall|belt|hull|partition)\.)/.test(
      piece,
    )
  )
    return 2;
  return 0;
}

// Batches can contain a wall, a countertop and a lamp in one colour.
// Mask by the authored index ranges, keeping the original batching intact.
export function panelVertices(
  count: number,
  indices: ArrayLike<number>,
  ranges: readonly Pick<AuthoredRange, "piece" | "indexStart" | "indexCount">[],
  material: string,
) {
  const roles = new Float32Array(count);
  for (const r of ranges) {
    const role = panelRole(r.piece, material);
    if (!role) continue;
    for (let i = r.indexStart; i < r.indexStart + r.indexCount; i++)
      roles[indices[i]] = role;
  }
  return roles;
}

export function panelLayer(scene: Scene, initial: PanelFinish) {
  const state = { ...initial };
  const attached = new WeakSet<PBRMaterial>();
  let texture: RawTexture | undefined;
  return {
    update(next: PanelFinish) {
      Object.assign(state, next);
    },
    apply(mesh: Mesh, m: PBRMaterial, piece?: string) {
      if (!["primary", "secondary", "wall_dark", "deck"].includes(m.name))
        return;
      const ranges: AuthoredRange[] | undefined =
        mesh.metadata?.authoredStudy?.placementRanges;
      if (!ranges && (!piece || !panelRole(piece, m.name))) return;
      const roles = ranges
        ? panelVertices(
            mesh.getTotalVertices(),
            mesh.getIndices()!,
            ranges,
            m.name,
          )
        : new Float32Array(mesh.getTotalVertices()).fill(
            panelRole(piece!, m.name),
          );
      mesh.setVerticesData("panelRole", roles, false, 1);
      if (!attached.has(m) && roles.some(Boolean)) {
        texture ??= panelTexture(scene);
        new PanelCoating(m, state, texture);
        attached.add(m);
      }
    },
  };
}

export class PanelCoating extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private readonly finish: PanelFinish,
    private readonly map: RawTexture,
  ) {
    super(material, "PanelCoating", 188, {}, true, true);
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "PanelCoating";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getAttributes(attributes: string[]) {
    attributes.push("panelRole");
  }
  override getSamplers(samplers: string[]) {
    samplers.push("panelMask");
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [{ name: "panelFinish", size: 4, type: "vec4" }],
      fragment:
        language === ShaderLanguage.GLSL ? "uniform vec4 panelFinish;" : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat4(
      "panelFinish",
      this.finish.floor,
      8 + this.finish.wall,
      this.finish.wear,
      0,
    );
    buffer.setTexture("panelMask", this.map);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? "attribute panelRole: f32;\nvarying vPlate: vec3f;"
          : "attribute float panelRole; varying vec3 vPlate;",
        CUSTOM_VERTEX_MAIN_END: gpu
          ? `let panelSide = select(positionUpdated.x,positionUpdated.z,abs(normalUpdated.x)>abs(normalUpdated.z));
         vertexOutputs.vPlate=vec3f(select(vec2f(panelSide, -positionUpdated.y),positionUpdated.xz,abs(normalUpdated.y)>0.7)*0.5,vertexInputs.panelRole);`
          : `float panelSide=abs(normalUpdated.x)>abs(normalUpdated.z)?positionUpdated.z:positionUpdated.x;
         vPlate=vec3((abs(normalUpdated.y)>0.7?positionUpdated.xz:vec2(panelSide,-positionUpdated.y))*0.5,panelRole);`,
      };
    if (type !== "fragment") return null;
    const v = gpu ? "fragmentInputs.vPlate" : "vPlate",
      u = gpu ? "uniforms.panelFinish" : "panelFinish";
    const sample = gpu
      ? "textureSample(panelMask,panelMaskSampler,"
      : "texture2D(panelMask,";
    const f = gpu ? "let" : "float",
      v2 = gpu ? "vec2f" : "vec2",
      v3 = gpu ? "vec3f" : "vec3";
    const dx = gpu ? "dpdx" : "dFdx",
      dy = gpu ? "dpdy" : "dFdy";
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: gpu
        ? "varying vPlate: vec3f;\nvar panelMaskSampler: sampler;\nvar panelMask: texture_2d<f32>;\nvar<private> plateResponse: vec3f;"
        : "varying vec3 vPlate; uniform sampler2D panelMask; vec3 plateResponse;",
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        ${gpu ? "let" : "vec2"} plateUV=${v}.xy;
        ${f} tile=mix(${u}.x,${u}.y,step(1.5,${v}.z));
        ${gpu ? "let" : "vec2"} atlasCell=${v2}(fract(tile*0.25)*4.0,floor(tile*0.25));
        ${gpu ? "let" : "vec3"} plate=${sample}(atlasCell+fract(plateUV)*0.992+0.004)*0.25).rgb;
        ${f} deposit=${sample}plateUV*0.091).a;
        ${f} fine=${sample}plateUV*0.371+${v2}(0.2,0.7)).a;
        ${f} stress=0.76*deposit+0.24*fine+plate.b*0.30;
        ${f} dust=${u}.z*smoothstep(0.57-0.27*${u}.z,0.80,stress);
        ${f} oxide=${u}.z*smoothstep(0.85-0.22*${u}.z,0.89,stress)*smoothstep(0.37,0.63,fine);
        ${f} coverage=step(0.5,${v}.z)*(1.0-smoothstep(0.018,0.085,max(length(${dx}(plateUV)),length(${dy}(plateUV)))));
        ${gpu ? "let" : "vec3"} coated=surfaceAlbedo*(plate.r*1.159)*(1.0-0.67*dust);
        surfaceAlbedo=mix(surfaceAlbedo,mix(coated,${v3}(0.122,0.043,0.017)*(0.19+fine),0.83*oxide),coverage);
        plateResponse=${v3}(plate.g,dust,coverage);
      `,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
        metallicRoughness=mix(metallicRoughness,${v2}(
          (0.08+0.61*plateResponse.x)*(1.0-plateResponse.y),
          clamp(metallicRoughness.g*0.65+0.24-0.21*plateResponse.x+0.47*plateResponse.y,0.16,0.97)
        ),plateResponse.z);`,
    };
  }
}
