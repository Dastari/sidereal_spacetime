import { createOptionList, type ChoiceOption } from "./kit/choices/options";
import { createDialog } from "./kit/overlays/dialog";
import type { OwnStationActions, OwnStationView } from "./shop-own-station";
import {
  CREDITS,
  type Currency,
  currencyInfo,
  moneyText,
} from "@sidereal/content/currencies";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { ItemQuality } from "@sidereal/content/item-rolls";
import { shipPart } from "@sidereal/content/ship-part-items";
import { drawnSizeM } from "@sidereal/content/ship-part-sizes";
import { BODY_HEIGHT_M } from "@sidereal/sim/body";
import { uiTheme } from "@sidereal/ui/theme";
import type { CharacterCosmetics } from "./character-sheet";
import type { InventoryState } from "./inventory";
import { drawMeterBar } from "./kit/charts/meters";
import { drawButton, labelSize } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { clampLines, drawText, nameText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawMoney } from "./money";
import type { HullPlanStatus } from "@sidereal/sim/hull-plans";
import type { ShopJob, ShopJobActions } from "./shop-jobs";
import type { ShopOrder, ShopOrderActions } from "./shop-orders";
import type { UsedPiece } from "./shop-second-hand";
import type { ShopTrade } from "./shop-trade";
import type { YardOwnShip, YardShipView } from "./shop-yard";
import { type CanvasUI, type GridNavigation, palette, rgba } from "./toolkit";

/** One good on the shelf: a model in one quality. */
export interface ShopGood {
  readonly definition: InventoryDefinition;
  readonly quality: ItemQuality;
  readonly section: string;
  /** For one, in the money of the shop. */
  readonly price: number;
  /** What it costs with a full shelf. */
  readonly usual?: number;
  /** Units on the next ship. */
  readonly coming?: number;
  /** Source and shipping report for an empty shelf. */
  readonly origin?: string;
  /** Units left now, and the most one purchase may take. */
  readonly left: number;
  /** Item level, for goods that have one. */
  readonly level?: number;
  /** Chits the customer must have earned in all before it is for sale. */
  readonly opensAt?: number;
  /** Too heavy to carry; it is delivered. */
  readonly freight?: boolean;
  /** Where such goods wait on this station. */
  readonly freightAt?: string;
  /** For sale, but not on show in the room. */
  readonly unshown?: boolean;
  /** Not for sale here: the shop that has it, "Ship Hall, deck 2". */
  readonly soldAt?: string;
  /** The customer stands at a shelf with something else on it: this is only sold at the counter. */
  readonly counterOnly?: boolean;
  /** What another station pays for it (#1441), and how old that news is. */
  readonly news?: string;
  /** Ore and metal go by the kilogram, straight into the crates of a docked ship (#1441). */
  readonly bulk?: {
    /** Kilograms that these crates have room for. None: only by hand, a few at a time. */
    readonly room: number;
    /** What the shelf and the money allow of that. */
    readonly most: number;
    readonly credits: (units: number) => number;
  };
}
export interface ShopResale {
  readonly itemId: string;
  readonly definition: InventoryDefinition;
  readonly credits: number;
  /** Why the shop does not take it now. */
  readonly refusal?: string;
  /** For goods in a docked ship (#1241): where they lie, or where they have to go first. */
  readonly cargo?: string;
  /** Ore and metal are sold by the kilogram (#924); `credits` is then for the most it takes. */
  readonly bulk?: {
    readonly have: number;
    /** What the shop has room and money for. */
    readonly most: number;
    readonly credits: (units: number) => number;
  };
}
export type ShopAccent = "cyan" | "amber" | "magenta" | "green" | "white";
/** What every window at a counter knows. */
export interface ShopFront {
  /** The one name of this shop: in its window, over its door, on the map and in every tip (#2528). */
  readonly name: string;
  /** How things stand at a counter that is no shop: "Free to go". */
  readonly sign?: string;
  readonly icon: KitIcon;
  readonly accent: ShopAccent;
  /** The money this counter takes. Without it: credits. */
  readonly currency?: Currency;
  /** What the customer has of it. Undefined while the wallet is not known. */
  readonly balance?: number;
  /** Nothing costs money here: no purse on the front. */
  readonly free?: boolean;
  /** Why nothing can be done here now. */
  readonly closed?: string;
  readonly connected: boolean;
  /** An order is on its way to the server. */
  readonly pending: boolean;
  readonly notice?: {
    readonly text: string;
    readonly tone: "success" | "danger";
  };
  /** Back to the person who serves here, while the talk with them waits. */
  readonly talk?: () => void;
  /** What this counter does besides selling. */
  readonly service?: {
    readonly label: string;
    /** For a narrow window. */
    readonly short: string;
    readonly run: () => void;
  };
}
export interface ShopDelivery {
  gunFit?: string;
  label: string;
  blocked: boolean;
  explanation?: string;
  choices?: readonly (ChoiceOption & { chosen: boolean })[];
  choose?: (shipId: string) => void;
  retry?: () => void;
}

