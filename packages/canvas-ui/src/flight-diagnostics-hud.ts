import { powerMeter, type ShipHudState } from "./ship-hud";
import { helmLine } from "./helm-strip";
import type { GameUIState } from "./index";
import { visualStateEqual } from "./toolkit";

const hasOwn = Object.prototype.hasOwnProperty;

/** Result of classifying a flight-HUD update in a single allocation-free pass. */
export interface FlightHudDiff {
  readonly equal: boolean;
  readonly plate: boolean;
  readonly helm: boolean;
  readonly other: boolean;
}

const hudSpeed = (speed: number | undefined) => speed?.toFixed(1);
const hudHeading = (heading: number | undefined) =>
  heading === undefined ? undefined : Math.round(heading) % 360;

function gridEqual(a: ShipHudState["grid"], b: ShipHudState["grid"]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    !Object.is(Math.round(a.demandW / 1000), Math.round(b.demandW / 1000)) ||
    !Object.is(
      Math.round(a.generationW / 1000),
      Math.round(b.generationW / 1000),
    ) ||
    !Object.is(a.brownout, b.brownout) ||
    powerMeter(a).summary !== powerMeter(b).summary ||
    !visualStateEqual(a.capacitors, b.capacitors)
  )
    return false;
  const ba = a.battery,
    bb = b.battery;
  if (ba === bb) return true;
  if (ba?.source === "battery" || bb?.source === "battery") {
    return (
      ba?.source === "battery" &&
      bb?.source === "battery" &&
      Object.is(Math.round(ba.level * 100), Math.round(bb.level * 100)) &&
      Object.is(ba.left, bb.left)
    );
  }
  return Object.is(ba?.source, bb?.source);
}

function propellantEqual(
  a: ShipHudState["propellant"],
  b: ShipHudState["propellant"],
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.remainingL.toFixed(1) === b.remainingL.toFixed(1) &&
    Object.is(a.capacityL, b.capacityL) &&
    a.remainingL < a.capacityL * 0.15 === b.remainingL < b.capacityL * 0.15
  );
}

function afterburnerEqual(
  a: ShipHudState["afterburner"],
  b: ShipHudState["afterburner"],
): boolean {
  if (a === b) return true;
  const aShown = a && (a.active || a.locked);
  const bShown = b && (b.active || b.locked);
  if (!aShown && !bShown) return Object.is(aShown, bShown);
  if (!aShown || !bShown) return false;
  return (
    Object.is(a!.locked, b!.locked) &&
    Object.is(Math.round(a!.heat * 100), Math.round(b!.heat * 100))
  );
}

function brakeEqual(
  a: ShipHudState["brake"],
  b: ShipHudState["brake"],
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Object.is(a.mode, b.mode) &&
    Object.is(
      a.stopM !== undefined ? Math.round(a.stopM) : undefined,
      b.stopM !== undefined ? Math.round(b.stopM) : undefined,
    )
  );
}

function shieldsEqual(
  a: ShipHudState["shields"],
  b: ShipHudState["shields"],
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const sa = a[i]!,
      sb = b[i]!;
    if (
      !Object.is(sa.sector, sb.sector) ||
      !Object.is(sa.powered, sb.powered) ||
      !Object.is(
        Math.round((100 * sa.chargeHp) / sa.capacityHp),
        Math.round((100 * sb.chargeHp) / sb.capacityHp),
      )
    )
      return false;
  }
  return true;
}

function shallowEqualIgnoring(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  ignored: string,
): boolean {
  if (a === b) return true;
  for (const key in a) {
    if (key === ignored || !hasOwn.call(a, key)) continue;
    if (!hasOwn.call(b, key) || !visualStateEqual(a[key], b[key])) return false;
  }
  for (const key in b) {
    if (key === ignored || !hasOwn.call(b, key)) continue;
    if (!hasOwn.call(a, key)) return false;
  }
  return true;
}

