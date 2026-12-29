/**
 * Bounded per-scene cache for worked-out station people outfits (#3074).
 *
 * Stores pure CPU typed arrays only (never Babylon Mesh/Texture/Material objects)
 * under one shared LRU byte limit (32 MiB desktop, 8 MiB Low quality / phones),
 * cleared on station exit or scene disposal.
 */
import type { Scene } from "@babylonjs/core/scene";
import type { ClothesWear } from "@sidereal/content/station-wardrobe";
import type { CrewAppearance } from "../crew/appearance";
import type { VoxelCrewUse } from "../crew/crew-use";
import { isLowPowerPeopleTier } from "./people-budget";

/** Desktop byte cap across all cached outfit buffers in one scene. */
export const DEFAULT_OUTFIT_CACHE_BYTES = 32 * 1024 * 1024;
/** Low-quality and phone byte cap across all cached outfit buffers in one scene. */
export const LOW_POWER_OUTFIT_CACHE_BYTES = 8 * 1024 * 1024;

export type IndexArray = Uint16Array | Uint32Array;

export interface WornBodySheetCache {
  readonly body: true;
  readonly name: string;
  readonly indices: IndexArray;
}

export interface WornClothSheetCache {
  readonly body: false;
  readonly name: string;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly matricesIndices: Float32Array;
  readonly matricesWeights: Float32Array;
  readonly indices: IndexArray;
}

export type WornSheetCache = WornBodySheetCache | WornClothSheetCache;

export interface SkinnedPartCache {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly matricesIndices: Float32Array;
  readonly matricesWeights: Float32Array;
  readonly indices: IndexArray;
}

export interface LivingBodyCacheEntry {
  readonly lit?: SkinnedPartCache;
  readonly glow?: SkinnedPartCache;
}

export interface StaticMeshDataCache {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly indices: IndexArray;
}

export interface StillPartCache {
  readonly kind: "lit" | "glow";
  /** Combined `[near..., far...]` buffers when `hasFar` is true, else `near` only. */
  readonly mesh: StaticMeshDataCache;
  readonly hasFar: boolean;
  readonly nearVertices: number;
  readonly nearIndices: number;
  readonly nearMin: readonly [number, number, number];
  readonly nearMax: readonly [number, number, number];
}

export interface StillBodyCacheEntry {
  readonly parts: readonly StillPartCache[];
}

export interface OutfitCacheStats {
  readonly bytes: number;
  readonly maxBytes: number;
  readonly wornEntries: number;
  readonly livingEntries: number;
  readonly stillEntries: number;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
}

type CacheKind = "worn" | "living" | "still";

interface CacheRecord {
  readonly kind: CacheKind;
  readonly bytes: number;
  readonly value: unknown;
}

export function packIndices(
  indices: ArrayLike<number>,
  vertexCount: number,
): IndexArray {
  const out =
    vertexCount > 65535
      ? new Uint32Array(indices.length)
      : new Uint16Array(indices.length);
  for (let i = 0; i < indices.length; i++) out[i] = indices[i]!;
  return out;
}

export function packFloat32(values: ArrayLike<number>): Float32Array {
  if (values instanceof Float32Array) return new Float32Array(values);
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = values[i]!;
  return out;
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const hashBuf = new Float32Array(1);
const hashU32 = new Uint32Array(hashBuf.buffer);

/** Fast deterministic 32-bit fingerprint of a float vertex channel (e.g. vertex colors). */
export function hashFloats(
  values: ArrayLike<number> | null | undefined,
): number {
  if (!values || !values.length) return 0;
  let h = FNV_OFFSET ^ values.length;
  // Quantize to float32 bits so Array<number> and Float32Array hash identically.
  for (let i = 0; i < values.length; i++) {
    hashBuf[0] = values[i]!;
    const bits = hashU32[0]!;
    h = Math.imul(h ^ (bits & 0xff), FNV_PRIME);
    h = Math.imul(h ^ ((bits >>> 8) & 0xff), FNV_PRIME);
    h = Math.imul(h ^ ((bits >>> 16) & 0xff), FNV_PRIME);
    h = Math.imul(h ^ (bits >>> 24), FNV_PRIME);
  }
  return h >>> 0;
}

function sortedObject(
  value: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
  if (!value) return undefined;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const v = value[key];
    out[key] =
      v && typeof v === "object" && !Array.isArray(v)
        ? sortedObject(v as Record<string, unknown>)
        : v;
  }
  return out;
}

export type PersonLookKeyInput = CrewAppearance & {
  wear?: ClothesWear;
  figure?: true;
};

