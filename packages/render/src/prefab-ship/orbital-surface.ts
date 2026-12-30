import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { keepForScene } from "../molded-plastic";

// Cell 12 has the same stamp and seam layout as cell 0. Reserve its
// clean centre for machined edges, leaving 0 available for fittings.
const edgeCell = 12;

export function coatingUV(
  piece: string,
  material: string,
  uvs: readonly number[],
  positions: readonly number[],
  matrix: readonly (readonly number[])[],
  normals?: readonly number[],
) {
  if (material === "glass_canopy") return canopyUV(positions, matrix);
  if (/^(utility|reactor|prop|access|medical|post|drive|module)\./.test(piece))
    return fittingUV(uvs);
  const uv =
    material === "primary" && /^(belt\.|(wall|hull)\.straight\.)/.test(piece)
      ? liningUV(uvs, positions, matrix, !piece.startsWith("wall."))
      : panelUV(uvs, matrix);

  // These Blender sockets use flat faces with split vertices. Pick out
  // chamfers in piece space before placement, mirroring or hull clipping.
  // Keep the ceramic inner liner and the broad faces on their usual tiles.
  if (
    !normals ||
    !/^(belt|roof|dorsal)\./.test(piece) ||
    !["primary", "secondary", "trim", "accent"].includes(material)
  )
    return uv;
  const liner = material === "primary" && piece.startsWith("belt.");
  const scale = fittingScale(uvs);
  for (let i = 0, j = 0; i < uv.length; i += 2, j += 3) {
    if (liner && positions[j + 2] > 0) continue;
    const axial = Math.max(
      Math.abs(normals[j]),
      Math.abs(normals[j + 1]),
      Math.abs(normals[j + 2]),
    );
    // Keep shallow returns (within 26 degrees of a flat plate) detailed.
    if (axial >= 0.9) continue;
    // Preserve both UV axes for the tangent frame. The centred 64px field
    // excludes the stamp, fasteners and moulded gasket.
    uv[i] = (64 + (uvs[i] - 0.5) * scale) / 512;
    uv[i + 1] = (448 + (uvs[i + 1] - 0.5) * scale) / 512;
  }
  return uv;
}

// Blender's planar UVs are in socket metres, sometimes negative or several
// metres across. Keep their aspect and stay within the clean central 64 px
// of coating cell zero, away from the panel seams and orange hull stencils.
function fittingScale(uvs: readonly number[]) {
  let radius = 0.5;
  for (const v of uvs) radius = Math.max(radius, Math.abs(v - 0.5));
  return 32 / radius;
}

export function fittingUV(uvs: readonly number[]) {
  const scale = fittingScale(uvs);
  return uvs.map((v) => (64 + (v - 0.5) * scale) / 512);
}

// Select a stable atlas offset from the physical socket, independent of array order.
// Long or curved panels can cross several cells. The atlas wraps at its perimeter.
export function panelUV(
  uvs: readonly number[],
  matrix: readonly (readonly number[])[],
) {
  const hash =
    Math.imul(Math.round(matrix[0][3] * 16), 73856093) ^
    Math.imul(Math.round(matrix[1][3] * 16), 19349663) ^
    Math.imul(Math.round(matrix[2][3] * 16), 83492791);
  const cell = (hash ^ (hash >>> 12)) & 15;
  const index =
    cell === edgeCell ? 0 : cell === 11 || cell === 15 ? cell - 8 : cell;
  const x = index & 3,
    y = index >>> 2;
  return uvs.map((v, i) => ((i % 2 ? y : x) + (v - 0.5) * 0.9375 + 0.5) * 0.25);
}

// The inboard plate and exterior armour share one Blender material. The
// former is entirely on the +Z side of the source glTF (authoring -Y).
// Keep each side on its own tile before clipping or rotating the wall.
export function liningUV(
  uvs: readonly number[],
  positions: readonly number[],
  matrix: readonly (readonly number[])[],
  hull: boolean,
) {
  const uv = panelUV(uvs, matrix);
  const hash =
    Math.imul(Math.round(matrix[0][3] * 16), 73856093) ^
    Math.imul(Math.round(matrix[1][3] * 16), 19349663);
  const row = (hash >>> 7) % 4 === 0 ? 3 : 2;
  for (let i = 0, j = 0; i < uv.length; i += 2, j += 3) {
    if (hull && positions[j + 2] <= 0) continue;
    uv[i] = (3 + 0.0625 + positions[j] * 0.875) * 0.25;
    uv[i + 1] = (row + 0.0625 + positions[j + 1] * 0.875) * 0.25;
  }
  return uv;
}

