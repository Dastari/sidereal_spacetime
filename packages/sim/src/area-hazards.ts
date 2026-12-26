/**
 * What a place in space does to ships: the radiation round a star, the plasma of a storm, the heat of
 * glowing dust, and lightning. One set of rules for all of it. Nobody is harmed who was not told in good
 * time. Pure; `world/ship-hazards` asks it for each ship with a pilot, and the helm and the map tell with it.
 */
import type { AreaHarm, AreaHazards } from "@sidereal/content/ambience";
import {
  fieldInteriorDistance,
  type BackgroundField,
} from "./space-background";

export const HAZARD = {
  /** Nothing happens to a ship before this time has passed since it was told. */
  tellS: 20,
  /** A ship is told when it would be inside after so long, on a straight way, */
  aheadS: 30,
  /** or when it is this close to the edge, however it flies. */
  nearM: 1_000,
  /** Farther than this from the edge the matter is forgotten. */
  farM: 2_000,
  /** Harm is done in steps of this length. */
  stepS: 2,
  /** One outside part after the other wears, and none below this share: every ship can still fly out. */
  wearS: 4,
  leastShare: 0.25,
} as const;

type Place = { x: number; y: number };
type Moving = Place & { vx: number; vy: number };
/** A place that harms, whatever it is. */
export interface Hazard {
  readonly id: string;
  /** Metres to its edge: above 0 inside. */
  readonly depth: (at: Place) => number;
  readonly harm?: AreaHarm;
  /** 0 at the edge to 1 in the heart, for this many metres inside. */
  readonly share: (depthM: number) => number;
  /** The share of its full health that an outside part loses in one step of wear, so many metres inside,
   * when no shield takes anything of the harm. */
  readonly wear: (depthM: number) => number;
  readonly strikes?: AreaHazards["strikes"];
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};
/** Metres from the edge of an area to its deepest place. */
export const deepestM = (
  a: Pick<BackgroundField, "band" | "width" | "length">,
) => a.band?.halfM ?? Math.min(a.width, a.length) / 2;
/** Weak at the edge and strong in the heart: the soft edge brings the weak share, the way inwards the rest. */
export function areaShare(
  depthM: number,
  {
    featherM,
    heartM,
    edge,
  }: { featherM: number; heartM: number; edge: number },
) {
  if (depthM <= 0) return 0;
  const inwards = smooth(depthM / Math.max(1, heartM));
  return (
    edge * smooth(depthM / Math.max(1, featherM)) + (1 - edge) * inwards ** 2
  );
}
/** Weaker than this share of the heart, a place wears shields only. */
const DEEP = 0.25;
/** The heart begins where this share of the way to the deepest place is done. */
const HEART = 0.7;
export function areaHazard(
  area: BackgroundField,
  { harm, strikes }: AreaHazards,
): Hazard {
  const deepest = deepestM(area),
    shape = {
      featherM: Math.min(area.feather ?? deepest * 0.2, deepest * 0.6),
      heartM: deepest * HEART,
      edge: harm?.edge ?? 0.25,
    };
  const share = (depthM: number) => areaShare(depthM, shape);
  return {
    ...{ id: area.id, harm, strikes, share },
    depth: ({ x, y }) => fieldInteriorDistance(area, { x, y, height: 0 }),
    wear: (depthM) =>
      harm && share(depthM) > DEEP
        ? Math.min(0.06, 0.24 * harm.perM2S * share(depthM))
        : 0,
  };
}

/** Seconds until a ship that flies on like this is inside: 0 when it is, Infinity when not in time. */
export function secondsToHazard(
  ship: Moving,
  { depth }: Pick<Hazard, "depth">,
) {
  const at = (s: number) =>
    depth({ x: ship.x + ship.vx * s, y: ship.y + ship.vy * s });
  if (at(0) > 0) return 0;
  const speed = Math.hypot(ship.vx, ship.vy);
  // It cannot get there: this saves the way of nearly every ship.
  if (-at(0) > speed * HAZARD.aheadS * 1.01) return Infinity;
  for (let s = 0.5; s <= HAZARD.aheadS; s += 0.5) if (at(s) > 0) return s;
  return Infinity;
}
/** What a ship has to know now, if it has a pilot. */
export function hazardNews(
  ship: Moving,
  h: Hazard,
): "warn" | "keep" | "forget" {
  const outside = -h.depth(ship);
  if (outside < HAZARD.nearM || secondsToHazard(ship, h) <= HAZARD.aheadS)
    return "warn";
  return outside > HAZARD.farM ? "forget" : "keep";
}
/** The load on a ship that was told `toldS` seconds ago, for each square metre and second. */
export function hazardLoad(ship: Place, h: Hazard, toldS: number) {
  if (!h.harm || toldS < HAZARD.tellS) return;
  const share = h.share(h.depth(ship));
  return share > 0
    ? { kind: h.harm.kind, perM2S: h.harm.perM2S * share, share }
    : undefined;
}

// ------------------------------------------------------------------ lightning

export const LIGHTNING = {
  /** The thin leader and the crackle: so long a ship is told before it is struck. */
  leadS: 1.5,
  /** Never twice within this time. */
  restS: 25,
  /** A rock this big, this near to the hull, catches it mostly. */
  rockM: 12,
  rockNearM: 45,
  rockShare: 0.75,
  /** What it does to the outside part that it hits when no shield is left: a share of its full health at
   * the most, and it stands still for a while. */
  partShare: 0.15,
  tripS: 6,
} as const;
/** What makes a ship a good mark. */
export interface StrikeMark {
  readonly speedMs: number;
  /** Lamps on. */
  readonly lit: boolean;
  /** 0 to 1: how hard the main engines burn. */
  readonly burn: number;
  /** It fired in the last seconds. */
  readonly fired: boolean;
  /** It runs dark. */
  readonly dark: boolean;
}
/** From about 0.1 for a ship that creeps along in the dark to 1 for a loud one. */
export function strikeDraw({ speedMs, lit, burn, fired, dark }: StrikeMark) {
  const loud =
    0.25 +
    0.3 * Math.min(1, speedMs / 120) +
    0.15 * Number(lit) +
    0.1 * Math.min(1, burn) +
    0.2 * Number(fired);
  return dark ? loud * 0.4 : loud;
}
/** The chance of a strike in this time. `perMinute` is that of a loud ship in the heart. */
export const strikeChance = (
  perMinute: number,
  share: number,
  mark: StrikeMark,
  seconds: number,
) => 1 - Math.exp((-perMinute / 60) * share * strikeDraw(mark) * seconds);
/** The rock that catches a strike, if one is big and near enough. `roll` is 0 to 1. */
export function strikeRock<T extends Place & { radius: number }>(
  ship: Place & { radiusM: number },
  rocks: Iterable<T>,
  roll: number,
): T | undefined {
  if (roll >= LIGHTNING.rockShare) return;
  let best: T | undefined,
    least: number = LIGHTNING.rockNearM;
  for (const rock of rocks) {
    if (rock.radius < LIGHTNING.rockM) continue;
    const gap =
      Math.hypot(rock.x - ship.x, rock.y - ship.y) - rock.radius - ship.radiusM;
    if (gap < least) ((least = gap), (best = rock));
  }
  return best;
}
