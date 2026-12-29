/**
 * (#3024) Marks of hits that stay: dents, chips, holes and cracks with depth, a set of pictures for each material.
 * The server keeps which there are; this draws them inside of the materials of walls, floors and hulls.
 *
 * The setting of the server alone (`BATTLE_MARKS.enabled`) says whether there are any. Until it does or a row comes,
 * nothing is loaded and no shader changes.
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
import { putLayer } from "../surface/surface-plugin";
import { FADE_S } from "./code";
import {
  FRAMES,
  frameLift,
  MARKS_DRAWN,
  markGrid,
  REACH_M,
  TALL,
  WIDE,
  type MarkGrid,
} from "./grid";
import {
  createBreakingPanes,
  PANE_PIECES,
  PANES_DRAWN,
  type PaneNow,
} from "./panes";
import { MARK_LAYERS, markFace } from "./looks";
import { createMarkedPieces, type PlacedMark } from "./pieces";
import { PLUGIN, SurfaceMarksPlugin, type MarkPictures } from "./plugin";

export type { DamageRow } from "./from-server";
export {
  burstWindows,
  createDamageOnScene,
  shipPaneOf,
  type PaneMoment,
} from "./on-scene";
export type { PaneNow } from "./panes";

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
  /** How far before or behind this place the drawn surface may lie; without it, as close as a wall. */
  reachM?: number;
}
/** Points of one picture: on a small machine a quarter of the memory (12 instead of 48 MB). */
const URLS = {
  256: "/assets/surface-marks/r001/marks-256.bin",
  128: "/assets/surface-marks/r001/marks-128.bin",
} as const;
export const loadMarks = (size: keyof typeof URLS, stop?: AbortSignal) =>
  loadLayers(URLS[size], size, MARK_LAYERS, stop);

