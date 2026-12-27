/**
 * How each handheld weapon looks and moves when it fires. PRESENTATION ONLY: no damage, range, rate
 * or magazine numbers live here, and nothing here can delay or move a hit. The server accepts a
 * shot and its end points first; `packages/render/src/weapon-feel` then plays one of these.
 *
 * Ids are `<damage>.<family>` (for example `plasma.smg`), `legend.<slug>` or `unique.<faction>-<gun>`. A new weapon needs a
 * row of data, never new code: a damage type gives the look, a family gives the weight and rhythm,
 * and a profile may override any field. An unknown id falls back (`weaponFeel`).
 */
import { FACTION_UNIQUE_FEEL } from "./faction-uniques";
import { GUN_ITEMS, gunItem } from "./gun-items";
import { readGunLook } from "./gun-looks";
import { SILENCED_GUN_IDS, silencedId, silencerFor } from "./silencers";

export * from "./weapon-feel-surface";
export * from "./weapon-feel-close";

export type WeaponDamage = "ballistic" | "laser" | "plasma";
export const WEAPON_DAMAGE: readonly WeaponDamage[] = [
  "ballistic",
  "laser",
  "plasma",
];
/**
 * Energy light is fixed by damage type, whatever faction theme the weapon wears, so a shot always
 * says what it does. The glow on the gun, its flash, projectile, impact and reload cell all use it.
 * Only a legendary weapon brings its own colour.
 */
export const ENERGY_COLOR: Readonly<Record<WeaponDamage, string>> = {
  ballistic: "#ffa63d",
  laser: "#2fdcff",
  plasma: "#ff3fd0",
};
export type WeaponFamily =
  | "pistol"
  | "heavy-pistol"
  | "smg"
  | "carbine"
  | "assault-rifle"
  | "sniper-rifle"
  | "shotgun"
  | "heavy-gun"
  | "launcher";
export const WEAPON_FAMILIES: readonly WeaponFamily[] = [
  "pistol",
  "heavy-pistol",
  "smg",
  "carbine",
  "assault-rifle",
  "sniper-rifle",
  "shotgun",
  "heavy-gun",
  "launcher",
];

/** `[seconds, brightness]`, linear between keys. 1 is the item's resting glow. */
export type LightKey = readonly [number, number];

export interface FlashFeel {
  /** Radius of the burst at the muzzle, metres. */
  sizeM: number;
  lifeS: number;
  /**
   * burst: burning powder. lens: hard point of light. discharge: energy dumped forward.
   * glow: what a silencer lets out, a dim spot without flame, sparks or jets.
   */
  shape: "burst" | "lens" | "discharge" | "glow";
  /** Burning grains thrown from the barrel. */
  sparks: number;
  /** Length of the forward flame or discharge, metres (0 = none). */
  plumeM: number;
  /** Side jets from a muzzle brake or vents, metres (0 = none). */
  sideM: number;
  /** Gas escaping sideways behind the muzzle, as at a revolver's cylinder. */
  gap?: { backM: number; lengthM: number };
  /**
   * Second colour, a maker's own: the outer part of the flash and every other spark. The middle, the
   * round and the hit keep `color`, which says what the weapon does. It recolours light, it adds none.
   */
  accent?: string;
  /** Light pooled on the deck under the muzzle. Not a scene light. */
  pool: { radiusM: number; power: number };
}

export interface ProjectileFeel {
  kind: "tracer" | "beam" | "bolt" | "plasma";
  widthM: number;
  lengthM: number;
  speedMps: number;
  /**
   * The hit is already decided when the shot is shown, so the longest flight is short: a far shot
   * travels faster rather than arriving late.
   */
  maxFlightS: number;
  /** Seconds a beam or trail stays after the shot. */
  lingerS: number;
  /** Embers shed per metre. */
  motesPerM: number;
  /** Coloured light travelling along the deck with it. */
  pool: { radiusM: number; power: number };
}

export interface ImpactFeel {
  sizeM: number;
  sparks: number;
  /** Small solid chips. */
  chips: number;
  /** Dust or vapour puffs. */
  dust: number;
  mark: "dent" | "scorch" | "splash";
  markM: number;
  markS: number;
  pool: { radiusM: number; power: number };
}

export interface EjectFeel {
  kind: "casing" | "cell" | "vent" | "none";
  /** Solid size: width and length, metres. */
  sizeM: readonly [number, number];
  speedMps: number;
  delayS: number;
  /** Vent only: how long the puff lasts. */
  lifeS: number;
  /** Casing only: brass without it. */
  color?: string;
}