/** The same list at the till and the Freight exchange. No change until a ship is picked. */
export function deliveryList(ui: CanvasUI) {
  const dialog = createDialog(ui, "delivery-ships"),
    list = createOptionList<string>(ui, "delivery-options");
  let delivery: ShopDelivery | undefined;
  return {
    open(value: ShopDelivery) {
      delivery = value;
      list.reset(value.choices?.find((o) => o.chosen)?.value);
      dialog.open();
    },
    draw() {
      const current = delivery;
      if (!current || !dialog.isOpen()) return;
      const options = current.choices ?? [];
      const props = {
        label: "Change ship",
        options,
        selected: (id: string) =>
          options.some((o) => o.value === id && o.chosen),
        pick: (option: ChoiceOption) => {
          dialog.close();
          current.choose?.(option.value);
        },
      };
      dialog.draw({
        title: "Change ship",
        subtitle: current.explanation,
        icon: iconPainter("ship"),
        size: "sm",
        height: list.height(props) + 110,
        flush: true,
        initialFocus: "delivery-options",
        draw: (r) => {
          list.draw(
            { x: r.x + 12, y: r.y + 6, w: r.w - 24, h: r.h - 12 },
            props,
          );
          return r.h;
        },
      });
    },
  };
}

export interface ShopView extends ShopFront {
  droneAdvice?(): string;
  delivery?(
    definitionId: string,
    quantity: number,
    bulk?: boolean,
  ): ShopDelivery;
  readonly goods: readonly ShopGood[];
  readonly resale: readonly ShopResale[];
  readonly trade?: ShopTrade;
  readonly buyLimit: number;
  /** It takes ore for the smelter of the station (#924). */
  readonly buysOre?: boolean;
  /** A faction's own counter: it takes no goods back, everything bought is bound, and more shelves
   * open with what the customer has earned from it in all. */
  readonly faction?: { readonly name: string; readonly earned: number };
  /** Work this counter hands out. */
  readonly jobs?: readonly ShopJob[];
  /** Goods this counter asks for (#1438). Undefined where that never happens. */
  readonly orders?: readonly ShopOrder[];
  /** Rare pieces that players sold here (#1438), and why they cannot be bought from here. */
  readonly used?: readonly UsedPiece[];
  readonly atShelf?: string;
  /** Character's owned hull plans and next-plan requirements at the Ship Hall counter (#987). */
  readonly hullPlans?: HullPlanStatus;
  /** Small ships that the yard here builds and sells (#1036). */
  readonly yard?: readonly YardShipView[];
  /** The player's own ships at this station, which the yard may buy. */
  readonly ownShips?: readonly YardOwnShip[];
  /** The yard takes existing stations back for scrap. */
  readonly ownStations?: readonly OwnStationView[];
  /** Ways to earn the price of a ship here, one sentence each. */
  readonly earn?: readonly string[];
  /** The customer's skills with a rank, the best first. */
  readonly skills?: readonly { readonly name: string; readonly rank: number }[];
  /** The customer's own level, when it is known. */
  readonly level?: number;
  readonly items: InventoryState["items"];
  readonly cosmetics?: CharacterCosmetics;
  /** Shown only to an account that may ask for test credits. */
  readonly allowance?: boolean;
}
export interface ShopActions {
  buy(
    definitionId: string,
    quantity: number,
    price: number,
    quality: ItemQuality,
  ): void;
  sell(itemId: string, credits: number, units?: number): void;
  /** Exactly this piece of the second-hand corner. */
  buyUsed?(itemId: string, credits: number): void;
  /** So many kilograms into the crates, for this much at most. */
  buyBulk?(definitionId: string, units: number, credits: number): void;
  allowance?(): void;
  /** For a tester: let the next ship come. */
  callShip?(): void;
  readonly jobs?: ShopJobActions;
  readonly orders?: ShopOrderActions;
  buyShip?(id: string, price: number): void;
  sellShip?(id: string, credits: number): void;
  readonly ownStation?: OwnStationActions;
  /** Hull plan actions at the Ship Hall counter (#987). */
  readonly hullPlans?: {
    readonly claim: () => void;
    readonly deliverTrial?: (definitionId: string, quantity: number) => void;
    readonly resizeShip?: (
      shipId: string,
      expectedInstanceRevision: string,
      targetSizeClass: string,
    ) => void;
  };
  close(): void;
}

