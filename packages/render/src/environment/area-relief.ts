/**
 * The upper side of thick fog, as a picture that repeats without a seam: how high it lies, which way it
 * slopes, and the thin wisps on it. Seen from far above a cloud is light and shade on such a surface.
 * `area-far.ts` lays it over itself in four sizes, each turned another way, so the repeat is never seen.
 */
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";

export const RELIEF_SIZE = 256;
/** A slope of this many heights in a turn of the picture is the steepest that is kept. */
export const RELIEF_SLOPE = 14;
/** Rows of one step: about a millisecond or two. */
const ROWS = 16;

/** Soft hills and hollows, -1 to 1, that repeat after a whole turn. */
function hills(cells: number, salt: number) {
  const gx = new Float32Array(cells * cells),
    gy = new Float32Array(cells * cells);
  for (let y = 0; y < cells; y++)
    for (let x = 0; x < cells; x++) {
      let h = Math.imul(x + salt * 131, 374761393) + Math.imul(y, 668265263);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      const turn = ((h ^ (h >>> 16)) >>> 0) * (Math.PI / 2147483648);
      gx[y * cells + x] = Math.cos(turn);
      gy[y * cells + x] = Math.sin(turn);
    }
  const soft = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (u: number, v: number) => {
    const x = (u - Math.floor(u)) * cells,
      y = (v - Math.floor(v)) * cells,
      i = Math.floor(x),
      j = Math.floor(y),
      a = x - i,
      b = y - j,
      p = i % cells,
      q = (j % cells) * cells,
      p1 = (i + 1) % cells,
      q1 = ((j + 1) % cells) * cells,
      s = soft(a),
      t = soft(b),
      n = gx[q + p]! * a + gy[q + p]! * b,
      e = gx[q + p1]! * (a - 1) + gy[q + p1]! * b,
      w = gx[q1 + p]! * a + gy[q1 + p]! * (b - 1),
      z = gx[q1 + p1]! * (a - 1) + gy[q1 + p1]! * (b - 1),
      top = n + (e - n) * s;
    return (top + (w + (z - w) * s - top) * t) * 1.4;
  };
}
/** Each `next` does a part of the work and is false at the end. Red: height. Green and blue: its slope along
 * the picture. Alpha: wisps. */
export function createReliefPixels(size = RELIEF_SIZE) {
  const out = new Uint8Array(size * size * 4),
    high = new Float32Array(size * size),
    broad = new Float32Array(size * size),
    octaves = (n: number, cells: number, salt: number) =>
      Array.from({ length: n }, (_, o) => hills(cells << o, salt + o)),
    bendX = octaves(3, 3, 5),
    bendY = octaves(3, 3, 15),
    body = octaves(6, 4, 30),
    wisp = octaves(4, 3, 60),
    sum = (of: typeof bendX, u: number, v: number) =>
      of[0]!(u, v) + of[1]!(u, v) * 0.5 + of[2]!(u, v) * 0.25,
    byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  /** The same middle and the same contrast for both. */
  const level = (of: Float32Array) => {
    let mean = 0,
      spread = 0;
    for (const v of of) mean += v / of.length;
    for (const v of of) spread += (v - mean) ** 2 / of.length;
    const k = 0.17 / Math.sqrt(spread);
    for (let i = 0; i < of.length; i++) of[i] = 0.5 + (of[i]! - mean) * k;
  };
  function paint(y: number) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size,
        at = y * size + x,
        bx = sum(bendX, u, v),
        by = sum(bendY, u, v);
      let h = 0,
        b = 0,
        k = 1;
      for (let o = 0; o < 6; o++) {
        const n = body[o]!(u + bx * 0.045, v + by * 0.045),
          // Round tops with creases between them, but for the largest.
          part = o
            ? k * (0.6 * n + 0.4 * (Math.sqrt(n * n + 0.02) * 1.6 - 0.45))
            : n;
        h += part;
        if (o < 4) b += o < 3 ? part : part * 0.5;
        k *= 0.5;
      }
      high[at] = h;
      broad[at] = b;
      let thin = 0;
      k = 1 / 1.875;
      for (let o = 0; o < 4; o++) {
        const n = wisp[o]!(u + bx * 0.1, v + by * 0.1) * 3.2;
        thin += k * Math.exp(-n * n);
        k *= 0.5;
      }
      out[at * 4 + 3] = byte((thin - 0.25) / 0.6);
    }
  }
  function shape(from: number, to: number) {
    const slope = (d: number) => 0.5 + (d * size) / 4 / RELIEF_SLOPE;
    for (let y = from; y < to; y++) {
      const up = ((y + size - 1) % size) * size,
        down = ((y + 1) % size) * size;
      for (let x = 0; x < size; x++) {
        const at = y * size + x,
          east = broad[y * size + ((x + 1) % size)]!,
          west = broad[y * size + ((x + size - 1) % size)]!;
        out[at * 4] = byte(high[at]!);
        out[at * 4 + 1] = byte(slope(east - west));
        out[at * 4 + 2] = byte(slope(broad[down + x]! - broad[up + x]!));
      }
    }
  }
  const steps: (() => void)[] = [];
  for (let y = 0; y < size; y += ROWS)
    steps.push(() => {
      for (let i = y; i < Math.min(size, y + ROWS); i++) paint(i);
    });
  steps.push(
    () => level(high),
    () => level(broad),
  );
  for (let y = 0; y < size; y += ROWS * 4)
    steps.push(() => shape(y, Math.min(size, y + ROWS * 4)));
  let step = 0;
  return {
    pixels: out,
    next() {
      steps[step++]?.();
      return step < steps.length;
    },
  };
}
/** Painted a little in each picture. `ready` does the next part and says whether it is all there. */
export function createAreaRelief(scene: Scene) {
  let work: ReturnType<typeof createReliefPixels> | undefined =
      createReliefPixels(),
    map: RawTexture | undefined;
  return {
    get map() {
      return map;
    },
    ready() {
      if (!work) return true;
      if (work.next()) return false;
      map = RawTexture.CreateRGBATexture(
        work.pixels,
        ...([RELIEF_SIZE, RELIEF_SIZE, scene, true, false] as const),
        Texture.TRILINEAR_SAMPLINGMODE,
      );
      map.name = "area-relief";
      map.wrapU = map.wrapV = Texture.WRAP_ADDRESSMODE;
      work = undefined;
      return true;
    },
    dispose: () => map?.dispose(),
  };
}