export interface RecoilFeel {
  /** Travel back along the barrel, metres, at the peak of one shot. */
  backM: number;
  /** Muzzle rise, sideways swing and roll, radians. */
  riseRad: number;
  yawRad: number;
  rollRad: number;
  /** Shoulder twist and chest lean-back, radians. */
  shoulderRad: number;
  chestRad: number;
  /** Time to snap back, and to recover. A long recovery reads as weight. */
  attackS: number;
  settleS: number;
  /** Most shots' worth of recoil that sustained fire can build up. */
  buildUp: number;
}

export interface WeaponFeel {
  id: string;
  damage: WeaponDamage;
  family: WeaponFamily;
  /** `ENERGY_COLOR`, or a legendary weapon's own. Never the faction theme's. */
  color: string;
  flash: FlashFeel;
  projectile: ProjectileFeel;
  impact: ImpactFeel;
  eject: EjectFeel;
  /** Muzzle smoke per shot, and how long it hangs. */
  smoke: { wisps: number; sizeM: number; lifeS: number };
  /** Barrel heat: `perShot` of 1, cooling to nothing in `coolS`; vents glow above `showAt`. */
  heat: {
    perShot: number;
    coolS: number;
    showAt: number;
    /**
     * Lets its heat out at the item's `socket.vent`, in this many small breaths, when the shooter
     * stops while it is above `showAt`; once per cooling down.
     */
    vent?: { puffs: number };
  };
  recoil: RecoilFeel;
  /** Camera nudge for the shooter's own shots, metres at the view target. */
  kick: { metres: number; settleS: number };
  /** Item light: `shot` plays from each shot, `idle` loops slowly (legendary items). */
  light: {
    shot: readonly LightKey[];
    idle?: readonly LightKey[];
  };
  /** Part clips by name, played if the item has them; and how fast. */
  clips: { fire: string; reload: string; idle?: string; rate: number };
  /** Reload moments, seconds from the start of the clip. */
  reload: { outS: number; inS: number; readyS: number };
}

type Deep<T> = T extends readonly unknown[] | string | number | boolean
  ? T
  : { [K in keyof T]?: Deep<T[K]> };

interface FamilyRow {
  /** Overall size of flash and impact against the assault rifle. */
  scale: number;
  /** Projectile width and length against the assault rifle. */
  round: readonly [number, number];
  /** Life of the flash against the assault rifle. */
  hold: number;
  side: number;
  heat: number;
  smoke: number;
  recoil: RecoilFeel;
  kick: WeaponFeel["kick"];
  casing: readonly [number, number];
  clipRate: number;
  reload: WeaponFeel["reload"];
}

/** The left hand brings the magazine home at frame 25 of every body reload clip. */
const LONG_RELOAD = { outS: 0.21, inS: 1.04, readyS: 1.58 };
const SHORT_RELOAD = { outS: 0.17, inS: 1.04, readyS: 1.25 };

