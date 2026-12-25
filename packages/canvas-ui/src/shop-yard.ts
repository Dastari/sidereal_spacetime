/** The Ships page of the Ship Hall (#1036): the small ships the yard builds out of the metal in the
 * shops, which of them is ready, and what the next one waits for. */
import { CREDITS } from "@sidereal/content/currencies";
import { drawMeterBar } from "./kit/charts/meters";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawText, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawMoney } from "./money";
import { type CanvasUI, palette } from "./toolkit";

export interface YardShipView {
  readonly id: string;
  readonly name: string;
  /** "Shuttle, 8 × 4 m, Windarra Industrial". */
  readonly about: string;
  readonly price: number;
  /** Finished ones. */
  readonly stock: number;
  /** Share of the material that is in the next one, 0 to 1. */
  readonly built: number;
  /** Names of goods that the shops are short of. */
  readonly waitsFor: readonly string[];
}
/** A ship of the player at this station, as the yard looks at it. */
export interface YardOwnShip {
  readonly id: string;
  readonly name: string;
  readonly berth: string;
  /** What the yard pays now. */
  readonly credits: number;
  /** What it is worth to the yard, when the shops have less money than that. */
  readonly worth?: number;
  readonly damaged?: boolean;
  /** Empty crates that go with it. */
  readonly crates?: number;
  /** Why the yard does not take it now. */
  readonly refusal?: string;
}
const PAD = 14;
const credits = (n: number) => `${n.toLocaleString("en-US")} credits`;

/** Their own ships here. "Sell" opens what the yard says about one, and only the second button, with
 * the name of the ship on it, sells. Returns the height used. */
function drawOwnShips(
  ui: CanvasUI,
  r: Rect,
  ships: readonly YardOwnShip[],
  p: {
    readonly block?: string;
    readonly pending: boolean;
    /** The ship for which "Sell" was pressed. */
    readonly selling: string;
    readonly ask: (id: string) => void;
    readonly sell: (id: string, credits: number) => void;
  },
): number {
  const h = controlHeight(ui, "lg"),
    buttonW = 112;
  let y = 0;
  for (const ship of ships) {
    const open = p.selling === ship.id,
      name = nameText(ship.name);
    const said = !open
      ? []
      : clampLines(
          ui,
          ship.refusal
            ? `${ship.refusal}.`
            : [
                `The yard takes ${name} apart and pays ${credits(ship.credits)}`,
                ship.worth
                  ? `. It is worth ${credits(ship.worth)}, but the shops here have no more now. More comes in every day.`
                  : `: three quarters of what the metal in it is worth${ship.damaged ? ", less what mending it would take" : ""}.`,
                ship.crates
                  ? ` ${ship.crates === 1 ? "The empty crate" : `The ${ship.crates} empty crates`} in it go${ship.crates === 1 ? "es" : ""} with it.`
                  : "",
                " Things in its guns and drone bays, its covers and the material of your own lines wait for you at the Freight exchange. The fuel goes with the ship. You cannot get the ship back.",
              ].join(""),
          r.w - PAD * 2,
          12,
          15,
          "label",
        ).lines;
    const cardH =
      h + 16 + (open ? said.length * 19 + (ship.refusal ? 8 : h + 18) : 0);
    const top = r.y + y,
      x = r.x + PAD,
      w = r.w - PAD * 2;
    drawSurface(ui, { x: r.x, y: top, w: r.w, h: cardH }, { kind: "raised" });
    drawText(ui, ship.name, x, top + 9, {
      ...{ name: true, size: 17 },
      width: w - buttonW - 10,
    });
    drawText(ui, `Yours, at berth ${ship.berth}`, x, top + 30, {
      ...{ size: 14, color: palette.muted },
      width: w - buttonW - 10,
    });
    drawButton(
      ui,
      `shop-own-${ship.id}`,
      !open ? "Sell" : ship.refusal ? "Close" : "Keep it",
      { x: x + w - buttonW, y: top + 8, w: buttonW, h },
      () => p.ask(open ? "" : ship.id),
      { variant: "secondary" },
    );
    if (open) {
      said.forEach((line, i) =>
        drawText(ui, line, x, top + h + 16 + i * 19, {
          size: 15,
          color: ship.refusal ? palette.gold : palette.text,
        }),
      );
      if (!ship.refusal)
        drawButton(
          ui,
          `shop-own-sell-${ship.id}`,
          p.block ?? `Yes, sell ${name}`,
          {
            ...{ x, y: top + h + 22 + said.length * 19 },
            ...{ w: Math.min(320, w), h },
          },
          () => p.sell(ship.id, ship.credits),
          {
            variant: "danger",
            icon: "ship",
            pending: p.pending,
            disabled: !!p.block,
            reason: p.block,
          },
        );
    }
    y += cardH + 8;
  }
  return y;
}

