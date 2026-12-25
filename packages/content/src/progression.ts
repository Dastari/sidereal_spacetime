/**
 * Every tuning number of character progress (#471): levels, experience, skill ranks and the points
 * tree. The rules that read them are in `@sidereal/sim/progression`; the server is the only one
 * that applies them. Values follow the owner-approved design of 2026-12-22 and may still move.
 */
export const PROGRESSION_REVISION = 1;

export const SKILL_IDS = [
  "combat",
  "medicine",
  "exploration",
  "piloting",
  "gunnery",
  "engineering",
  "industry",
] as const;
export type SkillId = (typeof SKILL_IDS)[number];

export interface SkillDefinition {
  readonly id: SkillId;
  readonly name: string;
  /** What trains it today, or undefined while nothing in the game does. */
  readonly trainedBy?: string;
  /** What one rank gives, in the words the player reads. */
  readonly perRank?: string;
}
export const SKILLS: readonly SkillDefinition[] = Object.freeze([
  { id: "combat", name: "Combat" },
  { id: "medicine", name: "Medicine" },
  {
    id: "exploration",
    name: "Exploration",
    trainedBy: "New map areas and first visits to stations",
    perRank: "Suit oxygen, power and jets last 1% longer",
  },
  {
    id: "piloting",
    name: "Piloting",
    trainedBy: "Patrols for a quartermaster",
    perRank: "Counts towards larger hull plans",
  },
  {
    id: "gunnery",
    name: "Gunnery",
    trainedBy: "Destroying ships and the Nore",
    perRank: "Ship guns you fire make 1% less heat",
  },
  {
    id: "engineering",
    name: "Engineering",
    trainedBy: "New parts, hull and rooms that your drones fit to a ship",
    perRank: "Counts towards larger hull plans",
  },
  {
    id: "industry",
    name: "Industry",
    trainedBy: "Mining, batches of your machines, and what you sell to a shop",
    perRank: "Batches you load the parts for finish 1% faster",
  },
]);

export const LEVELS = Object.freeze({
  max: 50,
  /** The step from level L to L + 1 costs `base + perLevel * L`. */
  base: 300,
  perLevel: 80,
  /** Skill points at level 1, and for each level after it. */
  pointsPerLevel: 1,
});
export const SKILL_RANKS = Object.freeze({
  max: 10,
  /** Rank N costs `perRank * N` experience in that skill. */
  perRank: 1000,
});

export const EXPERIENCE = Object.freeze({
  /** The first experience of each UTC day counts double towards the level. */
  dailyBonus: 1000,
  /** Most experience one hour can pay, before the daily bonus. */
  hourlyLimit: 1200,
  mapArea: 5,
  /** New map areas pay only while the player has steered or walked in this time. */
  mapActiveMs: 600_000,
  station: 100,
  sentinel: 170,
  ship: Object.freeze({ S: 170, M: 250, L: 350, XL: 500 } as Record<
    string,
    number
  >),
  /** One owner's ships pay the same character once in this time, and the Sentinel likewise. */
  shipRepeatMs: 24 * 3_600_000,
  sentinelRepeatMs: 3_600_000,
  /** A finished batch, paid to whoever loaded its parts: the first of each recipe, then the rest. */
  firstBatch: 50,
  batch: 5,
  /** A machine goes on while its loader is away. It pays for this long after they last used it. */
  awayMs: 8 * 3_600_000,
  /** One patrol of a counter, paid with its credits. Its own waiting time keeps it from being farmed. */
  patrol: 150,
  /** Credits of a sale for one point. What was bought in a shop pays nothing. */
  saleCredits: 10,
  /** Kilograms of a vein for one point, paid when a laser has cut all of it. A rock is gone for days. */
  minedKg: 2,
  /** A kind of part, hull tile or room that is new on a ship, once per kind in this time: to take it
   * off and fit it again pays nothing. */
  fitPart: 20,
  fitPartRepeatMs: 24 * 3_600_000,
  /** Most people aboard the attacking ship who are paid for one kill. */
  crewLimit: 6,
});

/** Total limits after gear, ranks and tree are added up. */
export const EFFECT_LIMITS = Object.freeze({
  medicine: 0.5,
  suitEndurance: 1,
  propellant: 0.35,
  gunHeat: 0.35,
});

export interface TalentEffect {
  /** Share added to what each medkit you use restores, so every size gains alike. */
  readonly medkitHealth?: number;
  /** Suit oxygen lasts this share longer. */
  readonly oxygen?: number;
  /** Extra time before airless space hurts, in milliseconds. */
  readonly breathMs?: number;
  /** Share of propellant the manoeuvring jets save while you fly. */
  readonly propellant?: number;
  /** Share of heat removed from ship guns you fire. */
  readonly gunHeat?: number;
}
export interface TalentNode {
  readonly id: string;
  readonly branch: SkillId;
  readonly name: string;
  readonly cost: number;
  readonly text: string;
  readonly why: string;
  readonly needs: readonly string[];
  /** Absent: the node is planned but does nothing yet, and cannot be bought. */
  readonly effect?: TalentEffect;
}
/** The first nodes of the approved tree. Only nodes with an effect can be bought. */
export const TALENTS: readonly TalentNode[] = Object.freeze([
  {
    id: "brace",
    branch: "combat",
    name: "Brace",
    cost: 1,
    text: "For 2 seconds your armour counts as 60%, but you cannot move.",
    why: "Helps light gear most.",
    needs: [],
  },
  {
    id: "patch-up",
    branch: "medicine",
    name: "Patch Up",
    cost: 1,
    text: "Medkits you use restore 30% more health.",
    why: "You feel it every time.",
    needs: [],
    effect: { medkitHealth: 0.3 },
  },
  {
    id: "deep-breath",
    branch: "exploration",
    name: "Deep Breath",
    cost: 1,
    text: "Suit oxygen lasts 25% longer, and you can hold your breath for 10 seconds, not 5.",
    why: "Longer trips, and time to fix a mistake.",
    needs: [],
    effect: { oxygen: 0.25, breathMs: 5_000 },
  },
  {
    id: "light-touch",
    branch: "piloting",
    name: "Light Touch",
    cost: 1,
    text: "The manoeuvring jets of a ship you fly use 25% less propellant.",
    why: "Fewer stops to refuel.",
    needs: [],
    effect: { propellant: 0.25 },
  },
  {
    id: "cool-hands",
    branch: "gunnery",
    name: "Cool Hands",
    cost: 1,
    text: "Ship guns you fire make 15% less heat.",
    why: "One more burst before you wait.",
    needs: [],
    effect: { gunHeat: 0.15 },
  },
  {
    id: "fault-finder",
    branch: "engineering",
    name: "Fault Finder",
    cost: 1,
    text: "Damaged parts of the ship you are in glow for you through walls.",
    why: "You know where to run.",
    needs: [],
  },
  {
    id: "strong-back",
    branch: "industry",
    name: "Strong Back",
    cost: 1,
    text: "You can carry 4 kg more.",
    why: "One more rifle, or five more medkits.",
    needs: [],
  },
]);
