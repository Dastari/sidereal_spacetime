import { CREDITS, moneyText } from "@sidereal/content/currencies";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { drawInventoryIcon } from "./inventory";
import { drawMeterBar } from "./kit/charts/meters";
import { drawButton } from "./kit/display/button";
import { drawEmptyState, drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawText, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawMoney } from "./money";
import { timeLeft } from "./talk/quest-log";
import { type CanvasUI, palette } from "./toolkit";

/** Goods that the station asks for because its shelves lack them, or a sealed crate that somebody has to
 * bring to another one (#1438). */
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
  /** A sealed crate. `have` is all of it once it stands ready at the station it goes to. */
  readonly haul?: {
    /** The station it goes to. */
    readonly to: string;
    /** One ship's whole trip. Missing when the fare cannot be quoted. */
    readonly trip?: {
      readonly gate?: string;
      readonly fare: number;
      readonly crossings: number;
      readonly shipClass?: string;
      readonly shared?: { readonly reward: number; readonly crates: number };
    };
    readonly carried?: boolean;
    readonly deposit: number;
    /** Its floor, "1 × 1 m". */
    readonly size: string;
    /** Theirs, and this is not where it goes. `back`: here it can still be given back. */
    readonly away?: boolean;
    readonly back?: boolean;
  };
}
export interface ShopOrderActions {
  take(id: string): void;
  deliver(id: string, byHand?: boolean): void;
  drop(id: string): void;
}

