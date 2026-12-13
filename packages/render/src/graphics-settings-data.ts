export type GraphicsSettings = {
  brightness: number;
  contrast: number;
  gamma: number;
  saturation: number;
};
export const GRAPHICS_DEFAULTS: Readonly<GraphicsSettings> = {
  brightness: 1,
  contrast: 1,
  gamma: 1,
  saturation: 1,
};
export const GRAPHICS_RANGES: Record<
  keyof GraphicsSettings,
  readonly [number, number]
> = {
  brightness: [0.5, 1.5],
  contrast: [0.5, 1.5],
  gamma: [0.5, 2],
  saturation: [0, 2],
};
export const GRAPHICS_STORAGE_KEY = "sidereal.graphics.v1";
export function normalizeGraphics(
  input: unknown,
  base: GraphicsSettings = { ...GRAPHICS_DEFAULTS },
): GraphicsSettings {
  const out = { ...base };
  if (!input || typeof input !== "object") return out;
  for (const key of Object.keys(
    GRAPHICS_DEFAULTS,
  ) as (keyof GraphicsSettings)[]) {
    const value = (input as Partial<GraphicsSettings>)[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      const [lo, hi] = GRAPHICS_RANGES[key];
      out[key] = Math.max(lo, Math.min(hi, value));
    }
  }
  return out;
}
/** Display-space correction after existing scene tone mapping; neutral is exact identity. */
export function transferGraphics(
  rgb: readonly number[],
  settings: GraphicsSettings,
): number[] {
  const l = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  return rgb.map((v) =>
    Math.pow(
      Math.max(
        0,
        Math.min(
          1,
          ((l + (v - l) * settings.saturation) * settings.brightness - 0.5) *
            settings.contrast +
            0.5,
        ),
      ),
      1 / settings.gamma,
    ),
  );
}
