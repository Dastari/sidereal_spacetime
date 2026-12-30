import { powerMeter } from "./ship-hud";
import { helmLine } from "./helm-strip";
import type { GameUIState } from "./index";
import { visualStateEqual } from "./toolkit";

// Only for the normal HUD's repaint comparison. The controller, map, open
// windows and input handlers retain the latest full precision server rows.
export function flightHudPixels(s: GameUIState) {
  const ship = s.shipHud;
  const grid = ship?.grid,
    fuel = ship?.propellant,
    burner = ship?.afterburner;
  return {
    ...s,
    x: undefined,
    y: undefined,
    eva: s.eva,
    // As it is written: healing brings a row four times a second.
    vitals: s.vitals && { ...s.vitals, health: Math.ceil(s.vitals.health) },
    // Only the marks at the edge read these, every frame.
    floating: undefined,
    airlocks: undefined,
    speed: s.speed?.toFixed(1),
    heading: s.heading === undefined ? undefined : Math.round(s.heading) % 360,
    factions: !!s.factions?.rows.length,
    // The level of the ship's tank stands in the item menu of an open window
    // only. The engines change it with nearly every row.
    // The marks read where a target is; its window reads its numbers by itself.
    objectDetails: s.objectDetails?.target
      ? { ...s.objectDetails, position: undefined }
      : s.objectDetails,
    inventory: s.inventory && { ...s.inventory, shipFuel: undefined },
    // Its seconds are counted by the words that show them.
    stationNotice:
      s.stationNotice?.kind === "hazard"
        ? [s.stationNotice.title, s.stationNotice.stage]
        : s.stationNotice,
    // The line under the name of the ship: fuel and power get there only when they run low.
    helmLine: ship && helmLine(ship, s.shipTrouble),
    shipHud: ship && {
      ...ship,
      integrity: ship.integrity,
      grid: grid && [
        Math.round(grid.demandW / 1000),
        Math.round(grid.generationW / 1000),
        powerMeter(grid).summary,
        grid.brownout,
        grid.capacitors,
        // Without a reactor the plate shows the battery and how long it lasts.
        grid.battery?.source === "battery"
          ? [Math.round(grid.battery.level * 100), grid.battery.left]
          : grid.battery?.source,
      ],
      propellant: fuel && [
        fuel.remainingL.toFixed(1),
        fuel.capacityL,
        fuel.remainingL < fuel.capacityL * 0.15,
      ],
      // Shown while it burns or is locked. It cools down unseen.
      afterburner: burner &&
        (burner.active || burner.locked) && [
          burner.locked,
          Math.round(burner.heat * 100),
        ],
      brake: ship.brake && [
        ship.brake.mode,
        ship.brake.stopM !== undefined
          ? Math.round(ship.brake.stopM)
          : undefined,
      ],
      shields: ship.shields?.map(
        // Shown in percent. They charge with every row.
        ({ sector, chargeHp, capacityHp, powered }) => [
          sector,
          powered,
          Math.round((100 * chargeHp) / capacityHp),
        ],
      ),
    },
  };
}

/** What a window in front of the game can show: everything but the numbers of the flight behind it.
 * Those change with nearly every row, and a window covers them. */
export function windowPixels(s: GameUIState) {
  const { inventory, shipHud } = s;
  return {
    ...flightHudPixels(s),
    ...{ speed: undefined, heading: undefined, mass: undefined },
    factions: s.factions,
    // Its item menu tells how much still goes into the tank.
    inventory: inventory?.shipFuel
      ? {
          ...inventory,
          shipFuel: {
            ...inventory.shipFuel,
            remainingL: Math.round(inventory.shipFuel.remainingL),
          },
        }
      : inventory,
    helmLine: undefined,
    shipHud: shipHud && {
      ...shipHud,
      ...{ integrity: undefined, shields: undefined, grid: undefined },
      ...{ propellant: undefined, afterburner: undefined },
    },
  };
}

/** Speed, heading, fuel, power, hull, shields, your health and what a suit has left change with
 * nearly every row in flight, and stand in one plate. (A hit changes more than the health.) What the ship does now stands in the strip of the helm:
 * its speed in transit, the way that is left, the heat of its burner. Tells which of the two is to
 * be painted again, alone. Undefined when anything else changed or something runs on a clock. */
export function changedReadings(prev: GameUIState, next: GameUIState) {
  if (
    next.suitWarning ||
    next.effects?.length ||
    next.shipHud?.dark?.row ||
    !prev.shipHud !== !next.shipHud ||
    !prev.eva !== !next.eva
  )
    return;
  const was = flightHudPixels(prev),
    now = flightHudPixels(next),
    same = (cut: (s: Pixels) => object) => visualStateEqual(cut(was), cut(now));
  if (!same((s) => withoutStrip(withoutPlate(s)))) return;
  return {
    helm: !same(withoutPlate),
    // In transit it shows the speed of the field.
    plate:
      !same(withoutStrip) ||
      was.shipHud?.transitSpeed !== now.shipHud?.transitSpeed,
  };
}
type Pixels = ReturnType<typeof flightHudPixels>;
const withoutPlate = (s: Pixels): Pixels => ({
  ...{ ...s, speed: undefined, heading: undefined },
  vitals: s.vitals && { ...s.vitals, health: 0 },
  shipHud: s.shipHud && {
    ...{ ...s.shipHud, grid: undefined, propellant: undefined },
    ...{ shields: undefined, integrity: undefined },
  },
  eva: s.eva && { ...s.eva, reserves: undefined! },
});
const withoutStrip = (s: Pixels): Pixels => ({
  ...{ ...s, helmLine: undefined },
  shipHud: s.shipHud && {
    ...{ ...s.shipHud, transitSpeed: undefined, cruiseSpeed: undefined },
    ...{ route: undefined, afterburner: undefined },
  },
});

/** Which fields made the HUD paint again, those of the ship each by name. For the F3 record: names only. */
export function changedFields(prev: GameUIState, next: GameUIState) {
  const names: string[] = [];
  const compare = (was: object, now: object, before: string) => {
    for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const a = (was as Record<string, unknown>)[key],
        b = (now as Record<string, unknown>)[key];
      if (visualStateEqual(a, b)) continue;
      if (key === "shipHud" && a && b) compare(a, b, "shipHud.");
      else names.push(before + key);
    }
  };
  compare(flightHudPixels(prev), flightHudPixels(next), "");
  return names;
}
