import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";

const SIZE = 128;
/** Clouds that repeat without a seam. Red and green: two different billows. Blue: thin veins. Alpha: grain. */
export function areaNoisePixels(size = SIZE) {
  const hash = (x: number, y: number, salt: number) => {
    let h = Math.imul(x + salt * 131, 374761393) + Math.imul(y, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const value = (x: number, y: number, cells: number, salt: number) => {
    const u = (x / size) * cells,
      v = (y / size) * cells,
      i = Math.floor(u),
      j = Math.floor(v),
      a = smooth(u - i),
      b = smooth(v - j),
      at = (p: number, q: number) => hash(p % cells, q % cells, salt);
    return (
      (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) +
      (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
    );
  };
  const out = new Uint8Array(size * size * 4),
    byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let billow = 0,
        other = 0,
        vein = 0,
        weight = 0.5;
      for (let o = 0; o < 4; o++) {
        const cells = 4 << o;
        billow += weight * value(x, y, cells, 3 + o);
        other += weight * value(x, y, cells, 23 + o);
        vein +=
          weight * (1 - Math.abs(2 * value(x, y, cells, 43 + o) - 1)) ** 2;
        weight *= 0.5;
      }
      const at = (y * size + x) * 4,
        wide = (v: number) => (v / 0.9375 - 0.5) * 1.7 + 0.5;
      out[at] = byte(wide(billow));
      out[at + 1] = byte(wide(other));
      out[at + 2] = byte(vein / 0.9375);
      out[at + 3] = byte(value(x, y, 64, 71));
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
