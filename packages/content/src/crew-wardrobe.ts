import { tunedRow } from "./economy-factors";
import { crewArmorPart, crewArmorPreset } from "./crew-armor";
import { ARSENAL_KITS, ARSENAL_WEARABLES } from "./crew-arsenal";
import {
  CHARACTER_COMPONENT_SETS,
  characterComponent,
  type CharacterEquipmentSlot,
} from "./character-components";
import {
  STARTER_CLOTHING,
  STUDY_WEARABLES,
  STUDY_EQUIPMENT_KITS,
  type StudyWearable,
} from "./crew-study-equipment";
import {
  type EvaRating,
  PRESSURE_REGIONS,
  type PressureRegion,
  rateEvaSet,
  ROLE_HELMETS,
} from "./eva-rating";

/**
 * Wearable voxel-crew wardrobe items (r006 wardrobe, first revision). Each entry is the content side
 * of an inventory definition (`wardrobe-<id>`): ownership, slots and movement stay with the normal
 * inventory authority. The visual maps to an armour-v1 part + colourway, or (uniforms) to the body's
 * suit layer tint. Ordinary appearance grants no protection, oxygen or skill; explicit equipment ratings describe protection only.
 */
export type WardrobeSlot = CharacterEquipmentSlot;
export const CREW_WARDROBE_REVISION = "r001";
export const CREW_WARDROBE_ASSET_BASE = `/assets/crew/wardrobe/${CREW_WARDROBE_REVISION}`;
export interface CrewWardrobeItem {
  /** Stable item id; the inventory definition id is `wardrobe-<id>`. Never rename. */
  id: string;
  name: string;
  slot: WardrobeSlot;
  massKg: number;
  grid: [number, number];
  /** Armour part id; a uniform uses a chest applique beneath equipped chest armour. */
  part?: string;
  colourway: string;
  /** Suit-layer tint of a uniform (undersuit) plus its department accent. */
  suit?: { primary: string; secondary: string; accent: string };
  /** The armour set this piece belongs to. What the set does in vacuum follows from its
   * helmet (`evaRating`); there is no rating to write here. */
  set?: string;
  /** Head-kit helmet id drawn for a helmet item (crew-heads.v1.json `helmets`). */
  helmet?: string;
  study?: StudyWearable["study"];
  /** The crew piece whose protection this one has (`crew-arsenal.ts`). */
  comparable?: string;
  /** The set that decides what a single piece does in vacuum, where it is not its own. */
  ratedWith?: string;
  /** Basic clothing. It takes the wearer's colour scheme instead of colours of its own,
   * and role clothing shows over it. Looks only: no rule may read this. */
  plain?: boolean;
  iconUrl?: string;
}

/** The four department uniforms of the r006 wardrobe: role undersuit + department accent. */
const UNIFORMS: readonly [string, string, string, string][] = [
  ["command", "Command uniform", "role.captain", "captain"],
  ["medical", "Medical uniform", "role.medic", "medic"],
  ["engineering", "Engineering uniform", "role.engineer", "engineer"],
  ["security", "Security uniform", "role.security", "security"],
];
/** Tier sets as on the r006 tier chart (T1 light in amber, T2 standard in cobalt). */
const TIERS: readonly [1 | 2, string, Record<string, string>][] = [
  [
    1,
    "amber",
    {
      chest: "armor.chest.harness",
      shoulders: "armor.shoulders.light",
      gloves: "armor.gloves.light",
      belt: "armor.belt.utility",
      legs: "armor.legs.light",
      boots: "armor.boots.light",
      back: "armor.back.backpack-t1",
    },
  ],
  [
    2,
    "cobalt",
    {
      chest: "armor.chest.plate",
      shoulders: "armor.shoulders.standard",
      gloves: "armor.gloves.standard",
      belt: "armor.belt.standard",
      legs: "armor.legs.standard",
      boots: "armor.boots.standard",
      back: "armor.back.backpack-t2",
    },
  ],
];

function uniform([id, name, preset, colourway]: (typeof UNIFORMS)[number]) {
  const p = crewArmorPreset(preset);
  if (!p?.undersuit?.suit_primary || !p.undersuit.suit_secondary)
    throw new Error(`wardrobe: preset ${preset} has no undersuit`);
  return {
    id: `uniform-${id}`,
    name,
    slot: "uniform" as const,
    massKg: 0.9,
    grid: [2, 3] as [number, number],
    colourway,
    part: `armor.chest.uniform-${id}`,
    suit: {
      primary: p.undersuit.suit_primary,
      secondary: p.undersuit.suit_secondary,
      accent: accentFor(colourway),
    },
  };
}
// Department accents (from the matching colourways) keep the dark undersuits readable.
const ACCENTS: Readonly<Record<string, string>> = {
  captain: "#f3bb3c",
  medic: "#e0253e",
  engineer: "#f08c1e",
  security: "#4f8cff",
};
function accentFor(colourway: string) {
  return ACCENTS[colourway] ?? "#f3bb3c";
}

