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
    // Only the marks at the edge read these, every frame.
    floating: undefined,
    airlocks: undefined,
    revision: undefined,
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
      grid: grid && [
        Math.round(grid.demandW / 1000),
        Math.round(grid.generationW / 1000),
        grid.brownout,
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
      shields: ship.shields?.map(
        ({ sector, chargeHp, capacityHp, powered }) => [
          sector,
          chargeHp,
          capacityHp,
          powered,
        ],
      ),
    },
  };
}

/** Speed, heading, fuel and power change with nearly every row in flight, and
 * stand in one plate. True when nothing else on the HUD changed, and nothing
 * on it runs on a clock, so that plate alone can be painted again. */
export function onlyReadingsDiffer(prev: GameUIState, next: GameUIState) {
  if (
    next.suitWarning ||
    next.effects?.length ||
    next.shipHud?.dark?.row ||
    !prev.shipHud !== !next.shipHud
  )
    return false;
  const was = flightHudPixels(prev),
    now = flightHudPixels(next);
  return visualStateEqual(
    {
      ...was,
      speed: now.speed,
      heading: now.heading,
      shipHud: was.shipHud && {
        ...was.shipHud,
        grid: now.shipHud!.grid,
        propellant: now.shipHud!.propellant,
      },
    },
    now,
  );
}
