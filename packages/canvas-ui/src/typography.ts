/** Use identical metrics for control layout, wrapping and drawing. */
const faces = {
  label: {
    family: "Rajdhani",
    weight: "700",
    fallback: '"Arial Narrow", "Segoe UI", sans-serif',
    source: () => new URL("./fonts/Rajdhani-Bold.ttf", import.meta.url),
  },
  body: {
    family: "Fira Sans",
    weight: "400",
    fallback: '"Segoe UI", sans-serif',
    source: () => new URL("./fonts/FiraSans-Regular.ttf", import.meta.url),
  },
  title: {
    family: "Orbitron",
    weight: "800",
    fallback: "Rajdhani, sans-serif",
    source: () => new URL("./fonts/Orbitron-Variable.ttf", import.meta.url),
  },
  number: {
    family: "Geist Mono",
    weight: "400",
    fallback: "monospace",
    source: () => new URL("./fonts/GeistMono-Regular.ttf", import.meta.url),
  },
};
export type CanvasTypeface = keyof typeof faces;

export function canvasFont(size: number, role: CanvasTypeface = "label") {
  const { family, weight, fallback } = faces[role];
  return weight + " " + size + 'px "' + family + '", ' + fallback;
}

const loading = new WeakMap<FontFaceSet, Promise<unknown>>();
/** Overlay and game may mount in succession. Don't duplicate faces or block
 * entry if a font fails to load. Repaint once all four have settled. */
export function loadCanvasFonts(fonts = document.fonts) {
  if (typeof FontFace === "undefined" || !fonts?.add)
    return fonts?.ready ?? Promise.resolve();
  let ready = loading.get(fonts);
  if (!ready) {
    ready = Promise.allSettled(
      Object.values(faces).map(async ({ family, weight, source }) => {
        const face = new FontFace(family, 'url("' + source().href + '")', {
          weight,
          display: "swap",
        });
        fonts.add(face);
        await face.load();
      }),
    );
    loading.set(fonts, ready);
  }
  return ready;
}