/** Continuous radiation is measured in unshielded damage per square metre. */
export const RADIATION = tunedRow(
  "radiation",
  "Radiation",
  {
    suitPct: 80,
    shelterPct: 25,
    dosePerPoint: 20,
    recoveryPerS: 2,
    healthPerPoint: 8,
    hullPct: 5,
  },
  {
    suitPct: ["EVA pressure suit protection", "%", 0, 100],
    shelterPct: ["Protection inside a ship", "%", 0, 100],
    dosePerPoint: ["Dose per point through shields", "%", 1, 100, 2],
    recoveryPerS: [
      "Dose lost away from radiation",
      "% per second",
      0.1,
      100,
      2,
    ],
    healthPerPoint: ["Health lost per point at full dose", "HP", 0, 100, 2],
    hullPct: ["Hull wear per point through shields", "%", 0, 100, 2],
  },
  true,
);
/** The pressure lining is in the garment. A spare in a locker or a cosmetic look never counts. */
export const radiationProtection = (id: string) =>
  id === "wardrobe-suit-body" ? RADIATION.suitPct : 0;

export const EVA_SUIT_SET = "eva-suit";
/**
 * The EVA space suit (proposal, provisional masses kept inside the 32 kg carry limit together with
 * a normal kit): a pressure suit (the body suit layer with a
 * harness), a sealed helmet, the EVA jetpack (its nozzles and suit IFCS are `packages/sim/src/
 * eva-suit.ts`) and mag boots. Item ids are stable: the inventory definitions are `wardrobe-<id>`.
 */
function evaSuit(): CrewWardrobeItem[] {
  const boots = crewArmorPart("armor.boots.heavy");
  const pack = crewArmorPart("armor.back.jetpack-light");
  const harness = crewArmorPart("armor.chest.flight");
  if (
    boots?.slot !== "boots" ||
    pack?.slot !== "back" ||
    harness?.slot !== "chest"
  )
    throw new Error("wardrobe: EVA suit armour parts are missing");
  return [
    {
      id: "suit-body",
      name: "EVA pressure suit",
      slot: "uniform",
      massKg: 4,
      grid: [2, 3],
      part: harness.id,
      colourway: "arctic",
      suit: { primary: "#e8e6f0", secondary: "#f08c1e", accent: "#4f8cff" },
      set: EVA_SUIT_SET,
    },
    {
      id: "suit-helmet",
      name: "EVA helmet",
      slot: "helmet",
      massKg: 1.5,
      grid: [2, 2],
      colourway: "arctic",
      helmet: "explorer",
      study: { id: "headwear.eva_helmet" },
      set: EVA_SUIT_SET,
    },
    {
      id: "suit-pack",
      name: "EVA jetpack",
      slot: "back",
      massKg: 4,
      grid: [pack.grid[0], pack.grid[1]],
      part: pack.id,
      colourway: "arctic",
      set: EVA_SUIT_SET,
    },
    {
      id: "suit-boots",
      name: "Space-suit mag boots",
      slot: "boots",
      massKg: boots.massKg,
      grid: [boots.grid[0], boots.grid[1]],
      part: boots.id,
      colourway: "arctic",
      set: EVA_SUIT_SET,
    },
  ];
}

/** What a rescue suit looks like: the pressure suit and its helmet, without the jetpack. */
export const RESCUE_SUIT_LOOK = {
  uniform: "wardrobe-suit-body",
  helmet: "wardrobe-suit-helmet",
} as const;

export const LEGACY_CREW_WARDROBE: readonly CrewWardrobeItem[] = [
  ...UNIFORMS.map(uniform),
  ...TIERS.flatMap(([tier, colourway, parts]) =>
    Object.entries(parts).map(([slot, partId]) => {
      const part = crewArmorPart(partId);
      if (!part || part.slot !== slot)
        throw new Error(`wardrobe: bad part ${partId} for ${slot}`);
      return {
        id: `t${tier}-${slot}`,
        name: `${part.name} (T${tier})`,
        slot: slot as WardrobeSlot,
        massKg: part.massKg,
        grid: [part.grid[0], part.grid[1]] as [number, number],
        part: partId,
        colourway,
      };
    }),
  ),
  ...evaSuit(),
];
export const CREW_WARDROBE: readonly CrewWardrobeItem[] = [
  ...LEGACY_CREW_WARDROBE,
  ...STUDY_WEARABLES,
  ...STARTER_CLOTHING,
  ...ARSENAL_WEARABLES,
];

