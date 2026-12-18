import {
  SPACE_DISCOVERY_RADIUS_METERS,
  spatialCell,
  validateSpacePoint,
  type SpacePoint,
} from "./spatial-cells";

export const EXPLORATION_CELL_M = 100;
export const EXPLORATION_CHUNK_CELLS = 64;
export const EXPLORATION_CHUNK_M = EXPLORATION_CELL_M * EXPLORATION_CHUNK_CELLS;
export const EXPLORATION_OVERVIEW_CELL_M = 8 * EXPLORATION_CHUNK_M;
export const EXPLORATION_PAGE_CHUNKS = 4;
const N = EXPLORATION_CHUNK_CELLS;
const BYTES = (N * N) / 8;
export type ExplorationChunk = {
  encoding: string;
  payload: Uint8Array;
  exploredCount: number;
};
export type ExplorationPatch = {
  chunkX: number;
  chunkY: number;
  indices: number[];
};

export function explorationCell(
  x: number,
  y: number,
  cellM = EXPLORATION_CELL_M,
) {
  const cell = spatialCell({ x, y }, cellM);
  return { x: cell.cellX, y: cell.cellY };
}
export function explorationChunkKey(chunkX: number, chunkY: number) {
  return chunkX + "," + chunkY;
}
function locate(x: number, y: number) {
  const chunkX = Math.floor(x / N),
    chunkY = Math.floor(y / N);
  return { chunkX, chunkY, index: (y - chunkY * N) * N + x - chunkX * N };
}
export function exploredAt(
  index: ReadonlyMap<string, Uint8Array>,
  x: number,
  y: number,
  cellM = EXPLORATION_CELL_M,
) {
  const cell = explorationCell(x, y, cellM);
  const loc = locate(cell.x, cell.y);
  const chunk = index.get(explorationChunkKey(loc.chunkX, loc.chunkY));
  return !!(chunk && chunk[loc.index >> 3] & (1 << (loc.index & 7)));
}
function countBits(bits: Uint8Array) {
  let count = 0;
  for (const byte of bits) {
    let b = byte;
    while (b) {
      b &= b - 1;
      count++;
    }
  }
  return count;
}
/** Same row-major bit and unsigned delta format as Bevy, stored as native binary. */
export function decodeExplorationChunk({
  encoding,
  payload,
  exploredCount,
}: ExplorationChunk): Uint8Array {
  if (payload.length > BYTES) throw Error("Oversized exploration chunk");
  if (
    encoding === "bitset" &&
    payload.length === BYTES &&
    countBits(payload) === exploredCount
  )
    return payload.slice();
  if (encoding !== "sparse") throw Error("Invalid exploration encoding");
  const bits = new Uint8Array(BYTES);
  let index = 0,
    count = 0;
  for (let i = 0; i < payload.length; i++) {
    let delta = payload[i];
    if (delta >= 128) {
      if (++i >= payload.length || payload[i] === 0 || payload[i] > 31)
        throw Error("Invalid exploration delta");
      delta = (delta & 127) + (payload[i] << 7);
    }
    index += delta;
    if (index >= N * N || (!delta && count > 0))
      throw Error("Invalid exploration index");
    bits[index >> 3] |= 1 << (index & 7);
    count++;
  }
  if (count !== exploredCount) throw Error("Invalid exploration count");
  return bits;
}

export function addExploredCells(
  previous: ExplorationChunk | undefined,
  indices: readonly number[],
): ExplorationChunk | undefined {
  const bits = previous
    ? decodeExplorationChunk(previous)
    : new Uint8Array(BYTES);
  let count = previous?.exploredCount ?? 0;
  for (const i of indices) {
    if (!Number.isInteger(i) || i < 0 || i >= N * N)
      throw Error("Invalid exploration index");
    const mask = 1 << (i & 7);
    if (!(bits[i >> 3] & mask)) {
      bits[i >> 3] |= mask;
      count++;
    }
  }
  if (count === (previous?.exploredCount ?? 0)) return;
  if (count < BYTES) {
    const bytes: number[] = [];
    let last = 0;
    for (let b = 0; b < bits.length; b++) {
      if (!bits[b]) continue;
      for (let j = 0; j < 8; j++)
        if (bits[b] & (1 << j)) {
          const index = b * 8 + j,
            delta = index - last;
          if (delta < 128) bytes.push(delta);
          else bytes.push((delta & 127) | 128, delta >> 7);
          last = index;
        }
    }
    if (bytes.length < BYTES)
      return {
        encoding: "sparse",
        payload: Uint8Array.from(bytes),
        exploredCount: count,
      };
  }
  return { encoding: "bitset", payload: bits, exploredCount: count };
}

function mark(patches: Map<string, ExplorationPatch>, x: number, y: number) {
  const { chunkX, chunkY, index } = locate(x, y),
    key = explorationChunkKey(chunkX, chunkY);
  let patch = patches.get(key);
  if (!patch) {
    patch = { chunkX, chunkY, indices: [] };
    patches.set(key, patch);
  }
  patch.indices.push(index);
}
/** Sweep the accepted 50 ms step in sub-radius samples. Teleports only reveal their destination. */
export function explorationPatches(end: SpacePoint, start?: SpacePoint) {
  validateSpacePoint(end);
  if (start) validateSpacePoint(start);
  const patches = new Map<string, ExplorationPatch>();
  const r = SPACE_DISCOVERY_RADIUS_METERS,
    s = EXPLORATION_CELL_M;
  const d = start ? Math.hypot(end.x - start.x, end.y - start.y) : 0;
  const steps = d <= EXPLORATION_CHUNK_M ? Math.ceil(d / (r / 2)) : 0;
  for (let i = 0; i <= steps; i++) {
    const t = steps ? i / steps : 0;
    const x = end.x + ((start?.x ?? end.x) - end.x) * t,
      y = end.y + ((start?.y ?? end.y) - end.y) * t;
    for (
      let cy = Math.floor((y - r) / s);
      cy <= Math.floor((y + r) / s);
      cy++
    ) {
      const dy = Math.max(cy * s - y, y - (cy + 1) * s, 0);
      for (
        let cx = Math.floor((x - r) / s);
        cx <= Math.floor((x + r) / s);
        cx++
      ) {
        const dx = Math.max(cx * s - x, x - (cx + 1) * s, 0);
        if (dx * dx + dy * dy <= r * r) mark(patches, cx, cy);
      }
    }
  }
  return [...patches.values()];
}
export function overviewPatches(added: readonly ExplorationPatch[]) {
  const patches = new Map<string, ExplorationPatch>();
  for (const p of added)
    mark(patches, Math.floor(p.chunkX / 8), Math.floor(p.chunkY / 8));
  return [...patches.values()];
}
