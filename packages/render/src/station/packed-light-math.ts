/**
 * Pure byte-packing helpers for station baked light, shared by the off-thread
 * exterior worker and main-thread geometry/far-view code without importing Babylon.
 * Formulas must stay bit-for-bit identical to `packages/render/src/packed-light.ts`.
 */
const STEPS = 16,
  LOW = 10,
  MOST = 254,
  ROUND = 1e-4;

const SCALE = new Float64Array(MOST + 1);
const INV_SCALE = new Float64Array(MOST + 1);
for (let s = 0; s <= MOST; s++) {
  const scale = 2 ** (s / STEPS - LOW);
  SCALE[s] = scale;
  INV_SCALE[s] = 255 / scale;
}

/** Packs one RGB light triple into 4 bytes at `out[i..i+3]`. */
export function packLightAt(
  out: Uint8Array,
  i: number,
  r: number,
  g: number,
  b: number,
) {
  const most = Math.max(r, g, b),
    step =
      most > 0
        ? Math.max(
            0,
            Math.min(MOST, Math.ceil((Math.log2(most) + LOW) * STEPS - ROUND)),
          )
        : 0,
    part = INV_SCALE[step]!;
  out[i] = Math.max(0, Math.min(255, Math.round(r * part)));
  out[i + 1] = Math.max(0, Math.min(255, Math.round(g * part)));
  out[i + 2] = Math.max(0, Math.min(255, Math.round(b * part)));
  out[i + 3] = step;
}

/** Unpacks normalized 0..1 RGBA color values back into linear light values. */
export function unpackLight(colors: ArrayLike<number>) {
  const out = new Float32Array(colors.length);
  for (let i = 0; i < colors.length; i += 4) {
    const step = Math.round(colors[i + 3]! * 255),
      scale = step > MOST ? 1 : SCALE[step]!;
    for (let k = 0; k < 3; k++) out[i + k] = colors[i + k]! * scale;
    out[i + 3] = 1;
  }
  return out;
}
