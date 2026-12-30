/**
 * (#3024) All marks of a picture as one small list of numbers for the shader: a grid of half metres says which marks
 * lie near a place. Worked out incrementally when a mark comes or goes, sending only changed texels.
 */
import type { Engine } from "@babylonjs/core/Engines/engine";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { ToHalfFloat } from "@babylonjs/core/Misc/textureTools";
import type { Scene } from "@babylonjs/core/scene";
import { SURFACE_MATERIALS } from "@sidereal/content/surface-materials";
import {
  MARKED,
  MARK_LAYERS,
  markSet,
  VARIANTS,
  type MarkedMaterial,
  type MarkFace,
} from "./looks";

/** Ships and stations with marks at the same time. */
export const FRAMES = 4;
export const CELL_M = 0.5;
export const HEAD_BITS = 13,
  HEADS = 1 << HEAD_BITS;
/** The most marks that are looked at for one place: three shotgun hits on one spot. */
export const LISTED = 24;
export const WIDE = 256,
  TALL = 160;
/** A surface that lies so far before or behind a mark still carries it: panels stand off the line of their wall. */
export const REACH_M = 0.2;
export const LOOKS_AT = HEADS,
  OWN_AT = HEADS + 160,
  /** Logical layer -> GPU atlas slot index (-1 when not uploaded). */
  SLOT_AT = HEADS + WIDE,
  POOL_AT = HEADS + 2 * WIDE;
const POOL = (WIDE * TALL - POOL_AT) / 4;
/** GPU atlas array depth: 72 layers at 256x256 RGBA8 mipmapped = 24.0 MB VRAM (<= 25 MB). */
export const ATLAS_SLOTS = 72;
/** The most marks that are drawn; the newest win. */
export const MARKS_DRAWN = 400;

/** One mark in the metres of its ship or station: x, up, and -y of the deck. */
export interface GridMark {
  id?: string;
  /** 0 to `FRAMES` - 1. */
  frame: number;
  at: readonly [number, number, number];
  normal: readonly [number, number, number];
  face: MarkFace;
  /** Seconds on the clock of the shader. */
  coldAt: number;
  endsAt: number;
  reachM?: number;
}
export interface MarkGrid {
  texels: Uint16Array;
  /** Around all marks of each frame: low x, y, z and high x, y, z. */
  boxes: (readonly number[] | undefined)[];
  /** Marks that found no place, for a test. */
  left: number;
}
/** Frames share one grid, each a few hundred cells higher than the one before. */
export const frameLift = (frame: number) => frame * 400;

const slots = (x: number, y: number, z: number) => {
  const h =
    Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  return [h & (HEADS - 1), (h >> HEAD_BITS) & (HEADS - 1)] as const;
};

export function lookRows() {
  return MARKED.flatMap((id) => {
    const { under, inside, halo, depth, turn } = markSet(id);
    return [
      ...[...(under.colour ?? [-1, -1, -1]), under.metal],
      ...[...inside.colour, inside.from],
      ...[...halo.colour, halo.strength],
      ...[halo.reach, under.rough, depth, turn === "any" ? 0 : 1],
    ];
  });
}

const alignPool = (at: number) => {
  // Half floats know only every second whole number above 2048, and every fourth above 4096.
  const whole = at > 4096 ? 4 : at > 2048 ? 2 : 1;
  return Math.ceil(at / whole) * whole;
};

function cellSpan(mark: GridMark) {
  const { at, normal, reachM = REACH_M } = mark,
    r = mark.face.radiusM,
    lo = [0, 0, 0],
    hi = [0, 0, 0],
    from = [0, 0, 0],
    to = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const half =
      r * Math.sqrt(Math.max(0, 1 - normal[k]! ** 2)) +
      Math.abs(normal[k]!) * reachM +
      0.03;
    lo[k] = at[k]! - half;
    hi[k] = at[k]! + half;
    from[k] = Math.floor(lo[k]! / CELL_M);
    to[k] = Math.floor(hi[k]! / CELL_M);
  }
  return { lo, hi, from, to };
}

function cellKeysOf(
  frame: number,
  from: readonly number[],
  to: readonly number[],
) {
  const lift = frameLift(frame),
    out: { name: string; key: [number, number, number] }[] = [];
  for (let x = from[0]!; x <= to[0]!; x++)
    for (let y = from[1]!; y <= to[1]!; y++)
      for (let z = from[2]!; z <= to[2]!; z++) {
        const key: [number, number, number] = [x, y + lift, z];
        out.push({ name: `${x},${y + lift},${z}`, key });
      }
  return out;
}