function objectDetailsEqual(
  a: GameUIState["objectDetails"],
  b: GameUIState["objectDetails"],
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.target && b.target) {
    return shallowEqualIgnoring(
      a as unknown as Record<string, unknown>,
      b as unknown as Record<string, unknown>,
      "position",
    );
  }
  if (!a.target && !b.target) return visualStateEqual(a, b);
  return false;
}

function stationNoticeEqual(
  a: GameUIState["stationNotice"],
  b: GameUIState["stationNotice"],
): boolean {
  if (a === b) return true;
  const aHazard = a?.kind === "hazard";
  const bHazard = b?.kind === "hazard";
  if (aHazard && bHazard) {
    return Object.is(a.title, b.title) && Object.is(a.stage, b.stage);
  }
  if (aHazard || bHazard) return false;
  return visualStateEqual(a, b);
}

function helmLineEqual(prev: GameUIState, next: GameUIState): boolean {
  if (!prev.shipHud && !next.shipHud)
    return Object.is(prev.shipHud, next.shipHud);
  if (!prev.shipHud || !next.shipHud) return false;
  if (
    prev.shipHud === next.shipHud &&
    prev.shipTrouble === next.shipTrouble &&
    !prev.shipTrouble?.work &&
    !prev.shipTrouble?.ended
  )
    return true;
  const now = performance.now();
  return visualStateEqual(
    helmLine(prev.shipHud, prev.shipTrouble, now),
    helmLine(next.shipHud, next.shipTrouble, now),
  );
}

const SKIPPED_TOP_KEYS = new Set([
  "x",
  "y",
  "floating",
  "airlocks",
  "speed",
  "heading",
  "factions",
  "vitals",
  "objectDetails",
  "inventory",
  "stationNotice",
  "eva",
  "shipHud",
  "helmLine",
]);

const SPECIAL_SHIP_KEYS = new Set([
  "integrity",
  "grid",
  "propellant",
  "afterburner",
  "brake",
  "shields",
  "transitSpeed",
  "cruiseSpeed",
  "route",
]);

/** Single-pass, allocation-free comparison and plate/strip classification for
 * normal-flight HUD updates. Matches `flightHudPixels` + `withoutPlate` +
 * `withoutStrip` semantics without cloning `GameUIState` or `shipHud`. */
