/**
 * A screen that hangs or stands in the world: a security monitor, a wall panel,
 * the glass of a console, a television. Plain data that server, picture and
 * interface share. The 3D side makes the glass and the camera pictures
 * (packages/render/src/world-screens), the canvas interface draws the pages.
 */
import type { SignArrow } from "./station-wayfinding";
import { UNIQUE_FACTIONS, type UniqueFaction } from "./faction-uniques";

/** Looks of the interface on a screen: one for each faction, and plain ones. */
export type ScreenTheme =
  UniqueFaction | "plain" | "amber" | "medical" | "market" | "works" | "trade";

/** The look of a screen or a sign: that of its room where the room has one, that
 * of whoever runs it, or that of the station. A single device may still differ. */
export const placeTheme = (
  plan:
    | {
        readonly id?: string;
        readonly screenTheme?: ScreenTheme;
        readonly wings?: readonly { id: string; factionId?: string }[];
      }
    | undefined,
  room:
    | {
        readonly screenTheme?: ScreenTheme;
        readonly factionId?: string;
        readonly wing?: string;
        readonly district?: string;
      }
    | undefined,
): ScreenTheme =>
  room?.screenTheme ??
  (room?.district === "medical" ? "medical" : factionTheme(room?.factionId)) ??
  factionTheme(plan?.wings?.find((w) => w.id === room?.wing)?.factionId) ??
  plan?.screenTheme ??
  // Published station revisions predate the screen themes. Keep their layout intact.
  (plan?.id === "keystone"
    ? "federation"
    : plan?.id === "tumbe"
      ? "trade"
      : "plain");
export const factionTheme = (faction: string | undefined) =>
  faction && Object.hasOwn(UNIQUE_FACTIONS, faction)
    ? (faction as ScreenTheme)
    : undefined;

/** The outline of the glass. A curved one bends towards who stands before it. */
export type ScreenShape = "flat" | "rounded" | "curved";

/** What is on the glass now. */
export type ScreenShows =
  /** A page of the interface. `about`: the thing it belongs to, such as a shop. */
  | { kind: "page"; page: string; about?: string }
  /** The live picture of one camera over the whole glass. */
  | { kind: "feed"; feed: string }
  /** A page with camera pictures in it. The page says where they lie. */
  | { kind: "page-with-feeds"; page: string; feeds: readonly string[] }
  /** Nobody uses it: a quiet page, drawn rarely. */
  | { kind: "idle"; page?: string }
  /** Dark: no power, or switched off. */
  | { kind: "off" }
  | { kind: "broken" };

/** A single gentle transition when a warning starts or ends. */
export const SCREEN_FADE_MS = 450;

/** Direction in eighths of a turn from the reader, absent if there is no safe exit. */
export interface ScreenWarning {
  readonly arrow?: SignArrow;
  readonly toDeck?: number;
  readonly evacuation: boolean;
  readonly airlock?: boolean;
  readonly drill: boolean;
}

export interface WorldScreen {
  id: string;
  /** The station or ship it belongs to. Everything below is in its frame. */
  owner: { kind: "station" | "ship"; id: string };
  deck: number;
  room: string;
  /** Middle of the glass, metres: x east, y north, z up from the deck's floor. */
  at: readonly [x: number, y: number, z: number];
  /** The way the glass looks, clockwise from north, degrees. */
  facingDeg: number;
  /** Tipped back, so that somebody above reads it better. 0 on a wall. */
  leanDeg: number;
  /** The glass itself without its frame, metres. */
  widthM: number;
  heightM: number;
  /** Pixels across. The height follows from the glass: `screenPixels`. */
  pixelsWide: number;
  shape: ScreenShape;
  theme: ScreenTheme;
  /** The place it hangs in is in danger: its theme in red, with arrows. */
  alert?: boolean;
  warning?: ScreenWarning;
  placeState?: import("./station-panels").PlaceState;
  shows: ScreenShows;
  /** 0..1 */
  brightness: number;
  /** From how far people read it, metres: sets the size of its letters. */
  readM: number;
  /** Who looks at it. `own`: this player uses it and gives it input. `busy`:
   * somebody else does; their private figures are never on the glass. */
  viewer: "nobody" | "own" | "busy";
  /** `own` from where the player stands: so many real pixels is the glass high. */
  highPx?: number;
}

/** Width and height in whole pixels, even numbers. */
export function screenPixels(
  s: Pick<WorldScreen, "widthM" | "heightM" | "pixelsWide">,
) {
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return {
    width: even(s.pixelsWide),
    height: even((s.pixelsWide * s.heightM) / s.widthM),
  };
}

/** Where a camera picture lies in a page, 0..1 from the top left. The page leaves
 * that part clear (`clearRect`); names and buttons may be drawn over it. */
export interface ScreenFeedFrame {
  feed: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The state of a camera picture, in the words a screen shows. */
export type ScreenFeedState = "live" | "connecting" | "no-signal" | "no-access";
/** What the server says about one camera picture on a screen near the player. */
export interface ScreenFeedRow {
  screenId: string;
  slot: number;
  cameraId: string;
  state: Exclude<ScreenFeedState, "connecting">;
}
