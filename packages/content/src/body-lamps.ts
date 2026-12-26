/** The lamps people carry on them: one on every space helmet and one on some guns (wiki
 * `Systems/Rendering/Ship lamps`, "On foot"). One switch for both; here is what their light does. */
import { isVisoredHelmet } from "./crew-wardrobe";
import { MILITARY_GUNS } from "./military-guns";

export interface BodyLampSpec {
  /** Half angles in degrees: full light inside the first, none outside the second. */
  readonly inner: number;
  readonly outer: number;
  /** Metres after which nothing is left. */
  readonly reach: number;
  readonly strength: number;
}
export const BODY_LAMPS = {
  /** Wide, for walking and working. */
  helmet: { inner: 14, outer: 36, reach: 16, strength: 9 },
  /** Narrow, for a corridor. */
  gun: { inner: 6, outer: 13, reach: 28, strength: 15 },
} as const satisfies Record<string, BodyLampSpec>;
export type BodyLampKind = keyof typeof BODY_LAMPS;

/** Long guns for close and middle range. Those for long range have a scope there, and pistols no room. */
const HOLDS = new Set(["smg", "compact-carbine", "rifle", "shotgun"]);
const WITH_LAMP = new Set(
  MILITARY_GUNS.filter(
    (gun) => HOLDS.has(gun.hold) && gun.rules !== "long-rifle",
  ).map((gun) => gun.id),
);
export const hasGunLamp = (itemId: string | null | undefined) =>
  WITH_LAMP.has(itemId ?? "");
/** Which lamps somebody has with them, by what they wear and hold. */
export const bodyLamps = (worn: {
  helmet?: string | null;
  hand?: string | null;
}): BodyLampKind[] => [
  ...(isVisoredHelmet(worn.helmet) ? (["helmet"] as const) : []),
  ...(hasGunLamp(worn.hand) ? (["gun"] as const) : []),
];