const WARDROBE_BY_ID = new Map<string, CrewWardrobeItem>(
  CREW_WARDROBE.map((item) => [item.id, item]),
);

export const WARDROBE_DEFINITION_PREFIX = "wardrobe-";
export function crewWardrobeItem(id: string): CrewWardrobeItem | undefined {
  const key = id.startsWith(WARDROBE_DEFINITION_PREFIX)
    ? id.slice(WARDROBE_DEFINITION_PREFIX.length)
    : id;
  return WARDROBE_BY_ID.get(key);
}

const PLAIN_CLOTHING = new Set(
  CREW_WARDROBE.filter((item) => item.plain).map(
    (item) => WARDROBE_DEFINITION_PREFIX + item.id,
  ),
);
/** Whether an inventory definition id is basic clothing (`CrewWardrobeItem.plain`). */
export const isPlainClothing = (id: string | undefined) =>
  !!id && PLAIN_CLOTHING.has(id);

/** What every owned piece does in vacuum, by inventory definition id. Sets are the crew role sets
 * and the wardrobe `set`s; a piece without a set can only be a helmet on its own. */
const EVA_RATINGS: ReadonlyMap<string, EvaRating> = (() => {
  const sets = new Map<string, { id: string; slot: string; part?: string }[]>();
  for (const [role, pieces] of Object.entries(CHARACTER_COMPONENT_SETS))
    sets.set(
      `role:${role}`,
      Object.entries(pieces).map(([slot, id]) => ({
        id: `crew-${id}`,
        slot,
        part: slot === "helmet" ? ROLE_HELMETS[role] : undefined,
      })),
    );
  for (const item of CREW_WARDROBE) {
    const key = item.ratedWith ?? item.set ?? item.id;
    const piece = {
      id: WARDROBE_DEFINITION_PREFIX + item.id,
      slot: item.slot,
      part: item.study?.id,
    };
    sets.set(key, [...(sets.get(key) ?? []), piece]);
  }
  return new Map([...sets.values()].flatMap((set) => [...rateEvaSet(set)]));
})();
/** The rating of an equipped item (wardrobe id or inventory definition id). */
export function evaRating(id: string | null | undefined) {
  if (!id) return undefined;
  return (
    EVA_RATINGS.get(id) ?? EVA_RATINGS.get(WARDROBE_DEFINITION_PREFIX + id)
  );
}
/** Whether a helmet has a visor that opens and closes. Only such a helmet can seal. */
export const isVisoredHelmet = (id: string | null | undefined) =>
  !!evaRating(id)?.helmet;
/** Goggles that show the dark by themselves: no visor to shut, and a battery of their own. */
export const isNightGoggles = (id: string | null | undefined) =>
  /^(inventory:)?wardrobe-study-nv_goggles(_strap)?$/.test(id ?? "");

/**
 * Maglock rule input: whether an equipped item is a pair of space-suit boots (owner 2026-09-29:
 * "mag locks ... part of all space suit boots (not shoes or clothing style boots)").
 */
export const isMaglockBoots = (id: string | null | undefined): boolean =>
  !!evaRating(id)?.magBoots;

/** What shows on somebody in a rescue suit, `{ slot: id }`. It covers clothes and armour, never the
 * things in the hand and on the back. An own suit that keeps the air is worn in its place. */
export function inRescueSuit(
  worn: Readonly<Record<string, string>>,
): Record<string, string> {
  const all = Object.entries(worn);
  if (evaSuitCheck(all.map(([slot, id]) => ({ slot, id }))).ready)
    return { ...worn };
  return {
    ...Object.fromEntries(
      all.filter(([slot]) => slot === "back" || slot.startsWith("hand")),
    ),
    ...RESCUE_SUIT_LOOK,
  };
}

/** Protection requirements, independent of movement. Mag boots are optional. */
export const EVA_SUIT_REQUIRED = ["suit", "helmet", "pack"] as const;
export type EvaSuitPart = (typeof EVA_SUIT_REQUIRED)[number];
/**
 * The suit rule: which required EVA suit parts are missing from the equipped items (wardrobe or
 * inventory definition ids, one per slot). Each part counts only in its own slot.
 */
