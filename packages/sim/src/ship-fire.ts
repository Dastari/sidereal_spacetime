/** Inventory definition and dedicated wall-slot tag. The holder is a container. */
export const EXTINGUISHER = "fire-extinguisher";
export const FIRE_HOLDER = "extinguisher-holder";

/** Only cylinders in the two dedicated sockets travel with a hull as standard equipment. */
export function fittedExtinguisher(
  placedObjectId: string | undefined,
  definitionId: string,
) {
  return (
    definitionId === EXTINGUISHER &&
    !!placedObjectId &&
    (placedObjectId.endsWith(":helm/" + FIRE_HOLDER) ||
      placedObjectId.endsWith(":engine/" + FIRE_HOLDER))
  );
}

/** The visibleFireScene view, passed to the renderer as fireScene().
 * Rows appear on ignition / first spray and disappear on extinction / release
 * or loss of sight. Do not keep effects after a row leaves the view. */
export interface FireSceneRow {
  id: string;
  /** "fire", "scorch", "holder" or "spray". */
  kind: string;
  shipId: string;
  stationId: string;
  deckId: string;
  roomId: string;
  /** Local floor metres, like character localX/Y. For holders, the wall face
   * at floor level. For spray, the person. */
  x: number;
  y: number;
  /** Unit normal away from the wall or direction of the jet. */
  dx: number;
  dy: number;
  /** 0..1 for fire/scorch, 1 occupied or 0 empty for a holder.
   * For spray, the unobstructed length in metres. */
  strength: number;
  /** Person operating the nozzle, otherwise empty. */
  characterId: string;
  /** Fill fraction of the bottle, if present. */
  amount?: number;
  /** "old" for a weathered fitting. */
  variant?: string;
}

import { tunedRow } from "@sidereal/content/economy-factors";

export const FIRE = tunedRow(
  "fire",
  "Ship fires",
  {
    ignition: 0.2,
    growth: 0.009,
    air: 0.8,
    airWarning: 75,
    minimum: 35,
    unattended: 12,
    entryGrace: 5,
    spreadOpen: 55,
    spreadClosed: 180,
    reach: 2,
    injury: 2,
    wear: 0.0015,
    hit: 0.06,
    short: 0.12,
    hot: 0.15,
    redline: 0.98,
    burning: 0.25,
    distance: 5,
    width: 0.7,
    suppression: 0.4,
    duration: 20,
    refill: 0.25,
    scorch: 45,
  },
  {
    ignition: ["Initial strength", "share", 0.05, 1, 2],
    growth: ["Growth per second", "share", 0, 0.2, 3],
    airWarning: ["Low air warning", "kPa", 60, 95],
    air: ["Air used at full strength", "kPa/s", 0.1, 30, 1],
    minimum: ["Minimum air pressure", "kPa", 5, 95],
    entryGrace: ["Protection after entering", "s", 5, 60],
    unattended: ["Burnout without crew", "s", 1, 60],
    spreadOpen: ["Spread through an opening", "s", 2, 180],
    spreadClosed: ["Spread through a shut door", "s", 5, 600],
    reach: ["Heat radius", "m", 0.5, 5, 1],
    injury: ["Burn damage", "HP/s", 0, 15, 1],
    wear: ["Equipment wear per second", "share", 0, 0.01, 4],
    hit: ["Ignition on penetration", "chance", 0, 1, 3],
    short: ["Ignition on lightning trip", "chance", 0, 1, 3],
    hot: ["Ignition on overheating", "chance", 0, 1, 3],
    redline: ["Overheat threshold", "share", 0.5, 1, 2],
    burning: ["Ignition on burning hit", "chance", 0, 1, 3],
    distance: ["Spray reach", "m", 1, 10, 1],
    width: ["Spray radius", "m", 0.1, 1.5, 1],
    suppression: ["Suppression per second", "share", 0.05, 1, 2],
    duration: ["Full cylinder", "s", 2, 60],
    refill: ["Refill per water bottle", "share", 0.05, 1, 2],
    scorch: ["Scorch lasts", "s", 1, 300],
  },
  true,
);

/** A pulse is a single server transaction. A lost mouse-up cannot empty a cylinder. */
export const SPRAY_MS = 200;
/** Metres round the middle of a fire of this strength that burn. Drawn and put out by the same number. */
export const flameWidth = (strength: number) =>
  0.24 + 1.36 * Math.min(1, Math.max(0, strength));
/** Whether a jet of this length passes through the flames whose middle is at x, y from the nozzle. */
export function sprayHits(
  x: number,
  y: number,
  dx: number,
  dy: number,
  length: number,
  flames = 0,
) {
  const along = x * dx + y * dy;
  return (
    // Somebody who stands among the flames still has to turn towards their middle.
    along >= 0 &&
    along <= length + flames &&
    Math.abs(x * dy - y * dx) <= FIRE.width + flames
  );
}
export function burn(
  strength: number,
  pressure: number,
  absent: number,
  seconds: number,
) {
  if (pressure < FIRE.minimum || absent >= FIRE.unattended) return 0;
  return Math.min(1, strength + (absent ? 0 : seconds * FIRE.growth));
}
