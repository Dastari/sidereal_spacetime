/** The Ships page of the Ship Hall (#1036): the player's own ships here, the small ships the yard builds
 * out of the metal in the shops, what each can do beside another, and what is missing to buy one. */
import { CREDITS } from "@sidereal/content/currencies";
import type { HullPlanStatus } from "@sidereal/sim/hull-plans";
import type { ShipFacts } from "@sidereal/sim/ship-facts";
import {
  drawHullOutline,
  drawShipPicture,
  type ShipPicture,
} from "./hull-outline";
import { drawMeterBar } from "./kit/charts/meters";
import { drawFactList, factListHeight } from "./kit/data/facts";
import { drawButton } from "./kit/display/button";
import { calloutHeight, drawCallout, drawSurface } from "./kit/display/card";
import type { CalloutProps } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawText, nameText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawMoney } from "./money";
import { shipFactLine, shipFactRows } from "./ship-compare";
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
  readonly picture?: ShipPicture;
  /** What the shops can pay for an old ship once this one is bought. Without it: enough. */
  readonly thenPays?: number;
  readonly facts?: ShipFacts;
}
/** A ship of the player at this station, as the yard looks at it. */
export interface YardOwnShip {
  readonly id: string;
  readonly name: string;
  readonly berth: string;
  /** What the yard pays now. Nothing for a ship it never buys. */
  readonly credits: number;
  /** What it is worth to the yard, when the shops have less money than that. */
  readonly worth?: number;
  readonly damaged?: boolean;
  /** Empty crates that go with it. */
  readonly crates?: number;
  /** Why the yard does not take it now. */
  readonly refusal?: string;
  readonly facts?: ShipFacts;
  readonly picture?: ShipPicture;
}
export interface ShopYardOptions {
  /** Ships of the player at this station. */
  readonly own?: readonly YardOwnShip[];
  /** How many ships they have anywhere, and how many they may have. */
  readonly fleet?: HullPlanStatus["fleet"];
  /** Ways to earn the price, one sentence each. */
  readonly earn?: readonly string[];
  /** The ship that was chosen to compare the others with; one of their own otherwise. */
  readonly than: string;
  readonly compare: (id: string) => void;
  /** To the hull plans, which larger ships need. */
  readonly plans?: () => void;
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
  /** The card of a station of one's own: above the ships for whoever has one or may buy one, and
   * below them for the rest. Draws it and returns its height. */
  readonly station?: {
    readonly first: boolean;
    readonly draw: (r: Rect) => number;
  };
}
/** What the yard pays when its shops have the money. */
const worth = (ship: YardOwnShip) => ship.worth ?? ship.credits;
const PAD = 14;
const LINE = 19;
const credits = (n: number) => `${n.toLocaleString("en-US")} credits`;

/** Text that has been wrapped, so that a card can be measured before it is drawn. */
interface Said {
  readonly lines: readonly string[];
  readonly color: string;
}
const say = (
  ui: CanvasUI,
  text: string,
  w: number,
  color: string = palette.text,
  most = 8,
): Said => ({
  lines: text ? clampLines(ui, text, w, most, 15, "label").lines : [],
  color,
});
const heightOf = (all: readonly Said[]) =>
  all.reduce((sum, { lines }) => sum + lines.length * LINE, 0);
function drawSaid(ui: CanvasUI, all: readonly Said[], x: number, y: number) {
  for (const { lines, color } of all)
    for (const line of lines) {
      drawText(ui, line, x, y, { size: 15, color });
      y += LINE;
    }
}
function drawTitle(ui: CanvasUI, r: Rect, title: string, note = "") {
  const w = drawText(ui, title, r.x + 2, r.y, { size: 17, face: "title" });
  if (!note) return 28;
  // Beside the title, or under it where the shop is narrow.
  const below = textWidth(ui, note, 14) > r.w - w - 24;
  drawText(ui, note, below ? r.x + 2 : r.x + r.w - 2, r.y + (below ? 23 : 2), {
    ...{ size: 14, align: below ? "left" : "right", color: palette.muted },
    width: r.w - 4,
  });
  return below ? 48 : 28;
}

/** The picture of a card from above, and where the text beside it begins. */
function layoutHead(r: Rect, facts?: ShipFacts) {
  const narrow = r.w < 520,
    picture = facts
      ? { w: narrow ? 100 : 190, h: narrow ? 72 : 104 }
      : undefined;
  return {
    narrow,
    picture,
    textX: r.x + PAD + (picture ? picture.w + 14 : 0),
    textW: Math.max(90, r.w - PAD * 2 - (picture ? picture.w + 14 : 0)),
  };
}