/** Weight and rhythm. A sniper shot is an event; an SMG is a stream. */
const FAMILY: Readonly<Record<WeaponFamily, FamilyRow>> = {
  pistol: {
    scale: 0.82,
    round: [0.85, 0.7],
    hold: 1,
    side: 0,
    heat: 0.12,
    smoke: 1,
    recoil: {
      backM: 0.035,
      riseRad: 0.19,
      yawRad: 0.035,
      rollRad: 0.05,
      shoulderRad: 0.045,
      chestRad: 0.02,
      attackS: 0.012,
      settleS: 0.1,
      buildUp: 1.5,
    },
    kick: { metres: 0.012, settleS: 0.14 },
    casing: [0.022, 0.05],
    clipRate: 1.4,
    reload: SHORT_RELOAD,
  },
  "heavy-pistol": {
    scale: 1.1,
    round: [1.2, 0.85],
    hold: 1.2,
    side: 0.16,
    heat: 0.2,
    smoke: 2,
    recoil: {
      backM: 0.06,
      riseRad: 0.34,
      yawRad: 0.05,
      rollRad: 0.09,
      shoulderRad: 0.09,
      chestRad: 0.05,
      attackS: 0.014,
      settleS: 0.15,
      buildUp: 1.3,
    },
    kick: { metres: 0.026, settleS: 0.2 },
    casing: [0.028, 0.065],
    clipRate: 1,
    reload: SHORT_RELOAD,
  },
  smg: {
    scale: 0.66,
    round: [0.7, 0.62],
    hold: 0.75,
    side: 0,
    heat: 0.045,
    smoke: 0.35,
    recoil: {
      backM: 0.016,
      riseRad: 0.045,
      yawRad: 0.028,
      rollRad: 0.02,
      shoulderRad: 0.02,
      chestRad: 0.008,
      attackS: 0.008,
      settleS: 0.045,
      buildUp: 2.4,
    },
    kick: { metres: 0.005, settleS: 0.08 },
    casing: [0.02, 0.042],
    clipRate: 3,
    reload: SHORT_RELOAD,
  },
  carbine: {
    scale: 0.85,
    round: [0.9, 0.85],
    hold: 0.9,
    side: 0,
    heat: 0.055,
    smoke: 0.5,
    recoil: {
      backM: 0.024,
      riseRad: 0.055,
      yawRad: 0.02,
      rollRad: 0.02,
      shoulderRad: 0.035,
      chestRad: 0.014,
      attackS: 0.01,
      settleS: 0.06,
      buildUp: 2.2,
    },
    kick: { metres: 0.008, settleS: 0.1 },
    casing: [0.022, 0.06],
    clipRate: 2.4,
    reload: LONG_RELOAD,
  },
  "assault-rifle": {
    scale: 1,
    round: [1, 1],
    hold: 1,
    side: 0.17,
    heat: 0.1,
    smoke: 0.8,
    recoil: {
      backM: 0.042,
      riseRad: 0.085,
      yawRad: 0.024,
      rollRad: 0.03,
      shoulderRad: 0.06,
      chestRad: 0.026,
      attackS: 0.012,
      settleS: 0.085,
      buildUp: 1.9,
    },
    kick: { metres: 0.014, settleS: 0.14 },
    casing: [0.024, 0.068],
    clipRate: 1.7,
    reload: LONG_RELOAD,
  },
  "sniper-rifle": {
    scale: 1.65,
    round: [1.5, 2.6],
    hold: 1.7,
    side: 0.36,
    heat: 0.55,
    smoke: 3,
    recoil: {
      backM: 0.105,
      riseRad: 0.2,
      yawRad: 0.03,
      rollRad: 0.06,
      shoulderRad: 0.17,
      chestRad: 0.1,
      attackS: 0.018,
      settleS: 0.24,
      buildUp: 1,
    },
    kick: { metres: 0.055, settleS: 0.38 },
    casing: [0.032, 0.105],
    clipRate: 0.7,
    reload: LONG_RELOAD,
  },
  shotgun: {
    scale: 1.35,
    round: [0.62, 0.4],
    hold: 1.25,
    side: 0,
    heat: 0.3,
    smoke: 3,
    recoil: {
      backM: 0.085,
      riseRad: 0.17,
      yawRad: 0.03,
      rollRad: 0.05,
      shoulderRad: 0.13,
      chestRad: 0.075,
      attackS: 0.016,
      settleS: 0.19,
      buildUp: 1,
    },
    kick: { metres: 0.036, settleS: 0.26 },
    casing: [0.04, 0.075],
    clipRate: 1,
    reload: LONG_RELOAD,
  },
  "heavy-gun": {
    scale: 1.05,
    round: [1.15, 1],
    hold: 0.85,
    side: 0.2,
    heat: 0.03,
    smoke: 0.4,
    recoil: {
      backM: 0.02,
      riseRad: 0.028,
      yawRad: 0.02,
      rollRad: 0.018,
      shoulderRad: 0.03,
      chestRad: 0.016,
      attackS: 0.008,
      settleS: 0.055,
      buildUp: 3,
    },
    kick: { metres: 0.009, settleS: 0.1 },
    casing: [0.026, 0.08],
    clipRate: 2.5,
    reload: LONG_RELOAD,
  },
  launcher: {
    scale: 1.5,
    round: [2.2, 0.6],
    hold: 1.5,
    side: 0.2,
    heat: 0.4,
    smoke: 4,
    recoil: {
      backM: 0.09,
      riseRad: 0.13,
      yawRad: 0.03,
      rollRad: 0.05,
      shoulderRad: 0.14,
      chestRad: 0.08,
      attackS: 0.018,
      settleS: 0.22,
      buildUp: 1,
    },
    kick: { metres: 0.04, settleS: 0.3 },
    casing: [0.05, 0.1],
    clipRate: 0.8,
    reload: LONG_RELOAD,
  },
};

const ENERGY_LIGHT: Readonly<
  Record<WeaponDamage, (f: FamilyRow) => readonly LightKey[]>
> = {
  ballistic: () => [
    [0, 1],
    [0.02, 1.5],
    [0.14, 1],
  ],
  // The emitter flares, then the coils sag and refill.
  laser: (f) => [
    [0, 3.2],
    [0.05, 2.2],
    [0.12 * f.hold, 0.45],
    [0.34 * f.hold, 1],
  ],
  plasma: (f) => [
    [0, 3.6],
    [0.08, 2.4],
    [0.16 * f.hold, 0.3],
    [0.45 * f.hold, 1.25],
    [0.6 * f.hold, 1],
  ],
};

