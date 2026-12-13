import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Scene } from "@babylonjs/core/scene";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { crewStudyUrl } from "@sidereal/content/crew-study";
import { linearColour } from "./crew-recolor";

export const FLIGHTLINE_REVISION = "flightline-r001";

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
    const gain = visor
      ? 0.55 + h * h * (3.35 + 0.75 * Math.sin(points[i * 3] * 12))
      : 0.82 + 1.35 * h * h;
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
    // The EVA helmet's raised crown cap occupies the uppermost Blender
    // step (58.75..60 at 32 voxels per metre). Paint the cap to the bevel
    // with the insignia channel, preserving vertex AO and the shared shell.
    const cap = palette.crown && linearColour(palette.crown);
    const points = cap && mesh.getVerticesData(VertexBuffer.PositionKind);
    let i = 0;
    for (const [name, count] of spans) {
      const base = linearColour(fittings[name] ?? palette[name] ?? "#ffffff");
      for (const end = i + count; i < end; i++) {
        const c =
          cap &&
          points &&
          name === "suit_primary" &&
          points[3 * i + 1] > 59 / 32
            ? cap
            : base;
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
