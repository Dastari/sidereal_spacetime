import { uiTheme } from "@sidereal/ui/theme";
import { rgba, type CanvasUI } from "../../toolkit";
import {
  chamfer,
  chamferTo,
  colors,
  glide,
  iconButton,
  inset,
  prose,
  proseHeight,
  rowHeight,
  viewportOf,
} from "./parts";
import { placePopup, popupPanel, type PopupSide } from "./place";
import { anchorRect, type PopupAnchor } from "./popover";

export interface TourStep {
  /** The control or area the step explains. Leave out for a centred card. */
  readonly target?: PopupAnchor;
  readonly title: string;
  readonly text: string;
  readonly side?: PopupSide;
  /** Runs before the step shows, to bring its target on screen. */
  readonly enter?: () => void;
}
export type TourEnd = "complete" | "skip";

/** Coach marks: dim everything but one control and explain it. The lit control
 * stays usable. */
export function createTour(
  ui: CanvasUI,
  id: string,
  options: { onEnd?: (reason: TourEnd, step: number) => void } = {},
) {
  let steps: readonly TourStep[] = [];
  let index = -1;
  let since = 0,
    direction: 1 | -1 = 1;
  const go = (to: number) => {
    index = to;
    since = performance.now();
    steps[to]?.enter?.();
    ui.invalidate();
  };
  const end = (reason: TourEnd) => {
    const at = index;
    index = -1;
    options.onEnd?.(reason, at);
    ui.invalidate();
  };
  const step = (by: 1 | -1) => {
    direction = by;
    if (index + by >= steps.length) end("complete");
    else if (index + by >= 0) go(index + by);
  };
  return {
    isOpen: () => index >= 0,
    get step() {
      return index;
    },
    start(list: readonly TourStep[], from = 0) {
      steps = list;
      direction = 1;
      if (list.length) go(from);
    },
    stop: () => index >= 0 && end("skip"),
    /** Draw last, after the controls the steps point at. */
    draw() {
      const s = steps[index];
      if (!s) return;
      const target = s.target ? anchorRect(ui, s.target) : undefined;
      if (s.target && !target) {
        // The control may arrive with a panel that is still opening.
        if (performance.now() - since > 800) step(direction);
        else ui.invalidate();
        return;
      }
      const w = Math.min(330, ui.width - 24);
      const row = rowHeight(ui, 32);
      const h = 58 + proseHeight(ui, s.text, w - 32, 14) + row + 26;
      const view = viewportOf(ui);
      const placed = target
        ? placePopup(target, { w, h }, view, { side: s.side, gap: 17 })
        : undefined;
      const r = placed?.rect ?? {
        x: (ui.width - w) / 2,
        y: (ui.height - h) / 2,
        w,
        h,
      };
      const lit = target ? inset(target, -7) : { x: r.x, y: r.y, w: 0, h: 0 };
      const hole = {
        x: glide(ui, `${id}-x`, lit.x, 220),
        y: glide(ui, `${id}-y`, lit.y, 220),
        w: glide(ui, `${id}-w`, lit.w, 220),
        h: glide(ui, `${id}-h`, lit.h, 220),
      };
      const last = index === steps.length - 1;
      ui.overlay({
        id,
        rect: r,
        within: target && [target],
        initialFocus: `${id}-next`,
        dismiss: (reason) => {
          if (reason === "escape") end("skip");
        },
        key: (e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return false;
          step(e.key === "ArrowRight" ? 1 : -1);
          return true;
        },
        draw: () => {
          const c = ui.ctx;
          c.save();
          c.beginPath();
          c.rect(0, 0, ui.width, ui.height);
          if (target) chamferTo(c, hole, 8);
          c.fillStyle = rgba(uiTheme.surface.scrim, 0.77);
          c.fill("evenodd");
          if (target) {
            chamfer(ui, hole, 8);
            c.strokeStyle = colors.primary;
            c.shadowColor = colors.primary;
            c.shadowBlur = 10;
            c.lineWidth = 2;
            c.stroke();
          }
          c.restore();
          popupPanel(ui, r, { placed });
          ui.text(s.title, r.x + 16, r.y + 14, 19, colors.text, w - 64);
          iconButton(
            ui,
            `${id}-close`,
            "Skip the tour",
            "close",
            { x: r.x + w - 38, y: r.y + 8, w: 30, h: 30 },
            () => end("skip"),
          );
          prose(ui, s.text, r.x + 16, r.y + 44, w - 32, 14);
          const y = r.y + h - row - 14;
          ui.text(
            `${index + 1} of ${steps.length}`,
            r.x + 16,
            y + row / 2 - 7,
            13,
            colors.textMuted,
          );
          const button = 84;
          if (index > 0)
            ui.button(
              `${id}-back`,
              "Back",
              { x: r.x + w - 24 - button * 2, y, w: button, h: row },
              () => step(-1),
              { variant: "ghost" },
            );
          ui.button(
            `${id}-next`,
            last ? "Done" : "Next",
            { x: r.x + w - 16 - button, y, w: button, h: row },
            () => step(1),
            { variant: "primary" },
          );
        },
      });
    },
  };
}