/** Look of a damage type at assault-rifle size; the family row then scales it. */
function build(damage: WeaponDamage, family: WeaponFamily): WeaponFeel {
  const f = FAMILY[family];
  const [w, l] = f.round;
  const base = {
    id: `${damage}.${family}`,
    damage,
    family,
    recoil: f.recoil,
    kick: f.kick,
    light: { shot: ENERGY_LIGHT[damage](f) },
    clips: { fire: "fire", reload: "reload", rate: f.clipRate },
    reload: f.reload,
  };
  const soften = (k: number): RecoilFeel => ({
    ...f.recoil,
    backM: f.recoil.backM * k,
    riseRad: f.recoil.riseRad * k,
    shoulderRad: f.recoil.shoulderRad * k,
    chestRad: f.recoil.chestRad * k,
  });
  if (damage === "ballistic")
    return {
      ...base,
      color: ENERGY_COLOR.ballistic,
      flash: {
        sizeM: 0.25 * f.scale,
        lifeS: 0.045 * f.hold,
        shape: "burst",
        sparks: 3 * f.scale,
        plumeM: 0.44 * f.scale,
        sideM: f.side,
        pool: { radiusM: 1.5 * f.scale, power: 0.5 },
      },
      projectile: {
        kind: "tracer",
        widthM: 0.024 * w,
        lengthM: 1.7 * l,
        speedMps: 110,
        maxFlightS: 0.09,
        lingerS: family === "sniper-rifle" ? 0.5 : 0.09,
        motesPerM: 0,
        pool: { radiusM: 0.5, power: 0.12 },
      },
      impact: {
        sizeM: 0.2 * f.scale,
        sparks: Math.round(13 * f.scale),
        chips: Math.round(2.4 * f.scale),
        dust: Math.max(1, Math.round(1.6 * f.scale)),
        mark: "dent",
        markM: 0.075 * Math.sqrt(f.scale),
        markS: 2.4,
        pool: { radiusM: 0.7 * f.scale, power: 0.35 },
      },
      eject: {
        kind: "casing",
        sizeM: f.casing,
        speedMps: 1.9 + 0.35 * f.scale,
        delayS: family === "sniper-rifle" ? 0.34 : 0.02,
        lifeS: 2.2,
      },
      smoke: { wisps: f.smoke, sizeM: 0.16 * f.scale, lifeS: 0.75 },
      heat: { perShot: f.heat, coolS: 2.2, showAt: 0.55 },
    };
  if (damage === "laser")
    return {
      ...base,
      color: ENERGY_COLOR.laser,
      // Light has no kick of its own: what is left is the cell and the shutter.
      recoil: soften(0.45),
      kick: { metres: f.kick.metres * 0.6, settleS: f.kick.settleS * 0.8 },
      flash: {
        sizeM: 0.2 * f.scale,
        lifeS: 0.085 * f.hold,
        shape: "lens",
        sparks: 0,
        plumeM: 0,
        sideM: 0,
        pool: { radiusM: 1.25 * f.scale, power: 0.38 },
      },
      projectile: {
        // Fast weapons fire separate darts so a stream stays readable.
        kind:
          family === "smg" || family === "carbine" || family === "heavy-gun"
            ? "bolt"
            : "beam",
        widthM: 0.03 * w,
        lengthM: 0.85 * l,
        speedMps: 170,
        maxFlightS: 0.055,
        lingerS: 0.13 * f.hold,
        motesPerM: 0,
        pool: { radiusM: 0.55, power: 0.2 },
      },
      impact: {
        sizeM: 0.17 * f.scale,
        sparks: Math.round(7 * f.scale),
        chips: 0,
        dust: 1,
        mark: "scorch",
        markM: 0.12 * Math.sqrt(f.scale),
        markS: 1.9,
        pool: { radiusM: 0.75 * f.scale, power: 0.42 },
      },
      eject: {
        kind: "vent",
        sizeM: [0.03, 0.03],
        speedMps: 0.7,
        delayS: 0.09 * f.hold,
        lifeS: 0.4,
      },
      smoke: { wisps: 0, sizeM: 0.12, lifeS: 0.5 },
      heat: { perShot: f.heat * 1.15, coolS: 1.7, showAt: 0.4 },
    };
  return {
    ...base,
    color: ENERGY_COLOR.plasma,
    recoil: { ...soften(0.85), settleS: f.recoil.settleS * 1.2 },
    flash: {
      sizeM: 0.2 * f.scale,
      lifeS: 0.07 * f.hold,
      shape: "discharge",
      sparks: 3 * f.scale,
      plumeM: 0.42 * f.scale,
      sideM: 0,
      pool: { radiusM: 1.45 * f.scale, power: 0.42 },
    },
    projectile: {
      kind: "plasma",
      widthM: 0.105 * (0.5 + 0.5 * w),
      lengthM: 0.95 * (0.6 + 0.4 * l),
      speedMps: 60,
      maxFlightS: 0.14,
      lingerS: 0.3,
      motesPerM: 1.4,
      pool: { radiusM: 1.05 * (0.6 + 0.4 * w), power: 0.4 },
    },
    impact: {
      sizeM: 0.27 * f.scale,
      sparks: Math.round(8 * f.scale),
      chips: 0,
      dust: 1,
      mark: "splash",
      markM: 0.22 * Math.sqrt(f.scale),
      markS: 2.6,
      pool: { radiusM: 1.1 * f.scale, power: 0.5 },
    },
    eject: {
      kind: "vent",
      sizeM: [0.05, 0.05],
      speedMps: 1.1,
      delayS: 0.12 * f.hold,
      lifeS: 0.55,
    },
    smoke: { wisps: 0, sizeM: 0.14, lifeS: 0.6 },
    heat: { perShot: f.heat * 1.1, coolS: 2.4, showAt: 0.35 },
  };
}

