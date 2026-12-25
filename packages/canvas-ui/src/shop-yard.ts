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
const PAD = 14;

/** Returns the height used. */
export function drawShopYard(
  ui: CanvasUI,
  r: Rect,
  ships: readonly YardShipView[],
  p: {
    /** Ships of the player at this station: "Curlew at berth N1". */
    readonly moored?: string;
    /** Why nothing can be bought here now. */
    readonly block?: string;
    readonly balance?: number;
    readonly pending: boolean;
    /** The ship for which "Buy" was pressed once. */
    readonly asking: string;
    readonly ask: (id: string) => void;
    readonly buy: (id: string, price: number) => void;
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
  if (p.moored) {
    drawText(ui, `Yours here: ${p.moored}`, r.x + 2, r.y + y, {
      size: 15,
      width: r.w - 4,
    });
    y += 21;
  }
  y += 10;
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
