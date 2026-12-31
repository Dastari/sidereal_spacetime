/**
 * The numbers behind joined meshes: laying pieces side by side, cutting them
 * into floor tiles. No Babylon here, so a worker can do the same work as the
 * main thread (`inset-native-batches.ts`, `station/room-job.ts`).
 */
import type { PointChannel } from "./compact-geometry";

/** The numbers of a piece: as its buffers hold them, or worked out as floats. */
export interface Points {
  channels: readonly PointChannel[];
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  vertices: number;
}
export interface PointsItem {
  points: Points;
  /** What is drawn of it while it is small on the screen. */
  far?: Points;
}
export const verticesOf = ({ points, far }: PointsItem) =>
  points.vertices + (far?.vertices ?? 0);

/** Minimum locally-enabled triangles in a group before floor-tile splitting kicks in. */
const MIN_TILE_TRIANGLES = 21_000;
/** Lower threshold for very wide/long rooms (> 2 * tileSizeM) at far LOD so corridors still cull. */
const LONG_ROOM_MIN_TRIANGLES = 12_000;
/** Minimum average triangles per tile so light rooms do not fracture into sparse draws. */
const MIN_TRIS_PER_TILE = 8_000;
const LONG_ROOM_MIN_TRIS_PER_TILE = 5_000;
/** Vertices that one step copies, about. */
export const STEP_VERTICES = 4_000;

const POSITIONS = new Set(["position", "positions"]);
const sameArray = (data: PointChannel["data"], length: number) =>
  new (data.constructor as new (length: number) => PointChannel["data"])(
    length,
  );

/** Only the points that these corners use. */
function slicePoints(
  { channels, vertices }: Points,
  corners: readonly number[],
): Points {
  const place = new Uint32Array(vertices),
    used = new Uint32Array(Math.min(vertices, corners.length)),
    indices = new Uint32Array(corners.length);
  let count = 0;
  for (let i = 0; i < corners.length; i++) {
    const corner = corners[i]!;
    let mapped = place[corner]!;
    if (!mapped) {
      used[count] = corner;
      mapped = ++count;
      place[corner] = mapped;
    }
    indices[i] = mapped - 1;
  }
  const cut = channels.map((channel) => {
    const { data, stride } = channel,
      copy = sameArray(data, count * stride);
    for (let i = 0, to = 0; i < count; i++)
      for (let k = used[i]! * stride, end = k + stride; k < end; k++)
        copy[to++] = data[k]!;
    return { ...channel, data: copy };
  });
  return {
    channels: cut,
    positions: cut.find(({ kind }) => POSITIONS.has(kind))!.data,
    indices,
    vertices: count,
  };
}

/** All pieces in one, with the corners of each counted on from the last. */
export function joinedPoints(parts: readonly Points[]) {
  const vertices = parts.reduce((n, part) => n + part.vertices, 0),
    channels = parts[0]!.channels.map((channel, c) => {
      const all = sameArray(channel.data, vertices * channel.stride);
      let at = 0;
      for (const part of parts) {
        all.set(part.channels[c]!.data, at);
        at += part.vertices * channel.stride;
      }
      return { ...channel, data: all };
    }),
    count = parts.reduce((n, { indices }) => n + indices.length, 0),
    indices =
      vertices < 65_535 ? new Uint16Array(count) : new Uint32Array(count);
  let to = 0,
    first = 0;
  for (const { indices: corners, vertices } of parts) {
    for (let i = 0; i < corners.length; i++)
      indices[to++] = corners[i]! + first;
    first += vertices;
  }
  return { channels, indices };
}

/** Pieces that make one mesh; `tag` tells the tiles of one group apart. */
export interface PointsTile<T> {
  tag: string;
  items: T[];
}
/**
 * One group of pieces cut into floor tiles of roughly `tileSizeM`, so that what
 * is off the screen can be left out; a small group stays whole.
 */
