/**
 * (#3024) Marks of hits that stay: dents, chips, holes and cracks with depth, a set of pictures for each material.
 * The server keeps which there are; this draws them inside of the materials of walls, floors and hulls.
 *
 * The setting of the server alone (`BATTLE_MARKS.enabled`) says whether there are any. When OFF nothing is created;
 * when ON with no mark in sight only an 8-byte placeholder atlas exists for quiet shader rehearsal, and the 24 MB
 * 72-slot atlas cache loads on demand when the first mark comes into range.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import { Material } from "@babylonjs/core/Materials/material";
import { RegisterMaterialPlugin } from "@babylonjs/core/Materials/materialPluginManager";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RawTexture2DArray } from "@babylonjs/core/Materials/Textures/rawTexture2DArray";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { SurfaceMaterialId } from "@sidereal/content/surface-materials";
import { shareWithScene } from "../scene-block";
import { shaderBudget } from "../shader-budget";
import {
  loadLayers,
  openLayerPack,
  type LayerPack,
} from "../surface/relief-file";
import { putLayer } from "../surface/surface-plugin";
import { FADE_S } from "./code";
import {
  ATLAS_SLOTS,
  createMarkGridStore,
  FRAMES,
  frameLift,
  MARKS_DRAWN,
  REACH_M,
  TALL,
  WIDE,
  type GridMark,
} from "./grid";
import {
  createBreakingPanes,
  PANE_PIECES,
  PANES_DRAWN,
  type PaneNow,
} from "./panes";
import { MARK_LAYERS, markFace, NOISE_LAYER, VARIANTS } from "./looks";
import { createMarkedPieces, type PlacedMark } from "./pieces";
import { PLUGIN, SurfaceMarksPlugin, type MarkPictures } from "./plugin";

export type { DamageRow } from "./from-server";
export {
  burstWindows,
  createDamageOnScene,
  SHIP_PANE,
  shipPaneOf,
  type PaneMoment,
} from "./on-scene";
export { screenPane, shipGlassOf } from "./breakable";
export { PANE_PIECES, type PaneNow } from "./panes";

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
/** 72-slot atlas cache: 24.0 MB VRAM at 256 (<= 25 MB), 6.0 MB at 128. */
const URLS = {
  256: "/assets/surface-marks/r001/marks-256.bin",
  128: "/assets/surface-marks/r001/marks-128.bin",
} as const;
export type MarkAtlasSize = keyof typeof URLS;

export const loadMarks = (size: MarkAtlasSize, stop?: AbortSignal) =>
  loadLayers(URLS[size], size, MARK_LAYERS, stop);

/** So long, in milliseconds, a frame may upload decoded atlas layers to the graphics card. */
const FILL_MS = 2;

const seedOf = (id: string) => {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++)
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 9973;
};
const systems = new WeakMap<Scene, MarkPictures>();
const readiness = new WeakMap<Scene, () => boolean>();
export const surfaceMarksRehearsed = (scene: Scene) =>
  readiness.get(scene)?.() ?? true;

export interface SurfaceMarksQuality {
  deep: boolean;
  size: MarkAtlasSize;
  most: number;
}
export type SurfaceMarks = ReturnType<typeof createSurfaceMarks>;

