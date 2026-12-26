/** Proposed order quotes. See "Material Grades and Late Technology". The factory still runs
 * its existing recipes. No grade IDs are registered and no inventory is changed here. */
import type { FieldRawMaterialId } from "./asteroid-fields";
import { FACTORY_PROFILES } from "./factory";
import type { Bill, Product } from "./industry-core";
import { partMaterials } from "./ship-materials";
import { SKILL_RANKS } from "./progression";
import {
  hasTechnology,
  OPEN_TECHNOLOGY,
  technologyBill,
  technologyOf,
  technologyPrice,
  type Technology,
} from "./technology";

export const MATERIAL_GRADES = [1, 2, 3] as const;
export type MaterialGrade = (typeof MATERIAL_GRADES)[number];
const minimumGrade: Record<Technology, MaterialGrade> = {
  1: 1,
  2: 1,
  3: 2,
  4: 2,
  5: 3,
};

/** Partition the original vein once, before any cuts or fragments. The G2 portion
 * replaces the last kilograms of G1, and never comes on top of the field budget. */
export function veinGrades(
  field: string,
  ore: FieldRawMaterialId,
  kg: number,
  open: Technology = OPEN_TECHNOLOGY,
) {
  if (!Number.isSafeInteger(kg) || kg < 0) throw Error("Invalid vein mass");
  let selected = 0;
  if (open >= 3) {
    if (field === "keystone-deep" && ore === "iron-ore")
      selected = Math.floor(kg / 10);
    if (
      field === "plasma-storm-rocks" &&
      (ore === "nickel-ore" || (ore === "titanium-ore" && open >= 4))
    )
      selected = kg;
    if (
      (field === "gregale-ice" || field === "alisio-ice") &&
      ore === "phase-quartz"
    )
      selected = kg;
  }
  return { 1: kg - selected, 2: selected };
}

function rank(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > SKILL_RANKS.max)
    throw Error("Invalid skill rank");
  return value;
}

/** The person placing the order may exceed the machine's normal precision. Neither route
 * grants a plan, changes the size of the part that fits or bypasses the release switch. */
export function workshopLimits(
  machine: Technology,
  skills: { industry: number; engineering: number },
  open: Technology = OPEN_TECHNOLOGY,
) {
  const industry = rank(skills.industry);
  const refining = Math.max(
    machine >= 4 ? 3 : machine >= 2 ? 2 : 1,
    industry >= 7 ? 3 : industry >= 3 ? 2 : 1,
  );
  return {
    grade: Math.min(minimumGrade[open], refining) as MaterialGrade,
    technology: Math.min(
      open,
      Math.max(machine, 1 + Math.floor(rank(skills.engineering) / 2)),
    ) as Technology,
    yieldKg: 2 + Math.floor(industry / 4),
  };
}

/** One pass on a single refined good, always in whole batches. Stock left after
 * filling the order keeps its new grade. Nothing is consumed on refusal. */
export function refiningPass(
  from: MaterialGrade,
  wantedKg: number,
  limits: ReturnType<typeof workshopLimits>,
) {
  if (
    !MATERIAL_GRADES.includes(from) ||
    from >= limits.grade ||
    !Number.isSafeInteger(wantedKg) ||
    wantedKg < 1
  )
    return undefined;
  const batches = Math.ceil(wantedKg / limits.yieldKg);
  const inputKg = 10 * batches,
    outputKg = limits.yieldKg * batches;
  if (!Number.isSafeInteger(batches * 12)) return undefined;
  return {
    grade: (from + 1) as MaterialGrade,
    batches,
    inputKg,
    outputKg,
    slagKg: inputKg - outputKg,
    seconds: batches * 12,
  };
}

/** Start with the ordinary manufacturing recipe, including machining allowance and the
 * jump drive's lattice. Only the core survives. Separate sacrificial metal blanks can
 * travel in batches, without multiplying installed mass, repairs or salvage. */
export function gradedPartOrder(
  base: Product,
  technology: Technology,
  open: Technology = OPEN_TECHNOLOGY,
) {
  const id = base.id.slice("component:".length);
  if (
    !base.id.startsWith("component:") ||
    !base.recipe ||
    technology > open ||
    technologyOf(id) !== 1 ||
    !hasTechnology(id.split(".")[0]) ||
    id.includes(".salvaged.")
  )
    return undefined;
  const inputs = base.recipe.inputs;
  const factor = technologyPrice(technology);
  const kg = Object.values(inputs).reduce((sum, n) => sum + n, 0);
  const grade = minimumGrade[technology];
  const ordinary: Bill = {},
    refined: Bill = {};
  for (const [good, units] of Object.entries(
    technologyBill(inputs, technology),
  )) {
    const precise = [
      "nickel-ingot",
      "titanium-sponge",
      "phase-quartz-lattice",
      "charged-crystal",
    ].includes(good);
    (grade > 1 && precise ? refined : ordinary)[good] = units;
  }
  // Use the part's own metal mix for the blanks. Coils and exchangers use
  // copper tooling, everything without a metal of its own uses iron tooling.
  const blanks: Bill = {};
  // Only one parts-fabricator load needs precision tooling per pass.
  // Larger assemblies use ordinary iron to hold that tooling in place.
  const preciseKg = Math.min(kg, FACTORY_PROFILES.fabricator_sm.bufferUnits);
  const blankKg = preciseKg * (factor - 1);
  const supportIronKg = (kg - preciseKg) * (factor - 1);
  if (blankKg) {
    const mix = partMaterials(id, blankKg);
    const copper =
      (mix["copper-cathode"] ?? 0) +
      (mix.coil ?? 0) +
      (mix["heat-exchanger"] ?? 0);
    const nickel = mix["nickel-ingot"] ?? 0;
    if (copper) blanks["copper-cathode"] = copper;
    if (nickel) blanks["nickel-ingot"] = nickel;
    if (blankKg > copper + nickel)
      blanks["iron-ingot"] = blankKg - copper - nickel;
  }
  return {
    ordinary,
    refined,
    grade,
    blanks,
    supportIronKg,
    assemblySeconds: base.recipe.seconds * factor,
    costCredits: base.costCredits * factor,
  };
}