function merge<T extends object>(base: T, over: NoInfer<Deep<T>>): T {
  const out = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(over)) {
    const old = out[key];
    out[key] =
      value &&
      old &&
      typeof value === "object" &&
      typeof old === "object" &&
      !Array.isArray(value)
        ? merge(old as object, value as never)
        : value;
  }
  return out as T;
}

export interface LegendFeel {
  /** Start from this standard profile. */
  base: string;
  over: Deep<Omit<WeaponFeel, "id" | "damage" | "family">>;
}

/**
 * Bespoke weapons. Add `"legend.<slug>": { base: "laser.sniper-rifle", over: { … } }` when the
 * legends lane exports one; its own light keys, part clips and projectile go in `over`.
 */
export const LEGEND_FEEL: Readonly<Record<string, LegendFeel>> = {
  "legend.house-edge": {
    base: "ballistic.heavy-pistol",
    over: {
      color: "#ff230b",
    },
  },
  "legend.little-argosy": {
    base: "plasma.pistol",
    over: {
      color: "#ff661f",
    },
  },
  "legend.keepers-lamp": {
    base: "laser.pistol",
    over: {
      color: "#ff661f",
    },
  },
  "legend.double-feature": {
    base: "laser.smg",
    over: {
      color: "#ff661f",
    },
  },
  "legend.cradle-song": {
    base: "ballistic.smg",
    over: {
      color: "#ff661f",
    },
  },
  "legend.whalefall": {
    base: "plasma.assault-rifle",
    over: {
      color: "#1966ff",
    },
  },
  "legend.gold-seam": {
    base: "ballistic.carbine",
    over: {
      color: "#ff661f",
    },
  },
  "legend.night-loom": {
    base: "laser.assault-rifle",
    over: {
      color: "#19ff28",
    },
  },
  "legend.spinnaker": {
    base: "plasma.sniper-rifle",
    over: {
      color: "#ff230b",
    },
  },
  "legend.the-narrows": {
    base: "ballistic.sniper-rifle",
    over: {
      color: "#ff661f",
    },
  },
  "legend.long-baseline": {
    base: "laser.sniper-rifle",
    over: {
      color: "#ff661f",
    },
  },
  "legend.borrowed-breath": {
    base: "plasma.shotgun",
    over: {
      color: "#ff490b",
    },
  },
  "legend.evensong": {
    base: "ballistic.shotgun",
    over: {
      color: "#ff661f",
    },
  },
  "legend.slow-freight": {
    base: "ballistic.heavy-gun",
    over: {
      color: "#ff661f",
    },
  },
  "legend.late-bloomer": {
    base: "plasma.launcher",
    over: {
      color: "#ff661f",
    },
  },
  "legend.pl4-breakwater": {
    base: "ballistic.launcher",
    over: {
      color: "#ff1fb4",
    },
  },
  // Six heavy rounds: gas bursts from the cylinder gap too, and the cases stay in the cylinder.
  "legend.hr12-bailiff": {
    base: "ballistic.heavy-pistol",
    over: {
      color: "#ff9a2e",
      flash: {
        sizeM: 0.25,
        lifeS: 0.06,
        sparks: 7,
        plumeM: 0.72,
        sideM: 0,
        gap: { backM: 0.45, lengthM: 0.3 },
        pool: { radiusM: 2, power: 0.6 },
      },
      projectile: { widthM: 0.034, lengthM: 1.7 },
      impact: { sizeM: 0.3, sparks: 20, chips: 5, dust: 3, markM: 0.11 },
      eject: { kind: "none" },
      smoke: { wisps: 3, sizeM: 0.22, lifeS: 1.1 },
      recoil: { backM: 0.075, riseRad: 0.44, rollRad: 0.12, settleS: 0.2 },
      kick: { metres: 0.034, settleS: 0.24 },
    },
  },
  // Suppressed: a thin round. What shows is smoke creeping out of the can.
  "legend.sx5-stillwater": {
    base: "ballistic.smg",
    over: {
      color: "#ffc890",
      projectile: { widthM: 0.011, lengthM: 0.7, lingerS: 0.05 },
      impact: { sizeM: 0.11, sparks: 6, pool: { radiusM: 0.35, power: 0.2 } },
      recoil: { backM: 0.012, riseRad: 0.028, yawRad: 0.016 },
      kick: { metres: 0.003 },
    },
  },
  // Vents dump sideways with every bolt; the bolt is long and heavy and leaves molten metal.
  "legend.pa21-mainstay": {
    base: "plasma.assault-rifle",
    over: {
      color: "#ff1fb4",
      flash: {
        sizeM: 0.24,
        sparks: 5,
        plumeM: 0.55,
        sideM: 0.26,
        pool: { radiusM: 1.7, power: 0.5 },
      },
      projectile: { widthM: 0.125, lengthM: 1.35, motesPerM: 2 },
      impact: {
        sizeM: 0.33,
        sparks: 13,
        markM: 0.28,
        markS: 3.2,
        pool: { radiusM: 1.3, power: 0.55 },
      },
      eject: { sizeM: [0.07, 0.07], speedMps: 1.5, lifeS: 0.7 },
    },
  },
  // A long braked barrel: the gas goes sideways, not forward, a long thin tracer and a case thrown out at once.
  "legend.br71-treeline": {
    base: "ballistic.sniper-rifle",
    over: {
      color: "#ffb45a",
      flash: {
        sizeM: 0.17,
        lifeS: 0.06,
        sparks: 4,
        plumeM: 0.2,
        sideM: 0.5,
        pool: { radiusM: 2.1, power: 0.55 },
      },
      projectile: { widthM: 0.028, lengthM: 5.2, lingerS: 0.4 },
      impact: { sizeM: 0.32, sparks: 24, chips: 5 },
      eject: { speedMps: 3, delayS: 0.03 },
      smoke: { wisps: 2 },
    },
  },
  // Made for doors: a wide dirty blast, and paint and filler come off in lumps.
  "legend.bs12-hatchway": {
    base: "ballistic.shotgun",
    over: {
      color: "#ff8a2a",
      flash: {
        sizeM: 0.46,
        lifeS: 0.07,
        sparks: 14,
        plumeM: 0.5,
        sideM: 0.3,
        pool: { radiusM: 2.4, power: 0.65 },
      },
      impact: { sizeM: 0.34, sparks: 26, chips: 9, dust: 5, markM: 0.12 },
      eject: { color: "#b8321e" },
      smoke: { wisps: 5, sizeM: 0.28, lifeS: 1.2 },
      recoil: { backM: 0.1, chestRad: 0.095, settleS: 0.23 },
      kick: { metres: 0.044, settleS: 0.3 },
    },
  },
  // Twin barrels: a long straight flame, every round a tracer, and heat that builds until it shimmers.
  "legend.hg30-drumfire": {
    base: "ballistic.heavy-gun",
    over: {
      color: "#ff9a2e",
      flash: {
        sizeM: 0.22,
        sparks: 5,
        plumeM: 0.62,
        sideM: 0.12,
        pool: { radiusM: 1.9, power: 0.55 },
      },
      projectile: { widthM: 0.032, lengthM: 2.3 },
      impact: { sizeM: 0.25, sparks: 17, chips: 3, dust: 2 },
      heat: { perShot: 0.05, coolS: 3.5, showAt: 0.4 },
      smoke: { wisps: 0.7, sizeM: 0.2, lifeS: 1 },
    },
  },
  // Three shutters on each side open with the shot; the beam is short, thick and gone at once.
  "legend.lp4-proctor": {
    base: "laser.pistol",
    over: {
      color: "#1fb6ff",
      flash: {
        sizeM: 0.19,
        gap: { backM: 0.22, lengthM: 0.13 },
        pool: { radiusM: 1.1, power: 0.4 },
      },
      projectile: { widthM: 0.032, lingerS: 0.09 },
      impact: { sizeM: 0.16, sparks: 9, markM: 0.12 },
    },
  },
  // A stream of short hard darts, and heat that shows early.
  "legend.ls9-tandem": {
    base: "laser.smg",
    over: {
      color: "#1fb6ff",
      flash: { sizeM: 0.16, lifeS: 0.05 },
      projectile: { widthM: 0.03, lengthM: 0.42 },
      impact: { sizeM: 0.13, sparks: 7 },
      eject: { sizeM: [0.035, 0.035], speedMps: 1.2 },
      heat: { showAt: 0.3, coolS: 2.4 },
    },
  },
  // Charge jumps off three open prongs before it leaves as a tight bolt.
  "legend.pc17-vedette": {
    base: "plasma.carbine",
    over: {
      color: "#ff1fb4",
      flash: { sizeM: 0.2, sparks: 7, plumeM: 0.3, sideM: 0.17 },
      projectile: { widthM: 0.085, lengthM: 1.15, motesPerM: 2.2 },
      impact: { sparks: 11, markM: 0.17 },
    },
  },
  // One clean thin line that stays a moment, then the cooling fins blow out.
  "legend.la8-halyard": {
    base: "laser.assault-rifle",
    over: {
      color: "#1fb6ff",
      flash: { sizeM: 0.17 },
      projectile: { widthM: 0.022, lingerS: 0.2 },
      impact: { sizeM: 0.15, sparks: 11, markM: 0.09, markS: 2.6 },
      eject: { sizeM: [0.05, 0.05], speedMps: 1.3, lifeS: 0.6 },
    },
  },
  // Made to stop machines: nearly all the gas goes sideways through a brake as big as a fist.
  "legend.am20-headland": {
    base: "ballistic.sniper-rifle",
    over: {
      color: "#ff9a2e",
      flash: {
        sizeM: 0.24,
        lifeS: 0.08,
        sparks: 9,
        plumeM: 0.22,
        sideM: 0.8,
        pool: { radiusM: 2.6, power: 0.65 },
      },
      projectile: { widthM: 0.048, lengthM: 4.2 },
      impact: {
        sizeM: 0.42,
        sparks: 32,
        chips: 8,
        dust: 5,
        markM: 0.15,
        markS: 3.2,
      },
      eject: { sizeM: [0.04, 0.125], speedMps: 1.9 },
      smoke: { wisps: 5, sizeM: 0.3, lifeS: 1.2 },
      recoil: { backM: 0.13, riseRad: 0.23, chestRad: 0.125, settleS: 0.3 },
      kick: { metres: 0.062, settleS: 0.42 },
    },
  },
  // A line drawn from the lens to the hole, and hardly anything else.
  "legend.lx14-plumbline": {
    base: "laser.sniper-rifle",
    over: {
      color: "#1fb6ff",
      flash: { sizeM: 0.24, lifeS: 0.1, pool: { radiusM: 1.5, power: 0.35 } },
      projectile: { widthM: 0.028, lingerS: 0.42 },
      impact: { sizeM: 0.24, sparks: 18, markM: 0.12, markS: 3.4 },
      eject: { sizeM: [0.06, 0.06], speedMps: 1, lifeS: 0.9 },
    },
  },
  // Open rails: charge runs off them forward and to both sides, and the bolt drags a long tail.
  "legend.pr2-overmatch": {
    base: "plasma.sniper-rifle",
    over: {
      color: "#ff1fb4",
      flash: {
        sizeM: 0.36,
        sparks: 9,
        plumeM: 0.95,
        sideM: 0.34,
        gap: { backM: 0.35, lengthM: 0.26 },
      },
      projectile: { widthM: 0.15, lengthM: 2.3, motesPerM: 2.6 },
      impact: { sizeM: 0.5, sparks: 18, markM: 0.36, markS: 3.4 },
      eject: { sizeM: [0.09, 0.09], speedMps: 1.7, lifeS: 0.9 },
    },
  },
  // Three bores of burning gel: wide, wet and close.
  "legend.ps16-scour": {
    base: "plasma.shotgun",
    over: {
      color: "#ff1fb4",
      flash: { sizeM: 0.34, sparks: 9, plumeM: 0.42, sideM: 0.24 },
      projectile: { widthM: 0.105, lengthM: 0.5, motesPerM: 2 },
      impact: { sizeM: 0.32, sparks: 9, markM: 0.27, markS: 3.4 },
      eject: { sizeM: [0.08, 0.08], speedMps: 1.4, lifeS: 0.8 },
    },
  },
};