/** The length of a box of this shape that holds the ship from above. */
const spanM = (
  { w, h }: { w: number; h: number },
  { picture, facts }: Pick<YardOwnShip, "picture" | "facts">,
) => {
  const size = picture ?? facts;
  return size ? Math.max(size.lengthM, (size.beamM * w) / h) : 0;
};
/** The ship from above, all of them to one scale: a longer ship is a longer picture. */
function drawPicture(
  ui: CanvasUI,
  r: Rect,
  ship: Pick<YardOwnShip, "picture"> & { facts: ShipFacts },
  /** What the box spans. */
  widestM: number,
  faint = false,
) {
  const k = r.w / widestM,
    { facts, picture } = ship;
  if (picture && drawShipPicture(ui, r, picture, k, faint)) return;
  const [w, h] = [facts.lengthM * k, facts.beamM * k];
  drawHullOutline(
    ui,
    { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h },
    facts.outline,
    faint ? palette.muted : palette.gold,
  );
}

/** Their own ships here. "Sell" opens what the yard says about one, and only the second button, with
 * the name of the ship on it, sells. Returns the height used. */
function drawOwnShips(
  ui: CanvasUI,
  r: Rect,
  ships: readonly YardOwnShip[],
  p: ShopYardOptions,
  widestM: number,
  than?: string,
): number {
  const h = controlHeight(ui, "lg");
  let y = 0;
  for (const ship of ships) {
    const open = p.selling === ship.id && !ship.refusal,
      name = nameText(ship.name),
      top = r.y + y,
      { narrow, picture, textX, textW } = layoutHead(r, ship.facts),
      w = r.w - PAD * 2,
      x = r.x + PAD;
    const beside = [
      say(ui, `Yours, at berth ${ship.berth}`, textW, palette.muted, 1),
      ...(ship.facts
        ? [say(ui, shipFactLine(ship.facts), textW, palette.text, 4)]
        : []),
    ];
    const under = [
      ...(ship.refusal && worth(ship)
        ? [
            say(
              ui,
              `It is worth ${credits(worth(ship))} to the yard, but cannot be sold now:`,
              w,
            ),
          ]
        : []),
      ship.refusal
        ? say(ui, `${ship.refusal}.`, w, palette.gold)
        : open
          ? say(
              ui,
              [
                `The yard takes ${name} apart and pays ${credits(ship.credits)}`,
                ship.worth
                  ? `. It is worth ${credits(ship.worth)}, but the shops here have no more now. More comes in every day.`
                  : `: three quarters of what the metal in it is worth${ship.damaged ? ", less what mending it would take" : ""}.`,
                ship.crates
                  ? ` ${ship.crates === 1 ? "The empty crate" : `The ${ship.crates} empty crates`} in it go${ship.crates === 1 ? "es" : ""} with it.`
                  : "",
                " Things in its guns and drone bays, its covers and the material of your own lines wait for you at the Freight exchange. The fuel goes with the ship. You cannot get the ship back.",
              ].join(""),
              w,
              palette.text,
              12,
            )
          : say(ui, `The yard pays ${credits(ship.credits)} for it.`, w),
    ];
    const buttons: Parameters<typeof drawButtons>[3] = [];
    if (ship.facts && ship.id !== than)
      buttons.push({
        id: `shop-compare-${ship.id}`,
        label: "Compare with this",
        run: () => p.compare(ship.id),
      });
    if (!ship.refusal)
      buttons.push({
        id: `shop-own-${ship.id}`,
        label: open ? "Keep it" : "Sell",
        run: () => p.askSell(open ? "" : ship.id),
      });
    if (open)
      buttons.push({
        id: `shop-own-sell-${ship.id}`,
        label: p.block ?? `Yes, sell ${name}`,
        run: () => p.sell(ship.id, ship.credits),
        options: {
          ...{ variant: "danger", icon: "ship", pending: p.pending },
          ...{ disabled: !!p.block, reason: p.block },
        },
      });
    const headH = Math.max(picture?.h ?? 0, 24 + heightOf(beside)),
      underH = heightOf(under),
      buttonsH = buttonsHeight(buttons.length, narrow, h),
      cardH = 12 + headH + 8 + underH + buttonsH + 12;
    drawSurface(ui, { x: r.x, y: top, w: r.w, h: cardH }, { kind: "raised" });
    if (picture && ship.facts)
      drawPicture(
        ui,
        { ...picture, x, y: top + 12 },
        { ...ship, facts: ship.facts },
        widestM,
      );
    drawText(ui, ship.name, textX, top + 10, {
      ...{ name: true, size: 18, width: textW },
    });
    drawSaid(ui, beside, textX, top + 36);
    drawSaid(ui, under, x, top + 12 + headH + 8);
    drawButtons(
      ui,
      { x, y: top + 12 + headH + 8 + underH + 8, w, h },
      narrow,
      buttons,
    );
    y += cardH + 10;
  }
  return y;
}