const ICON = 64;
const NONE = {
  orders: {
    title: "Nothing is asked for now",
    detail:
      "When the shelves run short of ore or metal, the station asks for it here. It looks once an hour.",
  },
  hauls: {
    title: "No crate waits for now",
    detail:
      "When this station has plenty of what another one lacks, sealed crates wait here for somebody who takes them there.",
  },
};
function tripLines({ haul, state, credits }: ShopOrder) {
  if (!haul || state !== "open") return [];
  const { trip } = haul;
  if (!trip)
    return [
      {
        text: "Gate fare unknown\nNet before fuel unknown",
        color: palette.gold,
      },
    ];
  const { fare, crossings, shipClass, shared } = trip;
  const net = (label: string, earned: number) => {
    const amount = earned - fare;
    return {
      text: `${label}   ${amount > 0 ? "+" : amount < 0 ? "−" : ""}${moneyText(CREDITS, Math.abs(amount))}${amount < 0 ? " · Loss" : ""}`,
      color: amount < 0 ? palette.red : palette.text,
    };
  };
  return [
    {
      text: crossings
        ? `Gate fare ${moneyText(CREDITS, fare)} · Class ${shipClass} · ${crossings === 1 ? "Per ship" : crossings + " crossings"}`
        : "Same system · No gate fare",
      color: palette.text,
    },
    { text: "Net before fuel (estimate)", color: palette.muted },
    net("This crate alone", credits),
    ...(shared
      ? [net(`${shared.crates} crates on one ship`, shared.reward)]
      : []),
  ];
}
function haulLine({ haul, state }: ShopOrder, ready: boolean) {
  const { size, back, away, trip } = haul!,
    to = nameText(haul!.to);
  if (state !== "mine")
    return [
      trip?.gate && `Via ${nameText(trip.gate)}.`,
      `Sealed crate, ${size} on the cargo grid. You lose the deposit if the crate is lost or late.`,
    ]
      .filter(Boolean)
      .join(" ");
  if (haul!.carried)
    return "You’re carrying this sealed crate. Hand it to the freight clerk.";
  if (ready) return "The crate stands on your cargo grid.";
  if (back)
    return `Fly it to ${to} and hand it over there. As long as you are docked here, you can give it back for the whole deposit.`;
  return away
    ? `Fly it to ${to} and hand it over there. If you give it up, the goods are yours and the deposit is gone.`
    : "Carry this sealed crate to the clerk or leave it on your docked ship’s cargo grid.";
}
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
    /** This counter gives out crates instead of asking for goods. */
    readonly hauls?: boolean;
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
        ...NONE[p.hauls ? "hauls" : "orders"],
      },
    );
    return 200;
  }
  const h = ui.phone ? 48 : controlHeight(ui, "lg"),
    narrow = r.w < 560;
  let y = r.y;
  for (const order of orders) {
    const mine = order.state === "mine",
      ready = orderReady(order),
      name = order.definition.name.toLowerCase(),
      { haul } = order,
      line = haul
        ? haulLine(order, ready)
        : order.state === "taken"
          ? "Somebody is on the way with it."
          : ready
            ? "All of it is on your cargo grid."
            : mine
              ? (order.elsewhere ??
                "Put it into a container on the cargo grid of your ship and dock here.")
              : `Bring it in a container on the cargo grid of your docked ship, within ${p.hours} hours.`,
      textX = r.x + 16 + ICON + 14,
      textW = r.x + r.w - 16 - textX,
      title = clampLines(
        ui,
        haul
          ? `${order.quantity} kg of ${name} to ${nameText(haul.to)}`
          : `Bring ${order.quantity} kg of ${name}`,
        textW,
        2,
        18,
        "label",
      ).lines,
      payY = 40 + (title.length - 1) * 22,
      timed = mine && order.leftS !== undefined,
      under = narrow && order.state !== "taken",
      lineX = under ? r.x + 16 : textX,
      lineW = under ? r.w - 32 : textW,
      lines = clampLines(ui, line, lineW, 6, 15).lines,
      payTop = under && haul ? Math.max(ICON + 26, payY) : payY,
      amounts = haul
        ? [
            `Reward +${moneyText(CREDITS, order.credits)}`,
            `Refundable deposit ${moneyText(CREDITS, haul.deposit)}`,
            `On delivery ${moneyText(CREDITS, haul.deposit + order.credits)}`,
          ]
        : [],
      moneyLines = haul
        ? clampLines(
            ui,
            amounts.join(narrow ? "\n" : "   ·   "),
            lineW,
            6,
            15,
            "label",
          ).lines
        : [],
      estimate = tripLines(order).flatMap(({ text, color }) =>
        clampLines(ui, text, lineW, 5, 15, "label").lines.map((line) => ({
          text: line,
          color,
        })),
      ),
      lineY = haul
        ? payTop +
          4 +
          (moneyLines.length + estimate.length + Number(timed)) * 22
        : under
          ? Math.max(ICON + 26, payY + 28 + Number(timed) * 22)
          : payY + 26,
      buttonsY = Math.max(
        ICON + 28,
        lineY + lines.length * 19 + 8 + (mine && !haul ? 30 : 0),
      ),
      canDrop = mine && !haul?.carried,
      stacked = narrow && canDrop,
      cardH =
        buttonsY +
        (order.state === "taken" ? 0 : h + 14 + (stacked ? h + 8 : 0)),
      card = { x: r.x, y, w: r.w, h: cardH };
    drawSurface(ui, card, { kind: "raised", active: mine });
    drawInventoryIcon(ui, order.definition, {
      x: card.x + 16,
      y: card.y + 14,
      w: ICON,
      h: ICON,
    });
    title.forEach((text, n) =>
      drawText(ui, text, textX, card.y + 14 + n * 22, {
        size: 18,
        width: textW,
        color: order.state === "taken" ? palette.muted : palette.text,
      }),
    );
    let spot = { x: textX, y: card.y + payY };
    if (haul) {
      spot = { x: lineX, y: card.y + payTop };
      for (const text of moneyLines) {
        drawText(ui, text, spot.x, spot.y, {
          size: 15,
          width: lineW,
          color: palette.text,
        });
        spot.y += 22;
      }
      for (const { text, color } of estimate) {
        drawText(ui, text, spot.x, spot.y, { size: 15, width: lineW, color });
        spot.y += 22;
      }
    } else {
      const said = drawText(ui, "Pays", spot.x, spot.y, {
        size: 15,
        color: palette.muted,
      });
      const paid = drawMoney(
        ui,
        CREDITS,
        order.credits,
        spot.x + said + 12,
        spot.y - 1,
        { size: 16 },
      );
      if (narrow) spot.y += 22;
      else spot.x += said + 12 + paid + 20;
    }
    if (mine && order.leftS !== undefined)
      drawText(ui, timeLeft(order.leftS), spot.x, spot.y, {
        size: 15,
        color: palette.gold,
      });
    lines.forEach((text, n) =>
      drawText(ui, text, lineX, card.y + lineY + n * 19, {
        size: 15,
        face: "body",
        color: ready
          ? palette.green
          : mine && order.elsewhere
            ? palette.gold
            : palette.muted,
        width: lineW,
      }),
    );
    if (mine && !haul) {
      const barW = Math.min(260, lineW - 120),
        barY = card.y + lineY + 8 + lines.length * 19;
      drawMeterBar(
        ui,
        { x: lineX, y: barY, w: barW, h: 8 },
        order.have / order.quantity,
        ready ? palette.green : palette.blue,
      );
      drawText(
        ui,
        `${order.have} of ${order.quantity} kg`,
        lineX + barW + 12,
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
      w =
        stacked || (narrow && !canDrop)
          ? whole
          : canDrop
            ? (whole - 10) / 2
            : Math.min(260, whole),
      block =
        p.block ??
        order.refusal ??
        (haul?.away
          ? `On the way to ${nameText(haul.to)}`
          : mine && !ready
            ? haul
              ? "Bring the sealed crate"
              : "Not on the cargo grid yet"
            : undefined);
    drawButton(
      ui,
      `shop-order-${order.id}`,
      block ??
        (haul?.carried
          ? "Hand over crate"
          : mine
            ? "Hand it over"
            : haul
              ? "Take the crate"
              : "Take the order"),
      { ...at, w },
      () =>
        haul?.carried
          ? p.actions.deliver(order.id, true)
          : mine
            ? p.actions.deliver(order.id)
            : p.actions.take(order.id),
      { variant: "primary", pending: p.pending, disabled: !!block },
    );
    if (!canDrop) continue;
    const sure = p.asking === order.id;
    drawButton(
      ui,
      `shop-order-drop-${order.id}`,
      haul?.back
        ? sure
          ? "Yes, give it back"
          : "Give it back"
        : sure
          ? haul
            ? "Yes, lose the deposit"
            : "Yes, give it up"
          : "Give it up",
      stacked ? { ...at, y: at.y + h + 8, w } : { ...at, x: at.x + w + 10, w },
      () => (sure ? p.actions.drop(order.id) : p.ask(order.id)),
      {
        variant: sure ? "danger" : "secondary",
        pending: p.pending,
        description: haul
          ? haul.back
            ? "The crate goes back on the shelf and you get your deposit."
            : "The seal opens. The goods are yours, and the deposit is gone."
          : "Give up this order. Somebody else can take it then.",
      },
    );
  }
  return y - r.y - 10;
}
