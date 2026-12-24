import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

const MIN_FUEL_L = 1e-6;

export interface ShipFuelCanister {
  readonly containerId: string;
  readonly amountLitres: number;
  readonly capacityLitres: number;
}

export interface ShipFuelState {
  readonly shipId: string;
  readonly remainingL: number;
  readonly capacityL: number;
  readonly hasTank: boolean;
  readonly tankDestroyed: boolean;
  readonly canRefuel: boolean;
  /** First reachable fuel canister with fuel available to pour. */
  readonly canister?: ShipFuelCanister;
  /** Total fuel held across reachable fuel canisters. */
  readonly canisterFuelL: number;
  /** Number of reachable fuel canisters (including empty ones). */
  readonly canisterCount: number;
  /** Plain-words refusal when refuelling is currently blocked. */
  readonly refusal?: string;
}

export function formatFuelLitres(litres: number): string {
  if (!Number.isFinite(litres) || litres <= MIN_FUEL_L) return "0 L";
  const rounded = Math.round(litres * 10) / 10;
  return (
    (Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)) + " L"
  );
}

export function shipTankNeedL(
  state: Pick<
    ShipFuelState,
    "hasTank" | "tankDestroyed" | "capacityL" | "remainingL"
  >,
): number {
  if (!state.hasTank || state.tankDestroyed) return 0;
  return Math.max(0, state.capacityL - state.remainingL);
}

/** Plain-words refusal for a specific canister poured into the ship tank. */
export function canisterRefuelRefusal(
  state: Pick<
    ShipFuelState,
    "canRefuel" | "hasTank" | "tankDestroyed" | "capacityL" | "remainingL"
  >,
  canisterAmountL: number,
): string | undefined {
  if (!state.canRefuel) return "Not your ship";
  if (!state.hasTank || state.capacityL <= MIN_FUEL_L)
    return "No fuel tank aboard";
  if (state.tankDestroyed) return "Fuel tank is destroyed";
  if (shipTankNeedL(state) <= MIN_FUEL_L) return "Fuel tank is full";
  if (!Number.isFinite(canisterAmountL) || canisterAmountL <= MIN_FUEL_L)
    return "Fuel canister is empty";
  return undefined;
}

/** Plain-words refusal for the Ship systems refuel row. */
export function shipFuelRefusal(
  state: Omit<ShipFuelState, "refusal">,
): string | undefined {
  if (!state.canRefuel) return "Not your ship";
  if (!state.hasTank || state.capacityL <= MIN_FUEL_L)
    return "No fuel tank aboard";
  if (state.tankDestroyed) return "Fuel tank is destroyed";
  if (shipTankNeedL(state) <= MIN_FUEL_L) return "Fuel tank is full";
  if (!state.canister || state.canister.amountLitres <= MIN_FUEL_L) {
    return state.canisterCount > 0
      ? "Fuel canister is empty"
      : "No fuel canister in reach";
  }
  return undefined;
}

export const fuelRowHeight = (width: number) => (width < 550 ? 94 : 56);

export function drawShipFuel(
  ui: CanvasUI,
  r: Rect,
  s: ShipFuelState,
  onRefuel?: (containerId: string, litres: number) => void,
  options?: { readonly disabled?: boolean; readonly pending?: boolean },
) {
  const narrow = r.w < 550;
  const refusal = s.refusal ?? shipFuelRefusal(s);
  const needL = shipTankNeedL(s);
  const pourL =
    !refusal && s.canister ? Math.min(s.canister.amountLitres, needL) : 0;
  const buttonW = narrow ? r.w - 16 : 152;
  const right = r.x + r.w - 8;
  const start = narrow ? r.x + 8 : right - buttonW;
  const width = (narrow ? right : start) - r.x - 16;
  const size = width < 185 ? 12 : width < 230 ? 13 : 15;

  const tankText = !s.hasTank
    ? "No fuel tank"
    : `${formatFuelLitres(s.remainingL)} / ${formatFuelLitres(s.capacityL)}`;
  const carrySuffix =
    s.canisterCount > 0
      ? width >= 250
        ? ` · ${formatFuelLitres(s.canisterFuelL)} in canisters`
        : width >= 195
          ? ` · ${formatFuelLitres(s.canisterFuelL)} carried`
          : ""
      : "";
  const headline =
    (width >= 274 && s.hasTank ? "Tank · " : "") + tankText + carrySuffix;
  const headlineColor = !s.hasTank
    ? palette.muted
    : s.tankDestroyed || s.remainingL <= MIN_FUEL_L
      ? palette.red
      : s.remainingL / s.capacityL < 0.2
        ? palette.gold
        : palette.text;

  const subline = refusal
    ? refusal
    : width < 220
      ? `Pour ${formatFuelLitres(pourL)} from canister`
      : `Pour ${formatFuelLitres(pourL)} from fuel canister`;
  const sublineColor = refusal
    ? !s.canRefuel || s.tankDestroyed
      ? palette.red
      : palette.gold
    : palette.muted;

  drawPlate(ui, r);
  drawText(ui, headline, r.x + 10, r.y + 8, {
    size,
    color: headlineColor,
    width,
  });
  drawText(ui, subline, r.x + 10, r.y + 29, {
    size: 13,
    color: sublineColor,
    width,
  });

  const y = r.y + (narrow ? 50 : 10);
  const disabled =
    !!options?.disabled ||
    !!options?.pending ||
    !!refusal ||
    !onRefuel ||
    !s.canister ||
    pourL <= MIN_FUEL_L;

  drawButton(
    ui,
    "ship-refuel:" + s.shipId,
    buttonW < 126 ? "Refuel" : "Refuel ship",
    { x: start, y, w: buttonW, h: 36 },
    () => {
      if (!disabled && s.canister && pourL > MIN_FUEL_L)
        onRefuel?.(s.canister.containerId, pourL);
    },
    {
      icon: "fuel",
      variant: disabled ? "secondary" : "primary",
      pending: options?.pending,
      disabled,
      reason: refusal,
      description:
        refusal ?? `Pour ${formatFuelLitres(pourL)} into ship fuel tank`,
    },
  );
}