/** Returns the height used. */
export function drawShopYard(
  ui: CanvasUI,
  r: Rect,
  ships: readonly YardShipView[],
  p: {
    /** Ships of the player at this station. */
    readonly own?: readonly YardOwnShip[];
    readonly selling: string;
    readonly askSell: (id: string) => void;
    readonly sell: (id: string, credits: number) => void;
    /** Why nothing can be bought here now. */
    readonly block?: string;
    readonly balance?: number;
    readonly pending: boolean;
    /** The ship for which "Buy" was pressed once. */
    readonly asking: string;
    readonly ask: (id: string) => void;
    readonly buy: (id: string, price: number) => void;
    /** Drawn above the ships. Returns its height. */
    readonly top?: (r: Rect) => number;
  },
): number {
  const w = Math.max(120, r.w - PAD * 2),
    x = r.x + PAD,
    h = controlHeight(ui, "lg");
  const intro = clampLines(
    ui,
    "The yard builds these out of the metal in the shops here, one after the other. A ship you buy is moored at a free berth of this station. Yours stays where it is.",
    r.w - 4,
    4,
    14,
    "label",
  ).lines;
  intro.forEach((line, i) =>
    drawText(ui, line, r.x + 2, r.y + i * 19, {
      size: 14,
      color: palette.muted,
    }),
  );
  let y = intro.length * 19;
  y += 10;
  if (p.top) y += p.top({ ...r, y: r.y + y }) + 10;
  if (p.own?.length)
    y += drawOwnShips(ui, { ...r, y: r.y + y }, p.own, {
      ...{ block: p.block, pending: p.pending, selling: p.selling },
      ...{ ask: p.askSell, sell: p.sell },
    });
  for (const ship of [...ships].sort(
    (a, b) => Number(b.stock > 0) - Number(a.stock > 0),
  )) {
    const status = ship.stock
      ? "Ready at the yard."
      : ship.waitsFor.length
        ? `${ship.built ? "Being built. " : ""}Waits for: ${ship.waitsFor.map(nameText).join(", ")}.`
        : ship.built
          ? "Being built."
          : "Not begun yet.";
    const lines = clampLines(ui, status, w, 2, 15, "label").lines;
    const barH = ship.stock ? 0 : 18;
    const cardH = 96 + lines.length * 19 + barH + h;
    const top = r.y + y;
    drawSurface(ui, { x: r.x, y: top, w: r.w, h: cardH }, { kind: "raised" });
    drawText(ui, ship.name, x, top + 14, { name: true, size: 19, width: w });
    drawText(ui, ship.about, x, top + 40, {
      size: 14,
      color: palette.muted,
      width: w,
    });
    drawMoney(ui, CREDITS, ship.price, x, top + 60, { size: 16 });
    let at = top + 84;
    lines.forEach((line, i) =>
      drawText(ui, line, x, at + i * 19, {
        size: 15,
        color: ship.stock ? palette.green : palette.text,
      }),
    );
    at += lines.length * 19;
    if (!ship.stock) {
      drawMeterBar(ui, { x, y: at + 2, w, h: 8 }, ship.built, palette.blue);
      at += barH;
    }
    const sure = p.asking === ship.id;
    const block =
      p.block ??
      (!ship.stock
        ? "None ready now"
        : (p.balance ?? 0) < ship.price
          ? "Not enough credits"
          : undefined);
    drawButton(
      ui,
      `shop-yard-${ship.id}`,
      block ?? (sure ? "Yes, buy this ship" : "Buy this ship"),
      { x, y: at, w: Math.min(280, w), h },
      () => (sure ? p.buy(ship.id, ship.price) : p.ask(ship.id)),
      {
        variant: "primary",
        icon: "ship",
        pending: p.pending,
        disabled: !!block,
        reason: block,
      },
    );
    y += cardH + 10;
  }
  return y - 10;
}
