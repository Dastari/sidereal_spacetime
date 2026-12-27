import type { ImpactFeel, LightKey, RecoilFeel } from "./weapon-feel";

/**
 * Effects of the weapons that do not fire a round: stun gun, baton and grenade; and of handling a
 * gun without firing it. PRESENTATION ONLY, as in `weapon-feel.ts`. Their ids start with `close.`
 * and are never returned by `weaponFeelId`, so nothing takes them for guns.
 */
export type CloseWeapon = "stun-gun" | "baton" | "grenade";
export const closeWeapon = (itemId: string): CloseWeapon | undefined =>
  itemId === "stun-gun" || itemId === "baton" || itemId === "grenade"
    ? itemId
    : undefined;

/**
 * The violet of a stun, on the weapon and in its effects. Cyan, magenta and mint already mean laser,
 * plasma and medical.
 */
export const SHOCK_COLOR = "#8d78ff";
/** A charge burning. */
export const BLAST_COLOR = "#ff9a3d";
/** Its fuse lamp. */
export const FUSE_COLOR = "#ff3b22";

const shock = (sizeM: number, sparks: number): ImpactFeel => ({
  sizeM,
  sparks,
  chips: 0,
  dust: 1,
  mark: "scorch",
  markM: 0.07,
  markS: 1.6,
  pool: { radiusM: 0.9, power: 0.45 },
});

export const STUN_GUN = {
  id: "close.stun-gun",
  color: SHOCK_COLOR,
  arc: { widthM: 0.17, lifeS: 0.2, pool: { radiusM: 0.8, power: 0.3 } },
  impact: shock(0.17, 9),
  recoil: {
    backM: 0.018,
    riseRad: 0.09,
    yawRad: 0.03,
    rollRad: 0.03,
    shoulderRad: 0.025,
    chestRad: 0.01,
    attackS: 0.012,
    settleS: 0.09,
    buildUp: 1.4,
  } satisfies RecoilFeel,
};
export const BATON = {
  id: "close.baton",
  color: SHOCK_COLOR,
  /** The tip leaves a trail for this long; it follows the arm, whatever the clip does. */
  trailS: 0.3,
  /** Each point of the trail thins and fades away in this time. */
  tailS: 0.13,
  trailM: 0.05,
  /** The body's swing takes this long and comes down at `contactS`; its clip alone takes 1 s. */
  swingS: 0.38,
  contactS: 0.18,
  impact: shock(0.22, 14),
};
/** The Shearline's lit edge: it cuts instead of shocking, at the moment the baton lands. */
export const BLADE = {
  ...BATON,
  color: "#1fb6ff",
  trailS: 0.26,
  tailS: 0.15,
  trailM: 0.085,
  impact: {
    ...shock(0.17, 22),
    chips: 2,
    markM: 0.13,
    markS: 2.4,
    pool: { radiusM: 0.8, power: 0.4 },
  },
};
/** Swing of a melee weapon. */
export const swingFeel = (itemId: string): SwingFeel | undefined =>
  itemId === "baton"
    ? BATON
    : itemId === "legend-cb1-shearline" || itemId === "legend-folding-moon"
      ? BLADE
      : undefined;
export type SwingFeel = typeof BATON | typeof BLADE;
export const GRENADE = {
  id: "close.grenade",
  /** The throwing arm; the charge itself leaves when the server says so. */
  throwS: 0.7,
  color: BLAST_COLOR,
  fuseColor: FUSE_COLOR,
  /** Lamp period at the throw and at the end. */
  blinkS: [0.3, 0.07] as const,
  /** Own view nudge right beside it, fading to none at this distance. */
  kick: { metres: 0.085, settleS: 0.45 },
  kickReachM: 10,
};

/** Seconds the charge crackles over a body that was stunned. */
export const STUNNED_S = 0.9;

/** Handling a gun: small pushes on the grip and its lamps, as `weapon-feel` light keys. */
export interface HandlingFeel {
  recoil: RecoilFeel;
  /** Energy weapons only. */
  light: readonly LightKey[];
}
const move = (
  backM: number,
  riseRad: number,
  settleS: number,
  shoulderRad = 0,
): RecoilFeel => ({
  backM,
  riseRad,
  yawRad: riseRad * 0.4,
  rollRad: riseRad * 0.5,
  shoulderRad,
  chestRad: 0,
  attackS: 0.012,
  settleS,
  buildUp: 1,
});
export const HANDLING = {
  /** A dead trigger: the hammer falls on nothing, or the coils try and drop out. */
  dry: {
    recoil: move(0.005, 0.022, 0.05),
    light: [
      [0, 1],
      [0.03, 0.2],
      [0.07, 0.9],
      [0.1, 0.12],
      [0.2, 0.35],
      [0.34, 1],
    ],
  },
  /** The weight arriving in both hands; the lamps wake with it. */
  draw: {
    recoil: move(0.016, -0.05, 0.09, 0.03),
    light: [
      [0, 0.12],
      [0.05, 0.12],
      [0.08, 1.9],
      [0.17, 0.6],
      [0.3, 1],
    ],
  },
  stow: {
    recoil: move(0, 0, 0.05),
    light: [
      [0, 1],
      [0.08, 0.45],
      [0.3, 0.12],
      [0.5, 0.12],
      [0.7, 1],
    ],
  },
} satisfies Record<string, HandlingFeel>;
/** From the start of a draw until the hands have the weight. */
export const DRAW_SETTLE_S = 0.2;
