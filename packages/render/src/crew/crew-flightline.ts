import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Scene } from "@babylonjs/core/scene";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { FloatArray } from "@babylonjs/core/types";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { crewStudyUrl } from "@sidereal/content/crew-study";
import { linearColour } from "./crew-recolor";

export const FLIGHTLINE_REVISION = "flightline-r004";

/** Same study identity and rest rig. Keep special seated/lying hair fits and
 * facial accessories on their original, immutable exports. */
export function flightlineUrl(file: string) {
  if (
    !/^parts\/[a-z]+\/(armor|uniform|gloves|boots|belt|headwear|back|visor|hair|groom)\.[a-z0-9_.]+@(all|wide|narrow)(#(full|cap|fringe))?\.glb$/.test(
      file,
    )
  )
    return;
  return `/assets/crew/${FLIGHTLINE_REVISION}/${file.replace(/[@#]/g, "-")}.pack`;
}

// The same uniform can supply two disjoint owned regions, and NPC outfits
// frequently become visible together. Share in-flight work, never mutable skins.
const loading = new Map<string, Promise<Uint8Array>>();
async function inflate(url: string) {
  const response = await fetch(url);
  if (!response.ok || !response.body)
    throw Error(`Crew asset unavailable: ${url}`);
  // A server may already have decoded the transport. Check payload
  // signatures so we never inflate twice or feed an HTML fallback to Babylon.
  const payload = await response.arrayBuffer();
  const header = new Uint8Array(payload);
  if (
    header[0] === 0x67 &&
    header[1] === 0x6c &&
    header[2] === 0x54 &&
    header[3] === 0x46
  )
    return header;
  if (header[0] !== 0x1f || header[1] !== 0x8b)
    throw Error("Invalid crew pack");
  const stream = new Response(payload).body!.pipeThrough(
    new DecompressionStream("gzip"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function loadFlightlinePart(scene: Scene, file: string) {
  const url = flightlineUrl(file);
  if (url && typeof DecompressionStream !== "undefined") {
    try {
      let pending = loading.get(url);
      if (!pending) {
        pending = inflate(url).finally(() => loading.delete(url));
        loading.set(url, pending);
      }
      const data = await pending;
      return await SceneLoader.LoadAssetContainerAsync(
        "",
        data,
        scene,
        undefined,
        ".glb",
      );
    } catch (error) {
      console.warn(
        "Crew fitting unavailable. Using the pinned base garment.",
        url,
        error,
      );
    }
  }
  return SceneLoader.LoadAssetContainerAsync(
    "",
    crewStudyUrl(file),
    scene,
    undefined,
    ".glb",
  );
}

const fittings: Record<string, string> = {
  graphite: "#212038",
  steel: "#8887a5",
  ivory: "#edeaf9",
  brass: "#ffc359",
  signal: "#48cafa",
  reflection: "#709be9",
};

// The source goggles share a head joint, but their pivots are at the feet.
// Fit the frame, inserts and strap together about the lens centre in the
// study's 32-unit rest grid. Keep the actor's animated head and sockets intact.
const goggleFits: Record<string, [number, number, number, number]> = {
  // uniform scale, original lens height, fitted height, forward offset
  "visor.goggles_up_orange": [0.81, 55, 54.5, 1.85],
  "visor.goggles_blue": [0.84, 51.25, 51.25, 1.25],
  "visor.goggles_teal": [0.86, 55, 54.35, 0.65],
  "visor.nv_goggles_strap": [0.98, 57.5, 53.7, 0.25],
};

export function fitStudyGoggles(id: string, meshes: readonly AbstractMesh[]) {
  const fit = goggleFits[id];
  if (!fit) return;
  const [s, source, height, forward] = fit;
  const lift = (height - source * s) / 32;
  for (const mesh of meshes) {
    if (!(mesh instanceof Mesh)) continue;
    mesh.makeGeometryUnique();
    // Parts can load concurrently from the same source bytes. Transform a
    // private position copy. Uniform scale leaves the normals unchanged.
    const points = mesh.getVerticesData(VertexBuffer.PositionKind, true, true);
    if (!points) continue;
    for (let i = 0; i < points.length; i += 3) {
      points[i] *= s;
      points[i + 1] = points[i + 1] * s + lift;
      points[i + 2] = points[i + 2] * s - forward / 32;
    }
    mesh.setVerticesData(VertexBuffer.PositionKind, points);
  }
}

/** Sweep hanging tails over the pack in the 32-unit bind grid.
 * Both animated hair joints still drive the swing. No per-frame fit. */
function drapePonytail(
  points: Float32Array,
  normals: Float32Array | undefined,
  hair: string,
) {
  const high = hair.endsWith(".high_ponytail");

  const pivot = high ? 9 : 8;
  const sweep = high ? 1.01 : 1.11;
  for (let i = 0; i < points.length; i += 3) {
    const belowTie = 51.5 - points[i + 1] * 32;
    const rear = points[i + 2] * 32;
    if (belowTie <= 0 || rear <= 5) continue;
    // Blend out at the knot and behind the ears. Limit the sweep at the
    // tips so they hang down the back instead of sticking out horizontally.
    const angle =
      sweep * Math.min(1, belowTie / 4, (rear - 5) / 1.2, 13.9 / belowTie);
    const c = Math.cos(angle),
      s = Math.sin(angle);
    points[i + 1] = (51.5 - c * belowTie + s * (rear - pivot)) / 32;
    points[i + 2] = (pivot + c * (rear - pivot) + s * belowTie) / 32;
    if (normals) {
      const y = normals[i + 1],
        z = normals[i + 2];
      normals[i + 1] = c * y + s * z;
      normals[i + 2] = c * z - s * y;
    }
  }
}

/** The sculpted tail starts at the crown, clear of the scalp beyond z=10.
 * Sweep its upper section over the pack. Translate the hanging end
 * as one piece so its length and the direction of its facets stay intact. */
function drapeSculptedPonytail(
  points: Float32Array,
  normals: Float32Array | undefined,
) {
  for (let i = 0; i < points.length; i += 3) {
    if (points[i + 2] <= 10 / 32) continue;
    const drop = 60.75 - points[i + 1] * 32;
    const run = Math.min(drop, 13) / 32;
    points[i + 1] += 0.35 * run;
    points[i + 2] += 0.72 * run;
    if (normals && drop < 13) {
      // Inverse transpose of y' = .65y + lift, z' = z - .72y + offset.
      const x = normals[i],
        z = normals[i + 2],
        y = (normals[i + 1] + 0.72 * z) / 0.65;
      const length = Math.hypot(x, y, z) || 1;
      normals[i] = x / length;
      normals[i + 1] = y / length;
      normals[i + 2] = z / length;
    }
  }
}

/** Back attachment dimensions on the same 32-unit grid as the scalp. */
export type PackFit = { depth: number; tall: boolean };

/** Keep the rigid pack below the neck when the upper body leans into a stride. */
export function fitStudyPack(meshes: readonly AbstractMesh[]): PackFit {
  const bounds = meshes.map(
    (mesh) => mesh.getBoundingInfo().boundingBox.maximum,
  );
  const depth = Math.max(...bounds.map((point) => point.z)) * 32;
  const top = Math.max(...bounds.map((point) => point.y)) * 32;
  const drop = top > 44 ? (top - 39.5) / 32 : 0;
  if (drop)
    for (const mesh of meshes) {
      if (!(mesh instanceof Mesh)) continue;
      mesh.makeGeometryUnique();
      const positions = mesh.getVerticesData(
        VertexBuffer.PositionKind,
        true,
        true,
      );
      if (!positions) continue;
      for (let i = 1; i < positions.length; i += 3) positions[i] -= drop;
      mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    }
  return { depth, tall: drop > 0 };
}
type BraidSkin = { ids: FloatArray; weights: FloatArray; chest: number };

/** Bring the plaits out from below the tie, across the pack, then down its back.
 * Blend some chest weight into the supported length so it follows the pack
 * through a stride. Keep both animated joints on the ends and leave roots fixed. */
function drapeBraids(
  mesh: Mesh,
  points: Float32Array,
  normals: Float32Array | undefined,
  skin: BraidSkin,
  pack: PackFit,
  capped: boolean,
) {
  const high = pack.tall;
  const ids = Float32Array.from(skin.ids);
  const weights = Float32Array.from(skin.weights);
  for (let i = 0, j = 0; i < points.length; i += 3, j += 4) {
    const y = points[i + 1] * 32,
      z = points[i + 2] * 32;
    if (y >= 46 || z <= 0) continue;
    // Fade across the nape so triangles shared with the side locks cannot
    // stretch from a fixed edge straight to the outside of a field pack.
    // The cap cut gathers into a narrow rear knot. The uncovered cut
    // sweeps wider, wrapping behind the shoulder below the ear.
    const nape = capped ? 8.8 : 6.4 - Math.max(0, 42 - y) * 1.45;
    const u = Math.min(1, Math.max(0, (z - nape) / (capped ? 0.8 : 2.6)));
    const rear = u * u * (3 - 2 * u);
    // The tall field pack reaches the binding. Let the braid crest the
    // upper edge before turning down. Compact packs start below the neck.
    const drop = 46 - y;
    const t = Math.min(1, drop / (high ? 8 : 9.5));
    const blend = rear * t * t * (3 - 2 * t);
    const arch = rear * 4 * t * (1 - t);
    const width = Math.max(-1.25, (z - 11) * 0.8);
    const target = pack.depth + Math.max(1.2, 2 + (z - 11) * 0.65);
    points[i + 2] += ((target - z) * blend) / 32;
    // The short locks below a cap also sweep down into the top of a
    // compact pack at full sprint. Lift their lower edge clear of the strap.
    const clearance =
      capped && !high
        ? 0.4 * Math.min(1, drop / 4) * Math.min(1, Math.max(0, z - 6))
        : 0;
    const rise = high ? rear * Math.min(drop * 0.92, 4.8) : blend + clearance;
    points[i + 1] +=
      (rise +
        (high ? Math.max(-0.35, (z - 10.5) * 0.82) : width * 0.7) * arch) /
      32;
    // Only head, hair.1 and hair.2 are used on the original skin.
    const w = blend * 0.9;
    for (let k = 0; k < 3; k++) weights[j + k] *= 1 - w;
    ids[j + 3] = skin.chest;
    weights[j + 3] = w;
    if (normals) {
      const angle = arch * (high ? 1.5 : 0.85);
      const c = Math.cos(angle),
        s = Math.sin(angle);
      const ny = normals[i + 1],
        nz = normals[i + 2];
      normals[i + 1] = ny * c + nz * s;
      normals[i + 2] = nz * c - ny * s;
    }
  }
  mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, ids);
  mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, weights);
}

type HairBuffers = {
  positions: FloatArray;
  normals: FloatArray | null;
  skin?: BraidSkin;
};
function restoreHair(mesh: Mesh, source: HairBuffers) {
  if (source.normals)
    mesh.setVerticesData(VertexBuffer.NormalKind, source.normals);
  if (source.skin) {
    mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, source.skin.ids);
    mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, source.skin.weights);
  }
}

