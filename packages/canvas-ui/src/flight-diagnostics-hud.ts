import type { GameUIState } from "./index";
import { routeLabel } from "./tactical-map";

// Only for the normal HUD's repaint comparison. The controller, map, open
// windows and input handlers retain the latest full precision server rows.
export function flightHudPixels(s: GameUIState) {
  const ship = s.shipHud;
  const grid = ship?.grid,
    fuel = ship?.propellant;
  return {
    ...s,
    x: undefined,
    y: undefined,
    revision: undefined,
    route:
      s.tactical?.waypoint && s.x !== undefined && s.y !== undefined
        ? routeLabel(s.tactical, { x: s.x, y: s.y })
        : undefined,
    speed: s.speed?.toFixed(1),
    heading: s.heading === undefined ? undefined : Math.round(s.heading) % 360,
    factions: !!s.factions?.rows.length,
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