const SIGN_ICONS: Readonly<Record<string, KitIcon>> = {
  weapon: "rifle",
  armour: "shirt",
  bag: "backpack",
  suit: "helmet",
  engine: "thruster",
  power: "bolt",
  turret: "turret",
  paint: "brush",
  bowl: "bowl",
  cup: "cup",
  glass: "glass",
  medkit: "medkit",
  ammo: "ammo",
  cargo: "crate",
};
/** Icon of a shop sign as the shop list names it. */
export const shopIcon = (name: string): KitIcon => SIGN_ICONS[name] ?? "store";
/** Windows and tabs take a painter; icons in this kit go by name. */
export const iconPainter =
  (icon: KitIcon) =>
  (ui: CanvasUI, r: Rect, color: string): void => {
    drawIcon(ui, r, icon, { color });
  };
export const creditText = (n: number) => moneyText(CREDITS, n);
/** A price in the money of the shop. */
export const priceText = (view: ShopFront, n: number) =>
  moneyText(view.currency ?? CREDITS, n);
const count = (n: number) => n.toLocaleString("en-AU");
/** On show, but the customer has not earned enough here yet. */
export const locked = (view: ShopView, good: ShopGood) =>
  (view.faction?.earned ?? 0) < (good.opensAt ?? 0);
export const accentColor = (accent: ShopAccent) =>
  ({
    cyan: palette.blue,
    amber: palette.gold,
    magenta: uiTheme.colors.accent,
    green: palette.green,
    white: palette.text,
  })[accent];

/** Why this many cannot be bought, or undefined. The server decides; this only
 * saves a useless press. */
export function buyBlock(view: ShopView, good: ShopGood, quantity = 1) {
  if (!view.connected) return "Offline";
  if (view.closed) return view.closed;
  if (good.soldAt) return `Sold in the ${good.soldAt}`;
  if (locked(view, good)) return `Opens at ${count(good.opensAt!)}`;
  if (good.left < quantity)
    return good.left ? "Not that many left" : "Sold out";
  if (good.counterOnly) return "Only at the counter";
  if (view.balance === undefined) return "Wallet unavailable";
  if (view.balance < good.price * quantity)
    return view.currency && view.currency !== CREDITS
      ? `Not enough ${currencyInfo(view.currency)!.unit}`
      : "Not enough credits";
  return undefined;
}
export const affordable = (view: ShopView, good: ShopGood) =>
  Math.max(
    0,
    Math.min(
      good.soldAt ? 0 : good.left,
      view.buyLimit,
      Math.floor((view.balance ?? 0) / good.price),
    ),
  );