/**
 * Single canonical appearance key shared by still and living body caches.
 * Includes every visual field of `CrewAppearance` (including `outfit`,
 * `visorOpen`, `lamps`, `dyes`, `wear`, face features) and preserves
 * `equippedComponents` key order because `dice()` hashes its JSON string.
 */
export function personLookKey(look: PersonLookKeyInput): string {
  return JSON.stringify([
    look.headArtRevision ?? "",
    look.outfit ?? "",
    look.bodyStyle ?? "",
    look.armor ?? "",
    look.helmet ?? "",
    look.backpack ?? null,
    look.backpackStyle ?? "",
    look.weapon ?? "",
    look.weaponFixture ?? null,
    !!look.visorOpen,
    look.lamps ? [...look.lamps].sort() : [],
    look.expression ?? "",
    look.bodyType ?? "",
    look.skin ?? "",
    look.hair ?? "",
    look.hairStyle ?? "",
    look.eyes ?? "",
    look.faceVariant ?? "",
    look.faceAge ?? "",
    look.faceDetail ?? "",
    look.facialHair ?? "",
    look.equippedComponents ?? {},
    sortedObject(look.dyes),
    look.suit ?? "",
    look.trim ?? "",
    look.insignia ?? "",
    look.accent ?? "",
    look.light ?? "",
    look.visor ?? "",
    !!look.civilianBase,
    !!look.figure,
    look.wear
      ? [
          look.wear.dirt,
          look.wear.patches ?? 0,
          look.wear.holes ?? 0,
          look.wear.bareArm ?? "",
          look.wear.cloth ?? [],
        ]
      : null,
  ]);
}

/**
 * Canonical key for `wearClothes` results.
 * Includes `skin` only when `wear.holes` paints skin-coloured holes; `bareArm`
 * only edits base-body indices, so different skin tones still share the entry.
 */
export function wornOutfitKey(
  look: Pick<
    CrewAppearance,
    | "outfit"
    | "bodyStyle"
    | "armor"
    | "helmet"
    | "visorOpen"
    | "bodyType"
    | "equippedComponents"
    | "dyes"
    | "skin"
    | "suit"
    | "trim"
    | "insignia"
    | "accent"
    | "light"
    | "visor"
    | "civilianBase"
  >,
  wear: ClothesWear,
  covers: readonly string[],
  sheetSignatures: readonly string[],
): string {
  return JSON.stringify([
    look.outfit ?? "",
    look.bodyStyle ?? "",
    look.armor ?? "",
    look.helmet ?? "",
    !!look.visorOpen,
    look.bodyType ?? "",
    look.equippedComponents ?? {},
    sortedObject(look.dyes),
    look.suit ?? "",
    look.trim ?? "",
    look.insignia ?? "",
    look.accent ?? "",
    look.light ?? "",
    look.visor ?? "",
    !!look.civilianBase,
    wear.dirt,
    wear.patches ?? 0,
    wear.holes ?? 0,
    wear.bareArm ?? "",
    wear.cloth ?? [],
    wear.holes ? (look.skin ?? "") : "",
    wear.bareArm ? [...covers].sort() : [],
    sheetSignatures,
  ]);
}

/** Canonical key for a merged living-body skinned mesh pair (`lit` + `glow`). */
export function livingBodyKey(
  look: PersonLookKeyInput,
  meshSignatures: readonly string[],
): string {
  return JSON.stringify([personLookKey(look), meshSignatures]);
}

/** Canonical key for a baked still body (`pose`), including seat and sleep state. */
export function stillBodyKey(
  look: PersonLookKeyInput,
  seat?: VoxelCrewUse,
  asleep = false,
): string {
  return JSON.stringify([
    personLookKey(look),
    seat ? sortedObject(seat as unknown as Record<string, unknown>) : null,
    !!asleep,
  ]);
}

function wornBytes(sheets: readonly WornSheetCache[]): number {
  let bytes = 0;
  for (const sheet of sheets) {
    if (sheet.body) {
      bytes += sheet.indices.byteLength;
    } else {
      bytes +=
        sheet.positions.byteLength +
        sheet.normals.byteLength +
        sheet.colors.byteLength +
        sheet.matricesIndices.byteLength +
        sheet.matricesWeights.byteLength +
        sheet.indices.byteLength;
    }
  }
  return bytes;
}

function skinnedBytes(part: SkinnedPartCache | undefined): number {
  if (!part) return 0;
  return (
    part.positions.byteLength +
    part.normals.byteLength +
    part.colors.byteLength +
    part.matricesIndices.byteLength +
    part.matricesWeights.byteLength +
    part.indices.byteLength
  );
}

