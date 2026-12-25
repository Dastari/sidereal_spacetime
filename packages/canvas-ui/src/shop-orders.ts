import { CREDITS } from "@sidereal/content/currencies";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { drawInventoryIcon } from "./inventory";
import { drawMeterBar } from "./kit/charts/meters";
import { drawButton } from "./kit/display/button";
import { drawEmptyState, drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawMoney } from "./money";
import { timeLeft } from "./talk/quest-log";
import { type CanvasUI, palette } from "./toolkit";

/** Goods that the station asks for because its shelves lack them (#1438). */
export interface ShopOrder {
  readonly id: string;
  readonly definition: InventoryDefinition;
  readonly quantity: number;
  readonly credits: number;
  readonly state: "open" | "mine" | "taken";
  /** Mine: on the cargo grid of the docked ship. */
  readonly have: number;
  /** Mine: where the rest lies that is aboard and not on the grid. */
  readonly elsewhere?: string;
  /** Mine: seconds left to bring it. */
  readonly leftS?: number;
  /** Why it cannot be taken or handed over now. */
  readonly refusal?: string;
}
export interface ShopOrderActions {
  take(id: string): void;
  deliver(id: string): void;
  drop(id: string): void;
}

const ICON = 64;
export const orderReady = (order: ShopOrder) =>
  order.state === "mine" && order.have >= order.quantity;
/** The orders of a counter: what to bring, what it pays, and the next step as a button. Returns the
 * height used. */
export function drawShopOrders(
  ui: CanvasUI,
  r: Rect,
  orders: readonly ShopOrder[],
  p: {
    readonly block?: string;
    readonly pending: boolean;
    readonly hours: number;
    /** The order whose "give up" was pressed once. */
    readonly asking: string;
    ask(id: string): void;
    readonly actions: ShopOrderActions;
  },
) {
  if (!orders.length) {
    drawEmptyState(
      ui,
      "shop-orders-empty",
      { ...r, h: 200 },
      {
        icon: "cargo",
        title: "Nothing is asked for now",
        detail:
          "When the shelves run short of ore or metal, the station asks for it here. It looks once an hour.",
      },
    );
    return 200;
  }
  const h = controlHeight(ui, "lg"),
    narrow = r.w < 560;
  let y = r.y;
  for (const order of orders) {
    const mine = order.state === "mine",
      ready = orderReady(order),
      name = order.definition.name.toLowerCase(),
      line =
        order.state === "taken"
          ? "Somebody is on the way with it."
          : ready
            ? "All of it is on your cargo grid."
            : mine
              ? (order.elsewhere ??
                "Put it into a container on the cargo grid of your ship and dock here.")
              : `Bring it in a container on the cargo grid of your docked ship, within ${p.hours} hours.`,
      textX = r.x + 16 + ICON + 14,
      textW = r.x + r.w - 16 - textX,
      lines = clampLines(ui, line, textW, 3, 15).lines,
      buttonsY = Math.max(ICON + 28, 70 + lines.length * 19 + (mine ? 30 : 0)),
      cardH = buttonsY + (order.state === "taken" ? 0 : h + 14),
      card = { x: r.x, y, w: r.w, h: cardH };
    drawSurface(ui, card, { kind: "raised", active: mine });
    drawInventoryIcon(ui, order.definition, {
      x: card.x + 16,
      y: card.y + 14,
      w: ICON,
      h: ICON,
    });
    drawText(ui, `Bring ${order.quantity} kg of ${name}`, textX, card.y + 14, {
      size: 18,
      width: textW,
      color: order.state === "taken" ? palette.muted : palette.text,
    });
    const pays = drawText(ui, "Pays", textX, card.y + 40, {
      size: 15,
      color: palette.muted,
    });
    const money = drawMoney(
      ui,
      CREDITS,
      order.credits,
      textX + pays + 12,
      card.y + 39,
      { size: 16 },
    );
    if (mine && order.leftS !== undefined)
      drawText(
        ui,
        timeLeft(order.leftS),
        textX + pays + money + 32,
        card.y + 40,
        { size: 15, color: palette.gold },
      );
    lines.forEach((text, n) =>
      drawText(ui, text, textX, card.y + 66 + n * 19, {
        size: 15,
        face: "body",
        color: ready
          ? palette.green
          : mine && order.elsewhere
            ? palette.gold
            : palette.muted,
        width: textW,
      }),
    );
    if (mine) {
      const barW = Math.min(260, textW - 120),
        barY = card.y + 74 + lines.length * 19;
      drawMeterBar(
        ui,
        { x: textX, y: barY, w: barW, h: 8 },
        order.have / order.quantity,
        ready ? palette.green : palette.blue,
      );
      drawText(
        ui,
        `${order.have} of ${order.quantity} kg`,
        textX + barW + 12,
        barY - 4,
        { size: 14, color: palette.text },
      );
    }
    y += cardH + 10;
    if (order.state === "taken") continue;
    const at = {
      x: narrow ? card.x + 16 : textX,
      y: card.y + buttonsY,
      w: 0,
      h,
    };
    const whole = narrow ? card.w - 32 : Math.min(470, textW),
      w = mine ? (whole - 10) / 2 : Math.min(260, whole),
      block =
        p.block ??
        order.refusal ??
        (mine && !ready ? "Not on the cargo grid yet" : undefined);
    drawButton(
      ui,
      `shop-order-${order.id}`,
      block ?? (mine ? "Hand it over" : "Take the order"),
      { ...at, w },
      () => (mine ? p.actions.deliver(order.id) : p.actions.take(order.id)),
      { variant: "primary", pending: p.pending, disabled: !!block },
    );
    if (!mine) continue;
    const sure = p.asking === order.id;
    drawButton(
      ui,
      `shop-order-drop-${order.id}`,
      sure ? "Yes, give it up" : "Give it up",
      { ...at, x: at.x + w + 10, w },
      () => (sure ? p.actions.drop(order.id) : p.ask(order.id)),
      {
        variant: sure ? "danger" : "secondary",
        pending: p.pending,
        description: "Give up this order. Somebody else can take it then.",
      },
    );
  }
  return y - r.y - 10;
}