export function flightHudDiff(
  prev: GameUIState,
  next: GameUIState,
): FlightHudDiff {
  if (prev === next) {
    return { equal: true, plate: false, helm: false, other: false };
  }
  let plate = false;
  let helm = false;
  let other = false;

  if (hudSpeed(prev.speed) !== hudSpeed(next.speed)) plate = true;
  if (!Object.is(hudHeading(prev.heading), hudHeading(next.heading)))
    plate = true;

  if (!!prev.factions?.rows.length !== !!next.factions?.rows.length)
    other = true;

  if (prev.vitals !== next.vitals) {
    if (!prev.vitals || !next.vitals) {
      other = true;
    } else {
      if (
        !Object.is(Math.ceil(prev.vitals.health), Math.ceil(next.vitals.health))
      )
        plate = true;
      if (
        !other &&
        !shallowEqualIgnoring(
          prev.vitals as unknown as Record<string, unknown>,
          next.vitals as unknown as Record<string, unknown>,
          "health",
        )
      )
        other = true;
    }
  }

  if (!other && !objectDetailsEqual(prev.objectDetails, next.objectDetails))
    other = true;

  if (!other && prev.inventory !== next.inventory) {
    if (!prev.inventory || !next.inventory) other = true;
    else if (
      !shallowEqualIgnoring(
        prev.inventory as unknown as Record<string, unknown>,
        next.inventory as unknown as Record<string, unknown>,
        "shipFuel",
      )
    )
      other = true;
  }

  if (!other && !stationNoticeEqual(prev.stationNotice, next.stationNotice))
    other = true;

  if (prev.eva !== next.eva) {
    if (!prev.eva || !next.eva) {
      other = true;
    } else {
      if (!visualStateEqual(prev.eva.reserves, next.eva.reserves)) plate = true;
      if (
        !other &&
        !shallowEqualIgnoring(
          prev.eva as unknown as Record<string, unknown>,
          next.eva as unknown as Record<string, unknown>,
          "reserves",
        )
      )
        other = true;
    }
  }

  if (!helmLineEqual(prev, next)) helm = true;

  const prevShip = prev.shipHud,
    nextShip = next.shipHud;
  if (prevShip !== nextShip) {
    if (!prevShip || !nextShip) {
      other = true;
    } else {
      if (!plate && !gridEqual(prevShip.grid, nextShip.grid)) plate = true;
      if (!plate && !propellantEqual(prevShip.propellant, nextShip.propellant))
        plate = true;
      if (!plate && !shieldsEqual(prevShip.shields, nextShip.shields))
        plate = true;
      if (!plate && !visualStateEqual(prevShip.integrity, nextShip.integrity))
        plate = true;

      if (!Object.is(prevShip.transitSpeed, nextShip.transitSpeed)) {
        helm = true;
        if (prevShip.transitSpeed !== nextShip.transitSpeed) plate = true;
      }
      if (
        !helm &&
        !visualStateEqual(prevShip.cruiseSpeed, nextShip.cruiseSpeed)
      )
        helm = true;
      if (!helm && !visualStateEqual(prevShip.route, nextShip.route))
        helm = true;
      if (
        !helm &&
        !afterburnerEqual(prevShip.afterburner, nextShip.afterburner)
      )
        helm = true;

      if (!other && !brakeEqual(prevShip.brake, nextShip.brake)) other = true;

      if (!other) {
        const a = prevShip as unknown as Record<string, unknown>,
          b = nextShip as unknown as Record<string, unknown>;
        for (const key in a) {
          if (SPECIAL_SHIP_KEYS.has(key) || !hasOwn.call(a, key)) continue;
          if (!hasOwn.call(b, key) || !visualStateEqual(a[key], b[key])) {
            other = true;
            break;
          }
        }
        if (!other) {
          for (const key in b) {
            if (SPECIAL_SHIP_KEYS.has(key) || !hasOwn.call(b, key)) continue;
            if (!hasOwn.call(a, key)) {
              other = true;
              break;
            }
          }
        }
      }
    }
  }

  if (!other) {
    const a = prev as unknown as Record<string, unknown>,
      b = next as unknown as Record<string, unknown>;
    for (const key in a) {
      if (SKIPPED_TOP_KEYS.has(key) || !hasOwn.call(a, key)) continue;
      if (!hasOwn.call(b, key) || !visualStateEqual(a[key], b[key])) {
        other = true;
        break;
      }
    }
    if (!other) {
      for (const key in b) {
        if (SKIPPED_TOP_KEYS.has(key) || !hasOwn.call(b, key)) continue;
        if (!hasOwn.call(a, key)) {
          other = true;
          break;
        }
      }
    }
  }

  return {
    equal: !other && !plate && !helm,
    plate,
    helm,
    other,
  };
}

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
export function changedReadings(
  prev: GameUIState,
  next: GameUIState,
  diff?: FlightHudDiff,
) {
  if (
    next.suitWarning ||
    next.effects?.length ||
    next.shipHud?.dark?.row ||
    !prev.shipHud !== !next.shipHud ||
    !prev.eva !== !next.eva
  )
    return;
  const resolved = diff ?? flightHudDiff(prev, next);
  if (resolved.other) return;
  return {
    helm: resolved.helm,
    // In transit it shows the speed of the field.
    plate:
      resolved.plate ||
      prev.shipHud?.transitSpeed !== next.shipHud?.transitSpeed,
  };
}