function staticBytes(data: StaticMeshDataCache | undefined): number {
  if (!data) return 0;
  return (
    data.positions.byteLength +
    data.normals.byteLength +
    data.colors.byteLength +
    data.indices.byteLength
  );
}

function stillBytes(entry: StillBodyCacheEntry): number {
  let bytes = 0;
  for (const part of entry.parts) {
    bytes += staticBytes(part.mesh);
  }
  return bytes;
}

export function createOutfitCache(maxBytes = DEFAULT_OUTFIT_CACHE_BYTES) {
  const entries = new Map<string, CacheRecord>();
  let totalBytes = 0;
  let wornEntries = 0;
  let livingEntries = 0;
  let stillEntries = 0;
  let hits = 0;
  let misses = 0;
  let evictions = 0;

  function adjustCount(kind: CacheKind, delta: number) {
    if (kind === "worn") wornEntries += delta;
    else if (kind === "living") livingEntries += delta;
    else stillEntries += delta;
  }

  function removeKey(fullKey: string) {
    const existing = entries.get(fullKey);
    if (!existing) return;
    entries.delete(fullKey);
    totalBytes -= existing.bytes;
    adjustCount(existing.kind, -1);
  }

  function get<T>(kind: CacheKind, key: string): T | undefined {
    const fullKey = `${kind}:${key}`;
    const record = entries.get(fullKey);
    if (!record) {
      misses++;
      return undefined;
    }
    // Refresh MRU order.
    entries.delete(fullKey);
    entries.set(fullKey, record);
    hits++;
    return record.value as T;
  }

  function set(kind: CacheKind, key: string, value: unknown, bytes: number) {
    if (bytes <= 0 || bytes > maxBytes) return;
    const fullKey = `${kind}:${key}`;
    removeKey(fullKey);
    while (totalBytes + bytes > maxBytes && entries.size > 0) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      removeKey(oldestKey);
      evictions++;
    }
    if (totalBytes + bytes > maxBytes) return;
    entries.set(fullKey, { kind, bytes, value });
    totalBytes += bytes;
    adjustCount(kind, 1);
  }

  return {
    getWorn: (key: string) => get<readonly WornSheetCache[]>("worn", key),
    setWorn: (key: string, sheets: readonly WornSheetCache[]) =>
      set("worn", key, sheets, wornBytes(sheets)),
    getLiving: (key: string) => get<LivingBodyCacheEntry>("living", key),
    setLiving: (key: string, entry: LivingBodyCacheEntry) =>
      set(
        "living",
        key,
        entry,
        skinnedBytes(entry.lit) + skinnedBytes(entry.glow),
      ),
    getStill: (key: string) => get<StillBodyCacheEntry>("still", key),
    setStill: (key: string, entry: StillBodyCacheEntry) =>
      set("still", key, entry, stillBytes(entry)),
    clear() {
      entries.clear();
      totalBytes = 0;
      wornEntries = 0;
      livingEntries = 0;
      stillEntries = 0;
    },
    stats: (): OutfitCacheStats => ({
      bytes: totalBytes,
      maxBytes,
      wornEntries,
      livingEntries,
      stillEntries,
      hits,
      misses,
      evictions,
    }),
  };
}

export type StationOutfitCache = ReturnType<typeof createOutfitCache>;

const sceneCaches = new WeakMap<Scene, StationOutfitCache>();
const disposeHooked = new WeakSet<Scene>();

/** Returns the shared bounded outfit cache for a scene (8 MiB on low quality / phones). */
export function outfitCacheFor(
  scene: Scene | undefined,
): StationOutfitCache | undefined {
  if (!scene || scene.isDisposed) return undefined;
  let cache = sceneCaches.get(scene);
  if (!cache) {
    const cap = isLowPowerPeopleTier(scene)
      ? LOW_POWER_OUTFIT_CACHE_BYTES
      : DEFAULT_OUTFIT_CACHE_BYTES;
    cache = createOutfitCache(cap);
    sceneCaches.set(scene, cache);
    if (!disposeHooked.has(scene)) {
      disposeHooked.add(scene);
      scene.onDisposeObservable.addOnce(() => {
        disposeOutfitCacheFor(scene);
      });
    }
  }
  return cache;
}

/** Empties and removes the scene's outfit cache (called on station exit or scene disposal). */
export function disposeOutfitCacheFor(scene: Scene | undefined) {
  if (!scene) return;
  const cache = sceneCaches.get(scene);
  if (!cache) return;
  sceneCaches.delete(scene);
  cache.clear();
}
