/** Shared face state, tint types and helpers used by the study crew face composer. */
export type FaceState = {
  expression: string;
  viseme?: string | null;
  blinkEyes?: string | null;
  look?: -1 | 0 | 1;
};

export type FaceTints = {
  skin: readonly [number, number, number];
  eye: readonly [number, number, number];
  hair: readonly [number, number, number];
};

export const FACE_DEFAULT_TINTS: FaceTints = {
  skin: [243, 169, 141],
  eye: [70, 110, 200],
  hair: [110, 58, 31],
};

export type FaceAtlasImage = {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
};

export function hexToRgb(hex: string): [number, number, number] {
  const v = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1];
  if (!v) return [255, 255, 255];
  return [
    parseInt(v.slice(0, 2), 16),
    parseInt(v.slice(2, 4), 16),
    parseInt(v.slice(4, 6), 16),
  ];
}
