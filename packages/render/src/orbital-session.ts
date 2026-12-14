import type { LocalTemplate } from "./prefab-ship/ship-view";

// Bind the private pack only to this game canvas. A second client, a character
// portrait and an Atlas preview in the same JS realm keep their own sources.
const packs = new WeakMap<HTMLCanvasElement, LocalTemplate>();

export function sessionTemplate(canvas: HTMLCanvasElement | null) {
  return canvas ? packs.get(canvas) : undefined;
}

export async function installSessionTemplate(
  canvas: HTMLCanvasElement,
  files: readonly File[],
  signal: AbortSignal,
) {
  const { readOrbitalKit } = await import("./prefab-ship/orbital-kit");
  const template = await readOrbitalKit(files);
  if (signal.aborted) return;
  const installed = { ...template, gameplay: true };
  packs.set(canvas, installed);
  signal.addEventListener(
    "abort",
    () => {
      if (packs.get(canvas) === installed) packs.delete(canvas);
    },
    { once: true },
  );
}
