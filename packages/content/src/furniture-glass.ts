/**
 * (#3338) The glass in the furniture of stations and ships that breaks: fronts of cases, cabinets and vending machines,
 * the guard booth, partitions and showers. The numbers come from the models themselves
 * (scripts/art_library/station_furnish/piece_glass.py), so the rules, the picture and the sounds divide it in one way.
 */
import file from "./furniture-glass.v1.json";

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
export interface FurniturePane extends Omit<GlassFace, "back"> {
  readonly use: "case" | "divider";
  /** Tipped back, degrees. */
  readonly leanDeg?: number;
  /** Bent out of one sheet: what is drawn of it. All of it goes at once. */
  readonly faces?: readonly GlassFace[];
}
/** By piece, in its own frame: metres, z from its foot. The place in the list is the last number of the id of a pane. */
export const FURNITURE_GLASS: Readonly<
  Record<string, readonly FurniturePane[]>
> = file as unknown as Record<string, FurniturePane[]>;

const mm = (v: number) => Math.round(v * 1000) / 1000;
/** The panes of a piece where it stands: metres of the deck, heights over the floor. */
export function placeFurnitureGlass(
  piece: string,
  [x, y, z = 0]: readonly [x: number, y: number, z?: number],
  turnDeg: number,
): FurniturePane[] {
  const turn = (turnDeg * Math.PI) / 180,
    [cos, sin] = [Math.cos(turn), Math.sin(turn)],
    at = ([p, q]: Point): Point => [
      mm(x + p * cos - q * sin),
      mm(y + p * sin + q * cos),
    ],
    face = <T extends GlassFace | FurniturePane>(f: T): T => ({
      ...f,
      ...{ a: at(f.a), b: at(f.b), low: mm(z + f.low), high: mm(z + f.high) },
    });
  return (FURNITURE_GLASS[piece] ?? []).map((pane) => ({
    ...face(pane),
    ...(pane.faces && { faces: pane.faces.map(face) }),
  }));
}
