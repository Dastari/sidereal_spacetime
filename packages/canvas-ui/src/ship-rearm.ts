import type { Rect } from "./layout";
import type { ShipWeaponGroup } from "./ship-hud";
import { palette, type CanvasUI } from "./toolkit";

/** Loaded count is in whole activations. Spares are individual rounds in storage. */
export type ShipRearm = {
  shipId: string;
  bank: ShipWeaponGroup;
  left: number;
  spares: number;
  price: number;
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
      source: "station" | "cargo";
      stationId: string;
      expectedPrice: number;
    }
  | { shipId: string; source: "test"; enabled: boolean };

export function cargoReload(s: ShipRearm): RearmIntent | undefined {
  if (s.unlimited || s.price <= 0 || s.spares <= 0) return;
  return {
    shipId: s.shipId,
    bank: s.bank,
    source: "cargo",
    stationId: "",
    expectedPrice: 0,
  };
}

export const rearmHeight = (width: number) => (width < 550 ? 94 : 56);

/** The instruments share a baseline on desktop. On small screens keep the
 * rearm controls next to status if possible and stack above it otherwise. */
export function rearmLayout(bar: Rect, status: Rect, interaction: Rect) {
  const right = bar.x + bar.w;
  const left = Math.max(bar.x, status.x + status.w + 12);
  const beside = right - left >= 204;
  const x = beside ? left : bar.x;
  const w = right - x;
  const h = rearmHeight(w);
  const y = (beside ? bar.y : status.y) - h - 7;
  if (interaction.x < right + 6 && interaction.y + interaction.h + 6 > y)
    interaction.y = y - interaction.h - 6;
  return { x, y, w, h };
}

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
  const start = narrow ? r.x + 8 : controlsEnd - (s.stationId ? 253 : 106);
  const width = (narrow ? end : start) - r.x - 16;
  const noun = s.bank === "guns" ? "round" : "salvo";
  const supply = s.left + " " + noun + (s.left === 1 ? "" : "s");
  const name = s.bank === "guns" ? "Guns" : "Missiles";
  const prefix = s.unlimited ? "∞ " : "";
  const spare =
    s.bank === "guns"
      ? "spare"
      : width < 150 && s.unlimited
        ? "spare rds"
        : s.spares === 1
          ? "spare missile"
          : "spare missiles";
  const line = prefix + supply + " · " + s.spares + " " + spare;
  const insufficient = !!s.stationId && s.credits < BigInt(s.price);
  const size = width < 174 ? 12 : width < 205 ? 13 : 15;
  ui.panel(r, true);
  ui.text(
    width < 274 ? line : name + " · " + line,
    r.x + 10,
    r.y + 8,
    size,
    s.unlimited ? palette.gold : s.left === 0 ? palette.red : palette.text,
    width,
  );
  ui.text(
    s.stationId
      ? "Wallet " + s.credits.toLocaleString() + " cr · " + s.stationName
      : width < 192
        ? "Stop ≤150 m from (0, 0)"
        : width < 285
          ? "Shared depot · Stop ≤150 m from (0, 0)"
          : "Stop at a station or within 150 m of shared (0, 0)",
    r.x + 10,
    r.y + 29,
    12,
    insufficient ? palette.gold : palette.muted,
    width,
  );
  const y = r.y + (narrow ? 50 : 10);
  const reload = cargoReload(s);
  const reloadWidth = s.stationId
    ? Math.min(106, (controlsEnd - start) * 0.43)
    : controlsEnd - start;
  // A different bank, quote or ship must invalidate a held pointer press.
  const key = s.shipId + ":" + s.bank;
  ui.button(
    "ship-reload:" + key,
    reloadWidth < 94 ? "R   Load" : "R   Reload",
    { x: start, y, w: reloadWidth, h: 36 },
    () => reload && send?.(reload),
    {
      disabled: !reload || !send,
      description: "R · Reload " + name.toLowerCase() + " from ship storage",
    },
  );
  if (s.stationId) {
    const x = start + reloadWidth + 6;
    const price = s.price.toLocaleString() + " cr";
    const label =
      s.price === 0
        ? "Full"
        : (controlsEnd - x < 140 || price.length > 9
            ? "Buy "
            : "Buy refill · ") + price;
    ui.button(
      "ship-refill:" + key + ":" + s.stationId + ":" + s.price,
      label,
      { x, y, w: controlsEnd - x, h: 36 },
      () =>
        send?.({
          shipId: s.shipId,
          bank: s.bank,
          source: "station",
          stationId: s.stationId,
          expectedPrice: s.price,
        }),
      {
        disabled: !send || s.price <= 0 || s.unlimited || insufficient,
        variant: "secondary",
        description:
          s.price === 0
            ? "Magazine full"
            : "Buy refill for " +
              price +
              (insufficient ? " · Insufficient credits" : ""),
      },
    );
  }
  if (s.canTest)
    ui.button(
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
        variant: "secondary",
        selected: s.unlimited,
        disabled: !send,
        description:
          "Test unlimited ammunition · " + (s.unlimited ? "On" : "Off"),
      },
    );
}