function fingerprint(m: GridMark) {
  const { face, at, normal } = m;
  return `${m.frame}|${at[0].toFixed(4)},${at[1].toFixed(4)},${at[2].toFixed(4)}|${normal[0].toFixed(3)},${normal[1].toFixed(3)},${normal[2].toFixed(3)}|${face.set}:${face.variant}:${face.radiusM.toFixed(4)}:${face.depthM.toFixed(4)}:${face.roll.toFixed(3)}:${face.soot.toFixed(3)}|${m.coldAt.toFixed(2)}:${m.endsAt.toFixed(2)}:${(m.reachM ?? REACH_M).toFixed(3)}`;
}

interface StoredMark {
  id: string;
  mark: GridMark;
  fp: string;
  lo: number[];
  hi: number[];
  cells: { name: string; key: [number, number, number] }[];
}
interface CellBucket {
  name: string;
  key: [number, number, number];
  marks: StoredMark[];
  /** Hash slot index in 0..HEADS-1, or -1 if unplaced. */
  slot: number;
  first: number;
  cap: number;
}

/**
 * Stateful incremental grid backing `mark-data`. Adding, updating, or removing a mark only writes the
 * 1..4 affected cells and uploads only dirty row spans to the GPU.
 */
export function createMarkGridStore(identitySlots = false) {
  const texels = new Uint16Array(WIDE * TALL * 4),
    dirty = Array.from({ length: TALL }, () => [WIDE, 0] as [number, number]),
    stored = new Map<string, StoredMark>(),
    cells = new Map<string, CellBucket>(),
    heads: (CellBucket | undefined)[] = new Array(HEADS),
    slotMap = new Int16Array(MARK_LAYERS).fill(-1);
  let poolNext = 0,
    boxes: (readonly number[] | undefined)[] = [],
    left = 0,
    uploadedOnce = false,
    hasDirty = true;

  const markDirty = (texel: number, count: number) => {
    let at = texel,
      rem = count;
    while (rem > 0) {
      const row = (at / WIDE) | 0,
        col = at - row * WIDE,
        take = Math.min(rem, WIDE - col),
        span = dirty[row]!;
      if (col < span[0]) span[0] = col;
      if (col + take > span[1]) span[1] = col + take;
      at += take;
      rem -= take;
    }
    hasDirty = true;
  };
  const put = (texel: number, values: readonly number[]) => {
    const base = texel * 4;
    for (let i = 0; i < values.length; i++)
      texels[base + i] = ToHalfFloat(values[i]!);
    markDirty(texel, Math.ceil(values.length / 4));
  };

  // Static material look table and surface-material mapping: written once.
  put(LOOKS_AT, lookRows());
  SURFACE_MATERIALS.forEach(({ id }, row) =>
    put(OWN_AT + row, [MARKED.indexOf(id as MarkedMaterial)]),
  );
  for (let i = 0; i < MARK_LAYERS; i++) {
    const s = identitySlots ? i : -1;
    slotMap[i] = s;
    put(SLOT_AT + i, [s, 0, 0, 0]);
  }
  const negOne = ToHalfFloat(-1);
  for (let i = 0; i < HEADS; i++) texels[i * 4 + 3] = negOne;
  markDirty(0, HEADS);

  const writeEntry = (cell: CellBucket, index: number) => {
    const { mark } = cell.marks[index]!,
      { at, normal, face, coldAt, endsAt, reachM, frame } = mark,
      last = index === cell.marks.length - 1,
      mx = (cell.key[0] + 0.5) * CELL_M,
      my = (cell.key[1] - frameLift(frame) + 0.5) * CELL_M,
      mz = (cell.key[2] + 0.5) * CELL_M;
    put(POOL_AT + (cell.first + index) * 4, [
      at[0] - mx,
      at[1] - my,
      at[2] - mz,
      last ? -face.radiusM : face.radiusM,
      normal[0],
      normal[1],
      normal[2],
      face.roll,
      face.set * VARIANTS + face.variant,
      face.depthM,
      reachM ?? REACH_M,
      face.soot,
      coldAt,
      face.coolS ? 1 / face.coolS : 0,
      endsAt,
      0,
    ]);
  };

  const writeHead = (slot: number, cell: CellBucket | undefined) => {
    if (cell) put(slot, [cell.key[0], cell.key[1], cell.key[2], cell.first]);
    else put(slot, [0, 0, 0, -1]);
  };

  const placeHead = (cell: CellBucket): boolean => {
    let moving: CellBucket | undefined = cell,
      slot = slots(...cell.key)[0];
    for (let tries = 0; moving && tries < 64; tries++) {
      const there: CellBucket | undefined = heads[slot];
      heads[slot] = moving;
      moving.slot = slot;
      writeHead(slot, moving);
      moving = there;
      if (moving) {
        const [a, b] = slots(...moving.key);
        slot = slot === a ? b : a;
      }
    }
    if (moving) {
      moving.slot = -1;
      return false;
    }
    return true;
  };

  const removeHead = (cell: CellBucket) => {
    if (cell.slot >= 0 && heads[cell.slot] === cell) {
      heads[cell.slot] = undefined;
      writeHead(cell.slot, undefined);
    }
    cell.slot = -1;
  };

  const allocPool = (cap: number) => {
    const start = alignPool(poolNext);
    if (start + cap > POOL) return -1;
    poolNext = start + cap;
    return start;
  };

  const removeFromCells = (entry: StoredMark) => {
    for (const { name } of entry.cells) {
      const cell = cells.get(name);
      if (!cell) continue;
      const idx = cell.marks.indexOf(entry);
      if (idx < 0) continue;
      cell.marks.splice(idx, 1);
      if (cell.marks.length === 0) {
        removeHead(cell);
        cells.delete(name);
      } else {
        for (let i = idx; i < cell.marks.length; i++) writeEntry(cell, i);
        // If we removed the last entry, the new last entry needs its negative radius sign.
        if (idx === cell.marks.length) writeEntry(cell, cell.marks.length - 1);
      }
    }
  };

  const rebuildBoxes = () => {
    const next: (number[] | undefined)[] = [];
    for (const { mark, lo, hi } of stored.values()) {
      const box = (next[mark.frame] ??= [
        Infinity,
        Infinity,
        Infinity,
        -Infinity,
        -Infinity,
        -Infinity,
      ]);
      for (let k = 0; k < 3; k++) {
        if (lo[k]! < box[k]!) box[k] = lo[k]!;
        if (hi[k]! > box[k + 3]!) box[k + 3] = hi[k]!;
      }
    }
    boxes = next;
  };

  const compact = () => {
    // Clear existing active heads cleanly.
    for (const cell of cells.values()) removeHead(cell);
    poolNext = 0;
    left = 0;
    for (const cell of cells.values()) {
      if (!cell.marks.length) continue;
      const cap = Math.min(LISTED, Math.max(4, cell.marks.length)),
        first = allocPool(cap);
      if (first < 0) {
        left += cell.marks.length;
        continue;
      }
      cell.first = first;
      cell.cap = cap;
      for (let i = 0; i < cell.marks.length; i++) writeEntry(cell, i);
      if (!placeHead(cell)) left++;
    }
    rebuildBoxes();
  };

  const insertIntoCells = (entry: StoredMark): boolean => {
    for (const { name, key } of entry.cells) {
      let cell = cells.get(name);
      if (!cell) {
        const first = allocPool(4);
        if (first < 0) return false;
        cell = { name, key, marks: [entry], slot: -1, first, cap: 4 };
        cells.set(name, cell);
        writeEntry(cell, 0);
        if (!placeHead(cell)) left++;
        continue;
      }
      // If cell is at capacity LISTED, evict the oldest mark in that cell as a whole.
      while (cell.marks.length >= LISTED) {
        const oldest = cell.marks[0]!;
        stored.delete(oldest.id);
        removeFromCells(oldest);
        left++;
        cell = cells.get(name);
        if (!cell) break;
      }
      if (!cell) {
        const first = allocPool(4);
        if (first < 0) return false;
        cell = { name, key, marks: [entry], slot: -1, first, cap: 4 };
        cells.set(name, cell);
        writeEntry(cell, 0);
        if (!placeHead(cell)) left++;
        continue;
      }
      if (cell.marks.length < cell.cap) {
        const prevLast = cell.marks.length - 1;
        cell.marks.push(entry);
        if (prevLast >= 0) writeEntry(cell, prevLast);
        writeEntry(cell, cell.marks.length - 1);
      } else {
        const nextCap = Math.min(LISTED, cell.cap * 2),
          first = allocPool(nextCap);
        if (first < 0) return false;
        cell.first = first;
        cell.cap = nextCap;
        cell.marks.push(entry);
        for (let i = 0; i < cell.marks.length; i++) writeEntry(cell, i);
        if (cell.slot >= 0) writeHead(cell.slot, cell);
        else if (!placeHead(cell)) left++;
      }
    }
    return true;
  };

  return {
    texels,
    setSlot(logicalLayer: number, atlasSlot: number) {
      if (logicalLayer < 0 || logicalLayer >= MARK_LAYERS) return;
      if (slotMap[logicalLayer] === atlasSlot) return;
      slotMap[logicalLayer] = atlasSlot;
      put(SLOT_AT + logicalLayer, [atlasSlot, 0, 0, 0]);
    },
    sync(rawMarks: readonly GridMark[]): boolean {
      const list = rawMarks.slice(-MARKS_DRAWN);
      if (list.length === 0) {
        if (stored.size === 0) return false;
        for (const cell of cells.values()) removeHead(cell);
        cells.clear();
        stored.clear();
        poolNext = 0;
        boxes = [];
        left = 0;
        return true;
      }
      const wanted = new Map<string, GridMark>();
      for (let i = 0; i < list.length; i++) {
        const m = list[i]!;
        wanted.set(m.id ?? `#${i}`, m);
      }
      let anyChange = false,
        needCompact = false;
      // 1. Remove marks no longer present.
      for (const [id, entry] of stored) {
        if (wanted.has(id)) continue;
        removeFromCells(entry);
        stored.delete(id);
        anyChange = true;
      }
      // 2. Add new marks or update changed marks.
      for (const [id, mark] of wanted) {
        const fp = fingerprint(mark),
          prev = stored.get(id);
        if (prev && prev.fp === fp) continue;
        anyChange = true;
        const { lo, hi, from, to } = cellSpan(mark),
          nextCells = cellKeysOf(mark.frame, from, to);
        if (
          prev &&
          prev.cells.length === nextCells.length &&
          prev.cells.every((c, i) => c.name === nextCells[i]!.name)
        ) {
          // Same cell footprint: update texels in-place!
          prev.mark = mark;
          prev.fp = fp;
          prev.lo = lo;
          prev.hi = hi;
          for (const { name } of prev.cells) {
            const cell = cells.get(name);
            if (!cell) continue;
            const idx = cell.marks.indexOf(prev);
            if (idx >= 0) writeEntry(cell, idx);
          }
          continue;
        }
        if (prev) {
          removeFromCells(prev);
          stored.delete(id);
        }
        const entry: StoredMark = { id, mark, fp, lo, hi, cells: nextCells };
        stored.set(id, entry);
        if (!needCompact && !insertIntoCells(entry)) {
          // Pool full: finish registering remaining entries then compact once.
          needCompact = true;
          for (const { name, key } of nextCells) {
            let cell = cells.get(name);
            if (!cell) {
              cell = { name, key, marks: [], slot: -1, first: 0, cap: 0 };
              cells.set(name, cell);
            }
            if (!cell.marks.includes(entry)) cell.marks.push(entry);
          }
        }
      }
      if (!anyChange) return false;
      if (needCompact) compact();
      else rebuildBoxes();
      return true;
    },
    flush(scene: Scene, rawTexture: RawTexture): number {
      if (!hasDirty) return 0;
      const internal = rawTexture.getInternalTexture();
      if (!internal) return 0;
      hasDirty = false;
      if (!uploadedOnce) {
        uploadedOnce = true;
        for (let r = 0; r < TALL; r++) {
          dirty[r]![0] = WIDE;
          dirty[r]![1] = 0;
        }
        rawTexture.update(texels);
        return texels.byteLength;
      }
      const engine = scene.getEngine() as Engine;
      let bytes = 0;
      for (let row = 0; row < TALL; row++) {
        const span = dirty[row]!,
          from = span[0],
          to = span[1];
        if (to <= from) continue;
        span[0] = WIDE;
        span[1] = 0;
        const start = row * WIDE * 4,
          sub = texels.subarray(start + from * 4, start + to * 4);
        engine.updateTextureData(internal, sub, from, row, to - from, 1);
        bytes += sub.byteLength;
      }
      return bytes;
    },
    get boxes() {
      return boxes;
    },
    get left() {
      return left;
    },
  };
}

