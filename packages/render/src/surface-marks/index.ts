/**
 * (#3024) Marks of hits that stay: dents, chips, holes and cracks with depth, a set of pictures for each material.
 * The server keeps which there are; this draws them inside of the materials of walls, floors and hulls.
 *
 * Switched off until the owner has seen it: only `?marks=1` in the address asks for it. Without that nothing is
 * loaded and no shader changes.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { RegisterMaterialPlugin } from "@babylonjs/core/Materials/materialPluginManager";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RawTexture2DArray } from "@babylonjs/core/Materials/Textures/rawTexture2DArray";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { SurfaceMaterialId } from "@sidereal/content/surface-materials";
import { shareWithScene } from "../scene-block";
import { loadLayers } from "../surface/relief-file";
import { FADE_S } from "./code";
import {
  FRAMES,
  frameLift,
  MARKS_DRAWN,
  markGrid,
  TALL,
  WIDE,
  type MarkGrid,
} from "./grid";
import { MARK_LAYERS, markFace } from "./looks";
import { PLUGIN, SurfaceMarksPlugin, type MarkPictures } from "./plugin";

export const marksWanted = (
  search: string | undefined = globalThis.location?.search,
) => new URLSearchParams(search ?? "").get("marks") === "1";

/** A hit as the server keeps it, on what it was found to be made of. */
export interface SurfaceMark {
  id: string;
  /** The ship or station it is on. */
  on: string;
  material: SurfaceMaterialId;
  weaponId?: string;
  /** Metres of that ship or station: x, y of the deck and the height; the normal points out of the wall. */
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  hits: number;
  atMs: number;
  /** 0: it stays until it is repaired. */
  expiresMs: number;
}
/** Points of one picture: on a small machine a quarter of the memory (11 instead of 46 MB). */
export const MARK_PICTURE = { high: 256, low: 128 } as const;
const URLS = {
  256: "/assets/surface-marks/r001/marks-256.bin",
  128: "/assets/surface-marks/r001/marks-128.bin",
} as const;
export const loadMarks = (size: keyof typeof URLS, stop?: AbortSignal) =>
  loadLayers(URLS[size], size, MARK_LAYERS, stop);

const seedOf = (id: string) => {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++)
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 9973;
};
const systems = new WeakMap<Scene, MarkPictures>();
export type SurfaceMarks = ReturnType<typeof createSurfaceMarks>;