// Project each intact Blender pane before the hull clip. UV0 on the source
// includes bevels on different projection axes, which break the edge tint.
export function canopyUV(
  positions: readonly number[],
  matrix: readonly (readonly number[])[],
) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    x0 = Math.min(x0, positions[i]);
    y0 = Math.min(y0, positions[i + 1]);
    x1 = Math.max(x1, positions[i]);
    y1 = Math.max(y1, positions[i + 1]);
  }
  const uv: number[] = [];
  // One streak every few metres. Use the same phase from either side
  // of each join, including mirrored runs and non-unit socket widths.
  const phase = (x: number) =>
    (matrix[0][3] +
      x * matrix[0][0] +
      0.63 * (matrix[1][3] + x * matrix[1][0])) /
    3.5;
  for (let i = 0; i < positions.length; i += 3) {
    uv.push(
      phase((positions[i] - x0) / (x1 - x0 || 1)),
      (positions[i + 1] - y0) / (y1 - y0 || 1),
    );
  }
  return uv;
}

const glazing = new WeakMap<Scene, RawTexture>();
function canopyCoating(scene: Scene) {
  let texture = glazing.get(scene);
  if (texture) return texture;
  // Thin laminated edges pick up light from the console rail and crown.
  // Keep most of the pane clear for the actual sky and moving stars.
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; ++y) {
    const v = (y + 0.5) / size;
    const rail = Math.exp(-v * 12),
      crown = Math.exp((v - 1) * 13);
    for (let x = 0; x < size; ++x) {
      const u = (x / size + v * 0.16) % 1;
      const streak =
        Math.max(0, 1 - Math.abs(u - 0.55) * 24) ** 2 +
        0.55 * Math.max(0, 1 - Math.abs(u - 0.49) * 145);
      const light = 1.15 * rail + 1.1 * crown + 0.62 * streak;
      const i = (y * size + x) * 4;
      data[i] = 10 + 60 * light;
      data[i + 1] = Math.min(255, 24 + 138 * light);
      data[i + 2] = Math.min(255, 57 + 181 * light);
      data[i + 3] = 255;
    }
  }
  texture = RawTexture.CreateRGBATexture(
    data,
    size,
    size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  texture.name = "Orbital/laminate";
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  texture.gammaSpace = true;
  const end = keepForScene(texture);
  glazing.set(scene, texture);
  scene.onDisposeObservable.addOnce(() => {
    end();
    glazing.delete(scene);
  });
  return texture;
}

// Resolve the existing linear occlusion/roughness/metal channels once per
// atlas upload. No per-frame pass, additional sampler or change to the kit
// bytes. The recessed grooves stay matte and worn high spots keep their
// exposed metal. Limit the sharpest highlights so the narrow bevels remain
// stable as the camera backs away.
export function satinCoating(orm: Uint8Array) {
  const result = new Uint8Array(orm);
  for (let i = 0; i < orm.length; i += 4) {
    const pixel = i / 4;
    const cell =
      Math.floor((pixel % 512) / 128) + 4 * Math.floor(pixel / (512 * 128));
    if (cell === 11 || cell === 15) continue;
    const exposure = orm[i] / 255;
    const polished = cell === edgeCell;
    const roughness = orm[i + 1];
    const metal = orm[i + 2];
    // Compress dust contrast on the narrow edge so its reflected streak
    // stays continuous. Recesses retain the original roughness.
    const satin = polished ? 88 + (roughness - 125) * 0.3 : roughness - 22;
    result[i + 1] = Math.max(
      72,
      Math.round(roughness + (satin - roughness) * exposure),
    );
    result[i + 2] = Math.round(
      metal + (255 - metal) * exposure * (polished ? 0.49 : 0.18),
    );
  }
  return result;
}

