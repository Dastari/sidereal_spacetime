import type { InventoryDefinition } from "@sidereal/content/inventory";
import type { ItemQuality } from "@sidereal/content/item-rolls";
import { uiTheme } from "@sidereal/ui/theme";
import type { CharacterCosmetics } from "./character-sheet";
import type { InventoryState } from "./inventory";
import { drawButton, labelSize } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawText, textWidth } from "./kit/display/text";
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

/** The shop's own front: its sign in its own colour, and what you have to spend. */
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
  if (allowance) {
    const h = ui.pointerType === "touch" ? 44 : 30;
    const label = r.w < 520 ? "Test credits" : "Get test credits";
    const w = textWidth(ui, label, labelSize(h)) + 28;
    drawButton(
      ui,
      id + "-allowance",
      label,
      { x: end - w, y: cy - h / 2, w, h },
      allowance,
      { variant: "secondary", disabled: view.pending || !view.connected },
    );
    end -= w + 12;
  }
  const size = r.w < 520 ? 20 : 26;
  const mark = size + 2;
  c.save();
  c.shadowColor = color;
  c.shadowBlur = uiTheme.glow.strong;
  drawIcon(ui, { x: r.x + 14, y: cy - mark / 2, w: mark, h: mark }, view.icon, {
    color,
  });
  drawText(ui, view.sign, r.x + 24 + mark, cy - size / 2, {
    size,
    color,
    tracking: 2,
    width: Math.max(0, end - r.x - 24 - mark),
  });
  c.restore();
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