/** One-off changes to a standard profile. */
const OVERRIDES: Readonly<
  Record<string, Deep<Omit<WeaponFeel, "id" | "damage" | "family">>>
> = {
  "laser.pistol": { projectile: { widthM: 0.026, lingerS: 0.11 } },
  "laser.sniper-rifle": { projectile: { lingerS: 0.42, widthM: 0.05 } },
  "plasma.sniper-rifle": {
    projectile: { lingerS: 0.45, motesPerM: 2, speedMps: 90 },
  },
};

const PROFILES = new Map<string, WeaponFeel>();
for (const damage of WEAPON_DAMAGE)
  for (const family of WEAPON_FAMILIES) {
    const feel = build(damage, family);
    PROFILES.set(feel.id, merge(feel, OVERRIDES[feel.id] ?? {}));
  }

export function defineLegend(id: string, legend: LegendFeel): WeaponFeel {
  return { ...merge(weaponFeel(legend.base), legend.over), id };
}
export const DEFAULT_WEAPON_FEEL = "ballistic.assault-rifle";

/**
 * Never fails: an unknown legend or family plays its damage type's assault rifle, and anything
 * else the default. Rendering must not break because art shipped before its data.
 */
export function weaponFeel(id: string | null | undefined): WeaponFeel {
  const known = id ? PROFILES.get(id) : undefined;
  if (known) return known;
  const damage = WEAPON_DAMAGE.find((d) => id?.startsWith(`${d}.`));
  return PROFILES.get(
    damage ? `${damage}.assault-rifle` : DEFAULT_WEAPON_FEEL,
  )!;
}
/** Every gun with a row of its own: the legendary guns and the faction Uniques. */
const OWN_FEEL = { ...LEGEND_FEEL, ...FACTION_UNIQUE_FEEL };
/** `legend-x` and `unique-x` have their row under `legend.x` and `unique.x`. */
const ownFeelId = (itemId: string) =>
  itemId.replace(/^(legend|unique)-/, "$1.");
