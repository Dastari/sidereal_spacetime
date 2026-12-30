/** The radiation round a star (#1716, #3151), as a place that harms: when a ship is told and what follows is
 * in `area-hazards.ts`, the same for all of them. Gentle in the outer 40% of reach, then rising steeply toward
 * the star so good shields stand near 35% of reach, fail in about a minute at 20%, and no shield holds long
 * right beside the star. */
import {
  defineSetting,
  economyFactors,
  perEconomy,
} from "@sidereal/content/economy-factors";
import type { Hazard } from "./area-hazards";

function starSetting(
  key: string,
  name: string,
  unit: string,
  base: number,
  min: number,
  max: number,
  decimals: number,
  description: string,
) {
  const setting = defineSetting({
    id: `star-radiation:${key}`,
    group: "Radiation",
    name,
    unit,
    base,
    min,
    max,
    decimals,
    visible: true,
    description,
  });
  return perEconomy(() => setting.read(economyFactors()));
}

const rad = {
  floor: starSetting(
    "floor",
    "Edge shield load floor",
    "HP/m²/s",
    0.0625,
    0,
    1,
    4,
    "Base shield load inside the soft rim, matching a Wayfarer's recharge near the edge.",
  ),
  innerReach: starSetting(
    "innerReach",
    "Steep rise distance",
    "share",
    0.6,
    0.1,
    0.95,
    2,
    "Distance from the star (as a share of reach) inside which radiation climbs steeply; outside stays gentle.",
  ),
  midRise: starSetting(
    "midRise",
    "Inner zone multiplier",
    "×",
    3.5,
    0,
    20,
    2,
    "Multiplier on a star's base strength across the inner zone, setting where class L shields begin to fail.",
  ),
  midPower: starSetting(
    "midPower",
    "Inner zone steepness",
    "power",
    1.5,
    0.5,
    6,
    2,
    "Exponent for the inner-zone rise between the gentle outer shelf and the close core.",
  ),
  corePeak: starSetting(
    "corePeak",
    "Close-to-star spike",
    "×",
    64,
    0,
    200,
    1,
    "Close-to-star multiplier on a star's base strength so no shield can sit right beside the star for long.",
  ),
  corePower: starSetting(
    "corePower",
    "Close-to-star steepness",
    "power",
    11,
    2,
    20,
    1,
    "Exponent concentrating the close-to-star radiation spike near the star.",
  ),
  deep: starSetting(
    "deep",
    "Outside part wear reach",
    "share",
    0.5,
    0.1,
    1,
    2,
    "Share of the reach from the star within which unshielded outside parts take heavier wear.",
  ),
  wearShare: starSetting(
    "wearShare",
    "Base outside part wear",
    "share",
    0.03,
    0,
    0.25,
    3,
    "Base share of full health an unshielded outside part loses per wear step in a yellow star's deep zone.",
  ),
  wearPower: starSetting(
    "wearPower",
    "Part wear steepness",
    "power",
    0.42,
    0,
    1,
    2,
    "Exponent scaling unshielded outside-part wear with the inner radiation curve.",
  ),
};

export const STAR_RADIATION = {
  /** Base shield load entering inside the soft rim. */
  get floor() {
    return rad.floor();
  },
  /** Distance from the star (share of reach) inside which radiation rises steeply. */
  get innerReach() {
    return rad.innerReach();
  },
  /** Inner-zone multiplier on a star's base strength. */
  get midRise() {
    return rad.midRise();
  },
  /** Inner-zone exponent. */
  get midPower() {
    return rad.midPower();
  },
  /** Close-to-star spike multiplier on a star's base strength. */
  get corePeak() {
    return rad.corePeak();
  },
  /** Close-to-star spike exponent. */
  get corePower() {
    return rad.corePower();
  },
  /** Outside parts wear within this share of the reach, one after the other. */
  get deep() {
    return rad.deep();
  },
  /** Base share of its full health that a part loses at once, scaled steeper nearer the star. */
  get wearShare() {
    return rad.wearShare();
  },
  /** Exponent scaling unshielded part wear with the radiation curve. */
  get wearPower() {
    return rad.wearPower();
  },
};

export interface RadiatingStar {
  id: string;
  x: number;
  y: number;
  reachM: number;
  perS: number;
  intensity?: number;
  rim?: number;
}

/** Dimensionless star radiation curve: 0 at the ring, identical to `(1 - d)^2` in the outer 40% of reach,
 * then rising steeply toward the star. */
export function radiationCurve(metres: number, reachM: number): number {
  if (!(reachM > 0)) return 0;
  const d = Math.max(0, Math.min(1, metres / reachM));
  if (d >= 1) return 0;
  const u = 1 - d;
  const knee = STAR_RADIATION.innerReach;
  const t = knee > 0 && d < knee ? (knee - d) / knee : 0;
  return (
    u * u +
    STAR_RADIATION.midRise * t ** STAR_RADIATION.midPower +
    STAR_RADIATION.corePeak * t ** STAR_RADIATION.corePower
  );
}

/** Reference scale for perceptual dose compression so picture and sound stay calm in the outer 40%
 * and climb steadily from 35% of reach right up to the star. */
const DOSE_REF = 0.6;
/** From 0 at the ring to 1 right over the star, matching the steep inner curve perceptually. */
export function radiationShare(metres: number, reachM: number): number {
  const peak = radiationCurve(0, 1);
  if (!(peak > 0)) return 0;
  return (
    Math.log1p(radiationCurve(metres, reachM) / DOSE_REF) /
    Math.log1p(peak / DOSE_REF)
  );
}

/** `perS` was found for the whole field of a Wayfarer, which has so much hull, and at a time when radiation
 * kept shields from recharging. So the load has a floor as large as what its generators give back: it runs
 * empty in the same time as before in the outer 40%, then climbs steeply closer to the star. */
const HULL_M2 = 942,
  /** The floor comes in over this share of the way inwards. */
  RIM = 0.05;
export function starHazard({
  id,
  x,
  y,
  reachM,
  perS,
  intensity = 1,
  rim = RIM,
}: RadiatingStar): Hazard {
  const own = perS / HULL_M2;
  const peak = () => own * radiationCurve(0, 1) + STAR_RADIATION.floor;
  const curve = (depthM: number) => radiationCurve(reachM - depthM, reachM);
  return {
    id,
    depth: (at) => reachM - Math.hypot(at.x - x, at.y - y),
    share: (depthM) => {
      if (depthM <= 0 || !(reachM > 0)) return 0;
      const most = peak();
      if (!(most > 0)) return 0;
      const rimFactor = rim > 0 ? Math.min(1, depthM / (reachM * rim)) : 1;
      return (own * curve(depthM) + STAR_RADIATION.floor * rimFactor) / most;
    },
    wear: (depthM) =>
      depthM > reachM * (1 - STAR_RADIATION.deep)
        ? intensity *
          STAR_RADIATION.wearShare *
          curve(depthM) ** STAR_RADIATION.wearPower *
          Math.max(0.25, Math.min(2, perS / 60))
        : 0,
    harm: {
      kind: "radiation",
      get perM2S() {
        return peak() * intensity;
      },
      edge: 0,
    },
  };
}
