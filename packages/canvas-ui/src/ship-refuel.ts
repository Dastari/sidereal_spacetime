import {
  FUEL_RULES,
  fuelCreditsPerL,
  fuelOffers,
  spareFuelL,
} from "@sidereal/content/ship-fuel";
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawText, nameText } from "./kit/display/text";
import type { StorageShortcutInput } from "@sidereal/sim/storage-shortcuts";
import type { InventoryState } from "./inventory";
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
  /** The owner, or a friend with the right to the cargo. */
  readonly canRefuel: boolean;
  /** It is a friend: they fill it, and take nothing out. */
  readonly crew?: boolean;
  /** First reachable fuel canister with fuel available to pour. */
  readonly canister?: ShipFuelCanister;
  /** Total fuel held across reachable fuel canisters. */
  readonly canisterFuelL: number;
  /** Number of reachable fuel canisters (including empty ones). */
  readonly canisterCount: number;
  /** Plain-words refusal when refuelling is currently blocked. */
  readonly refusal?: string;
  /** The station or depot the ship lies at, and what the player can spend there. */
  readonly sale?: FuelSale;
}
export interface FuelSale {
  readonly stationId: string;
  readonly stationName: string;
  readonly credits: number;
  /** Fuel that is left there. Without it the place has no end of it. */
  readonly litres?: number;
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

/** What a press at a tank has to know: the canisters in the bags, what is in each, and what the
 * tank takes and gives. */
export function canisterView({
  containers,
  items,
  shipFuel,
}: Pick<InventoryState, "containers" | "items" | "shipFuel">): Pick<
  StorageShortcutInput,
  "carried" | "litresIn" | "tank"
> {
  const bags = new Set(containers.flatMap((c) => (c.carried ? [c.id] : [])));
  return {
    carried: items.filter((i) => i.equipmentSlot || bags.has(i.containerId)),
    litresIn: (itemId) =>
      containers.find((c) => c.parentItemId === itemId && c.kind === "liquid"),
    tank: shipFuel && {
      roomL: shipTankNeedL(shipFuel),
      spareL: spareFuelL(shipFuel.capacityL, shipFuel.remainingL),
      ...(!shipFuel.canRefuel
        ? { refusal: "Not your ship" }
        : shipFuel.crew && { keeps: "Only for the owner" }),
    },
  };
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
    ? "No fuel tank aboard"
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
    ? // The line above says it already.
      s.hasTank
      ? refusal
      : "Fit one before you refuel"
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
    size: ui.phone ? 14 : 13,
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
    { x: start, y, w: buttonW, h: ui.phone ? 48 : 36 },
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

const creditsText = (n: number) => `${n.toLocaleString("en-US")} cr`;
const LINE = 18;
/** What it costs where, and what happens to somebody with an empty tank and no money. */
function saleNotes(s: ShipFuelState): string[] {
  const free = `The first ${FUEL_RULES.free * 100}% of a tank is free there.`;
  if (s.sale) return [free];
  return [
    `Stations and depots sell fuel for ${fuelCreditsPerL()} credits a litre. ${free}`,
    ...(s.remainingL / s.capacityL < FUEL_RULES.free
      ? [
          "If the ship cannot fly any more, a tow home is free: see Docking & rescue.",
        ]
      : []),
  ];
}
const noteLines = (ui: CanvasUI, s: ShipFuelState, width: number) =>
  saleNotes(s).flatMap((note) => ui.wrap(note, width, 13, "body"));
const canBuy = (s: ShipFuelState) =>
  s.canRefuel &&
  !s.crew &&
  s.hasTank &&
  !s.tankDestroyed &&
  s.capacityL > MIN_FUEL_L;

/** Fuel for credits, in the amounts a player can pay now. Returns the height it took. */
export function drawFuelSale(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  s: ShipFuelState,
  buy?: (litres: number, credits: number) => void,
  options?: { readonly disabled?: boolean; readonly pending?: boolean },
): number {
  if (!canBuy(s)) return 0;
  let y = r.y;
  const { sale } = s;
  if (sale) {
    const narrow = r.w < 550,
      needL = shipTankNeedL(s),
      short = sale.litres !== undefined && sale.litres < needL,
      offers = fuelOffers(s.capacityL, needL, sale.credits, sale.litres),
      h = ui.phone ? (narrow ? 108 : 68) : narrow ? 94 : 56,
      gap = ui.phone ? 8 : 6,
      buttonW = narrow
        ? (r.w - 16 - gap * (offers.length - 1)) / Math.max(1, offers.length)
        : 184,
      controls = offers.length * (buttonW + gap) - gap,
      textW = (narrow ? r.w : r.w - controls - 16) - 20;
    drawPlate(ui, { ...r, y, h });
    drawText(
      ui,
      `${nameText(sale.stationName)} · ${fuelCreditsPerL()} credits a litre`,
      r.x + 10,
      y + 8,
      { size: 15, width: textW },
    );
    const poor = sale.credits < 1;
    drawText(
      ui,
      !needL
        ? "The tank is full"
        : short
          ? sale.litres
            ? `Only ${formatFuelLitres(sale.litres)} left here`
            : "No fuel left here. A supply ship brings more"
          : `You have ${creditsText(sale.credits)}`,
      r.x + 10,
      y + 29,
      {
        size: ui.phone ? 14 : 13,
        color: poor || short ? palette.gold : palette.muted,
        width: textW,
      },
    );
    offers.forEach(({ kind, litres, credits }, i) =>
      drawButton(
        ui,
        `buy-fuel:${kind}`,
        `${kind === "full" && !narrow ? "Fill up" : formatFuelLitres(litres)} · ${creditsText(credits)}`,
        {
          x:
            (narrow ? r.x + 8 : r.x + r.w - 8 - controls) + i * (buttonW + gap),
          y: y + (narrow ? 50 : 10),
          w: buttonW,
          h: ui.phone ? 48 : 36,
        },
        () => buy?.(litres, credits),
        {
          icon: buttonW < 150 ? undefined : "fuel",
          variant: kind === "part" ? "secondary" : "primary",
          pending: options?.pending,
          disabled: !buy || options?.disabled || options?.pending,
          description: `${
            kind === "full"
              ? "Fill the tank: "
              : kind === "affordable"
                ? "As much as you can pay: "
                : kind === "left"
                  ? "All that is left here: "
                  : "A quarter of the tank: "
          }${formatFuelLitres(litres)} for ${credits.toLocaleString("en-US")} credits`,
        },
      ),
    );
    y += h + 8;
  }
  for (const line of noteLines(ui, s, r.w - 20)) {
    drawText(ui, line, r.x + 10, y, {
      size: ui.phone ? 14 : 13,
      color: palette.muted,
    });
    y += LINE;
  }
  return y - r.y;
}
