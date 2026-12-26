import { tunedRow } from "./economy-factors";
/**
 * What the drones of an arena can be beaten for (#459, wiki `Design/Features/Proposed/RPG Item Rolls
 * and Uniques`): the one source of the special military guns and of what is Unique to a faction. The
 * drones fight as computer characters of a faction and in its colours. Each prize comes once for a
 * character. Factions that players only hear rumours of have no drones here.
 */
import { FACTION_UNIQUES, UNIQUE_FACTIONS } from "./faction-uniques";
import { inventoryDefinition } from "./inventory";
import { LEGENDARY_GUNS } from "./legendary-guns";

export interface ArenaPrize {
  readonly definitionId: string;
  /** The drones must be at least this strong, and the item has this level. */
  readonly level: number;
}
/** A prize is won by clearing this wave or a later one. */
export const PRIZE_WAVE = 5;
/** Prizes for one character in one day (UTC). */
export const PRIZES_A_DAY = 3;
export const PRIZES = tunedRow(
  "arena",
  "Arena",
  { wave: PRIZE_WAVE, daily: PRIZES_A_DAY },
  {
    wave: ["First prize wave", "wave", 1, 100],
    daily: ["Daily limit", "prizes", 1, 100],
  },
  true,
);
const DAY_MICROS = 86_400_000_000n;

/** Who the drones fight as: "" is nobody, the arena's own drones. */
export const ARENA_SIDES: readonly {
  readonly id: string;
  readonly name: string;
}[] = [
  { id: "", name: "Nobody" },
  ...Object.entries(UNIQUE_FACTIONS)
    .filter(([, faction]) => !("secret" in faction))
    .map(([id, { name }]) => ({ id, name })),
];
export const isArenaSide = (id: string) => ARENA_SIDES.some((s) => s.id === id);

const worn = (faction: string) =>
  ["helmet", "chest", "shoulders", "back"]
    .map((slot) => `wardrobe-unique-${faction}-${slot}`)
    .filter((id) => {
      try {
        return !!inventoryDefinition(id);
      } catch {
        return false;
      }
    });
/** Evenly from the first level to the last, 50. */
const ladder = (ids: readonly string[], first: number): ArenaPrize[] =>
  ids.map((definitionId, n) => ({
    definitionId,
    level: Math.round(first + ((50 - first) * n) / Math.max(1, ids.length - 1)),
  }));
export const ARENA_PRIZES: Readonly<Record<string, readonly ArenaPrize[]>> =
  Object.fromEntries(
    ARENA_SIDES.map(({ id }) => [
      id,
      id
        ? // Every 5 levels: eight guns, and one piece to wear at level 50.
          ladder(
            [
              ...FACTION_UNIQUES.filter((g) => g.faction === id).map(
                (g) => g.id,
              ),
              ...worn(id),
            ],
            10,
          )
        : ladder(
            LEGENDARY_GUNS.map((g) => g.id),
            8,
          ),
    ]),
  );
const byItem = new Map(
  Object.values(ARENA_PRIZES).flatMap((list) =>
    list.map((p) => [p.definitionId, p] as const),
  ),
);
export const arenaPrize = (definitionId: string) => byItem.get(definitionId);

export interface ClearedWave {
  readonly side: string;
  readonly wave: number;
  readonly level: number;
  readonly fire: string;
  readonly behaviour: string;
}
/** Only drones that move and shoot in earnest are worth a prize. */
export const wavePays = (g: ClearedWave) =>
  g.wave >= PRIZES.wave && g.fire === "full" && g.behaviour !== "still";

/** The lowest prize of this wave that the character has not had. */
export function nextArenaPrize(
  wave: ClearedWave,
  had: (definitionId: string) => boolean,
): ArenaPrize | undefined {
  if (!wavePays(wave)) return undefined;
  return ARENA_PRIZES[wave.side]?.find(
    (p) => p.level <= wave.level && !had(p.definitionId),
  );
}
export const sameDay = (a: bigint, b: bigint) =>
  a / DAY_MICROS === b / DAY_MICROS;