// Fittings stretch the clean centre of cell zero over a whole piece, so the
// fine grain of the plates turns into lumps as wide as a hand, and single
// shiny ones glint like snow. Keep the mean colour and gloss there and only
// a quarter of the grain, with a soft border to the plate around it.
export function calmFittings(plane: Uint8Array) {
  const result = new Uint8Array(plane),
    centre = 64,
    field = 34,
    border = 10;
  for (let channel = 0; channel < 4; channel++) {
    let sum = 0;
    for (let y = centre - 32; y < centre + 32; y++)
      for (let x = centre - 32; x < centre + 32; x++)
        sum += plane[(y * 512 + x) * 4 + channel];
    const mean = sum / 4096,
      reach = field + border;
    for (let y = centre - reach; y < centre + reach; y++)
      for (let x = centre - reach; x < centre + reach; x++) {
        const out =
            Math.max(Math.abs(x + 0.5 - centre), Math.abs(y + 0.5 - centre)) -
            field,
          keep = 0.25 + 0.75 * Math.max(0, Math.min(1, out / border)),
          i = (y * 512 + x) * 4 + channel;
        result[i] = Math.round(mean + (plane[i] - mean) * keep);
      }
  }
  return result;
}

const coated = new Set([
  "primary",
  "secondary",
  "deck",
  "trim",
  "accent",
  "wall_dark",
  "deck_dark",
]);
/** Whether the panel texture goes on a surface with this material name. */
export const takesCoating = (material: string) =>
  coated.has(material.split("~")[0]);

const pools = new WeakMap<Scene, WeakMap<Uint8Array, RawTexture[]>>();
/** One immutable mip chain per channel per local revision. Scene owns the textures. */
export function orbitalSurface(scene: Scene, maps: Uint8Array) {
  const stride = 512 * 512 * 4;
  if (maps.length !== stride * 3) throw Error("Invalid coating atlas");
  let pool = pools.get(scene);
  if (!pool) pools.set(scene, (pool = new WeakMap()));
  let textures = pool.get(maps);
  if (!textures) {
    const ends: (() => void)[] = [];
    textures = ["pigment", "occlusion-roughness-metal", "normal-height"].map(
      (name, i) => {
        const plane = calmFittings(maps.subarray(i * stride, (i + 1) * stride));
        const t = RawTexture.CreateRGBATexture(
          i === 1 ? satinCoating(plane) : plane,
          512,
          512,
          scene,
          true,
          false,
          Texture.TRILINEAR_SAMPLINGMODE,
        );
        t.name = "Orbital/" + name;
        // The shared grain modulates the ship's paint. It has no colours of its own for a portrait.
        t.metadata = { surfaceCoating: true };
        t.gammaSpace = false;
        t.anisotropicFilteringLevel = 4;
        ends.push(keepForScene(t));
        return t;
      },
    );
    pool.set(maps, textures);
    const owned = pool;
    scene.onDisposeObservable.addOnce(() => {
      for (const end of ends) end();
      owned.delete(maps);
    });
  }
  const [paint, orm, relief] = textures;
  return (mesh: Mesh, m: PBRMaterial, view: "deck" | "flight" = "deck") => {
    if (!mesh.isVerticesDataPresent("uv")) return;
    if (m.name === "glass_canopy" && !m.emissiveTexture) {
      m.emissiveTexture = canopyCoating(scene);
      // Flight omits cabin fittings. Shade the exterior to avoid exposing
      // the empty floor through the canopy, keeping the deck view clear.
      if (view === "flight") {
        m.emissiveColor.set(0.25, 0.71, 1.1);
        m.albedoColor.set(0.009, 0.027, 0.075);
        m.alpha = 0.955;
      } else {
        m.emissiveColor.set(0.35, 0.95, 1.4);
        m.albedoColor.set(0.025, 0.12, 0.32);
        m.alpha = 0.56;
      }
      m.backFaceCulling = true;
      m.metallic = 0.82;
      m.roughness = 0.08;
      return;
    }
    if (
      m.albedoTexture ||
      m.bumpTexture ||
      m.metallicTexture ||
      !takesCoating(m.name)
    )
      return;
    m.albedoTexture = paint;
    m.metallicTexture = orm;
    m.useAmbientOcclusionFromMetallicTextureRed = true;
    m.useRoughnessFromMetallicTextureAlpha = false;
    m.useRoughnessFromMetallicTextureGreen = true;
    m.useMetallnessFromMetallicTextureBlue = true;
    m.metallic = 1;
    m.roughness = 1;
    m.bumpTexture = relief;
    m.useParallax = true;
    m.parallaxScaleBias = 0.009;
  };
}
