/**
 * Something that is read in the hand or on a desk (#1783): a note, a data pad, a terminal. Large letters, one
 * page, and under it what the character has learned from it. Wall screens show their words themselves.
 */
import { drawButton } from "../kit/display/button";
import { drawProgress } from "../kit/charts/meters";
import { alpha, clampLines, drawText } from "../kit/display/text";
import { createScrollArea } from "../kit/data/scroll-area";
import type { Rect } from "../layout";
import { iconPainter } from "../shop-parts";
import { createWindowManager } from "../window-manager";
import { type CanvasUI, palette } from "../toolkit";
import { drawFact, LEAD_COLOR, type FactView } from "./knowledge";

export interface ReadingView {
  readonly name: string;
  readonly kind: "terminal" | "note" | "pad" | "screen";
  /** caught: somebody has seen it, and it is over. */
  readonly state: "reading" | "read" | "caught";
  /** 0 to 1 while reading. */
  readonly share?: number;
  /** Lines are divided by a line break. */
  readonly text?: string;
  /** What it has told, new or not. */
  readonly facts?: readonly FactView[];
  /** These facts have added up to a place to look at. */
  readonly lead?: { readonly name: string; readonly map: boolean };
}
export interface ReadingActions {
  close(): void;
  /** Shows the area of the lead on the chart. */
  map?(): void;
  /** What the character knows about it. */
  log?(): void;
}
const LINE = 27;

export function createReadingWindow(
  read: () => ReadingView | undefined,
  actions: ReadingActions,
) {
  let owner: CanvasUI | undefined,
    manager: ReturnType<typeof createWindowManager>,
    page: ReturnType<typeof createScrollArea>;
  function paint(ui: CanvasUI, r: Rect, view: ReadingView) {
    if (view.state === "caught") {
      drawText(ui, "Somebody has seen you.", r.x, r.y + 6, {
        ...{ size: 20, color: palette.gold },
      });
      drawText(ui, "You could not finish reading.", r.x, r.y + 38, {
        size: 17,
        face: "body",
      });
      return;
    }
    if (view.state === "reading") {
      ui.wake(80);
      drawProgress(
        ui,
        { x: r.x, y: r.y + 8, w: r.w, h: 60 },
        {
          label: "Reading",
          value: view.share ?? 0,
          meta: "Stay in front of it",
        },
      );
      return;
    }
    const foot = view.lead || view.facts?.length ? (ui.phone ? 60 : 52) : 0;
    page.draw({ ...r, h: r.h - foot }, (v) => {
      let y = v.y;
      const paper = view.kind === "note" || view.kind === "pad";
      for (const part of (view.text ?? "").split("\n")) {
        const { lines } = clampLines(ui, part, v.w - 34, 30, 19, "body");
        const h = lines.length * LINE + 10;
        ui.ctx.fillStyle = alpha(paper ? palette.gold : palette.blue, 0.07);
        ui.ctx.fillRect(v.x, y, v.w, h);
        lines.forEach((line, i) =>
          drawText(ui, line, v.x + 16, y + 8 + i * LINE, {
            size: 19,
            face: "body",
          }),
        );
        y += h;
      }
      if (view.facts?.length) {
        drawText(ui, "You know now", v.x, y + 16, {
          size: 16,
          color: LEAD_COLOR,
        });
        y += 44;
        for (const fact of view.facts) y += drawFact(ui, v.x, y, v.w, fact);
      }
      return { h: y - v.y };
    });
    if (!foot) return;
    const h = ui.phone ? 48 : 38,
      y = r.y + r.h - h,
      w = Math.min(210, (r.w - 10) / 2);
    let x = r.x;
    if (actions.log) {
      drawButton(
        ui,
        "reading-log",
        "What you know",
        { x, y, w, h },
        actions.log,
      );
      x += w + 10;
    }
    if (view.lead?.map && actions.map)
      drawButton(ui, "reading-map", "Show on map", { x, y, w, h }, actions.map);
  }
  return {
    close: () => {
      actions.close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    dispose: () => {},
    draw(ui: CanvasUI) {
      if (owner !== ui) {
        owner = ui;
        manager = createWindowManager(ui);
        page = createScrollArea(ui, "reading-page", { label: "Text" });
      }
      const view = read();
      if (!view) return;
      const w = Math.min(560, ui.width - 16),
        h = Math.min(view.state === "read" ? 440 : 190, ui.height - 90),
        rect = {
          x: (ui.width - w) / 2,
          y: Math.max(64, ui.height * 0.16),
          w,
          h,
        };
      const id = `reading-${view.state === "read" ? "page" : "wait"}`;
      if (!manager.isOpen(id)) manager.open(id, rect);
      manager.draw(
        [
          {
            id,
            title: view.name,
            icon: iconPainter("search"),
            rect,
            minimumWidth: 300,
            minimumHeight: 160,
            minimizable: false,
            maximizable: false,
            onClose: actions.close,
            draw: ({ viewport }) => {
              paint(ui, viewport, view);
              return viewport.h;
            },
          },
        ],
        { touch: ui.pointerType === "touch" || ui.width < 540 },
      );
    },
  };
}
