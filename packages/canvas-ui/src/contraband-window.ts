import type { InventoryDefinition } from "@sidereal/content/inventory";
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

/** What a place that is not what it seems offers to the person beside it. */
export interface ContrabandView extends ShopFront {
  /** It sells; otherwise it buys. */
  readonly sells: boolean;
  readonly offers: readonly {
    readonly definition: InventoryDefinition;
    readonly price: number;
    /** How many more today. */
    readonly left: number;
    /** How many the player has on them. */
    readonly carried: number;
  }[];
}
export interface ContrabandActions {
  trade(definitionId: string, price: number): void;
  close(): void;
}

const FRONT = 48,
  ROW = 84;
export function tradeBlock(
  view: ContrabandView,
  offer: ContrabandView["offers"][number],
) {
  if (!view.connected) return "Offline";
  if (view.closed) return view.closed;
  if (!offer.left) return "No more today";
  if (!view.sells) return offer.carried ? undefined : "None on you";
  if (view.balance === undefined) return "Wallet unavailable";
  return view.balance < offer.price ? "Not enough credits" : undefined;
}

/** A slot in a machine, or a locker with a false back: one good, one button. */
export function createContrabandWindow(
  read: () => ContrabandView,
  actions: ContrabandActions,
) {
  let owner: CanvasUI | undefined;
  let manager: ReturnType<typeof createWindowManager>;

  function paint(ui: CanvasUI, r: Rect) {
    const view = read();
    drawShopFront(ui, { x: r.x, y: r.y, w: r.w, h: FRONT }, view, "contraband");
    const h = controlHeight(ui, "md");
    view.offers.forEach((offer, i) => {
      const { definition: d } = offer,
        block = tradeBlock(view, offer),
        row = { x: r.x, y: r.y + FRONT + 12 + i * (ROW + 8), w: r.w, h: ROW };
      drawSurface(ui, row, { kind: "raised" });
      drawInventoryIcon(ui, d, {
        x: row.x + 8,
        y: row.y + 8,
        w: ROW - 28,
        h: ROW - 16,
      });
      const button = 116,
        x = row.x + ROW - 10,
        w = row.w - ROW - button - 10;
      drawText(ui, d.name, x, row.y + 14, { name: true, size: 17, width: w });
      drawText(ui, creditText(offer.price), x, row.y + 37, {
        size: 16,
        color: palette.gold,
        width: w,
      });
      drawText(
        ui,
        `${offer.left} more today` +
          (offer.carried ? `, ${offer.carried} on you` : ""),
        x,
        row.y + 59,
        { size: 14, color: palette.muted, width: w },
      );
      drawButton(
        ui,
        `contraband-${d.id}`,
        view.sells ? "Buy" : "Sell one",
        {
          x: row.x + row.w - button - 12,
          y: row.y + (ROW - h) / 2,
          w: button,
          h,
        },
        () => actions.trade(d.id, offer.price),
        {
          variant: "primary",
          pending: view.pending,
          disabled: !!block,
          reason: block,
          description: `${view.sells ? "Buy" : "Sell"} ${d.name} for ${creditText(offer.price)}`,
        },
      );
    });
    const top = r.y + FRONT + 20 + view.offers.length * (ROW + 8);
    const line = view.notice ?? {
      text:
        view.closed ??
        "The Common Watch can confiscate this at stations it patrols.",
      tone: undefined,
    };
    clampLines(ui, line.text, r.w - 4, 3, 14).lines.forEach((text, i) =>
      drawText(ui, text, r.x + 2, top + i * 18, {
        size: 14,
        color:
          line.tone === "success"
            ? palette.green
            : line.tone === "danger"
              ? palette.red
              : palette.muted,
      }),
    );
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
      const w = Math.min(460, ui.width - 16),
        h = Math.min(
          226 + Math.max(1, view.offers.length) * (ROW + 8),
          ui.height - 76,
        );
      const rect = { x: (ui.width - w) / 2, y: 64, w, h };
      if (!manager.isOpen("contraband")) manager.open("contraband", rect);
      manager.draw(
        [
          {
            id: "contraband",
            look: "place",
            title: view.name,
            icon: iconPainter(view.icon),
            rect,
            minimumWidth: 300,
            minimumHeight: 240,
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
