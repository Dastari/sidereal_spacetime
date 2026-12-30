/**
 * The full screen effects of the game: one short word each, asked for with a strength of 0..1 by whoever
 * knows a reason (the air of the player, a stun, an ambient area, a switch). `packages/render` paints all of
 * them in one pass. Presentation only: an effect never changes or tells what the server has not sent.
 */
export const SCREEN_EFFECTS = {
  /** Lifts what is dark for this player only. A switch of the player, never an area. */
  "night-vision": { label: "Night vision", area: false },
  /** The air runs out: the edges pull in with the breath, colours go pale. */
  "low-air": { label: "Low air", area: false },
  /** Going under and coming back. */
  blackout: { label: "Blackout", area: false },
  /** Badly hurt: a dull red edge that beats. */
  hurt: { label: "Hurt", area: false },
  /** A stun: the picture swims and stands double. */
  stun: { label: "Stunned", area: false },
  /** Lines, shifted colours and short tears. */
  interference: { label: "Interference", area: true },
  /** Hard rays of a star: specks and tracks of what hits the sensor, grain, black that fogs. */
  radiation: { label: "Radiation", area: false },
  /** Hot air: the picture shimmers and warms. */
  heat: { label: "Heat", area: true },
  /** Ice grows in from the edge of the visor. */
  cold: { label: "Cold", area: true },
  /** A poisonous area: sick green swirls at the edge. */
  poison: { label: "Poison", area: true },
  /** Deep dark: little light reaches the eye from the edges. */
  dark: { label: "Deep dark", area: true },
} as const;

export type ScreenEffectName = keyof typeof SCREEN_EFFECTS;
export interface ScreenEffect {
  readonly name: ScreenEffectName;
  /** 0 nothing, 1 all of it. */
  readonly strength: number;
}
export const SCREEN_EFFECT_NAMES = Object.keys(
  SCREEN_EFFECTS,
) as ScreenEffectName[];
/** What an ambient area may ask for. */
export type AreaScreenEffect = {
  [K in ScreenEffectName]: (typeof SCREEN_EFFECTS)[K]["area"] extends true
    ? K
    : never;
}[ScreenEffectName];
export const AREA_SCREEN_EFFECTS = SCREEN_EFFECT_NAMES.filter(
  (name): name is AreaScreenEffect => SCREEN_EFFECTS[name].area,
);
