/**
 * What stands on the face of a station sign, as plain data. The renderer decides which face a sign
 * shows and how large it is; the canvas kit draws it from its own elements, in the theme of the place
 * (`placeTheme`). Metres, from the upper left corner of the face.
 */
import type { PlaceState } from "./station-panels";
import type { SignIcon } from "./station-sign-icons";
import type { ScreenTheme } from "./world-screens";

/** The tile of an area or a room: its letter or its picture, on the colour of the area. */
export interface FaceBadge {
  letter: string;
  color: string;
  icon?: SignIcon;
  /** Nobody gets there now. */
  shut?: boolean;
}
export interface FaceGuideLine {
  x: number;
  y: number;
  w: number;
  /** The name on one line, everything else under it. */
  two?: boolean;
  arrowDeg: number;
  /** The line above has the same arrow already. */
  same?: boolean;
  badge: FaceBadge;
  name: string;
  code: string;
  /** Rooms of the area. */
  more?: readonly FaceBadge[];
  /** By lift or stair. `deck`: where the code does not say it. */
  link?: { kind: "stair" | "lift"; deck?: number };
  closed?: PlaceState;
  detour?: boolean;
}
export type FaceTone = "good" | "warning" | "danger" | "quiet";
export interface FaceBoardLine {
  badge?: FaceBadge;
  /** Names in line under each other, before the text. */
  head?: string;
  text: string;
  value?: string;
  tone?: FaceTone;
  /** In a column of its own at the end. */
  end?: string;
  /** A second line over the whole width. */
  under?: string;
  underTone?: FaceTone;
}
/** A deck, small: what is drawn is in metres of the plan, north up. */
export interface FaceDeck {
  id: string;
  rooms: readonly {
    rect: readonly [number, number, number, number];
    /** Without it nobody but the crew goes there. */
    color?: string;
  }[];
  lines: readonly {
    points: readonly (readonly [number, number])[];
    color: string;
  }[];
  areas: readonly {
    at: readonly [number, number];
    name: string;
    badge: FaceBadge;
  }[];
  berths: readonly {
    at: readonly [number, number];
    to: readonly [number, number];
    id: string;
  }[];
  here: readonly [number, number];
}
export type SignFace =
  | {
      kind: "guide";
      color: string;
      /** Panels near an alarm. */
      warns: boolean;
      lines: readonly FaceGuideLine[];
      /** A line between two columns. */
      split: boolean;
    }
  | {
      kind: "door";
      badge: FaceBadge;
      lines: readonly string[];
      code: string;
      state: PlaceState;
      /** Width of the state at the end, metres. */
      end: number;
    }
  /** On top of a wall that is cut low. */
  | { kind: "plate"; badge: FaceBadge; code: string; state: PlaceState }
  /** Beside the neon of a shop: only the end of the board is used. */
  | { kind: "code"; color: string; code: string; state: PlaceState; w: number }
  | {
      kind: "board";
      color: string;
      title: string;
      note: string;
      columns: number;
      /** Height of the heading and of a line, metres. */
      head: number;
      row: number;
      lines: readonly FaceBoardLine[];
    }
  | { kind: "map"; color: string; title: string; deck: FaceDeck }
  | {
      kind: "way-out";
      /** Clockwise from up. Without it there is no way now. */
      toDeg?: number;
      metres: number;
      exit: string;
      drill: boolean;
    }
  | { kind: "gate"; go: boolean }
  | { kind: "drill"; color: string; on?: "drill" | "evacuation" }
  | {
      kind: "name";
      color: string;
      emblem?: string;
      lines: readonly string[];
    };

/** Three arrows, one behind the other, that light up in turn. Metres from the middle of the face,
 * y upwards. */
export interface RunningArrows {
  x: number;
  y: number;
  size: number;
  spread: number;
  deg: number;
}
/** Pixels of a canvas. */
export interface FacePlace {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The canvas kit as the renderer sees it. */
export interface SignPainter {
  /** Draws a face; the arrows that run on it are left to the renderer. */
  paint(
    g: CanvasRenderingContext2D,
    at: FacePlace,
    face: SignFace,
    theme: ScreenTheme,
    pixelsPerM: number,
  ): RunningArrows | undefined;
  /** One of those arrows, pointing up, on nothing. */
  arrow(g: CanvasRenderingContext2D, at: FacePlace): void;
  /** Panels with square corners. */
  square(theme: ScreenTheme): boolean;
}