const buttonsHeight = (count: number, narrow: boolean, h: number) =>
  !count ? 0 : 8 + (narrow ? count * (h + 8) - 8 : h);
/** One below the other on a phone, beside each other elsewhere. */
function drawButtons(
  ui: CanvasUI,
  r: Rect,
  narrow: boolean,
  buttons: {
    readonly id: string;
    readonly label: string;
    readonly run: () => void;
    readonly options?: Parameters<typeof drawButton>[5];
  }[],
) {
  const w = narrow ? r.w : Math.min(250, (r.w - 8 * 2) / 3);
  buttons.forEach(({ id, label, run, options }, i) =>
    drawButton(
      ui,
      id,
      label,
      narrow
        ? { ...r, y: r.y + i * (r.h + 8) }
        : { ...r, x: r.x + i * (w + 8), w },
      run,
      { variant: "secondary", ...options },
    ),
  );
}

/** Returns the height used. */
export function drawShopYard(
  ui: CanvasUI,
  r: Rect,
  ships: readonly YardShipView[],
  p: ShopYardOptions,
): number {
  const w = Math.max(120, r.w - PAD * 2),
    x = r.x + PAD,
    h = controlHeight(ui, "lg"),
    own = p.own ?? [],
    all = [...own, ...ships],
    // Without a choice: the ship they came with, or whichever of theirs lies here.
    than =
      all.find((s) => s.id === p.than && s.facts) ?? own.find((s) => s.facts),
    widestM = Math.max(
      1,
      ...all.map((s) => spanM(layoutHead(r, s.facts).picture ?? r, s)),
    ),
    balance = p.balance ?? 0,
    // The one that brings most when the new ship is theirs.
    trade = [...own].sort((a, b) => worth(b) - worth(a))[0],
    fleet = p.fleet,
    full = fleet && fleet.owned + fleet.building >= fleet.most,
    fullText = `You have ${fleet?.owned} ships${fleet?.building ? ` and one that is being built` : ""}, and ${fleet?.most} is the most`;
  let y = r.y;
  const note = (id: string, message: CalloutProps) => {
    const box = { ...r, y, h: calloutHeight(ui, r.w, message) };
    drawCallout(ui, id, box, message);
    y += box.h + 12;
  };
  const cheapest = Math.min(
    ...(ships.some((s) => s.stock) ? ships.filter((s) => s.stock) : ships).map(
      (s) => s.price,
    ),
  );
  if (full)
    note("shop-yard-full", {
      ...{ tone: "warning", title: `${fullText}.` },
      detail: "Sell one of them before you buy another.",
    });
  else if (balance < cheapest)
    note("shop-yard-earn", {
      title: `You have ${credits(balance)}. The cheapest ship ${ships.some((s) => s.stock) ? "that is ready" : "here"} costs ${credits(cheapest)}.`,
      detail: `For size M or larger, earn a hull plan. Ready ships need no level. ${(p.earn ?? []).join(" ")}`,
      ...(p.plans && { action: { label: "See the hull plans", run: p.plans } }),
    });
  const station = (first: boolean) => {
    if (p.station?.first === first) y += p.station.draw({ ...r, y }) + 10;
  };
  station(true);
  if (own.length) {
    y += drawTitle(
      ui,
      { ...r, y },
      "Your ships here",
      fleet ? `You own ${fleet.owned} of at most ${fleet.most} ships` : "",
    );
    y += drawOwnShips(ui, { ...r, y }, own, p, widestM, than?.id);
    y += 6;
  }

  y += drawTitle(ui, { ...r, y }, "Ships for sale");
  const intro = say(
    ui,
    `The yard builds these out of the metal in the shops here, one after the other. A ship you buy is moored at a free berth of this station, and yours stays where it is.${own.length ? " To change ships, buy the new one first, carry your things over, then sell the old one: the yard only takes a ship with nothing of yours left in it." : ""}`,
    r.w - 4,
    palette.muted,
  );
  drawSaid(ui, [intro], r.x + 2, y);
  y += heightOf([intro]) + 10;
  for (const ship of [...ships].sort(
    (a, b) => Number(b.stock > 0) - Number(a.stock > 0),
  )) {
    const { narrow, picture, textX, textW } = layoutHead(r, ship.facts),
      other = than && than.id !== ship.id ? than : undefined;
    const about = say(ui, ship.about, textW, palette.muted, 2);
    const status = say(
      ui,
      ship.stock
        ? "Ready at the yard."
        : ship.waitsFor.length
          ? `${ship.built ? "Being built. " : ""}Waits for: ${ship.waitsFor.map(nameText).join(", ")}.`
          : ship.built
            ? "Being built."
            : "Not begun yet.",
      w,
      ship.stock ? palette.green : palette.text,
      3,
    );
    const short = ship.price - balance,
      brings = trade ? Math.min(worth(trade), ship.thenPays ?? Infinity) : 0;
    const money = [
      ...(short > 0
        ? [say(ui, `You are ${credits(short)} short.`, w, palette.gold)]
        : []),
      ...(trade && brings
        ? [
            say(
              ui,
              `When it is yours, the yard buys your empty ${nameText(trade.name)} for ${credits(brings)}${brings < worth(trade) ? `, or for ${credits(worth(trade))} when the shops have more money, which comes in every day` : ""}. The change then costs you ${credits(Math.max(0, ship.price - brings))}.`,
              w,
              palette.muted,
            ),
          ]
        : []),
    ];
    const facts = ship.facts ? shipFactRows(ship.facts, other?.facts) : [],
      columns = { columns: narrow ? 1 : 2, size: 15 },
      factsW = w,
      factsH = facts.length ? factListHeight(ui, factsW, facts, columns) : 0,
      beside = other && facts.length ? 22 : 0;
    const sure = p.asking === ship.id;
    const block =
      p.block ??
      (full
        ? "You have enough ships"
        : !ship.stock
          ? "None ready now"
          : short > 0
            ? "Not enough credits"
            : undefined);
    const buttons: Parameters<typeof drawButtons>[3] = [
      {
        id: `shop-yard-${ship.id}`,
        label: block ?? (sure ? "Yes, buy this ship" : "Buy this ship"),
        run: () => (sure ? p.buy(ship.id, ship.price) : p.ask(ship.id)),
        options: {
          ...{ variant: "primary", icon: "ship", pending: p.pending },
          ...{ disabled: !!block, reason: block },
        },
      },
    ];
    if (ship.facts && than?.id !== ship.id)
      buttons.push({
        id: `shop-compare-${ship.id}`,
        label: "Compare with this",
        run: () => p.compare(ship.id),
      });
    const headH = Math.max(picture?.h ?? 0, 26 + heightOf([about]) + 28),
      barH = ship.stock ? 0 : 16,
      saidH = heightOf([status]) + barH + heightOf(money),
      buttonsH = buttonsHeight(buttons.length, narrow, h),
      cardH = 12 + headH + 8 + saidH + 8 + beside + factsH + buttonsH + 14;
    drawSurface(ui, { x: r.x, y, w: r.w, h: cardH }, { kind: "raised" });
    if (picture && ship.facts)
      drawPicture(
        ui,
        { ...picture, x, y: y + 12 },
        { ...ship, facts: ship.facts },
        widestM,
        !ship.stock,
      );
    drawText(ui, ship.name, textX, y + 11, {
      ...{ name: true, size: 19, width: textW },
    });
    drawSaid(ui, [about], textX, y + 38);
    drawMoney(ui, CREDITS, ship.price, textX, y + 42 + heightOf([about]), {
      size: 17,
    });
    let at = y + 12 + headH + 8;
    drawSaid(ui, [status], x, at);
    at += heightOf([status]);
    if (barH) {
      drawMeterBar(ui, { x, y: at + 2, w, h: 8 }, ship.built, palette.blue);
      at += barH;
    }
    drawSaid(ui, money, x, at);
    at += heightOf(money) + 8;
    if (beside && other) {
      drawText(ui, `Compared with ${nameText(other.name)}`, x, at + 2, {
        ...{ size: 14, color: palette.muted, width: w },
      });
      at += beside;
    }
    if (facts.length)
      at += drawFactList(ui, { x, y: at, w: factsW, h: 0 }, facts, columns);
    drawButtons(ui, { x, y: at + 8, w, h }, narrow, buttons);
    y += cardH + 10;
  }
  station(false);
  note("shop-yard-larger", {
    title: "The yard sells no ship above size S",
    detail:
      "Ships of size M, L and XL you design yourself in the ship builder, and drones build them out of your material. Each size needs its hull plan, which nobody can buy: you earn it.",
    ...(p.plans && {
      action: { label: "See the hull plans", run: p.plans },
    }),
  });
  return y - r.y - 12;
}
