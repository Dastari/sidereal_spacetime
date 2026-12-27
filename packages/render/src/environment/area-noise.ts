import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";

const SIZE = 128;
/**
 * The squares of hills of each size, from large to small, as two whole numbers: how far one side of the
 * picture goes along them and how far across. So each size lies turned another way and still repeats with
 * the picture. With all of them along its sides clouds were bricks from near, with upright and level edges.
 */
const TURNED = [
  [3, 1],
  [5, -3],
  [9, 7],
  [21, -8],
] as const;

/** Soft hills and hollows, about -0.7 to 0.7. */
function hills(size: number, along: number, across: number, salt: number) {
  // Squares that lie on each other when the picture repeats have the same number.
  const n = along * along + across * across,
    gx = new Float32Array(n),
    gy = new Float32Array(n);
  let step = 0;
  while ((along * step - across) % n) step++;
  for (let k = 0; k < n; k++) {
    let h = Math.imul(k + salt * 131, 374761393) + Math.imul(salt, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = Math.imul(h ^ (h >>> 16), 2246822519);
    const turn = ((h ^ (h >>> 13)) >>> 0) * (Math.PI / 2147483648);
    gx[k] = Math.cos(turn);
    gy[k] = Math.sin(turn);
  }
  const soft = (t: number) => t * t * t * (t * (t * 6 - 15) + 10),
    out = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (along * x + across * y) / size,
        v = (along * y - across * x) / size,
        i = Math.floor(u),
        j = Math.floor(v),
        a = u - i,
        b = v - j,
        k = (((i * step + j) % n) + n) % n,
        e = (k + step) % n,
        s = (k + 1) % n,
        z = (e + 1) % n,
        f = soft(a),
        top = gx[k]! * a + gy[k]! * b,
        low = gx[s]! * a + gy[s]! * (b - 1),
        t = top + (gx[e]! * (a - 1) + gy[e]! * b - top) * f;
      out[y * size + x] =
        t +
        (low + (gx[z]! * (a - 1) + gy[z]! * (b - 1) - low) * f - t) * soft(b);
    }
  return out;
}
/** Clouds that repeat without a seam. Red and green: two different billows. Blue: thin veins. Alpha: grain. */
export function areaNoisePixels(size = SIZE) {
  const layers = (salt: number, side = 1) =>
      TURNED.map(([a, b], o) => hills(size, a, b * side, salt + o)),
    billow = layers(3),
    other = layers(23, -1),
    vein = layers(43),
    grain = hills(size, 57, 28, 71),
    out = new Uint8Array(size * size * 4),
    byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let i = 0; i < size * size; i++) {
    let red = 0,
      green = 0,
      blue = 0,
      weight = 0.5;
    for (let o = 0; o < TURNED.length; o++) {
      red += weight * billow[o]![i]!;
      green += weight * other[o]![i]!;
      blue += weight * (1 - Math.min(1, Math.abs(vein[o]![i]!) * 1.95)) ** 2;
      weight *= 0.5;
    }
    out[i * 4] = byte(0.54 + red * 1.55);
    out[i * 4 + 1] = byte(0.52 + green * 1.9);
    out[i * 4 + 2] = byte(blue / 0.9375);
    out[i * 4 + 3] = byte(0.5 + grain[i]! * 0.95);
  }
  return out;
}
export function createAreaNoise(scene: Scene) {
  const map = RawTexture.CreateRGBATexture(
    areaNoisePixels(),
    ...([SIZE, SIZE, scene, true, false] as const),
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  map.name = "area-noise";
  map.wrapU = map.wrapV = Texture.WRAP_ADDRESSMODE;
  return map;
}