/** Always start from the original rest buffers when either fitting changes. */
export function fitStudyHair(
  meshes: readonly AbstractMesh[],
  hair: string,
  mode: "full" | "cap" = "full",
) {
  const sculpted = hair === "groom.high_ponytail" && mode === "full";
  const tail =
    hair === "groom.high_ponytail" ||
    hair === "hair.long_ponytail" ||
    hair === "hair.high_ponytail" ||
    hair === "hair.braids";
  const originals = new Map<Mesh, HairBuffers>();
  let draped: PackFit | undefined;
  let tucked = false;
  return (gear: string | undefined, pack: PackFit | undefined) => {
    const worn = !!gear && !!goggleFits[gear];
    const bend = tail ? pack : undefined;
    if (worn === tucked && bend === draped) return;
    tucked = worn;
    draped = bend;
    if (!worn && !bend) {
      for (const [mesh, source] of originals) {
        mesh.setVerticesData(VertexBuffer.PositionKind, source.positions);
        restoreHair(mesh, source);
      }
      originals.clear();
      return;
    }
    for (const mesh of meshes) {
      if (!(mesh instanceof Mesh)) continue;
      let source = originals.get(mesh);
      if (!source) {
        mesh.makeGeometryUnique();
        const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
        if (!positions) continue;
        source = {
          positions,
          normals: tail ? mesh.getVerticesData(VertexBuffer.NormalKind) : null,
        };
        if (hair === "hair.braids") {
          const chest = mesh.skeleton?.bones
            .find((b) => b.name === "chest")
            ?.getIndex();
          const ids = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
          const weights = mesh.getVerticesData(
            VertexBuffer.MatricesWeightsKind,
          );
          if (chest !== undefined && ids && weights)
            source.skin = { ids, weights, chest };
        }
        originals.set(mesh, source);
      }
      const points = Float32Array.from(source.positions);
      if (bend) {
        const normals = source.normals
          ? Float32Array.from(source.normals)
          : undefined;
        if (source.skin)
          drapeBraids(mesh, points, normals, source.skin, bend, mode === "cap");
        else if (sculpted) drapeSculptedPonytail(points, normals);
        else drapePonytail(points, normals, hair);
        if (normals) mesh.setVerticesData(VertexBuffer.NormalKind, normals);
      } else restoreHair(mesh, source);
      // Keep the scalp intact. Compress only the outer volume at the
      // temples and fringe in front of the ears, clear of the lens inserts.
      const edge = 9 / 32;
      if (worn)
        for (let i = 0; i < points.length; i += 3) {
          const x = points[i],
            z = points[i + 2];
          if (z > 6 / 32) continue;
          if (Math.abs(x) > edge)
            points[i] = Math.sign(x) * (edge + (Math.abs(x) - edge) * 0.35);
          if (z < -edge) points[i + 2] = -edge + (z + edge) * 0.4;
        }
      mesh.setVerticesData(VertexBuffer.PositionKind, points);
    }
  };
}

