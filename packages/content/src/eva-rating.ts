import { ARSENAL_PARTS } from "./crew-arsenal";
import visors from "./crew-visors.catalog.json";

/** How the visor of a helmet moves (#475). Rest is closed. Poses are in glTF helmet space:
 * +X the wearer's right, +Y up, -Z forward; degrees about one axis per joint, and metres. */
export type VisorPose = {
  rotateDeg: readonly number[];
  translate: readonly number[];
};
export interface VisorContract {
  /** Extra joints `part.visor*` of the helmet's own skin, children of `head`. */
  nodes: readonly string[];
  style: "hinge" | "slide" | "split";
  seconds: number;
  open: Readonly<Record<string, VisorPose>>;
  /** One pose on the way there and back, reached at `at` of the move. */
  via?: { at: number } & Readonly<Record<string, VisorPose | number>>;
}

const CONTRACTS: Readonly<Record<string, VisorContract>> = Object.fromEntries([
  ...Object.entries(visors.parts).map(([id, part]) => [
    id,
    part.visor as VisorContract,
  ]),
  ...Object.entries(ARSENAL_PARTS).flatMap(([id, { visor }]) =>
    visor ? [[id, visor]] : [],
  ),
]);
/** The moving visor of a drawn helmet part. A helmet without one never seals. */
export const visorContract = (part: string | undefined) =>
  part === undefined || !Object.hasOwn(CONTRACTS, part)
    ? undefined
    : CONTRACTS[part];

/** The helmet drawn for each crew role; other helmets name their part themselves. */
export const ROLE_HELMETS: Readonly<Record<string, string>> = {
  captain: "headwear.captain_cap",
  engineer: "headwear.hardhat_lamp",
  medic: "headwear.medic_helmet",
  pilot: "headwear.pilot_helmet",
  security: "headwear.police_cap",
  marine: "armor.helmet.t3",
  salvage: "headwear.salvage_hardhat",
  scout: "headwear.nv_helmet",
  recon: "headwear.nv_helmet",
  mechanic: "headwear.mechanic_cap",
};

export const PRESSURE_REGIONS = [
  "torso",
  "arms",
  "legs",
  "hands",
  "feet",
] as const;
export type PressureRegion = (typeof PRESSURE_REGIONS)[number];
const SLOT_COVERAGE: Readonly<Record<string, readonly PressureRegion[]>> = {
  uniform: PRESSURE_REGIONS,
  chest: ["torso", "arms"],
  legs: ["legs"],
  gloves: ["hands"],
  boots: ["feet"],
};

/** What one worn piece does in vacuum. */
export interface EvaRating {
  /** A helmet whose visor seals the face when it is closed. */
  helmet: boolean;
  /** A pack with life support. */
  pack: boolean;
  magBoots: boolean;
  coverage: readonly PressureRegion[];
}

/**
 * The one EVA rule (owner, #475: "Make sure all the helms with visors have open/close visor
 * states/animations as well as count as EVA suits"). Give it the pieces of one set, with the part
 * drawn for the helmet. If that helmet has a moving visor, every piece protects its own area of the
 * body, the pack is life support and the boots are mag boots. If not, nothing in the set is rated.
 * A loose helmet is a set of one.
 */
export function rateEvaSet(
  pieces: Iterable<{ id: string; slot: string; part?: string }>,
): Map<string, EvaRating> {
  const set = [...pieces];
  const ratings = new Map<string, EvaRating>();
  if (!set.some((p) => p.slot === "helmet" && visorContract(p.part)))
    return ratings;
  for (const { id, slot, part } of set) {
    const rating: EvaRating = {
      helmet: slot === "helmet" && !!visorContract(part),
      pack: slot === "back",
      magBoots: slot === "boots",
      coverage: SLOT_COVERAGE[slot] ?? [],
    };
    if (rating.helmet || rating.pack || rating.coverage.length)
      ratings.set(id, rating);
  }
  return ratings;
}
