import type { CanvasUI } from "../../toolkit";
import { touching, type Hit } from "./interaction";
import { boxText, colors, drawGlyph, textWidth } from "./paint";
import type { ScrollArea } from "./scroll-area";

export type DropPlace = "before" | "inside" | "after";
export interface DropTarget {
  readonly key: string;
  readonly place: DropPlace;
  /** Why the drop is refused. */
  readonly refused?: string;
}
/** How long a finger rests on an item before it lifts instead of scrolling. */
const LIFT_DELAY = 260;

/** Drag with a label that follows the pointer. The owner works out `over` on
 * each paint and reads it when the drop arrives. */
export function createDrag<T>(
  ui: CanvasUI,
  options: { area?: ScrollArea | (() => readonly ScrollArea[]) } = {},
) {
  let active: { payload: T; label: string; started: number } | undefined;
  let over: DropTarget | undefined;
  const areas = () =>
    typeof options.area === "function"
      ? options.area()
      : options.area
        ? [options.area]
        : [];
  const clear = () => {
    active = undefined;
    over = undefined;
    ui.invalidate();
  };
  return {
    get active() {
      return active;
    },
    get over() {
      return over;
    },
    set over(next: DropTarget | undefined) {
      over = next;
    },
    cancel: clear,
    /** Make a control draggable. Its ordinary press still works without a move. */
    attach(
      hit: Hit,
      item: {
        payload: () => T;
        label: (payload: T) => string;
        drop: (payload: T) => void;
        /** Scrolled instead when a finger moves straight away. */
        area?: ScrollArea;
      },
    ) {
      const { press, cancel } = hit;
      let pressedAt = 0,
        scrolling: ScrollArea | undefined;
      hit.press = () => {
        pressedAt = performance.now();
        scrolling = undefined;
        press?.();
      };
      hit.drag = (dx, dy) => {
        if (scrolling) return scrolling.pan(dx, dy);
        if (!active) {
          const area = item.area ?? areas()[0];
          if (
            area &&
            touching(ui) &&
            performance.now() - pressedAt < LIFT_DELAY
          ) {
            scrolling = area;
            return area.pan(dx, dy);
          }
          const payload = item.payload();
          active = {
            payload,
            label: item.label(payload),
            started: performance.now(),
          };
        }
      };
      const end = () => {
        scrolling?.release();
        scrolling = undefined;
        cancel?.();
      };
      hit.drop = () => {
        end();
        const lifted = active;
        if (lifted) item.drop(lifted.payload);
        clear();
      };
      hit.cancel = () => {
        end();
        clear();
      };
    },
    /** Paint the label, and scroll areas whose edge the pointer is near. */
    draw() {
      if (!active) return;
      const p = ui.pointerPosition();
      for (const area of areas()) {
        const v = area.viewport;
        if (p.x > v.x - 20 && p.x < v.x + v.w + 20) area.edgeScroll(p.x, p.y);
      }
      const { label } = active;
      const refused = over?.refused;
      const text = refused ?? label;
      const w = Math.min(260, textWidth(ui, text, 15) + (refused ? 42 : 26));
      const r = {
        x: Math.max(4, Math.min(ui.width - w - 4, p.x + 14)),
        y: Math.max(4, Math.min(ui.height - 38, p.y + 10)),
        w,
        h: 32,
      };
      ui.overlay({
        id: "collection-drag",
        rect: r,
        capture: false,
        dismiss: () => {},
        draw: () => {
          ui.panel(r, true, refused ? colors.danger : undefined);
          if (refused)
            drawGlyph(
              ui,
              { x: r.x + 10, y: r.y, w: 14, h: r.h },
              "warning",
              colors.danger,
            );
          boxText(
            ui,
            text,
            { ...r, x: r.x + (refused ? 30 : 12), w: w - (refused ? 36 : 20) },
            15,
          );
        },
      });
    },
  };
}
export type Drag<T> = ReturnType<typeof createDrag<T>>;
