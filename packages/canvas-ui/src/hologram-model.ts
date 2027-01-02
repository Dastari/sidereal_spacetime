import type { Rect } from "./layout";

/** So many parts of a hologram can be moved up and down and lit by themselves, such as decks. */
export const HOLOGRAM_LAYERS = 8;
/** Numbers of a corner of a panel, and of a line. */
export const PANEL_FLOATS = 13,
  LINE_FLOATS = 16;
export type Point3 = readonly [x: number, y: number, z: number];
export type Light = readonly [red: number, green: number, blue: number];
/** What a panel looks like. */
export const PANEL_LOOK = { floor: 0, wall: 1, box: 2, striped: 3 } as const;
/** way: runs towards its end, always as bright. base: belongs to no layer's light. */
export const LINE_LOOK = { plain: 0, way: 1, dashed: 2, base: 3 } as const;
/** For things that belong to no place. */
export const NO_PLACE = -9;

/** Two lists of numbers for the graphics card, in metres. A new object is a new picture. */
export interface HologramModel {
  readonly panels: Float32Array;
  readonly lines: Float32Array;
}
/** One view of a hologram, for `CanvasUI.hologram`. */
export interface HologramPicture {
  /** Its place in the interface. */
  readonly rect: Rect;
  readonly model: HologramModel;
  /** Further lines that change more often: the way to a place. */
  readonly way?: Float32Array;
  /** From metres to the picture, column by column: -1 to 1 across and up, 0 to 1 in depth. */
  readonly eye: ArrayLike<number>;
  /** How high each layer stands, metres, and how bright it is. */
  readonly heights: readonly number[];
  readonly light: readonly number[];
  /** The places under the pointer and chosen. */
  readonly hot?: number;
  readonly chosen?: number;
  /** 0 to 1: how much of the furniture, and of the fine lines, can be seen from so far. */
  readonly furniture: number;
  readonly fine: number;
  /** It appears from this point outwards. */
  readonly from?: {
    readonly x: number;
    readonly y: number;
    /** By the clock of `performance.now`. */
    readonly since: number;
    readonly metresPerSecond: number;
  };
  /** Nothing moves by itself. */
  readonly still: boolean;
}

/** Puts a hologram together. */
export function hologramBuilder() {
  const panels: number[] = [],
    lines: number[] = [];
  const quad = (
    a: Point3,
    b: Point3,
    c: Point3,
    d: Point3,
    w: number,
    h: number,
    layer: number,
    light: Light,
    look: number,
    place: number,
  ) => {
    for (const [[x, y, z], u, v] of [
      [a, 0, 0],
      [b, w, 0],
      [c, w, h],
      [a, 0, 0],
      [c, w, h],
      [d, 0, h],
    ] as const)
      panels.push(x, y, z, layer, u, v, w, h, ...light, look, place);
  };
  return {
    quad,
    wall(
      a: readonly [number, number],
      b: readonly [number, number],
      foot: number,
      top: number,
      layer: number,
      light: Light,
      look: number,
      place: number,
    ) {
      quad(
        [...a, foot],
        [...b, foot],
        [...b, top],
        [...a, top],
        Math.hypot(b[0] - a[0], b[1] - a[1]),
        top - foot,
        layer,
        light,
        look,
        place,
      );
    },
    /** `start`: how far along a longer line this one begins. A plain one with a start fades from afar. */
    line(
      a: Point3,
      b: Point3,
      layers: readonly [from: number, to: number],
      light: Light,
      alpha: number,
      width: number,
      look: number = LINE_LOOK.plain,
      place = NO_PLACE,
      start = 0,
    ) {
      lines.push(...a, layers[0], ...b, layers[1]);
      lines.push(...light, alpha, width, look, place, start);
    },
    model: (): HologramModel => ({
      panels: new Float32Array(panels),
      lines: new Float32Array(lines),
    }),
  };
}
/** A colour `#rrggbb` as light. */
export const lightOf = (color: string): Light => [
  parseInt(color.slice(1, 3), 16) / 255,
  parseInt(color.slice(3, 5), 16) / 255,
  parseInt(color.slice(5, 7), 16) / 255,
];
export const mixLight = (a: Light, b: Light, share: number): Light => [
  a[0] + (b[0] - a[0]) * share,
  a[1] + (b[1] - a[1]) * share,
  a[2] + (b[2] - a[2]) * share,
];
