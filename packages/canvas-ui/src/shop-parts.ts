import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { ItemQuality } from "@sidereal/content/item-rolls";
import { uiTheme } from "@sidereal/ui/theme";
import type { CharacterCosmetics } from "./character-sheet";
import type { InventoryState } from "./inventory";
import { drawButton, labelSize } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { clampLines, drawText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import { type CanvasUI, type GridNavigation, palette, rgba } from "./toolkit";

/** One good on the shelf: a model in one quality. */
export interface ShopGood {
  readonly definition: InventoryDefinition;
  readonly quality: ItemQuality;
  readonly section: string;
  /** Credits for one. */
  readonly price: number;
  /** Units left now, and the most one purchase may take. */
  readonly left: number;
  /** Item level, for goods that have one. */
  readonly level?: number;
  /** Too heavy to carry; it is delivered. */
  readonly freight?: boolean;
}
export interface ShopResale {
  readonly itemId: string;
  readonly definition: InventoryDefinition;
  readonly credits: number;
}
export type ShopAccent = "cyan" | "amber" | "magenta" | "green" | "white";
/** What every window at a counter knows. */
export interface ShopFront {
  readonly name: string;
  /** The words on the front. */
  readonly sign: string;
  readonly icon: KitIcon;
  readonly accent: ShopAccent;
  /** Undefined while the wallet is not known. */
  readonly credits?: number;
  /** Why nothing can be done here now. */
  readonly closed?: string;
  readonly connected: boolean;
  /** An order is on its way to the server. */
  readonly pending: boolean;
  readonly notice?: {
    readonly text: string;
    readonly tone: "success" | "danger";
  };
}
export interface ShopView extends ShopFront {
  readonly goods: readonly ShopGood[];
  readonly resale: readonly ShopResale[];
  readonly buyLimit: number;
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
  sell(itemId: string, credits: number): void;
  allowance?(): void;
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
export const creditText = (n: number) => `${n.toLocaleString("en-AU")} cr`;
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
  if (good.left < quantity)
    return good.left ? "Not that many left" : "Sold out";
  if (view.credits === undefined) return "Wallet unavailable";
  if (view.credits < good.price * quantity) return "Not enough credits";
  return undefined;
}
export const affordable = (view: ShopView, good: ShopGood) =>
  Math.max(
    0,
    Math.min(
      good.left,
      view.buyLimit,
      Math.floor((view.credits ?? 0) / good.price),
    ),
  );

const SIGN_TRACKING = 2;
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
  return { size: 12, lines: [sign] };
}
/** The shop's own front: its sign in its own colour, and what you have to spend. On a narrow screen
 * the button for test credits goes on a row of its own. Returns the height used. */
export function drawShopFront(
  ui: CanvasUI,
  r: Rect,
  view: ShopFront,
  id: string,
  allowance?: () => void,
) {
  const c = ui.ctx;
  const color = accentColor(view.accent);
  c.save();
  const wash = c.createLinearGradient(r.x, 0, r.x + r.w, 0);
  wash.addColorStop(0, rgba(color, 0.2));
  wash.addColorStop(0.6, rgba(color, 0.05));
  wash.addColorStop(1, rgba(color, 0));
  c.fillStyle = wash;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = color;
  c.fillRect(r.x, r.y, 3, r.h);
  c.restore();
  const purse = view.credits === undefined ? "—" : creditText(view.credits);
  const purseW = textWidth(ui, purse, 20) + 28;
  const right = r.x + r.w - 10;
  const cy = r.y + r.h / 2;
  drawIcon(ui, { x: right - purseW, y: cy - 10, w: 20, h: 20 }, "credits", {
    color: palette.gold,
  });
  drawText(ui, purse, right, cy - 10, {
    size: 20,
    align: "right",
    color: palette.text,
  });
  let end = right - purseW - 12;
  const size = r.w < 520 ? 20 : 26;
  const mark = size + 2;
  const signX = r.x + 24 + mark;
  let used = r.h;
  if (allowance) {
    const h = ui.pointerType === "touch" ? 44 : 30;
    const label = r.w < 520 ? "Test credits" : "Get test credits";
    const w = textWidth(ui, label, labelSize(h)) + 28;
    const beside = end - w - 12;
    const room =
      textWidth(ui, view.sign, SIGN_LEAST, "label", SIGN_TRACKING) <=
      beside - signX;
    if (room) end = beside;
    else used += 8 + h;
    drawButton(
      ui,
      id + "-allowance",
      label,
      room
        ? { x: end + 12, y: cy - h / 2, w, h }
        : { x: r.x, y: r.y + r.h + 8, w: r.w, h },
      allowance,
      { variant: "secondary", disabled: view.pending || !view.connected },
    );
  }
  c.save();
  c.shadowColor = color;
  c.shadowBlur = uiTheme.glow.strong;
  drawIcon(ui, { x: r.x + 14, y: cy - mark / 2, w: mark, h: mark }, view.icon, {
    color,
  });
  const width = Math.max(0, end - signX);
  const sign = signLines(ui, view.sign, width, size);
  const pitch = sign.size + 3;
  sign.lines.forEach((line, i) =>
    drawText(
      ui,
      line,
      signX,
      cy - (sign.lines.length * pitch - 3) / 2 + i * pitch,
      { size: sign.size, color, tracking: SIGN_TRACKING, width },
    ),
  );
  c.restore();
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
