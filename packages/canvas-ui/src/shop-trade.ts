/** What a shop says about its stock (#998): the next ship, what is short, what it can pay. */
import { drawButton, labelSize } from "./kit/display/button";
import { clampLines, drawText, nameText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import type { ShopGood, ShopView } from "./shop-parts";
import { type CanvasUI, palette } from "./toolkit";

export interface ShopTrade {
  readonly captainNews?: string;
  /** The next ship with goods of the kind this shop sells. */
  readonly ship?: {
    readonly name: string;
    /** "in 2 h 10 min". */
    readonly when: string;
    /** How many of the goods here it brings. Undefined until it is loaded. */
    readonly brings?: number;
    /** The one before it was shot down, or it was attacked itself and comes later. */
    readonly news?: "lost" | "late";
  };
  /** Names of what is sold out. */
  readonly short: readonly string[];
  /** Sections whose goods the shop pays most for now. */
  readonly wanted: readonly string[];
  /** What this station lacks and pays more for than others, and which station has it (#1441). */
  readonly lacks?: { readonly goods: readonly string[]; readonly at: string };
  /** What the shops of the station can pay together, credits. */
  readonly purse?: number;
}
const number = (n: number) => n.toLocaleString("en-AU");
const some = (names: readonly string[], most = 3) =>
  names.length > most
    ? `${names.slice(0, most).join(", ")} and ${names.length - most} more`
    : names.join(", ");

export function tradeLines(trade: ShopTrade, mode: "buy" | "sell"): string[] {
  const { ship, short, wanted, purse, lacks } = trade;
  if (mode === "sell")
    return [
      ...(purse === undefined
        ? []
        : [`The shops can pay ${number(purse)} credits now, more later`]),
      ...(lacks?.goods.length
        ? [
            `Pays well for ${some(lacks.goods.map((g) => g.toLowerCase()))}${lacks.at && ` from ${nameText(lacks.at)}`}`,
          ]
        : []),
      ...(wanted.length ? [`Pays most for: ${some(wanted)}`] : []),
    ];
  const cargo =
    ship?.brings === undefined
      ? ""
      : ship.brings
        ? `, with ${ship.brings} of the goods here`
        : ", with nothing for this shop";
  return [
    ...(!ship
      ? []
      : ship.news === "lost"
        ? [
            `The ${ship.name.toLowerCase()} was lost. The next one comes ${ship.when}`,
          ]
        : [
            `${ship.name} ${ship.news === "late" ? "held up, now " : ""}${ship.when}${cargo}`,
          ]),
    ...(trade.captainNews ? [trade.captainNews] : []),
    ...(short.length ? [`Sold out: ${some(short.map(nameText))}`] : []),
  ];
}

const LINE = 19;
/** Two quiet lines above the goods; one on a low screen. Returns the height used. */
export function drawShopTrade(
  ui: CanvasUI,
  r: Omit<Rect, "h">,
  trade: ShopTrade,
  mode: "buy" | "sell",
  options: { low: boolean; call?: () => void; callBlocked?: boolean },
): number {
  const lines = tradeLines(trade, mode).slice(0, options.low ? 1 : 2);
  let { w } = r,
    least = 0;
  if (options.call && mode === "buy" && !options.low) {
    least = ui.pointerType === "touch" ? 44 : 30;
    const label = "Call the ship",
      width = textWidth(ui, label, labelSize(least)) + 28;
    w -= width + 12;
    drawButton(
      ui,
      "shop-call-ship",
      label,
      { x: r.x + r.w - width, y: r.y, w: width, h: least },
      options.call,
      {
        variant: "secondary",
        disabled: options.callBlocked,
        description: "For testers: the next ship comes within two minutes",
      },
    );
  }
  // A narrow screen gets a second row for the last one, so nothing of it is cut off.
  const rows = lines.flatMap((text, i) =>
    clampLines(
      ui,
      text,
      w - 2,
      i && !options.low ? 2 : 1,
      14,
      "label",
    ).lines.map((line) => ({ line, i })),
  );
  rows.forEach(({ line, i }, row) =>
    drawText(ui, line, r.x + 2, r.y + 2 + row * LINE, {
      size: 14,
      color: i ? palette.muted : palette.text,
      width: w,
    }),
  );
  return Math.max(least, rows.length * LINE);
}

/** What the details of one good say about its shelf and its price. */
export function stockNotes(
  good: ShopGood,
  trade: ShopTrade | undefined,
): { text: string; tone: "plain" | "dear" | "cheap" }[] {
  if (good.soldAt || !trade) return [];
  const ship = trade.ship;
  const coming = good.coming
    ? `${number(good.coming)} on the ${ship!.name.toLowerCase()}, ${ship!.when}.`
    : good.left === 0 && !good.origin && ship?.brings !== undefined
      ? `Not on the next ${ship.name.toLowerCase()}.`
      : "";
  const change = good.usual ? good.price / good.usual : 1;
  return [
    ...(coming ? [{ text: coming, tone: "plain" as const }] : []),
    ...(change > 1.02
      ? [
          {
            text: `Dearer than usual: few are left.`,
            tone: "dear" as const,
          },
        ]
      : change < 0.98
        ? [
            {
              text: "Cheaper than usual: there are many.",
              tone: "cheap" as const,
            },
          ]
        : []),
  ];
}
