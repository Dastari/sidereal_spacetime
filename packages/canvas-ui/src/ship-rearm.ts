import { buttonWidth, drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawText, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import type { ShipWeaponGroup } from "./ship-hud";
import { palette, type CanvasUI } from "./toolkit";

/** `left` lies in the weapons, `spares` in crates on the cargo grid. Weapons take from there by
 * themselves, so only a station has something to press. */
export type ShipRearm = {
  shipId: string;
  bank: ShipWeaponGroup;
  left: number;
  spares: number;
  /** For the rounds that the station has. */
  price: number;
  /** What all of them would cost: 0 with full weapons and spares. */
  quote: number;
  /** Set when the station has fewer rounds than the ship takes. */
  short?: { here: number; wanted: number };
  stationId: string;
  stationName: string;
  credits: bigint;
  canTest: boolean;
  unlimited: boolean;
};

export type RearmIntent =
  | {
      shipId: string;
      bank: ShipWeaponGroup;
      source: "station";
      stationId: string;
      expectedPrice: number;
    }
  | { shipId: string; source: "test"; enabled: boolean };

/** A press counts only while the ship, the place and the server's quote are those on the button. */
export const stillOffered = (
  s: ShipRearm,
  i: Extract<RearmIntent, { source: "station" }>,
) =>
  s.shipId === i.shipId &&
  s.bank === i.bank &&
  !s.unlimited &&
  s.stationId === i.stationId &&
  s.quote === i.expectedPrice &&
  s.price > 0 &&
  s.credits >= BigInt(s.price);

/** On a narrow screen the station's button goes below the text. */
export const rearmHeight = (width: number, station = true) =>
  width < 550 && station ? 94 : 56;

export function drawShipRearm(
  ui: CanvasUI,
  r: Rect,
  s: ShipRearm,
  send?: (intent: RearmIntent) => void,
) {
  const narrow = r.w < 550;
  const toggleWidth = s.canTest ? (r.w < 265 ? 44 : r.w < 330 ? 76 : 104) : 0;
  const right = r.x + r.w - 8;
  const end = right - (toggleWidth ? toggleWidth + 6 : 0);
  const controlsEnd = narrow ? right : end;
  const start = narrow ? r.x + 8 : controlsEnd - (s.stationId ? 176 : 0);
  const width = (narrow ? end : start) - r.x - 16;
  const name = s.bank === "guns" ? "Guns" : "Missiles";
  const line =
    (s.unlimited ? "∞ " : "") +
    s.left.toLocaleString() +
    " loaded · " +
    s.spares.toLocaleString() +
    " aboard";
  const insufficient = !!s.stationId && s.credits < BigInt(s.price);
  const size = width < 174 ? 12 : width < 205 ? 13 : 15;
  drawPlate(ui, r);
  drawText(ui, width < 250 ? line : name + " · " + line, r.x + 10, r.y + 8, {
    size,
    color: s.unlimited
      ? palette.gold
      : s.left === 0
        ? palette.red
        : palette.text,
    width,
  });
  drawText(
    ui,
    s.stationId && s.short
      ? s.short.here
        ? `Only ${s.short.here.toLocaleString()} of ${s.short.wanted.toLocaleString()} left here`
        : "None left here. A supply ship brings more"
      : s.stationId
        ? "Wallet " +
          s.credits.toLocaleString() +
          " cr · " +
          nameText(s.stationName)
        : width < 192
          ? "Stop ≤150 m from (0, 0)"
          : width < 285
            ? "Shared depot · Stop ≤150 m from (0, 0)"
            : "Stop at a station or within 150 m of shared (0, 0)",
    r.x + 10,
    r.y + 29,
    {
      size: 13,
      color:
        insufficient || (s.stationId && s.short) ? palette.gold : palette.muted,
      width,
    },
  );
  const y = r.y + (narrow ? 50 : 10);
  // A different bank, quote or ship must invalidate a held pointer press.
  const key = s.shipId + ":" + s.bank;
  if (s.stationId) {
    const x = start;
    const price = s.price.toLocaleString() + " cr";
    const label =
      s.quote === 0
        ? "Full"
        : s.price === 0
          ? "None left"
          : (buttonWidth(ui, "Buy refill · " + price) > controlsEnd - x
              ? "Buy "
              : "Buy refill · ") + price;
    drawButton(
      ui,
      "ship-refill:" + key + ":" + s.stationId + ":" + s.price,
      label,
      { x, y, w: controlsEnd - x, h: 36 },
      () =>
        send?.({
          shipId: s.shipId,
          bank: s.bank,
          source: "station",
          stationId: s.stationId,
          expectedPrice: s.quote,
        }),
      {
        disabled: !send || s.price <= 0 || s.unlimited || insufficient,
        description:
          s.quote === 0
            ? "Weapons and spare rounds are full"
            : s.price === 0
              ? "The station has none of these rounds left"
              : "Buy refill for " +
                price +
                (insufficient ? " · Insufficient credits" : ""),
      },
    );
  }
  if (s.canTest)
    drawButton(
      ui,
      "ship-ammo-test:" + s.shipId + ":" + s.unlimited,
      toggleWidth < 60
        ? "∞"
        : s.unlimited
          ? "∞ On"
          : toggleWidth < 90
            ? "∞ Test"
            : "∞ Ammo",
      { x: right - toggleWidth, y: r.y + 9, w: toggleWidth, h: 36 },
      () => send?.({ shipId: s.shipId, source: "test", enabled: !s.unlimited }),
      {
        selected: s.unlimited,
        disabled: !send,
        description:
          "Test unlimited ammunition · " + (s.unlimited ? "On" : "Off"),
      },
    );
}