/** Lift the crown highlights and darken the lower edge of a faceplate once
 * on attachment. Multiplying the baked greyscale keeps the wearer's colour
 * editable and leaves alpha, materials and the per-frame shader unchanged. */
function shadeCrewHighlights(mesh: Mesh) {
  const visor = mesh.material?.name === "crew.visor";
  if (!visor && mesh.material?.name !== "crew.hair") return;
  const points = mesh.getVerticesData(VertexBuffer.PositionKind);
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind, true, true);
  if (!points || !colors) return;
  const { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
  const height = maximum.y - minimum.y;
  if (height <= 0) return;
  const stride = colors.length / mesh.getTotalVertices();
  for (let i = 0; i < mesh.getTotalVertices(); i++) {
    const h = (points[i * 3 + 1] - minimum.y) / height;
    // Cool sky reflected across the upper bevel, broken by the centre
    // facet. Keep the centre dark and let the PBR environment move over it.
    const x = points[i * 3];
    const gain = visor
      ? 0.28 +
        h * h * (4.2 + 1.25 * Math.sin(x * 12)) +
        8 * Math.max(0, 1 - Math.abs(h - (x < -0.07 ? 0.82 : 0.9)) * 8)
      : 0.63 + 0.87 * h * h;
    for (let c = 0; c < 3; c++) colors[i * stride + c] *= gain;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors, false, stride);
}