const SIGN_TRACKING = 1;
/** Below this a sign goes on two lines, and a button beside it moves out of its way. */
const SIGN_LEAST = 17;
/** The sign as large as the room allows: smaller at first, then on two lines. A shop's name is never
 * cut short while there is any other way. */
function signLines(ui: CanvasUI, sign: string, width: number, size: number) {
  const fits = (line: string, at: number) =>
    textWidth(ui, line, at, "label", SIGN_TRACKING) <= width;
  for (let at = size; at >= SIGN_LEAST; at--)
    if (fits(sign, at)) return { size: at, lines: [sign] };
  const words = sign.split(" ");
  for (let at = SIGN_LEAST; at >= 12; at--)
    for (let n = words.length - 1; n > 0; n--) {
      const lines = [words.slice(0, n).join(" "), words.slice(n).join(" ")];
      if (lines.every((line) => fits(line, at))) return { size: at, lines };
    }
  // The very narrowest: a line for each word.
  if (words.length === 3 && words.every((word) => fits(word, 12)))
    return { size: 12, lines: words };
  return undefined;
}
/** The counter sign, its coloured mark and what you have to spend. On a narrow screen
 * the button for test credits goes on a row of its own. Returns the height used. */
export function drawShopFront(
  ui: CanvasUI,
  r: Rect,
  view: ShopFront,
  id: string,
  allowance?: () => void,
) {
  // The phone frame already names the counter. Keep its first row for
  // actions and money, without repeating the title above the stock.
  const inTitle = !!ui.phone && (id === "shop" || id === "kiosk");
  const color = accentColor(view.accent);
  const purse =
    view.balance === undefined ? "—" : priceText(view, view.balance);
  const right = r.x + r.w - 4;
  const cy = r.y + r.h / 2;
  const purseW = view.free
    ? 0
    : drawMoney(
        ui,
        view.currency ?? CREDITS,
        view.balance ?? 0,
        right,
        cy - 10,
        {
          size: r.w < 420 ? 17 : 20,
          align: "right",
          color: palette.text,
          text: purse,
        },
      );
  const h = ui.phone ? 48 : ui.pointerType === "touch" ? 44 : 30;
  const tight = r.w < 520;
  const service =
    view.service && (tight ? view.service.short : view.service.label);
  const actionWidth = (label: string) =>
    textWidth(ui, label, labelSize(h)) + 28;
  const actions =
    (view.talk ? actionWidth("Talk") + 12 : 0) +
    (service ? actionWidth(service) + 12 : 0);
  const separate = inTitle && actions > right - purseW - r.x;
  let used = r.h + (separate ? h + 8 : 0);
  let end = right - purseW - 12;
  let start = r.x;
  const beside = (
    key: string,
    label: string,
    variant: "primary" | "secondary",
    run: () => void,
  ) => {
    const w = actionWidth(label);
    end -= w;
    drawButton(
      ui,
      id + key,
      label,
      {
        x: inTitle ? start : end,
        y: separate ? r.y + r.h + 8 : cy - h / 2,
        w,
        h,
      },
      run,
      {
        variant,
        disabled: view.pending || !view.connected,
      },
    );
    start += w + 12;
    end -= 12;
  };
  if (view.talk) beside("-talk", "Talk", "secondary", view.talk);
  if (view.service && service)
    beside("-service", service, "primary", view.service.run);
  const size = tight ? 20 : 24,
    name = view.sign ?? nameText(view.name);
  const mark = size + 2;
  const signX = r.x + 12 + mark;
  if (allowance) {
    const h = ui.pointerType === "touch" ? 44 : 30;
    const label = r.w < 520 ? "Test credits" : "Get test credits";
    const w = textWidth(ui, label, labelSize(h)) + 28;
    const next = end - w - 12;
    const room = inTitle
      ? next >= r.x
      : // On a low screen two lines are better than a row less for the goods.
        ui.height < 480
        ? !!signLines(ui, name, next - signX, size)
        : textWidth(ui, name, SIGN_LEAST, "label", SIGN_TRACKING) <=
          next - signX;
    if (room) end = next;
    else used += 8 + h;
    drawButton(
      ui,
      id + "-allowance",
      label,
      room
        ? { x: inTitle ? start : end + 12, y: cy - h / 2, w, h }
        : { x: r.x, y: r.y + used - h, w: r.w, h },
      allowance,
      { variant: "secondary", disabled: view.pending || !view.connected },
    );
  }
  if (
    inTitle &&
    !allowance &&
    !view.free &&
    (separate || right - purseW - start > 80)
  )
    drawText(ui, "Wallet", right - purseW - 10, cy - 7, {
      size: 14,
      align: "right",
      color: palette.muted,
    });
  if (inTitle) return used;
  drawIcon(ui, { x: r.x + 2, y: cy - mark / 2, w: mark, h: mark }, view.icon, {
    color,
  });
  const width = Math.max(0, end - signX);
  const sign = signLines(ui, name, width, size) ?? { size: 12, lines: [name] };
  const pitch = sign.size + 3;
  sign.lines.forEach((line, i) =>
    drawText(
      ui,
      line,
      signX,
      cy - (sign.lines.length * pitch - 3) / 2 + i * pitch,
      { size: sign.size, tracking: SIGN_TRACKING, width },
    ),
  );
  return used;
}

