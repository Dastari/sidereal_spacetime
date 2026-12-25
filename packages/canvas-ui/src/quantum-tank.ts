import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { fuelRowHeight } from "./ship-refuel";
import { palette, type CanvasUI } from "./toolkit";

/** The tank of the jump drive. A canister is sealed: all of it goes in, or nothing. */
export interface QuantumTankState {
  readonly shipId: string;
  readonly fuelL: number;
  readonly capacityL: number;
  readonly tankDestroyed: boolean;
  readonly canFill: boolean;
  /** Litres in one canister. */
  readonly canisterL: number;
  /** Canisters in reach. */
  readonly canisters: number;
  readonly canisterId?: string;
}

/** Why no canister can be poured in now, in plain words. */
export function quantumTankRefusal(s: QuantumTankState): string | undefined {
  if (!s.canFill) return "Not your ship";
  if (!s.capacityL) return "The jump drive has no tank";
  if (s.tankDestroyed) return "The tank is destroyed. Repair it first";
  if (s.capacityL - s.fuelL < s.canisterL) return "The tank is full";
  if (!s.canisterId) return "No canister of quantum fuel in reach";
  return undefined;
}

export const quantumTankRowHeight = fuelRowHeight;
export function drawQuantumTank(
  ui: CanvasUI,
  r: Rect,
  s: QuantumTankState,
  onFill?: (canisterId: string) => void,
  options?: { readonly disabled?: boolean; readonly pending?: boolean },
) {
  const narrow = r.w < 550,
    refusal = quantumTankRefusal(s),
    buttonW = narrow ? r.w - 16 : 152,
    x = narrow ? r.x + 8 : r.x + r.w - 8 - buttonW,
    width = (narrow ? r.x + r.w - 8 : x) - r.x - 16,
    size = width < 185 ? 12 : width < 230 ? 13 : 15,
    carried = s.canisters
      ? ` · ${s.canisters} ${s.canisters === 1 ? "canister" : "canisters"}`
      : "";
  drawPlate(ui, r);
  drawText(
    ui,
    s.capacityL
      ? `${Math.floor(s.fuelL)} / ${s.capacityL} L${carried}`
      : "No tank",
    r.x + 10,
    r.y + 8,
    {
      size,
      color:
        s.tankDestroyed || s.fuelL < 1
          ? palette.red
          : s.fuelL / s.capacityL < 0.2
            ? palette.gold
            : palette.text,
      width,
    },
  );
  drawText(
    ui,
    refusal ?? `Pour in one canister, ${s.canisterL} L`,
    r.x + 10,
    r.y + 29,
    {
      size: 13,
      color: !refusal
        ? palette.muted
        : s.tankDestroyed || !s.canFill
          ? palette.red
          : palette.gold,
      width,
    },
  );
  const disabled = !!options?.disabled || !!refusal || !onFill;
  drawButton(
    ui,
    "quantum-fill:" + s.shipId,
    "Fill tank",
    { x, y: r.y + (narrow ? 50 : 10), w: buttonW, h: 36 },
    () => {
      if (!disabled && s.canisterId) onFill?.(s.canisterId);
    },
    {
      icon: "fuel",
      variant: disabled ? "secondary" : "primary",
      pending: options?.pending,
      disabled,
      reason: refusal,
      description:
        refusal ?? `Pour ${s.canisterL} L of quantum fuel into the tank`,
    },
  );
}