/** Opaque finish slots are contiguous in the Blender export. Store the
 * unpainted vertex bake once so edits never accumulate or recolour a neighbour.
 * Transparent lenses and lights keep their individual authored materials. */
export function flightlinePaint(mesh: Mesh) {
  const spans: [string, number][] | undefined =
    mesh.material?.metadata?.gltf?.extras?.crewPaint;
  if (!spans) {
    shadeCrewHighlights(mesh);
    return;
  }
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
  const n = mesh.getTotalVertices();
  if (!colors || n !== spans.reduce((sum, [, count]) => sum + count, 0))
    throw Error("Invalid crew paint spans");
  const stride = colors.length / n;
  const bake = Float32Array.from({ length: n }, (_, i) => colors[i * stride]);
  const rgba = new Float32Array(n * 4);
  return (palette: Record<string, string>) => {
    let i = 0;
    for (const [name, count] of spans) {
      const c = linearColour(palette[name] ?? fittings[name] ?? "#ffffff");
      for (const end = i + count; i < end; i++) {
        const shade = bake[i];
        rgba[4 * i] = c.r * shade;
        rgba[4 * i + 1] = c.g * shade;
        rgba[4 * i + 2] = c.b * shade;
        rgba[4 * i + 3] = 1;
      }
    }
    mesh.setVerticesData(VertexBuffer.ColorKind, rgba, false, 4);
  };
}
