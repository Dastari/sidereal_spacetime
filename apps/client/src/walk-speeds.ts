import {
  FLOAT_DECK_SPEED_MPS,
  MAGLOCK_DECK_SPEED_MPS,
  SPRINT_SPEED_MPS,
  WALK_SPEED_MPS,
} from "@sidereal/sim";

/** Speeds the server walks this body at, from its accepted gravity and boot rows.
 * Unknown gravity gives nothing, and the view then replays accepted positions. */
export function deckWalkSpeeds(gravity?: boolean, maglocked = false) {
  if (gravity === undefined) return;
  if (gravity) return { walk: WALK_SPEED_MPS, sprint: SPRINT_SPEED_MPS };
  const speed = maglocked ? MAGLOCK_DECK_SPEED_MPS : FLOAT_DECK_SPEED_MPS;
  return { walk: speed, sprint: speed };
}
