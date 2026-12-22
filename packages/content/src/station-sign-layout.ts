import type { SignRow } from "./station-wayfinding";
import { signTextScale, signTextWidth } from "./station-sign-text";

export interface PlacedRow {
  row: SignRow;
  line: number;
  column: 0 | 1;
  /** Columns it runs across. In a panel of one column a long row takes two lines. */
  span: 1 | 2;
}
/** Puts the rows in the lines of a panel, in order, without leaving holes. */
export function layoutSignRows(rows: readonly SignRow[], columns: 1 | 2) {
  const out: PlacedRow[] = [];
  let line = 0,
    hole: number | undefined;
  for (const row of rows) {
    if (columns === 1) {
      out.push({ row, line, column: 0, span: 1 });
      line += row.cells;
    } else if (row.cells === 2)
      out.push({ row, line: line++, column: 0, span: 2 });
    else if (hole !== undefined) {
      out.push({ row, line: hole, column: 1, span: 1 });
      hole = undefined;
    } else {
      out.push({ row, line, column: 0, span: 1 });
      hole = line++;
    }
  }
  return { rows: out, lines: line };
}

/** A name on one line, or on two when it would get too small. */
export function signNameLines(
  name: string,
  capM: number,
  roomM: number,
): { lines: string[]; scale: number } | undefined {
  const one = signTextScale(name, capM, "label", roomM);
  if (one) return { lines: [name], scale: one };
  const words = name.split(" ");
  let best: { lines: string[]; scale: number } | undefined;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const widest = lines.reduce((a, b) =>
      signTextWidth(a, 1, "label") > signTextWidth(b, 1, "label") ? a : b,
    );
    const scale = signTextScale(widest, capM, "label", roomM);
    if (scale && (!best || scale > best.scale)) best = { lines, scale };
  }
  return best;
}
