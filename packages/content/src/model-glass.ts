/**
 * (#3345) The panes of every model with glass that breaks. Nobody writes them: a pane painted with the material `glass` or
 * `glass.screen` (`GlassId`) is found when the models are baked (`scripts/model-glass.ts`), so the rules, the picture and
 * the sounds divide the glass in one way.
 */
import file from "./model-glass.v1.json";
import { plainPartId } from "./technology";

type Point = readonly [x: number, y: number];
/** One flat face of glass: the ends of its lower edge (it looks to the right of a to b) and its heights. */
export interface GlassFace {
  readonly a: Point;
  readonly b: Point;
  readonly low: number;
  readonly high: number;
  /** So far behind the lower edge lies the upper one, metres. */
  readonly back?: number;
}
export interface ModelPane extends Omit<GlassFace, "back"> {
  /** `case`: something stands right behind it. `divider`: a person has room on both sides. */
  readonly use: "case" | "divider" | "screen";
  /** Tipped back, degrees; below 0 it hangs over to its front. */
  readonly leanDeg?: number;
  /** Bent out of one sheet: what is drawn of it. All of it goes at once. */
  readonly faces?: readonly GlassFace[];
}
/** By model, in its own frame: metres, z from its foot. The place in the list is the last number of the id of a pane. */
export const MODEL_GLASS: Readonly<Record<string, readonly ModelPane[]>> =
  file as unknown as Record<string, ModelPane[]>;
/** The glass of a part of a ship. A better technology without a model of its own looks like the plain part. */
export const partGlass = (component: string) =>
  MODEL_GLASS["module." + component] ??
  MODEL_GLASS["module." + plainPartId(component)] ??
  [];

const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;
/** The panes of a model where it stands: metres of the deck, heights over the floor. */
export function placePanes(
  panes: readonly ModelPane[] | undefined = [],
  [x, y, z = 0]: readonly [x: number, y: number, z?: number],
  turnDeg: number,
): ModelPane[] {
  const turn = (turnDeg * Math.PI) / 180,
    [cos, sin] = [Math.cos(turn), Math.sin(turn)],
    at = ([p, q]: Point): Point => [
      mm(x + p * cos - q * sin),
      mm(y + p * sin + q * cos),
    ],
    face = <T extends GlassFace | ModelPane>(f: T): T => ({
      ...f,
      ...{ a: at(f.a), b: at(f.b), low: mm(z + f.low), high: mm(z + f.high) },
    });
  return panes.map((pane) => ({
    ...face(pane),
    ...(pane.faces && { faces: pane.faces.map(face) }),
  }));
}

/** The panes of pieces of a kit laid end to end over a length, long ones first, as metres from its start. Where the
 * glass of one goes on in the next it is one pane. */
export function glassAlong(
  prefix: string,
  length: number,
  sizes: readonly number[] = [4, 2, 1],
): (ModelPane & { readonly from: number; readonly to: number })[] {
  const out: (ModelPane & { from: number; to: number })[] = [],
    whole = Math.max(sizes.at(-1)!, Math.round(length)),
    stretch = length / whole;
  for (let at = 0; at < whole; ) {
    const size = sizes.find((n) => n <= whole - at)!;
    for (const pane of MODEL_GLASS[`${prefix}.${size}`] ?? []) {
      const from = (at + pane.a[0]) * stretch,
        to = (at + pane.b[0]) * stretch,
        before = out.find(
          (o) => Math.abs(o.to - from) < 1e-6 && o.low === pane.low,
        );
      if (before) before.to = to;
      else out.push({ ...pane, from, to });
    }
    at += size;
  }
  return out;
}