/** What came of the last order: beside the tabs if it fits there, or on up to two lines below them.
 * Returns the height it takes below them. */
export function drawShopNotice(
  ui: CanvasUI,
  notice: NonNullable<ShopFront["notice"]>,
  beside: Rect | undefined,
  below: Omit<Rect, "h">,
) {
  const size = 15;
  const color = notice.tone === "success" ? palette.green : palette.red;
  if (beside && textWidth(ui, notice.text, size) <= beside.w) {
    drawText(ui, notice.text, beside.x, beside.y + (beside.h - size) / 2, {
      size,
      color,
    });
    return 0;
  }
  const { lines } = clampLines(ui, notice.text, below.w, 2, size, "label");
  lines.forEach((line, i) =>
    drawText(ui, line, below.x, below.y + i * 19, { size, color }),
  );
  return lines.length * 19 + 3;
}

const PERSON_M = BODY_HEIGHT_M.standing;
/** A ship part from its long side with a person beside it, both to one scale, so
 * nobody takes a drive for a lamp (#917). Returns the height used. */
export function drawPartScale(ui: CanvasUI, r: Rect, definitionId: string) {
  const part = shipPart(definitionId),
    size = part && drawnSizeM(part.id);
  if (!size) return 0;
  const [along, up] = size,
    c = ui.ctx,
    person = 0.5,
    gap = 0.3;
  // The same scale for nearly every part, so that two of them compare as well.
  const scale = Math.min(34, (r.w - 70) / (along + gap + person)),
    h = Math.max(up, PERSON_M) * scale,
    floor = r.y + h + 6,
    x = r.x + 4;
  c.save();
  c.fillStyle = rgba(palette.blue, 0.14);
  c.strokeStyle = palette.blue;
  c.lineWidth = 1.5;
  c.fillRect(x, floor - up * scale, along * scale, up * scale);
  c.strokeRect(x, floor - up * scale, along * scale, up * scale);
  const px = x + (along + gap + person / 2) * scale,
    k = PERSON_M * scale;
  c.fillStyle = palette.text;
  c.beginPath();
  c.arc(px, floor - k * 0.88, k * 0.12, 0, Math.PI * 2);
  c.fill();
  c.fillRect(px - k * 0.14, floor - k * 0.74, k * 0.28, k * 0.36);
  c.fillRect(px - k * 0.12, floor - k * 0.38, k * 0.1, k * 0.38);
  c.fillRect(px + k * 0.02, floor - k * 0.38, k * 0.1, k * 0.38);
  c.fillStyle = rgba(palette.muted, 0.6);
  c.fillRect(r.x, floor, (along + gap + person) * scale + 8, 1);
  c.restore();
  drawText(ui, `${up.toFixed(1)} m`, px + k * 0.2 + 6, floor - up * scale - 2, {
    size: 13,
    color: palette.blue,
  });
  drawText(ui, `${along.toFixed(1)} m`, x + (along * scale) / 2, floor + 5, {
    size: 13,
    align: "center",
    color: palette.blue,
  });
  return h + 34;
}

