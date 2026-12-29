/** Where the interface meets a screen in the world: who draws a page gets a
 * canvas and says what changed; the 3D side uploads that part and nothing else. */
import type { Scene } from "@babylonjs/core/scene";
import type {
  ScreenFeedFrame,
  WorldScreen,
} from "@sidereal/content/world-screens";

/** Whole pixels from the top left. */
export interface ScreenPart {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ScreenDrawing {
  /** Poll a quiet room page only at the cadence of its data. */
  readonly roomIntervalMs?: number;
  /** Draws what changed. Undefined: nothing did, nothing is sent. */
  paint(
    g: CanvasRenderingContext2D,
    size: { width: number; height: number },
    screen: WorldScreen,
    nowMs: number,
  ): ScreenPart | undefined;
  /** Camera pictures under the clear parts of the page. */
  feeds?(): readonly ScreenFeedFrame[];
  /** Pixels from the top left. False: the page has no use for it. */
  input?(event: ScreenInput): boolean;
  dispose?(): void;
}
export type ScreenInput =
  | {
      kind: "move" | "down" | "up";
      x: number;
      y: number;
      button: number;
      pointerType?: string;
      pointerId?: number;
    }
  | { kind: "wheel"; x: number; y: number; by: number }
  | { kind: "leave" };

/** Interactive pages are offered the first turn, followed by room pages
 * and the lettering over camera pictures. Only a real upload costs a turn. */
const copies = new WeakMap<Scene, { frame: number; left: number }>();
export function screenCopies(scene: Scene) {
  const frame = scene.getFrameId();
  let budget = copies.get(scene);
  if (!budget) {
    budget = { frame, left: 2 };
    copies.set(scene, budget);
  } else if (budget.frame !== frame) {
    budget.frame = frame;
    budget.left = 2;
  }
  return budget;
}