/** Which fields made the HUD paint again, those of the ship each by name. For the F3 record: names only. */
export function changedFields(prev: GameUIState, next: GameUIState) {
  const names: string[] = [];
  if (prev === next) return names;

  if (hudSpeed(prev.speed) !== hudSpeed(next.speed)) names.push("speed");
  if (!Object.is(hudHeading(prev.heading), hudHeading(next.heading)))
    names.push("heading");
  if (!!prev.factions?.rows.length !== !!next.factions?.rows.length)
    names.push("factions");

  if (prev.vitals !== next.vitals) {
    if (
      !prev.vitals ||
      !next.vitals ||
      !Object.is(
        Math.ceil(prev.vitals.health),
        Math.ceil(next.vitals.health),
      ) ||
      !shallowEqualIgnoring(
        prev.vitals as unknown as Record<string, unknown>,
        next.vitals as unknown as Record<string, unknown>,
        "health",
      )
    )
      names.push("vitals");
  }
  if (!objectDetailsEqual(prev.objectDetails, next.objectDetails))
    names.push("objectDetails");
  if (prev.inventory !== next.inventory) {
    if (
      !prev.inventory ||
      !next.inventory ||
      !shallowEqualIgnoring(
        prev.inventory as unknown as Record<string, unknown>,
        next.inventory as unknown as Record<string, unknown>,
        "shipFuel",
      )
    )
      names.push("inventory");
  }
  if (!stationNoticeEqual(prev.stationNotice, next.stationNotice))
    names.push("stationNotice");
  if (!visualStateEqual(prev.eva, next.eva)) names.push("eva");
  if (!helmLineEqual(prev, next)) names.push("helmLine");

  const prevShip = prev.shipHud,
    nextShip = next.shipHud;
  if (prevShip !== nextShip) {
    if (!prevShip || !nextShip) {
      names.push("shipHud");
    } else {
      if (!gridEqual(prevShip.grid, nextShip.grid)) names.push("shipHud.grid");
      if (!propellantEqual(prevShip.propellant, nextShip.propellant))
        names.push("shipHud.propellant");
      if (!shieldsEqual(prevShip.shields, nextShip.shields))
        names.push("shipHud.shields");
      if (!visualStateEqual(prevShip.integrity, nextShip.integrity))
        names.push("shipHud.integrity");
      if (!Object.is(prevShip.transitSpeed, nextShip.transitSpeed))
        names.push("shipHud.transitSpeed");
      if (!visualStateEqual(prevShip.cruiseSpeed, nextShip.cruiseSpeed))
        names.push("shipHud.cruiseSpeed");
      if (!visualStateEqual(prevShip.route, nextShip.route))
        names.push("shipHud.route");
      if (!afterburnerEqual(prevShip.afterburner, nextShip.afterburner))
        names.push("shipHud.afterburner");
      if (!brakeEqual(prevShip.brake, nextShip.brake))
        names.push("shipHud.brake");

      const a = prevShip as unknown as Record<string, unknown>,
        b = nextShip as unknown as Record<string, unknown>;
      for (const key in a) {
        if (SPECIAL_SHIP_KEYS.has(key) || !hasOwn.call(a, key)) continue;
        if (!visualStateEqual(a[key], b[key])) names.push("shipHud." + key);
      }
      for (const key in b) {
        if (SPECIAL_SHIP_KEYS.has(key) || !hasOwn.call(b, key)) continue;
        if (!hasOwn.call(a, key) && !visualStateEqual(undefined, b[key]))
          names.push("shipHud." + key);
      }
    }
  }

  const a = prev as unknown as Record<string, unknown>,
    b = next as unknown as Record<string, unknown>;
  for (const key in a) {
    if (SKIPPED_TOP_KEYS.has(key) || !hasOwn.call(a, key)) continue;
    if (!visualStateEqual(a[key], b[key])) names.push(key);
  }
  for (const key in b) {
    if (SKIPPED_TOP_KEYS.has(key) || !hasOwn.call(b, key)) continue;
    if (!hasOwn.call(a, key) && !visualStateEqual(undefined, b[key]))
      names.push(key);
  }
  return names;
}