/** Call before the first material of the scene is made, after `createSeePlayer`. */
export function createSurfaceMarks(
  scene: Scene,
  {
    deep = true,
    size: initialSize = 256 as MarkAtlasSize,
    most: initialMost = deep ? PANE_PIECES.high : PANE_PIECES.low,
    load,
    candidatesOf,
  }: {
    deep?: boolean;
    size?: MarkAtlasSize;
    most?: number;
    load?: typeof loadMarks;
    candidatesOf?: (
      node: TransformNode,
      at: readonly [number, number, number],
      reachM: number,
    ) => readonly AbstractMesh[];
  } = {},
) {
  let size: MarkAtlasSize = initialSize,
    disposed = false;
  const gridStore = createMarkGridStore(false),
    data = new RawTexture(
      gridStore.texels,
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

  // 8-byte placeholder atlas so quiet shader rehearsal runs with 0 MB atlas VRAM before the first mark arrives.
  // Match realAtlas mipmap/wrap/anisotropy state so sampler/bind-group state stays identical on swap.
  let dummyAtlas: RawTexture2DArray | undefined;
  try {
    dummyAtlas = new RawTexture2DArray(
      new Uint8Array(8),
      1,
      1,
      2,
      Constants.TEXTUREFORMAT_RGBA,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE,
    );
    dummyAtlas.wrapU = dummyAtlas.wrapV = Texture.WRAP_ADDRESSMODE;
    dummyAtlas.anisotropicFilteringLevel = 4;
    dummyAtlas.name = "mark-atlas-placeholder";
  } catch {
    // NullEngine without Texture2DArray support.
  }

  const asked: MarkPictures["asked"] = new WeakMap(),
    pictures: MarkPictures = { data, atlas: dummyAtlas, deep, asked },
    pieces = createMarkedPieces(scene, asked, {
      candidatesOf,
      isDeep: () => pictures.deep,
      onNeedLayers: (layers) => {
        if (placed.length) void ensureAtlas(layers);
      },
    });
  systems.set(scene, pictures);
  readiness.set(scene, () => pieces.rehearsed && panes.warmed);

  /** Allocates the 72-slot GPU atlas cache (24.0 MB at 256, 6.0 MB at 128). */
  const makeAtlas = (atlasSize: MarkAtlasSize) => {
    const atlas = new RawTexture2DArray(
      null,
      atlasSize,
      atlasSize,
      ATLAS_SLOTS,
      Constants.TEXTUREFORMAT_RGBA,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE,
    );
    atlas.wrapU = atlas.wrapV = Texture.WRAP_ADDRESSMODE;
    atlas.anisotropicFilteringLevel = 4;
    atlas.name = "mark-pictures";
    return atlas;
  };

  // On-demand 72-slot LRU atlas cache (slot 0 pinned to NOISE_LAYER, slots 1..71 LRU).
  // In quiet moments after entry (setting ON), the layer pack opens and NOISE_LAYER decodes
  // into CPU memory ONLY (0 MB GPU atlas allocated until the first mark arrives).
  let realAtlas: RawTexture2DArray | undefined,
    pack: LayerPack | undefined,
    cachedNoiseBytes: Uint8Array<ArrayBuffer> | undefined,
    customLayers: Uint8Array<ArrayBuffer>[] | undefined,
    atlasAbort: AbortController | undefined,
    packPromise: Promise<void> | undefined,
    loadPromise: Promise<void> | undefined,
    atlasReady = false,
    useClock = 0;
  const logicalToSlot = new Int16Array(MARK_LAYERS).fill(-1),
    slotToLogical = new Int16Array(ATLAS_SLOTS).fill(-1),
    slotLastUsed = new Int32Array(ATLAS_SLOTS),
    decoding = new Set<number>(),
    neededLayers = new Set<number>(),
    uploadQueue: { logical: number; bytes: Uint8Array<ArrayBuffer> }[] = [];

  const resetAtlasCache = () => {
    atlasAbort?.abort();
    atlasAbort = undefined;
    pack?.dispose();
    pack = undefined;
    cachedNoiseBytes = undefined;
    customLayers = undefined;
    packPromise = undefined;
    loadPromise = undefined;
    atlasReady = false;
    decoding.clear();
    uploadQueue.length = 0;
    for (let i = 0; i < MARK_LAYERS; i++) {
      logicalToSlot[i] = -1;
      gridStore.setSlot(i, -1);
    }
    slotToLogical.fill(-1);
    slotLastUsed.fill(0);
    pictures.atlas = dummyAtlas;
    if (realAtlas) {
      realAtlas.dispose();
      realAtlas = undefined;
    }
  };

  const pickSlot = (logical: number): number => {
    if (logical === NOISE_LAYER) return 0;
    const existing = logicalToSlot[logical]!;
    if (existing >= 0) {
      slotLastUsed[existing] = ++useClock;
      return existing;
    }
    // Find an empty slot in 1..ATLAS_SLOTS-1, else evict least recently used.
    let best = 1,
      oldest = Infinity;
    for (let s = 1; s < ATLAS_SLOTS; s++) {
      if (slotToLogical[s]! < 0) {
        best = s;
        break;
      }
      if (slotLastUsed[s]! < oldest) {
        oldest = slotLastUsed[s]!;
        best = s;
      }
    }
    const prev = slotToLogical[best]!;
    if (prev >= 0) {
      logicalToSlot[prev] = -1;
      gridStore.setSlot(prev, -1);
    }
    slotToLogical[best] = logical;
    logicalToSlot[logical] = best;
    slotLastUsed[best] = ++useClock;
    return best;
  };

  let step = 0,
    /** The step that the last picture was drawn with. */
    told = 0,
    now = 0,
    /** Until when the picture changes by itself: something cools or fades. */
    busyUntil = 0,
    from = Infinity,
    shown: { id: string; node: TransformNode }[] = [],
    holes: { pane: PaneNow; frame: number; slideM: number }[] = [],
    holesTold = 0,
    /** Where each ship or station hangs, as the last list said. */
    nodeFor: (id: string) => TransformNode | undefined = () => undefined;
  const frameOf = (id: string) => {
      const known = shown.findIndex((f) => f.id === id);
      if (known >= 0) return known;
      const node = nodeFor(id);
      return !node || shown.length === FRAMES
        ? undefined
        : shown.push({ id, node }) - 1;
    },
    /** Glass is cut out of its frame once its pieces are there, and wherever its door takes it. */
    findHoles = () => {
      holesTold = panes.holesRev;
      holes = [...panes.holes()].flatMap(({ pane, slideM }) => {
        const frame = frameOf(pane.on);
        return frame === undefined ? [] : [{ pane, frame, slideM }];
      });
      step++;
    };

  const flushUploads = () => {
    if (!realAtlas || !uploadQueue.length) return false;
    let uploaded = false;
    for (const until = performance.now() + FILL_MS; uploadQueue.length;) {
      const next = uploadQueue.shift()!,
        slot = pickSlot(next.logical);
      if (next.logical === NOISE_LAYER) {
        slotToLogical[0] = NOISE_LAYER;
        logicalToSlot[NOISE_LAYER] = 0;
      }
      putLayer(realAtlas, slot, size, next.bytes);
      gridStore.setSlot(next.logical, slot);
      uploaded = true;
      if (performance.now() > until) break;
    }
    if (uploaded) {
      gridStore.flush(scene, data);
      if (!atlasReady && logicalToSlot[NOISE_LAYER]! >= 0) {
        atlasReady = true;
        carry();
      }
      step++;
    }
    return uploaded;
  };

  const requestNeededLayers = () => {
    if (disposed || (!pack && !customLayers)) return;
    const toDecode: number[] = [];
    for (const layer of neededLayers) {
      if (layer < 0 || layer >= MARK_LAYERS) continue;
      const existing = logicalToSlot[layer]!;
      if (existing >= 0) {
        slotLastUsed[existing] = ++useClock;
        continue;
      }
      if (decoding.has(layer)) continue;
      if (customLayers) {
        const bytes = customLayers[layer];
        if (bytes) {
          decoding.add(layer);
          uploadQueue.push({ logical: layer, bytes });
        } else {
          // Empty mock layers (e.g. unit test returning `{ size, layers: [] }`): bind slot directly.
          const slot = pickSlot(layer);
          gridStore.setSlot(layer, slot);
        }
        continue;
      }
      decoding.add(layer);
      toDecode.push(layer);
    }
    if (customLayers) {
      if (!atlasReady) {
        if (logicalToSlot[NOISE_LAYER]! < 0 && !customLayers.length) {
          logicalToSlot[NOISE_LAYER] = 0;
          slotToLogical[0] = NOISE_LAYER;
          gridStore.setSlot(NOISE_LAYER, 0);
        }
        flushUploads();
        if (!atlasReady) {
          atlasReady = true;
          gridStore.flush(scene, data);
          carry();
          step++;
        }
      } else {
        flushUploads();
      }
      return;
    }
    if (!toDecode.length || !pack) return;
    const signal = atlasAbort?.signal;
    void pack
      .decode(toDecode, signal)
      .then((decoded) => {
        if (disposed || signal?.aborted) return;
        for (const [logical, bytes] of decoded) {
          decoding.delete(logical);
          uploadQueue.push({ logical, bytes });
        }
        flushUploads();
      })
      .catch((error) => {
        for (const l of toDecode) decoding.delete(l);
        if ((error as { name?: string })?.name === "AbortError" || disposed)
          return;
        console.warn("Hits leave no marks", error);
      });
  };

  /** Allocates the GPU atlas texture on demand and synchronously seeds slot 0 if noise is already decoded. */
  const attachRealAtlas = () => {
    if (!realAtlas) realAtlas = pictures.atlas = makeAtlas(size);
    if (cachedNoiseBytes && logicalToSlot[NOISE_LAYER]! < 0) {
      slotToLogical[0] = NOISE_LAYER;
      logicalToSlot[NOISE_LAYER] = 0;
      putLayer(realAtlas, 0, size, cachedNoiseBytes);
      gridStore.setSlot(NOISE_LAYER, 0);
      gridStore.flush(scene, data);
      atlasReady = true;
      step++;
    }
  };

  /** Quietly opens the layer pack and decodes NOISE_LAYER into CPU RAM (0 MB GPU atlas allocated). */
  const preparePack = () => {
    if (disposed || load || pack || customLayers)
      return packPromise ?? Promise.resolve();
    if (packPromise) return packPromise;
    const abort = (atlasAbort ??= new AbortController()),
      requestedSize = size;
    const promise = openLayerPack(
      URLS[requestedSize],
      requestedSize,
      MARK_LAYERS,
      abort.signal,
    )
      .then(async (opened) => {
        if (disposed || abort.signal.aborted) {
          opened.dispose();
          return;
        }
        pack = opened;
        // Pre-decode noise layer in CPU RAM while idle so the first mark uploads slot 0 synchronously.
        const decoded = await opened.decode([NOISE_LAYER], abort.signal);
        if (disposed || abort.signal.aborted) return;
        const noise = decoded.get(NOISE_LAYER);
        if (noise) cachedNoiseBytes = noise;
        if (placed.length) {
          attachRealAtlas();
          requestNeededLayers();
          carry(true);
        }
      })
      .catch((error) => {
        if ((error as { name?: string })?.name === "AbortError" || disposed)
          return;
        if (packPromise === promise) packPromise = undefined;
        console.warn("Hits leave no marks", error);
      });
    packPromise = promise;
    return promise;
  };

  const ensureAtlas = (wantLayers?: Iterable<number>) => {
    neededLayers.add(NOISE_LAYER);
    if (wantLayers) for (const l of wantLayers) neededLayers.add(l);
    if (pack || customLayers) {
      attachRealAtlas();
      requestNeededLayers();
      return loadPromise ?? packPromise ?? Promise.resolve();
    }
    if (loadPromise) return loadPromise;
    if (!load) {
      return preparePack().then(() => {
        if (disposed || !pack || !placed.length) return;
        attachRealAtlas();
        requestNeededLayers();
        carry(true);
      });
    }
    const abort = (atlasAbort = new AbortController()),
      requestedSize = size;
    const promise = load(requestedSize, abort.signal)
      .then(({ layers }) => {
        if (disposed || abort.signal.aborted) return;
        customLayers = layers;
        attachRealAtlas();
        requestNeededLayers();
      })
      .catch((error) => {
        if ((error as { name?: string })?.name === "AbortError" || disposed)
          return;
        if (loadPromise === promise) loadPromise = undefined;
        console.warn("Hits leave no marks", error);
      });
    loadPromise = promise;
    return promise;
  };

  const panes = createBreakingPanes(scene, { most: initialMost });
  const startMs = Date.now(),
    seconds = (ms: number) => (ms - startMs) / 1000;

  // Pre-allocated Scene UBO scratch buffers (zero per-frame allocations).
  const frameBuf = new Float32Array(FRAMES * 20),
    paneBuf = new Float32Array(PANES_DRAWN * 12);

  shareWithScene(scene, {
    fields: [
      ["markState"],
      ["markFrames", FRAMES * 5],
      ["markPanes", PANES_DRAWN * 3],
    ],
    write(block, eye) {
      const count = shown.length;
      block.updateFloat4("markState", count, now, count && holes.length, 0);
      frameBuf.fill(0);
      const boxes = gridStore.boxes;
      for (let i = 0; i < count; i++) {
        const m = shown[i]!.node.getWorldMatrix().m,
          x = eye.x - m[12]!,
          y = eye.y - m[13]!,
          z = eye.z - m[14]!;
        // The way back: ships and stations are turned and moved, never stretched.
        for (let k = 0; k < 3; k++) {
          const a = m[k * 4]!,
            b = m[k * 4 + 1]!,
            c = m[k * 4 + 2]!,
            off = (i * 5 + k) * 4;
          frameBuf[off] = a;
          frameBuf[off + 1] = b;
          frameBuf[off + 2] = c;
          frameBuf[off + 3] = a * x + b * y + c * z;
        }
        // No mark lies in a frame that only has broken panes.
        const box = boxes[i] ?? [1, 1, 1, -1, -1, -1],
          off3 = (i * 5 + 3) * 4,
          off4 = (i * 5 + 4) * 4;
        frameBuf[off3] = box[0]!;
        frameBuf[off3 + 1] = box[1]!;
        frameBuf[off3 + 2] = box[2]!;
        frameBuf[off3 + 3] = frameLift(i);
        frameBuf[off4] = box[3]!;
        frameBuf[off4 + 1] = box[4]!;
        frameBuf[off4 + 2] = box[5]!;
        frameBuf[off4 + 3] = 0;
      }
      block.updateFloatArray("markFrames", frameBuf);
      paneBuf.fill(0);
      for (let i = 0; i < holes.length; i++) {
        const { pane, frame, slideM } = holes[i]!,
          [x, floor, z] = pane.middle,
          { exactM = 0.1, leanDeg = 0, riseM = 0 } = pane,
          // Beside a window there is only its frame, beside other glass there may be more glass.
          over = pane.exactM === undefined ? 0.02 : 0.004,
          lean = (leanDeg * Math.PI) / 180,
          [sin, cos] = [Math.sin(lean), Math.cos(lean)],
          tall = (pane.high - pane.low) / 2,
          // Its middle lies behind its lower edge when it leans: the front looks along cross(way, up).
          behind = (tall * sin) / cos;
        paneBuf.set(
          [
            x + pane.way[0] * slideM + pane.way[1] * behind,
            floor + (pane.low + pane.high) / 2,
            z + pane.way[1] * slideM - pane.way[0] * behind,
            frame,
            ...pane.way,
            pane.half + over,
            tall / cos + over,
            riseM / (pane.half * 2),
            ...[sin, cos, exactM],
          ],
          i * 12,
        );
      }
      block.updateFloatArray("markPanes", paneBuf);
    },
    step: () => step,
  });

  RegisterMaterialPlugin(PLUGIN, (material) => {
    const of = systems.get(material.getScene());
    return of && material.getClassName() === "PBRMaterial"
      ? new SurfaceMarksPlugin(material, of)
      : null;
  });
  // If enabled lazily after materials already exist (e.g. developer toggle live), attach to existing PBRMaterials.
  for (const material of scene.materials) {
    if (
      material.getClassName() === "PBRMaterial" &&
      !material.pluginManager?.getPlugin(PLUGIN)
    ) {
      new SurfaceMarksPlugin(material, pictures);
      material.markAsDirty(Material.AllDirtyFlag);
    }
  }

  let placed: PlacedMark[] = [];
  // A broken pane is no glass any more, also before the pictures of the marks are there.
  const carry = (immediate = false) =>
    pieces.show(
      atlasReady ? placed : [],
      holes.map(({ pane, frame }) => ({ pane, node: shown[frame]!.node })),
      immediate,
    );

  const places = new WeakMap<TransformNode, Float32Array>();

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    systems.delete(scene);
    readiness.delete(scene);
    resetAtlasCache();
    pieces.dispose();
    panes.dispose();
    dummyAtlas?.dispose();
    data.dispose();
  };
  scene.onDisposeObservable.addOnce(dispose);

  return {
    /** Fetches the atlas pack (called automatically on the first mark, or explicitly by tests). */
    load: (_root?: TransformNode) => ensureAtlas(),
    /** Live quality change (Low/phone = plain shader + 260 shards + 128 atlas; Medium = plain + 256; High = deep + 900 + 256). */
    setQuality(next: SurfaceMarksQuality) {
      if (disposed) return;
      const deepChanged = pictures.deep !== next.deep;
      pictures.deep = next.deep;
      if (deepChanged) pieces.onQualityChanged();
      panes.setMost(next.most);
      if (size !== next.size) {
        const hadPack = !!(pack || packPromise || customLayers || loadPromise);
        size = next.size;
        if (hadPack) {
          resetAtlasCache();
          if (placed.length) void ensureAtlas();
        }
      }
      step++;
    },
    /** All marks that this player knows, and the node that each ship or station hangs from. Call it only when
     * one of them changed. */
    show(
      marks: readonly SurfaceMark[],
      nodeOf: (id: string) => TransformNode | undefined,
      glass: readonly PaneNow[] = [],
      paneNodeOf: (id: string) => TransformNode | undefined = nodeOf,
    ) {
      if (disposed) return;
      const byAge =
        marks.length > 1
          ? [...marks]
              .sort((a, b) => a.atMs - b.atMs || (a.id < b.id ? -1 : 1))
              .slice(-MARKS_DRAWN)
          : marks.slice(-MARKS_DRAWN);
      shown = [];
      from = Infinity;
      busyUntil = 0;
      placed = [];
      nodeFor = nodeOf;
      const list: GridMark[] = [],
        activeLayers = new Set<number>();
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
          id: mark.id,
          frame,
          face,
          coldAt,
          endsAt,
          at,
          normal,
          reachM: mark.reachM,
        });
        activeLayers.add(face.set * VARIANTS + face.variant);
        placed.push({
          id: mark.id,
          node: shown[frame]!.node,
          at,
          normal,
          radiusM: face.radiusM,
          reachM: mark.reachM ?? REACH_M,
          variant: face.variant,
        });
      }
      gridStore.sync(list);
      panes.show(glass, paneNodeOf);
      findHoles();
      gridStore.flush(scene, data);
      if (placed.length) {
        pieces.warmFallback();
        void ensureAtlas(activeLayers);
      }
      carry(atlasReady);
      step++;
    },
    /** Each frame, after ships have moved: costs nothing while they lie still and nothing cools or fades.
     * True when the picture changes. */
    update(ms = Date.now(), rehearseOn = true) {
      if (disposed) return false;
      // Quietly open the layer pack and pre-decode NOISE_LAYER in CPU RAM after entry (0 MB GPU atlas until 1st mark).
      if (rehearseOn && !pack && !packPromise && !customLayers && !load) {
        const budget = shaderBudget(scene);
        if (!budget.covered && !budget.due("background")) void preparePack();
      }
      const uploaded = flushUploads();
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
        if (node.isDisposed()) continue;
        const m = node.computeWorldMatrix().m,
          last = places.get(node);
        if (last && last.every((v, i) => v === m[i])) continue;
        places.set(node, Float32Array.from(m));
        step++;
      }
      if (holesTold !== panes.holesRev) {
        findHoles();
        carry();
      }
      const changed = pieces.step(rehearseOn) || uploaded || step !== told;
      told = step;
      return changed;
    },
    panes,
    pieces,
    dispose,
    get atlasLoaded() {
      return atlasReady;
    },
    get atlasSize() {
      return size;
    },
    get deep() {
      return pictures.deep;
    },
    get count() {
      return atlasReady ? shown.length : 0;
    },
    get left() {
      return gridStore.left;
    },
  };
}
