/**
 * Pure rules of the skills with a button and of the path skills (#471): which abilities are ready,
 * what a stopped reload keeps, how shield charge moves. The server applies them; the client uses
 * them only to word what the server decided.
 */
import {
  ABILITIES,
  ABILITY_RULES,
  ABILITY_SLOTS,
  type AbilityDefinition,
  type AbilitySeat,
} from "@sidereal/content/progression";
import { SHIELD_SECTORS } from "./combat-damage";

const byId = new Map(ABILITIES.map((a) => [a.id, a]));
export const abilityOf = (id: string): AbilityDefinition | undefined =>
  byId.get(id);

/** The abilities in reach of the keys: the chosen order first, then the others while places are free. */
export function readyAbilities(
  owned: ReadonlySet<string>,
  chosen: readonly string[],
  seat: AbilitySeat,
): string[] {
  const usable = ABILITIES.filter(
    (a) => a.seat === seat && owned.has(a.id),
  ).map((a) => a.id);
  const first = [...new Set(chosen)].filter((id) => usable.includes(id));
  return [...first, ...usable.filter((id) => !first.includes(id))].slice(
    0,
    ABILITY_SLOTS[seat],
  );
}
/** Put an ability on a place. One that was ready elsewhere changes places with what was there. */
export function placeAbility(
  ready: readonly string[],
  id: string,
  slot: number,
): string[] {
  const next = [...ready],
    from = next.indexOf(id),
    there = next[slot];
  if (from >= 0 && there !== undefined) next[from] = there;
  else if (from >= 0) next.splice(from, 1);
  next[Math.min(slot, next.length)] = id;
  return next;
}

/** Rounds are in one by one: only whole ones count when a reload stops after `share` of its time. */
export function stoppedReload(
  before: number,
  after: number,
  shotCost: number,
  share: number,
) {
  if (!(after > before) || !(shotCost > 0)) return before;
  const rounds = Math.floor(
    ((after - before) / shotCost) * Math.max(0, Math.min(1, share)) + 1e-9,
  );
  return Math.min(after, before + rounds * shotCost);
}

/** The side a sector belongs to: itself and its two neighbours. */
export const shieldSide = (sector: number): number[] =>
  [-1, 0, 1].map((n) => (sector + n + SHIELD_SECTORS) % SHIELD_SECTORS);
/**
 * Move part of the charge of the opposite side to the side of `sector`. What does not fit stays
 * where it is, so the sum never changes.
 */
export function shiftShieldCharge(
  charges: readonly number[],
  capacity: number,
  sector: number,
): number[] {
  const next = [...charges];
  for (const to of shieldSide(sector)) {
    const from = (to + SHIELD_SECTORS / 2) % SHIELD_SECTORS;
    const moved = Math.max(
      0,
      Math.min(
        (next[from] ?? 0) * ABILITY_RULES.shift,
        capacity - (next[to] ?? 0),
      ),
    );
    next[to] = (next[to] ?? 0) + moved;
    next[from] = (next[from] ?? 0) - moved;
  }
  return next;
}