export function* tilePoints<T extends PointsItem>(
  items: T[],
  isShown: (item: T) => boolean,
  tileSizeM: number,
): Generator<void, PointsTile<T>[]> {
  const whole = [{ tag: "", items }];
  const enabledTris = items.reduce(
    (n, item) => n + (isShown(item) ? item.points.indices.length / 3 : 0),
    0,
  );
  if (!tileSizeM || enabledTris < LONG_ROOM_MIN_TRIANGLES) return whole;
  let gMinX = Infinity,
    gMaxX = -Infinity,
    gMinZ = Infinity,
    gMaxZ = -Infinity;
  for (const { points } of items) {
    const pos = points.positions;
    for (let p = 0; p < pos.length; p += 3) {
      const x = pos[p]!;
      const z = pos[p + 2]!;
      if (x < gMinX) gMinX = x;
      if (x > gMaxX) gMaxX = x;
      if (z < gMinZ) gMinZ = z;
      if (z > gMaxZ) gMaxZ = z;
    }
  }
  const spanX = gMaxX - gMinX;
  const spanZ = gMaxZ - gMinZ;
  const longRoom = Math.max(spanX, spanZ) > tileSizeM * 2;
  const minGroupTris = longRoom ? LONG_ROOM_MIN_TRIANGLES : MIN_TILE_TRIANGLES;
  const minPerTile = longRoom ? LONG_ROOM_MIN_TRIS_PER_TILE : MIN_TRIS_PER_TILE;
  if (enabledTris < minGroupTris) return whole;
  const wantTiles = (span: number) =>
    span > tileSizeM * 1.25 ? Math.max(2, Math.round(span / tileSizeM)) : 1;
  let tilesX = wantTiles(spanX);
  let tilesZ = wantTiles(spanZ);
  while (tilesX * tilesZ > 1 && enabledTris / (tilesX * tilesZ) < minPerTile) {
    if (tilesX > 1 && (tilesZ === 1 || spanX / tilesX <= spanZ / tilesZ)) {
      tilesX--;
    } else {
      tilesZ--;
    }
  }
  if (tilesX === 1 && tilesZ === 1) return whole;
  yield;
  const tileMap = new Map<string, T[]>();
  const tileCount = tilesX * tilesZ,
    spanXSafe = spanX || 1,
    spanZSafe = spanZ || 1;
  let copied = 0;
  for (const item of items) {
    const { points, far } = item;
    const pos = points.positions;
    const idx = points.indices;
    const perTile: (number[] | undefined)[] = new Array(tileCount);
    const tileOrder: number[] = [];
    let firstTile = -1;
    for (let t = 0; t < idx.length; t += 3) {
      // A thing with a far version stays whole, where its first triangle is.
      const a = idx[t]! * 3,
        b = idx[t + 1]! * 3,
        c = idx[t + 2]! * 3;
      const cx = (pos[a]! + pos[b]! + pos[c]!) / 3;
      const cz = (pos[a + 2]! + pos[b + 2]! + pos[c + 2]!) / 3;
      const tx = Math.min(
        tilesX - 1,
        Math.max(0, Math.floor(((cx - gMinX) / spanXSafe) * tilesX)),
      );
      const tz = Math.min(
        tilesZ - 1,
        Math.max(0, Math.floor(((cz - gMinZ) / spanZSafe) * tilesZ)),
      );
      const key = tz * tilesX + tx;
      if (!t) {
        firstTile = key;
        perTile[key] = [];
        tileOrder.push(key);
        if (far) break;
      }
      // Keep the source indices until a second tile actually needs a cut.
      if (tileOrder.length === 1) {
        if (key === firstTile) continue;
        const first = perTile[firstTile]!;
        for (let i = 0; i < t; i++) first.push(idx[i]!);
      }
      let arr = perTile[key];
      if (!arr) {
        perTile[key] = arr = [];
        tileOrder.push(key);
      }
      arr.push(idx[t]!, idx[t + 1]!, idx[t + 2]!);
    }
    copied += idx.length;
    if (copied > STEP_VERTICES * 3) {
      copied = 0;
      yield;
    }
    for (let ti = 0; ti < tileOrder.length; ti++) {
      const tile = tileOrder[ti]!,
        triIndices = perTile[tile]!;
      const key = `:t${tile % tilesX}_${Math.floor(tile / tilesX)}`;
      let bucket = tileMap.get(key);
      if (!bucket) tileMap.set(key, (bucket = []));
      const sliced =
        tileOrder.length === 1 ? points : slicePoints(points, triIndices);
      bucket.push({ ...item, points: sliced });
      if (tileOrder.length > 1) {
        copied += sliced.vertices;
        if (copied > STEP_VERTICES) {
          copied = 0;
          yield;
        }
      }
    }
  }
  return [...tileMap].map(([tag, items]) => ({ tag, items }));
}