/** What a silencer does to any gun: nothing lights up around it. The round and the hit stay as they are. */
const silence = (feel: WeaponFeel): WeaponFeel => ({
  ...feel,
  flash: {
    sizeM: 0.07,
    lifeS: 0.03,
    shape: "glow",
    sparks: 0,
    plumeM: 0,
    sideM: 0,
    pool: { radiusM: 0, power: 0 },
  },
  projectile: { ...feel.projectile, pool: { radiusM: 0, power: 0 } },
  smoke: { wisps: Math.min(0.7, feel.smoke.wisps), sizeM: 0.12, lifeS: 1 },
});
const SILENCED = new Set(
  GUN_ITEMS.filter((g) => g.silenced).map((g) => ownFeelId(g.id)),
);
for (const [id, legend] of Object.entries(OWN_FEEL)) {
  const feel = defineLegend(id, legend);
  PROFILES.set(id, SILENCED.has(id) ? silence(feel) : feel);
}

/** The firing looks of the guns that take a silencer, with one on. */
for (const id of new Set(
  SILENCED_GUN_IDS.map((gun) => gunItem(gun)!.fxProfile!),
))
  PROFILES.set(silencedId(id), {
    ...silence(PROFILES.get(id)!),
    id: silencedId(id),
  });

export const WEAPON_FEEL_IDS: readonly string[] = [...PROFILES.keys()];