/** So long, in milliseconds, a frame may bring pictures to the graphics card. */
const FILL_MS = 2;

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
    size = 256 as keyof typeof URLS,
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
  );
  data.name = "mark-data";
  const asked: MarkPictures["asked"] = new WeakMap(),
    pieces = createMarkedPieces(scene, asked),
    pictures: MarkPictures = { data, deep, asked };
  systems.set(scene, pictures);
  /** The place of the pictures on the graphics card, empty. */
  const makeAtlas = () => {
    const atlas = new RawTexture2DArray(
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
    atlas.wrapU = atlas.wrapV = Texture.WRAP_ADDRESSMODE;
    atlas.anisotropicFilteringLevel = 4;
    return atlas;
  };
  let step = 0,
    /** The step that the last picture was drawn with. */
    told = 0,
    now = 0,
    loaded: Promise<void> | undefined,
    ready = false,
    /** Brings the next pictures to the graphics card, a few in each frame. */
    fill: (() => void) | undefined,
    grid: MarkGrid | undefined,
    /** Until when the picture changes by itself: something cools or fades. */
    busyUntil = 0,
    from = Infinity,
    shown: { id: string; node: TransformNode }[] = [],
    holes: { pane: PaneNow; frame: number }[] = [];
  const panes = createBreakingPanes(scene, {
    most: deep ? PANE_PIECES.high : PANE_PIECES.low,
  });
  const startMs = Date.now(),
    seconds = (ms: number) => (ms - startMs) / 1000;
  shareWithScene(scene, {
    fields: [
      ["markState"],
      ["markFrames", FRAMES * 5],
      ["markPanes", PANES_DRAWN * 2],
    ],
    write(block, eye) {
      const count = shown.length;
      block.updateFloat4("markState", count, now, count && holes.length, 0);
      const out = new Float32Array(FRAMES * 20);
      for (let i = 0; i < count; i++) {
        const m = shown[i]!.node.getWorldMatrix().m,
          [x, y, z] = [eye.x - m[12]!, eye.y - m[13]!, eye.z - m[14]!];
        // The way back: ships and stations are turned and moved, never stretched.
        for (let k = 0; k < 3; k++) {
          const [a, b, c] = [m[k * 4]!, m[k * 4 + 1]!, m[k * 4 + 2]!];
          out.set([a, b, c, a * x + b * y + c * z], (i * 5 + k) * 4);
        }
        // No mark lies in a frame that only has broken panes.
        const box = grid!.boxes[i] ?? [1, 1, 1, -1, -1, -1];
        out.set([box[0]!, box[1]!, box[2]!, frameLift(i)], (i * 5 + 3) * 4);
        out.set([box[3]!, box[4]!, box[5]!, 0], (i * 5 + 4) * 4);
      }
      block.updateFloatArray("markFrames", out);
      const gone = new Float32Array(PANES_DRAWN * 8);
      holes.forEach(({ pane, frame }, i) => {
        const [x, floor, z] = pane.middle;
        gone.set([x, floor + (pane.low + pane.high) / 2, z, frame], i * 8);
        gone.set(
          [...pane.way, pane.half + 0.02, (pane.high - pane.low) / 2 + 0.02],
          i * 8 + 4,
        );
      });
      block.updateFloatArray("markPanes", gone);
    },
    step: () => step,
  });
  RegisterMaterialPlugin(PLUGIN, (material) => {
    const of = systems.get(material.getScene());
    return of && material.getClassName() === "PBRMaterial"
      ? new SurfaceMarksPlugin(material, of)
      : null;
  });
  scene.onDisposeObservable.addOnce(() => systems.delete(scene));
  let placed: PlacedMark[] = [];
  // A broken pane is no glass any more, also before the pictures of the marks are there.
  const carry = () =>
    pieces.show(
      ready ? placed : [],
      holes.map(({ pane, frame }) => ({ pane, node: shown[frame]!.node })),
    );
  const places = new WeakMap<TransformNode, Float32Array>();
  return {
    /** Fetches the pictures. Call it when the first picture of the game is shown and marks are switched on. */
    load: (root?: TransformNode) =>
      (loaded ??= load(size)
        .then(({ layers }) => {
          if (scene.isDisposed) return;
          const atlas = (pictures.atlas = makeAtlas());
          let next = 0;
          fill = () => {
            // At least one: a slow machine draws few frames, and its marks should not come long after the hit.
            for (
              const until = performance.now() + FILL_MS;
              next < layers.length;
            ) {
              putLayer(atlas, next, size, layers[next++]!);
              if (performance.now() > until) return;
            }
            fill = undefined;
            atlas.name = "mark-pictures";
            ready = true;
            step++;
            carry();
            if (root && !root.isDisposed()) panes.prepare(root);
          };
        })
        .catch((error) => console.warn("Hits leave no marks", error))),
    /** All marks that this player knows, and the node that each ship or station hangs from. Call it only when
     * one of them changed. */
    show(
      marks: readonly SurfaceMark[],
      nodeOf: (id: string) => TransformNode | undefined,
      glass: readonly PaneNow[] = [],
    ) {
      const byAge = [...marks]
        .sort((a, b) => a.atMs - b.atMs || (a.id < b.id ? -1 : 1))
        .slice(-MARKS_DRAWN);
      shown = [];
      from = Infinity;
      busyUntil = 0;
      placed = [];
      const list = [],
        frameOf = (id: string) => {
          const known = shown.findIndex((f) => f.id === id);
          if (known >= 0) return known;
          const node = nodeOf(id);
          return !node || shown.length === FRAMES
            ? undefined
            : shown.push({ id, node }) - 1;
        };
      for (const mark of byAge) {
        const frame = frameOf(mark.on);
        if (frame === undefined) continue;
        const face = markFace({ ...mark, seed: seedOf(mark.id) });
        if (!face) continue;
        const coldAt = face.coolS ? seconds(mark.atMs) + face.coolS : 0,
          endsAt = mark.expiresMs ? seconds(mark.expiresMs) : 60_000;
        busyUntil = Math.max(busyUntil, coldAt);
        if (mark.expiresMs) from = Math.min(from, endsAt - FADE_S);
        const at = [mark.x, mark.z, -mark.y] as const,
          normal = [mark.nx, mark.nz, -mark.ny] as const;
        list.push({
          ...{ frame, face, coldAt, endsAt, at, normal },
          reachM: mark.reachM,
        });
        placed.push({
          ...{ id: mark.id, node: shown[frame]!.node, at, normal },
          ...{ radiusM: face.radiusM, reachM: mark.reachM ?? REACH_M },
        });
      }
      grid = markGrid(list);
      panes.show(glass, nodeOf);
      holes = glass
        .filter(({ stage }) => stage !== "star")
        .sort((a, b) => b.atMs - a.atMs)
        .slice(0, PANES_DRAWN)
        .flatMap((pane) => {
          const frame = frameOf(pane.on);
          return frame === undefined ? [] : [{ pane, frame }];
        });
      data.update(grid.texels);
      carry();
      step++;
    },
    /** Each frame, after ships have moved: costs nothing while they lie still and nothing cools or fades.
     * True when the picture changes. */
    update(ms = Date.now()) {
      fill?.();
      if (!ready && !shown.length) return false;
      const at = seconds(ms);
      // Also when marks came: an old one that has long been cold must not glow again.
      if (
        (at < busyUntil + 0.2 || at > from || step !== told) &&
        at - now > 0.05
      ) {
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
      const changed = pieces.step(ready) || step !== told;
      told = step;
      return changed;
    },
    panes,
    pieces,
    get count() {
      return ready ? shown.length : 0;
    },
    get left() {
      return grid?.left ?? 0;
    },
  };
}
