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
  readonly use: "case" | "divider" | "screen";
  /** Tipped back, degrees. */
  readonly leanDeg?: number;
  /** Bent out of one sheet: what is drawn of it. All of it goes at once. */
  readonly faces?: readonly GlassFace[];
}
