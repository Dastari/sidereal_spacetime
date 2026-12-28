import {
  CREDITS,
  type Currency,
  moneyText,
} from "@sidereal/content/currencies";
import { drawIcon } from "./kit/display/icon";
import { drawText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import { requestImage } from "./service-window";
import { type CanvasUI, palette } from "./toolkit";

/** Pictures of money, baked by scripts/build_currency_icons.py. */
const REVISION = "r001";
export const moneyIconUrl = (currency: Currency) =>
  `/assets/currencies/${REVISION}/${currency.replace(":", "-")}.webp`;

/** A coin, a Chit in the colours of its faction, or a star. */
export function drawMoneyIcon(ui: CanvasUI, r: Rect, currency: Currency) {
  const image =
    typeof Image === "undefined"
      ? undefined
      : requestImage(ui, moneyIconUrl(currency));
  if (!image?.complete || !image.naturalWidth) {
    // Until the picture is there, or where it is missing.
    drawIcon(ui, r, currency === CREDITS ? "credits" : "shield", {
      color: palette.gold,
    });
    return;
  }
  const size = Math.min(r.w, r.h);
  const c = ui.ctx;
  c.save();
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "high";
  const at = [r.x + (r.w - size) / 2, r.y + (r.h - size) / 2] as const;
  // Where the letters are dark the ground is light, and gold needs an edge there.
  if (Number.parseInt(palette.text.slice(3, 5), 16) < 0x80) {
    c.shadowColor = "#2a1800";
    c.shadowBlur = Math.max(2, size / 8) * ui.scale;
    for (let i = 0; i < 3; i++) c.drawImage(image, ...at, size, size);
    c.shadowBlur = 0;
  }
  c.drawImage(image, ...at, size, size);
  c.restore();
}

/** An amount with its picture before it. Returns the width used. */
export function drawMoney(
  ui: CanvasUI,
  currency: Currency,
  amount: number,
  x: number,
  y: number,
  options: {
    readonly size?: number;
    readonly color?: string;
    readonly align?: "left" | "right";
    readonly width?: number;
    /** Instead of the amount in words. */
    readonly text?: string;
  } = {},
) {
  const size = options.size ?? 14;
  const text = options.text ?? moneyText(currency, amount);
  const icon = Math.round(size * 1.3);
  const w = icon + 5 + textWidth(ui, text, size);
  const left = options.align === "right" ? x - w : x;
  drawMoneyIcon(
    ui,
    { x: left, y: y + (size - icon) / 2 + 1, w: icon, h: icon },
    currency,
  );
  drawText(ui, text, left + icon + 5, y, {
    size,
    color: options.color ?? palette.gold,
    width: Math.max(0, (options.width ?? Infinity) - icon - 5),
  });
  return w;
}