export function evaSuitCheck(
  equipped: Iterable<{ slot: string; id: string }>,
): { ready: boolean; missing: EvaSuitPart[] } {
  const { helmet, pack, uncovered } = evaWorn(equipped);
  const have = { suit: !uncovered.length, helmet, pack };
  const missing = EVA_SUIT_REQUIRED.filter((p) => !have[p]);
  return { ready: missing.length === 0, missing };
}
/** Mixed sets work: only the area each worn piece covers counts, in the slot it is made for. */
function evaWorn(equipped: Iterable<{ slot: string; id: string }>) {
  const covered = new Set<PressureRegion>();
  let helmet = false,
    pack = false;
  for (const { id, slot } of equipped) {
    const rating = evaRating(id);
    if (!rating || equipmentSlotOf(id) !== slot) continue;
    helmet ||= rating.helmet;
    pack ||= rating.pack;
    for (const region of rating.coverage) covered.add(region);
  }
  return {
    helmet,
    pack,
    uncovered: PRESSURE_REGIONS.filter((region) => !covered.has(region)),
  };
}
const equipmentSlotOf = (id: string) =>
  (crewWardrobeItem(id) ?? characterComponent(id.replace(/^crew-/, "")))?.slot;
/** Whether putting this piece on would supply something the wearer lacks in vacuum. */
export function evaPieceHelps(
  id: string,
  equipped: Iterable<{ slot: string; id: string }>,
): boolean {
  const rating = evaRating(id);
  if (!rating) return false;
  const { helmet, pack, uncovered } = evaWorn(equipped);
  return (
    (rating.helmet && !helmet) ||
    (rating.pack && !pack) ||
    rating.coverage.some((region) => uncovered.includes(region))
  );
}
const REGION_NAMES: Readonly<Record<PressureRegion, string>> = {
  torso: "chest",
  arms: "chest",
  legs: "legs",
  hands: "gloves",
  feet: "boots",
};
/** What the wearer lacks in vacuum, in plain names. A part-worn suit names the pieces still missing. */
export function evaMissingNames(
  equipped: Iterable<{ slot: string; id: string }>,
): string[] {
  const { helmet, pack, uncovered } = evaWorn(equipped);
  const names = [];
  if (uncovered.length === PRESSURE_REGIONS.length)
    names.push(EVA_SUIT_NAMES.suit);
  else
    names.push(...new Set(uncovered.map((r) => `sealed ${REGION_NAMES[r]}`)));
  if (!helmet) names.push("helmet with a visor");
  if (!pack) names.push(EVA_SUIT_NAMES.pack);
  return names;
}
export const EVA_SUIT_NAMES: Readonly<Record<EvaSuitPart, string>> = {
  suit: "pressure suit",
  helmet: "helmet",
  pack: "EVA jetpack",
};
/** Informational protection status, never a movement or door-operation refusal. */
export function evaSuitMessage(missing: readonly EvaSuitPart[]): string {
  const names = missing.map((m) => EVA_SUIT_NAMES[m]);
  const list =
    names.length <= 1
      ? names.join("")
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Protection incomplete: missing ${list}`;
}

/**
 * Operator delivery kits (inventory definition ids), each sized for one 14x14 storage container:
 * - `uniforms-and-tiers`: the four department uniforms and the tier 1-2 pieces (new items);
 * - `eva-suit`: the EVA space suit (pressure suit, helmet, jetpack, mag boots), needed outside;
 * - `role-sets`: the medic, engineer and pilot sets. These are the existing r008 item definitions,
 *   which already render through the r006 role mapping; helmets and visors use the head kit.
 */
export const CREW_WARDROBE_KITS: Readonly<Record<string, readonly string[]>> = {
  "uniforms-and-tiers": LEGACY_CREW_WARDROBE.filter((item) => !item.set).map(
    (item) => `${WARDROBE_DEFINITION_PREFIX}${item.id}`,
  ),
  /** Legacy protection kit; never a condition for crossing into space. */
  "eva-suit": LEGACY_CREW_WARDROBE.filter((item) => item.set).map(
    (item) => `${WARDROBE_DEFINITION_PREFIX}${item.id}`,
  ),
  "role-sets": ["medic", "engineer", "pilot"].flatMap((set) =>
    Object.values(CHARACTER_COMPONENT_SETS[set] ?? {}).map(
      (id) => `crew-${id}`,
    ),
  ),
  ...STUDY_EQUIPMENT_KITS,
  ...ARSENAL_KITS,
};
/** Everything the starter delivery grants (both kits). */
export const CREW_WARDROBE_STARTER_DELIVERY: readonly string[] = [
  ...CREW_WARDROBE_KITS["uniforms-and-tiers"],
  ...CREW_WARDROBE_KITS["role-sets"],
];

/** Inventory icon (rendered headless from the armour-v1 GLBs / the body suit layer). */
export function crewWardrobeIconUrl(id: string): string {
  const override = crewWardrobeItem(id)?.iconUrl;
  if (override) return override;
  return `${CREW_WARDROBE_ASSET_BASE}/icons/${id}.png?revision=${CREW_WARDROBE_REVISION}`;
}
