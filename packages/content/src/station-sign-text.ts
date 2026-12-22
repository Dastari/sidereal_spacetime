import metrics from "./station-sign-metrics.json";

/**
 * How wide sign text is, from the two bundled fonts themselves (label is
 * Rajdhani Bold, body is Fira Sans). The plan decides what fits before
 * anything is drawn, so no sign is ever squeezed or cut off.
 */
export type SignFont = keyof typeof metrics;

export function signTextWidth(text: string, capM: number, font: SignFont) {
  const { cap, advance } = metrics[font];
  let em = 0;
  for (const char of text) {
    const width = (advance as Record<string, number>)[char];
    if (width === undefined)
      throw new Error(`The sign font has no "${char}" (in "${text}")`);
    em += width;
  }
  return (em * capM) / cap;
}
/** Characters the sign fonts can show. */
export const signCharacters = (font: SignFont) =>
  Object.keys(metrics[font].advance).join("");
export const signFontMetrics = metrics;

/**
 * One line of an overhead sign, in metres. Capitals are 0.34 m: about 10 pixels
 * at 1280x720 and 15 at 1920x1080 from the normal deck camera.
 */
export const SIGN_CELL = {
  width: 4,
  height: 0.62,
  cap: 0.34,
  codeCap: 0.24,
  arrow: 0.5,
  tile: 0.5,
  gap: 0.12,
  /** Longest allowed width of a line that takes both columns. */
  wide: 8,
} as const;

/** Least size a name may shrink to before it counts as not fitting. */
export const SIGN_MIN_SCALE = 0.82;

interface RowText {
  name: string;
  code: string;
  link?: { toDeck: number };
  more?: readonly unknown[];
}
/** Width of everything on a line but the name. */
export function signRowFixedWidth(row: RowText) {
  const c = SIGN_CELL;
  return (
    c.gap +
    c.arrow +
    c.gap +
    c.tile +
    c.gap +
    (row.link ? c.tile + 0.3 + c.gap : 0) +
    (row.code ? c.gap + signTextWidth(row.code, c.codeCap, "label") : 0) +
    (row.more?.length ?? 0) * (c.tile * 0.84 + 0.06) +
    (row.more?.length ? c.gap : 0) +
    c.gap
  );
}
/** Least width the line needs, with the name at its smallest allowed size. */
export const signRowWidth = (row: RowText) =>
  signRowFixedWidth(row) +
  signTextWidth(row.name, SIGN_CELL.cap * SIGN_MIN_SCALE, "label");

/** Scale for a text to fit a width; undefined when it would get too small. */
export function signTextScale(
  text: string,
  capM: number,
  font: SignFont,
  room: number,
  least = SIGN_MIN_SCALE,
) {
  const scale = Math.min(1, room / signTextWidth(text, capM, font));
  return scale >= least - 1e-6 ? scale : undefined;
}