/** `marks`: the newest last. Pure snapshot builder (uses identity slot mapping). */
export function markGrid(marks: readonly GridMark[]): MarkGrid {
  const out = new Uint16Array(WIDE * TALL * 4),
    put = (texel: number, values: readonly number[]) => {
      for (let i = 0; i < values.length; i++)
        out[texel * 4 + i] = ToHalfFloat(values[i]!);
    },
    cells = new Map<
      string,
      { key: [number, number, number]; marks: GridMark[] }
    >(),
    boxes: number[][] = [];
  put(LOOKS_AT, lookRows());
  // The one surface material knows for each pixel what it is made of: which set that is.
  SURFACE_MATERIALS.forEach(({ id }, row) =>
    put(OWN_AT + row, [MARKED.indexOf(id as MarkedMaterial)]),
  );
  for (let i = 0; i < MARK_LAYERS; i++) put(SLOT_AT + i, [i, 0, 0, 0]);
  for (let i = 0; i < HEADS; i++) out[i * 4 + 3] = ToHalfFloat(-1);
  let left = 0;
  const gone = new Set<GridMark>();
  for (const mark of marks.slice(-MARKS_DRAWN)) {
    const { at, normal, frame, reachM = REACH_M } = mark,
      r = mark.face.radiusM,
      box = (boxes[frame] ??= [
        Infinity,
        Infinity,
        Infinity,
        -Infinity,
        -Infinity,
        -Infinity,
      ]),
      from: number[] = [],
      to: number[] = [];
    for (let k = 0; k < 3; k++) {
      // A disc that stands across an axis is thin along it.
      const half =
        r * Math.sqrt(Math.max(0, 1 - normal[k]! ** 2)) +
        Math.abs(normal[k]!) * reachM +
        0.03;
      box[k] = Math.min(box[k]!, at[k]! - half);
      box[k + 3] = Math.max(box[k + 3]!, at[k]! + half);
      from.push(Math.floor((at[k]! - half) / CELL_M));
      to.push(Math.floor((at[k]! + half) / CELL_M));
    }
    for (let x = from[0]!; x <= to[0]!; x++)
      for (let y = from[1]!; y <= to[1]!; y++)
        for (let z = from[2]!; z <= to[2]!; z++) {
          const key: [number, number, number] = [x, y + frameLift(frame), z],
            name = key.join(),
            cell = cells.get(name);
          if (!cell) cells.set(name, { key, marks: [mark] });
          else {
            cell.marks.push(mark);
            const kept = cell.marks.filter((m) => !gone.has(m));
            // The oldest goes as a whole: it would be cut in half at the border of the cell.
            if (kept.length > LISTED) gone.add(kept[0]!);
          }
        }
  }
  // Every cell has two places it may stand in; whoever comes second pushes the first to its other one.
  const heads: (
    { key: [number, number, number]; first: number } | undefined
  )[] = [];
  let first = 0;
  for (const { key, marks: all } of cells.values()) {
    const near = all.filter((m) => !gone.has(m));
    if (!near.length) continue;
    if (first + near.length > POOL) {
      left += near.length;
      continue;
    }
    near.forEach(({ at, normal, face, coldAt, endsAt, reachM }, i) => {
      const middle = [key[0], key[1] - frameLift(near[i]!.frame), key[2]].map(
          (c) => (c + 0.5) * CELL_M,
        ),
        last = i === near.length - 1;
      put(POOL_AT + (first + i) * 4, [
        ...at.map((v, k) => v - middle[k]!),
        last ? -face.radiusM : face.radiusM,
        ...normal,
        face.roll,
        face.set * VARIANTS + face.variant,
        face.depthM,
        reachM ?? REACH_M,
        face.soot,
        coldAt,
        face.coolS ? 1 / face.coolS : 0,
        endsAt,
        0,
      ]);
    });
    let moving: (typeof heads)[number] = { key, first },
      slot = slots(...key)[0]!;
    for (let tries = 0; moving && tries < 64; tries++) {
      const there: (typeof heads)[number] = heads[slot];
      heads[slot] = moving;
      moving = there;
      if (moving) {
        const [a, b]: readonly [number, number] = slots(...moving.key);
        slot = slot === a ? b : a;
      }
    }
    if (moving) left++;
    first = alignPool(first + near.length);
  }
  heads.forEach((head, i) => head && put(i, [...head.key, head.first]));
  return { texels: out, boxes, left: left + gone.size };
}
