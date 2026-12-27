import {
  chitsOf,
  CREDITS,
  type ChitFaction,
  type Currency,
  currencyInfo,
  LODESTARS,
  moneyText,
} from "@sidereal/content/currencies";
import { createScrollArea } from "./kit/data/scroll-area";
import { drawEmptyState, drawSurface } from "./kit/display/card";
import { clampLines, drawSectionHeading, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawMoneyIcon } from "./money";
import { iconPainter } from "./shop-parts";
import { type CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

export interface WalletView {
  readonly connected: boolean;
  /** Undefined while the wallet is not known. */
  readonly credits?: number;
  readonly chits: readonly {
    readonly faction: ChitFaction;
    readonly balance: number;
    readonly earned: number;
    readonly atWar: boolean;
  }[];
  /** Shown only by somebody who has had some. */
  readonly lodestars?: number;
  readonly changes: readonly {
    readonly id: string;
    readonly currency: Currency;
    readonly delta: number;
    readonly text: string;
    /** "2 min ago". */
    readonly when: string;
  }[];
}

const number = (n: number) => n.toLocaleString("en-AU");
const CARD = 92,
  ROW = 64,
  LINE = 30;

/** All money of the character, and where the last of it came from and went. */
export function createWalletWindow(
  read: () => WalletView,
  actions: { close(): void },
) {
  let owner: CanvasUI | undefined;
  let manager: ReturnType<typeof createWindowManager>;
  let list: ReturnType<typeof createScrollArea>;
  function adopt(ui: CanvasUI) {
    if (owner === ui) return;
    owner = ui;
    manager = createWindowManager(ui);
    list = createScrollArea(ui, "wallet-list", { label: "wallet" });
  }
  function card(
    ui: CanvasUI,
    r: Rect,
    currency: Currency,
    amount: string,
    note: string,
  ) {
    drawSurface(ui, r, { kind: "raised" });
    drawMoneyIcon(ui, { x: r.x + 14, y: r.y + 14, w: 64, h: 64 }, currency);
    const x = r.x + 92,
      w = r.w - 104;
    drawText(ui, currencyInfo(currency)!.name, x, r.y + 14, {
      name: true,
      size: 15,
      color: palette.muted,
      width: w,
    });
    drawText(ui, amount, x, r.y + 34, { size: 24, width: w });
    drawText(ui, note, x, r.y + 65, {
      size: 13,
      color: palette.muted,
      width: w,
    });
  }
  function paint(ui: CanvasUI, r: Rect) {
    const view = read();
    list.draw(r, (page) => {
      const { x, w } = page;
      let y = page.y;
      const two = view.lodestars !== undefined && w >= 440;
      const cardW = two ? (w - 10) / 2 : w;
      card(
        ui,
        { x, y, w: cardW, h: CARD },
        CREDITS,
        view.credits === undefined ? "—" : number(view.credits),
        "Ordinary money. No limit.",
      );
      if (view.lodestars !== undefined) {
        if (!two) y += CARD + 10;
        card(
          ui,
          { x: two ? x + cardW + 10 : x, y, w: cardW, h: CARD },
          LODESTARS,
          number(view.lodestars),
          `Rare. You can hold ${number(currencyInfo(LODESTARS)!.limit!)}.`,
        );
      }
      y += CARD + 16;
      if (view.chits.length) {
        y += drawSectionHeading(ui, { x, y, w, h: 0 }, "Chits") + 4;
        const { lines } = clampLines(
          ui,
          "Thanks from one faction. Only its quartermaster takes them.",
          w,
          3,
          14,
        );
        for (const line of lines) {
          drawText(ui, line, x, y, {
            size: 14,
            face: "body",
            color: palette.muted,
          });
          y += 19;
        }
        y += 6;
        for (const { faction, balance, earned, atWar } of view.chits) {
          const currency = chitsOf(faction);
          const row = { x, y, w, h: ROW };
          drawSurface(ui, row, { kind: "raised" });
          drawMoneyIcon(ui, { x: x + 10, y: y + 8, w: 48, h: 48 }, currency);
          const text = x + 70,
            limit = currencyInfo(currency)!.limit!;
          const used = drawText(ui, number(balance), x + w - 14, y + 11, {
            size: 22,
            align: "right",
          });
          drawText(ui, `of ${number(limit)}`, x + w - 14, y + 39, {
            size: 13,
            align: "right",
            color: palette.muted,
          });
          const room = w - 70 - Math.max(used, 60) - 26;
          drawText(ui, currencyInfo(currency)!.name, text, y + 13, {
            name: true,
            size: 17,
            width: room,
          });
          drawText(
            ui,
            atWar
              ? "At war with you: no trade until peace"
              : `${number(earned)} earned in all`,
            text,
            y + 37,
            {
              size: 14,
              color: atWar ? palette.red : palette.muted,
              width: room,
            },
          );
          y += ROW + 8;
        }
        y += 8;
      }
      y += drawSectionHeading(ui, { x, y, w, h: 0 }, "Latest changes") + 4;
      if (!view.changes.length) {
        drawEmptyState(
          ui,
          "wallet-empty",
          { x, y, w, h: 130 },
          {
            icon: "credits",
            title: "Nothing yet",
            detail: "What you earn and spend shows up here.",
          },
        );
        y += 130;
      }
      for (const change of view.changes) {
        drawMoneyIcon(
          ui,
          { x: x + 4, y: y + 3, w: 22, h: 22 },
          change.currency,
        );
        const used = drawText(
          ui,
          `${change.delta > 0 ? "+" : "−"}${moneyText(change.currency, Math.abs(change.delta))}`,
          x + w - 6,
          y + 7,
          {
            size: 15,
            align: "right",
            color: change.delta > 0 ? palette.green : palette.text,
          },
        );
        const when = Math.min(96, w * 0.24);
        drawText(ui, change.text, x + 34, y + 7, {
          size: 15,
          width: w - used - when - 62,
        });
        drawText(ui, change.when, x + w - used - 20, y + 8, {
          size: 13,
          align: "right",
          color: palette.muted,
          width: when,
        });
        y += LINE;
      }
      return { h: y - page.y };
    });
  }
  return {
    close: () => {
      actions.close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    dispose: () => {},
    /** The contents without a window around them, for the gallery. */
    paint(ui: CanvasUI, r: Rect) {
      adopt(ui);
      paint(ui, r);
    },
    draw(ui: CanvasUI) {
      adopt(ui);
      const w = Math.min(560, ui.width - 16),
        h = Math.min(520, ui.height - 76);
      const rect = { x: (ui.width - w) / 2, y: 64, w, h };
      if (!manager.isOpen("wallet")) manager.open("wallet", rect);
      manager.draw(
        [
          {
            id: "wallet",
            title: "Wallet",
            icon: iconPainter("credits"),
            rect,
            minimumWidth: 300,
            minimumHeight: 260,
            minimizable: false,
            maximizable: false,
            onClose: actions.close,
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