/** Weapons that exist today, by inventory definition or crew item id. */
const TODAY: Readonly<Record<string, string>> = {
  "compact-pistol": "ballistic.pistol",
  pistol: "ballistic.pistol",
  "heavy-handgun": "ballistic.heavy-pistol",
  smg: "ballistic.smg",
  carbine: "ballistic.carbine",
  "compact-carbine": "ballistic.carbine",
  rifle: "ballistic.assault-rifle",
  "long-rifle": "ballistic.sniper-rifle",
  shotgun: "ballistic.shotgun",
  "heavy-gun": "ballistic.heavy-gun",
  "beam-rifle": "laser.assault-rifle",
  "rail-rifle": "plasma.sniper-rifle",
};

const isSilenced = (item: { id: string; look?: string }) =>
  !!item.look && !!readGunLook(item.look).silenced && !!silencerFor(item.id);
/** What a listener hears of an item: the gun, or the gun with its silencer. */
export const heardWeapon = (item: { id: string; look?: string }, id: string) =>
  isSilenced(item) ? silencedId(id) : id;

/**
 * Profile id of a weapon: its own `fxProfile` when the art manifest names one, else today's table.
 * Undefined for things that do not shoot this way (stun gun, baton, grenade, tools).
 */
export function weaponFeelId(
  item: { id: string; fxProfile?: string; look?: string },
  definitionId?: string,
): string | undefined {
  if (item.fxProfile && isSilenced(item)) return silencedId(item.fxProfile);
  // A bespoke gun's own row; its `fxProfile` still names the class it sounds like.
  const own = ownFeelId(item.id);
  if (own !== item.id && Object.hasOwn(OWN_FEEL, own)) return own;
  return (
    item.fxProfile ??
    (definitionId ? TODAY[definitionId] : undefined) ??
    TODAY[item.id]
  );
}

/** Item brightness `t` seconds after a shot; past the last key it stays there. */
export function sampleLight(keys: readonly LightKey[], t: number): number {
  if (!keys.length) return 1;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [at, value] = keys[i];
    if (t > at) continue;
    const [from, old] = keys[i - 1];
    return at > from ? old + ((value - old) * (t - from)) / (at - from) : value;
  }
  return keys[keys.length - 1][1];
}

/** Seconds a projectile is shown travelling `metres`: never longer than its limit. */
export function flightSeconds(p: ProjectileFeel, metres: number): number {
  return Math.min(p.maxFlightS, Math.max(0, metres) / p.speedMps);
}
