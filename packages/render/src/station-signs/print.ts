/** A page in metres, centred on its case. The canvas kit writes into the same
 * shared glyph atlas and room mesh as the ground paint. No render target per
 * face, no per-frame canvas copy, and the same ink bounds in both paths. */
import type {
  BerthBoard,
  BerthNow,
} from "@sidereal/content/station-berth-board";
import type { SupplyNow } from "@sidereal/content/station-supply-board";
import type { FactionMark } from "./faction-marks";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import type { PlaceState } from "@sidereal/content/station-panels";
import type { PlacedRow } from "@sidereal/content/station-sign-layout";
import type {
  StationFacing,
  SignTile,
} from "@sidereal/content/station-wayfinding";
import type { RowNow, WayOut } from "./pages";
import type { Rgba, SignPage } from "./quads";
export { drawSignAtlas } from "./atlas";
export { inside, cornerCut, arrowRow, runningArrows } from "./pages";
export {
  signColor,
  areaTile,
  INK_ABOVE,
  INK_BELOW,
  type Rgba,
  SignPage,
  SignQuads,
} from "./quads";

export interface GuideStrip {
  level: "alert" | "notice";
  place?: string;
}
export interface SignBadge extends Pick<SignTile, "color" | "letter"> {
  icon?: string;
}
export interface DeckPicture {
  blocks: { x: number; y: number; w: number; h: number; color?: string }[];
  routes: { points: [number, number][]; color: string }[];
  labels: { x: number; y: number; text: string; badge?: SignBadge }[];
  here: { x: number; y: number; tx: number; ty: number };
}
export type SignFace =
  | { kind: "map"; title: string; deck: DeckPicture }
  | {
      kind: "berths";
      station: string;
      spec: BerthBoard;
      now: ReadonlyMap<string, BerthNow>;
    }
  | {
      kind: "supply";
      station: string;
      title: string;
      ships: readonly SupplyNow[];
    }
  | { kind: "gate"; go: boolean }
  | { kind: "drill"; on?: "drill" | "evacuation" }
  | { kind: "name"; name: string; emblem?: FactionMark }
  | {
      kind: "guide";
      rows: readonly PlacedRow[];
      live: ReadonlyMap<PlacedRow["row"], RowNow>;
      iconOf: (room: string) => string;
      column: number;
      single: boolean;
      strip?: GuideStrip;
      near: boolean;
    }
  | {
      kind: "door";
      badge: SignBadge;
      lines: readonly string[];
      scale: number;
      code: string;
      state: PlaceState;
      end: number;
    }
  | { kind: "plate"; badge: SignBadge; code: string; state: PlaceState }
  | { kind: "code"; code: string; state: PlaceState; space: number }
  | { kind: "way-out"; way: WayOut; facing: StationFacing };

export interface SignPainter {
  cornerCut(height: number): number;
  paint(
    page: SignPage,
    width: number,
    height: number,
    edge: Rgba,
    face: SignFace,
  ): void;
}
export type SignKit = (theme: ScreenTheme) => SignPainter;
