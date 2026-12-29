import { wornSkin } from "@sidereal/ui/theme";
/** Characters of the game's own text. `scripts/pack_fonts.py` puts them in the
 * file every player loads first and prints the ranges of `more`: all others,
 * which the browser fetches once such a character is drawn. */
const FIRST = "U+0-FF, U+2000-2BFF";
type Face = {
  family: string;
  weight: string;
  fallback: string;
  source: () => URL;
  more?: { ranges: string; source: () => URL };
};
/** Use identical metrics for control layout, wrapping and drawing. */
const faces = {
  label: {
    family: "Rajdhani",
    weight: "700",
    fallback: '"Arial Narrow", "Segoe UI", sans-serif',
    source: () => new URL("./fonts/Rajdhani-Bold.woff2", import.meta.url),
    more: {
      ranges:
        "U+100-17E, U+192, U+1FC-1FF, U+218-219, U+2C6-2DD, U+39C-3A3, U+901-972, U+1E80-1E85, U+1E9E, U+1EF2-1EF3, U+F6C3",
      source: () =>
        new URL("./fonts/Rajdhani-Bold-more.woff2", import.meta.url),
    },
  },
  body: {
    family: "Fira Sans",
    weight: "400",
    fallback: '"Segoe UI", sans-serif',
    source: () => new URL("./fonts/FiraSans-Regular.woff2", import.meta.url),
    more: {
      ranges:
        "U+100-2EE, U+300-345, U+35C-479, U+48A-52F, U+1D4A, U+1D6C-1D76, U+1D91, U+1DBF-1DC9, U+1E02-1FFE, U+2C64-2C73, U+A789-A78D, U+A7AA-A7B7, U+AB53, U+E000-E003, U+FB01-FB02, U+FEFF, U+1F310",
      source: () =>
        new URL("./fonts/FiraSans-Regular-more.woff2", import.meta.url),
    },
  },
  // Original all-caps lettering for short names and headings.
  display: {
    family: "Sidereal Display",
    weight: "400",
    fallback: 'Orbitron, Rajdhani, "Fira Sans", sans-serif',
    source: () =>
      new URL("./fonts/SiderealDisplay-Regular.woff2", import.meta.url),
  },
  title: {
    family: "Orbitron",
    weight: "800",
    fallback: "Rajdhani, sans-serif",
    source: () => new URL("./fonts/Orbitron-Variable.woff2", import.meta.url),
  },
  number: {
    family: "Geist Mono",
    weight: "400",
    fallback: "monospace",
    source: () => new URL("./fonts/GeistMono-Regular.woff2", import.meta.url),
    more: {
      ranges:
        "U+100-17E, U+18F-1B0, U+1CD-1CE, U+1E4-1E9, U+218-21B, U+237, U+259, U+2B9-2DD, U+300-338, U+39B-3A9, U+3BB-3C0, U+400-475, U+490-4EF, U+E3F, U+1E20-1E21, U+1E80-1E85, U+1E9E-1EF9, U+3003, U+301C, U+A78B-A78C, U+F8FF",
      source: () =>
        new URL("./fonts/GeistMono-Regular-more.woff2", import.meta.url),
    },
  },
} satisfies Record<string, Face>;
export type CanvasTypeface = keyof typeof faces;

export function canvasFont(size: number, role: CanvasTypeface = "label") {
  // The wordmark is independent of faction lettering.
  const skin = role === "display" ? undefined : wornSkin()?.faces?.[role];
  if (skin) {
    role = skin.face;
    size = Math.round(size * (skin.scale ?? 1) * 4) / 4;
  }
  const { family, fallback } = faces[role],
    weight = skin?.weight ?? faces[role].weight;
  return weight + " " + size + 'px "' + family + '", ' + fallback;
}

const loading = new WeakMap<FontFaceSet, Promise<unknown>>();
const settled = new WeakSet<FontFaceSet>();
/** Overlay and game may mount in succession. Don't duplicate faces or block
 * entry if a font fails to load. Repaint once the primary faces have settled. */
export function loadCanvasFonts(fonts = document.fonts) {
  if (typeof FontFace === "undefined" || !fonts?.add)
    return fonts?.ready ?? Promise.resolve();
  let ready = loading.get(fonts);
  if (!ready) {
    const add = (
      { family, weight }: Face,
      source: () => URL,
      unicodeRange?: string,
    ) => {
      const face = new FontFace(family, 'url("' + source().href + '")', {
        weight,
        display: "swap",
        ...(unicodeRange && { unicodeRange }),
      });
      fonts.add(face);
      return face;
    };
    ready = Promise.allSettled(
      Object.values<Face>(faces).map(async (face) => {
        if (face.more) add(face, face.more.source, face.more.ranges);
        await add(face, face.source, face.more && FIRST).load();
      }),
    );
    loading.set(fonts, ready);
    void ready.then(() => settled.add(fonts));
  }
  return ready;
}

/** A page created after the primary faces settled already used them for its
 * first paint. Only earlier pages may have used a fallback. All pages still
 * need to paint again when a file of rarer characters arrives. */
export function watchCanvasFonts(changed: () => void) {
  const fonts = globalThis.document?.fonts;
  const waiting = !settled.has(fonts);
  let watching = true;
  void loadCanvasFonts().then(() => {
    if (!watching) return;
    if (waiting) changed();
    fonts?.addEventListener?.("loadingdone", changed);
  });
  return () => {
    watching = false;
    fonts?.removeEventListener?.("loadingdone", changed);
  };
}