/** Call before the first material of the scene is made, after `createSeePlayer`. */
export function createSurfaceMarks(
  scene: Scene,
  {
    deep = true,
    size = MARK_PICTURE.high as keyof typeof URLS,
    load = loadMarks as typeof loadMarks,
  } = {},
) {
  const data = new RawTexture(
      new Uint16Array(WIDE * TALL * 4),
      WIDE,
      TALL,
      Constants.TEXTUREFORMAT_RGBA,
      scene,
      false,
      false,
      Texture.NEAREST_SAMPLINGMODE,
      Constants.TEXTURETYPE_HALF_FLOAT,
    ),
    // Only the place for it: the pictures come when the game is on the screen.
    atlas = new RawTexture2DArray(
      null,
      size,
      size,
      MARK_LAYERS,
      Constants.TEXTUREFORMAT_RGBA,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE,
    );
  data.name = "mark-data";
  atlas.name = "mark-pictures";
  atlas.wrapU = atlas.wrapV = Texture.WRAP_ADDRESSMODE;
  atlas.anisotropicFilteringLevel = 4;
  systems.set(scene, { data, atlas, deep });
  let step = 0,
    now = 0,
    loaded: Promise<void> | undefined,
    ready = false,
    grid: MarkGrid | undefined,
    /** Until when the picture changes by itself: something cools or fades. */
    busyUntil = 0,
    from = Infinity,
    shown: { id: string; node: TransformNode }[] = [];
  const startMs = Date.now(),
    seconds = (ms: number) => (ms - startMs) / 1000;
  shareWithScene(scene, {
    fields: [["markState"], ["markFrames", FRAMES * 5]],
    write(block, eye) {
      const count = ready ? shown.length : 0;
      block.updateFloat4("markState", count, now, 0, 0);
      const out = new Float32Array(FRAMES * 20);
      for (let i = 0; i < count; i++) {
        const m = shown[i]!.node.getWorldMatrix().m,
          [x, y, z] = [eye.x - m[12]!, eye.y - m[13]!, eye.z - m[14]!];
        // The way back: ships and stations are turned and moved, never stretched.
        for (let k = 0; k < 3; k++) {
          const [a, b, c] = [m[k * 4]!, m[k * 4 + 1]!, m[k * 4 + 2]!];
          out.set([a, b, c, a * x + b * y + c * z], (i * 5 + k) * 4);
        }
        const box = grid!.boxes[i]!;
        out.set([box[0]!, box[1]!, box[2]!, frameLift(i)], (i * 5 + 3) * 4);
        out.set([box[3]!, box[4]!, box[5]!, 0], (i * 5 + 4) * 4);
      }
      block.updateFloatArray("markFrames", out);
    },
    step: () => step,
  });
  RegisterMaterialPlugin(PLUGIN, (material) => {
    const pictures = systems.get(material.getScene());
    return pictures && material.getClassName() === "PBRMaterial"
      ? new SurfaceMarksPlugin(material, pictures)
      : null;
  });
  scene.onDisposeObservable.addOnce(() => systems.delete(scene));
  const places = new WeakMap<TransformNode, Float32Array>();
  return {
    pictures: { data, atlas },
    /** Fetches the pictures. Call it when the first picture of the game is shown. */
    load: () =>
      (loaded ??= load(size)
        .then(({ layers }) => {
          if (scene.isDisposed) return;
          atlas.update(layers);
          ready = true;
          step++;
        })
        .catch((error) => console.warn("Hits leave no marks", error))),
    /** All marks that this player knows, and the node that each ship or station hangs from. Call it only when
     * one of them changed. */
    show(
      marks: readonly SurfaceMark[],
      nodeOf: (id: string) => TransformNode | undefined,
    ) {
      const byAge = [...marks]
        .sort((a, b) => a.atMs - b.atMs || (a.id < b.id ? -1 : 1))
        .slice(-MARKS_DRAWN);
      shown = [];
      from = Infinity;
      busyUntil = 0;
      const list = [];
      for (const mark of byAge) {
        let frame = shown.findIndex(({ id }) => id === mark.on);
        if (frame < 0) {
          const node = nodeOf(mark.on);
          if (!node || shown.length === FRAMES) continue;
          frame = shown.push({ id: mark.on, node }) - 1;
        }
        const face = markFace({ ...mark, seed: seedOf(mark.id) });
        if (!face) continue;
        const coldAt = face.coolS ? seconds(mark.atMs) + face.coolS : 0,
          endsAt = mark.expiresMs ? seconds(mark.expiresMs) : 60_000;
        busyUntil = Math.max(busyUntil, coldAt);
        if (mark.expiresMs) from = Math.min(from, endsAt - FADE_S);
        list.push({
          ...{ frame, face, coldAt, endsAt },
          at: [mark.x, mark.z, -mark.y] as const,
          normal: [mark.nx, mark.nz, -mark.ny] as const,
        });
      }
      // A frame of which no mark is left has no box.
      grid = markGrid(list);
      shown = shown.filter((_, i) => grid!.boxes[i]);
      data.update(grid.texels);
      step++;
    },
    /** Each frame, after ships have moved: costs nothing while they lie still and nothing cools or fades.
     * True when the picture changes. */
    update(ms = Date.now()) {
      if (!shown.length || !ready) return false;
      const before = step;
      const at = seconds(ms);
      if ((at < busyUntil + 0.2 || at > from) && at - now > 0.05) {
        now = at;
        step++;
      }
      for (const { node } of shown) {
        const m = node.computeWorldMatrix().m,
          last = places.get(node);
        if (last && last.every((v, i) => v === m[i])) continue;
        places.set(node, Float32Array.from(m));
        step++;
      }
      return step !== before;
    },
    get count() {
      return ready ? shown.length : 0;
    },
    get left() {
      return grid?.left ?? 0;
    },
  };
}