/** Arrow keys and a controller move between tiles laid out in rows. */
export function tileNavigation(
  ui: CanvasUI,
  ids: readonly string[],
  columns: number,
  reveal: (index: number) => void,
): GridNavigation {
  const go = (index: number) => {
    ui.focus = ids[index]!;
    ui.keyboard = true;
    reveal(index);
    ui.invalidate();
  };
  return {
    hint: "Arrow keys choose a product",
    enter: (backward) => go(backward ? ids.length - 1 : 0),
    key(code) {
      const at = ids.indexOf(ui.focus);
      if (at < 0) return false;
      const step = {
        ArrowLeft: at % columns ? -1 : 0,
        ArrowRight: (at + 1) % columns ? 1 : 0,
        ArrowUp: -columns,
        ArrowDown: columns,
      }[code];
      if (!step) return false;
      const next = at + step;
      if (next < 0 || next >= ids.length) return false;
      go(next);
      return true;
    },
  };
}

/** What the customer has earned from a faction in all, and what opens next. Returns the height used. */
export function drawShopSteps(
  ui: CanvasUI,
  r: Rect,
  view: ShopView,
  /** One row only, on a low screen. */
  low: boolean,
) {
  const earned = view.faction!.earned;
  const steps = [...new Set(view.goods.flatMap((g) => g.opensAt ?? []))].sort(
    (a, b) => a - b,
  );
  const next = steps.find((at) => at > earned);
  const before = steps.filter((at) => at <= earned).at(-1) ?? 0;
  const part = next ? (earned - before) / (next - before) : 1;
  const goal = next
    ? `More goods at ${count(next)}. Spending does not lower this.`
    : "Everything here is open to you.";
  const narrow = r.w < 560 || (!low && textWidth(ui, goal, 14) > r.w * 0.45);
  const label = drawText(
    ui,
    `${count(earned)} Chits earned here in all`,
    r.x,
    r.y + 2,
    { size: 15, width: r.w * (narrow ? 1 : 0.4) },
  );
  if (!narrow) {
    const goalW = drawText(ui, goal, r.x + r.w, r.y + 3, {
      size: 14,
      align: "right",
      color: next ? palette.muted : palette.green,
      width: r.w * 0.45,
    });
    const bar = {
      x: r.x + label + 16,
      y: r.y + 7,
      w: r.w - label - goalW - 32,
      h: 6,
    };
    if (bar.w >= 24) drawMeterBar(ui, bar, part, palette.gold);
    return 20;
  }
  if (low) return 20;
  const lines = ui.wrap(goal, r.w, 14, "label");
  lines.forEach((line, n) =>
    drawText(ui, line, r.x, r.y + 22 + n * 18, {
      size: 14,
      color: next ? palette.muted : palette.green,
      width: r.w,
    }),
  );
  const barY = 25 + lines.length * 18;
  drawMeterBar(ui, { x: r.x, y: r.y + barY, w: r.w, h: 6 }, part, palette.gold);
  return barY + 7;
}
