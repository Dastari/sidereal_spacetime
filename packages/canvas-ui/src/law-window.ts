import type { InventoryDefinition } from "@sidereal/content/inventory";
import { LAW } from "@sidereal/content/contraband";
import { drawProgress } from "./kit/charts/meters";
import { drawInventoryIcon } from "./inventory";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import {
  creditText,
  drawShopFront,
  iconPainter,
  type ShopFront,
} from "./shop-parts";
import { type CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

export type LawAnswer = "hand-over" | "pay" | "wait";
/** The find that a person has to answer for. */
export interface LawView extends ShopFront {
  readonly waiting: boolean;
  readonly goods: readonly {
    readonly definition: InventoryDefinition;
    readonly count: number;
  }[];
  /** Finds on the record, this one included. */
  readonly finds: number;
  readonly fine: number;
  readonly waitMs: number;
  readonly waitLeftMs: number;
  /** They stand in a room where the Watch hears them. */
  readonly here: boolean;
}
export interface LawActions {
  answer(choice: LawAnswer): void;
  leave(): void;
  close(): void;
}

const FRONT = 48,
  ROW = 56;
/** 1:05 */
export const clockText = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
export function lawLines(view: LawView): readonly string[] {
  if (view.waiting)
    return [
      "Your goods are with the Watch. Everything else is still yours.",
      "Time counts only while you are here. The door opens by itself at the end.",
    ];
  return [
    view.fine
      ? `Find number ${view.finds} on your record. Hand the goods over, and pay a fine or wait in the interview room.`
      : "The first find on your record. Hand the goods over and you are free to go.",
    "Only these goods are taken, and nobody shoots at you for them. If you walk away, no counter here serves you, and you cannot drop or drink the goods, until you answer.",
  ];
}
export function answerBlock(view: LawView, choice: LawAnswer) {
  if (!view.connected) return "Offline";
  if (!view.here) return "Go to Security or Arrivals";
  if (choice === "pay" && (view.balance ?? 0) < view.fine)
    return "Not enough credits";
  return undefined;
}

/** The Common Watch found something: how to give up without a fight. */
export function createLawWindow(read: () => LawView, actions: LawActions) {
  let owner: CanvasUI | undefined;
  let manager: ReturnType<typeof createWindowManager>;

  function paint(ui: CanvasUI, r: Rect) {
    const view = read();
    drawShopFront(ui, { x: r.x, y: r.y, w: r.w, h: FRONT }, view, "law");
    let y = r.y + FRONT + 12;
    if (view.waiting) {
      drawText(ui, clockText(view.waitLeftMs), r.x + r.w / 2, y + 4, {
        size: 40,
        align: "center",
        color: palette.text,
      });
      drawProgress(
        ui,
        { x: r.x + 4, y: y + 56, w: r.w - 8, h: 40 },
        {
          label: "Interview room",
          value: 1 - view.waitLeftMs / Math.max(1, view.waitMs),
          state: "running",
        },
      );
      y += 108;
    } else
      for (const { definition: d, count } of view.goods) {
        const row = { x: r.x, y, w: r.w, h: ROW };
        drawSurface(ui, row, { kind: "raised" });
        drawInventoryIcon(ui, d, { x: r.x + 8, y: y + 6, w: 40, h: ROW - 12 });
        drawText(
          ui,
          count > 1 ? `${count} × ${d.name}` : d.name,
          r.x + 58,
          y + 18,
          { name: true, size: 17, width: r.w - 150 },
        );
        drawText(ui, "Banned", r.x + r.w - 14, y + 19, {
          size: 15,
          align: "right",
          color: palette.red,
        });
        y += ROW + 8;
      }
    for (const text of lawLines(view)) {
      for (const line of clampLines(ui, text, r.w - 8, 4, 15).lines) {
        drawText(ui, line, r.x + 4, y + 2, { size: 15, color: palette.text });
        y += 20;
      }
      y += 6;
    }
    const h = controlHeight(ui, "lg"),
      bottom = r.y + r.h - h;
    const status =
      view.notice?.tone === "danger"
        ? view.notice.text
        : !view.waiting && !view.here
          ? "Go to Security or Arrivals to answer"
          : undefined;
    if (status)
      drawText(ui, status, r.x + 4, bottom - 24, {
        size: 15,
        color: view.notice ? palette.red : palette.gold,
        width: r.w - 8,
      });
    const button = (
      id: string,
      label: string,
      at: number,
      of: number,
      press: () => void,
      block: string | undefined,
      primary: boolean,
    ) => {
      const w = (r.w - 10 * (of - 1)) / of;
      drawButton(
        ui,
        `law-${id}`,
        label,
        { x: r.x + at * (w + 10), y: bottom, w, h },
        press,
        {
          variant: primary ? "primary" : "secondary",
          pending: view.pending,
          disabled: !!block,
          reason: block,
        },
      );
    };
    const offer = (
      choice: LawAnswer,
      label: string,
      at: number,
      of: number,
      primary: boolean,
    ) =>
      button(
        choice,
        label,
        at,
        of,
        () => actions.answer(choice),
        answerBlock(view, choice),
        primary,
      );
    if (view.waiting)
      button(
        "leave",
        "Stop waiting",
        0,
        1,
        actions.leave,
        view.connected ? undefined : "Offline",
        false,
      );
    else if (!view.fine) offer("hand-over", "Hand over the goods", 0, 1, true);
    else {
      offer("pay", `Pay ${creditText(view.fine)}`, 0, 2, true);
      offer("wait", `Wait ${clockText(view.waitLeftMs)}`, 1, 2, false);
    }
    // The clock on the wall runs between two rows of the server.
    if (view.waiting) ui.wake(250);
  }
  return {
    close: () => {
      if (!read().pending) actions.close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    dispose: () => {},
    /** The contents without a window around them, for the gallery. */
    paint,
    draw(ui: CanvasUI) {
      if (owner !== ui) {
        owner = ui;
        manager = createWindowManager(ui);
      }
      const view = read();
      const w = Math.min(500, ui.width - 16),
        h = Math.min(400, ui.height - 76);
      const rect = { x: (ui.width - w) / 2, y: 64, w, h };
      if (!manager.isOpen("law")) manager.open("law", rect);
      manager.draw(
        [
          {
            id: "law",
            look: "place",
            title: LAW.name,
            icon: iconPainter(view.icon),
            rect,
            minimumWidth: 300,
            minimumHeight: 340,
            minimizable: false,
            maximizable: false,
            closeDisabled: view.pending,
            onClose: () => {
              if (!read().pending) actions.close();
            },
            draw: ({ viewport }) => {
              paint(ui, viewport);
              return viewport.h;
            },
          },
        ],
        { touch: ui.pointerType === "touch" || ui.width < 540 },
      );
    },
  };
}
