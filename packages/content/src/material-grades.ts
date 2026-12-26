import { grades } from "./grade-settings";
import { plainPartId } from "./technology";
import { stockKey, gradedMaterial } from "./material-stock";
/** Material Grades and Late Technology. Shared server and preview rules. */
import type { FieldRawMaterialId } from "./asteroid-fields";
import { FACTORY_PROFILES } from "./factory";
import type { Bill, Product } from "./industry-core";
import { partMaterials } from "./ship-materials";
import { SKILL_RANKS } from "./progression";
import {
  hasTechnology,
  technologyLimit,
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
  open: Technology = technologyLimit(),
) {
  if (!Number.isSafeInteger(kg) || kg < 0) throw Error("Invalid vein mass");
  let selected = 0;
  if (open >= 3) {
    if (field === "keystone-deep" && ore === "iron-ore")
      selected = Math.floor((kg * grades.core()) / 100);
    if (
      field === "plasma-storm-rocks" &&
      (ore === "nickel-ore" || (ore === "titanium-ore" && open >= 4))
    )
      selected = Math.floor((kg * grades.storm()) / 100);
    if (
      (field === "gregale-ice" || field === "alisio-ice") &&
      ore === "phase-quartz"
    )
      selected = Math.floor((kg * grades.ice()) / 100);
  }
  return { 1: kg - selected, 2: selected };
}

/** The selected core is last. A split transfers that part of its parent budget,
 * never a newly rolled fraction of the fragment. */
export function selectedCut(
  {
    remainingUnits,
    selected = 0,
  }: { remainingUnits: number; selected?: number },
  kg: number,
) {
  return Math.max(0, kg - (remainingUnits - selected));
}
export function cutLots(kg: number, selected: number) {
  return [
    ...(kg > selected ? [{ units: kg - selected, grade: 1 }] : []),
    ...(selected ? [{ units: selected, grade: 2 }] : []),
  ];
}

/** Selection and acceptance include the exact bill. Authority constructs candidates
 * locally and only ever stores the matching server recipe. */
export function orderChoice(p: Product) {
  return p.recipe?.id.startsWith("workshop/")
    ? p.id + "|" + JSON.stringify(p.recipe)
    : p.id;
}

export function weaponLevel(maker: number, grade: number) {
  const extra =
    grade === 3
      ? Math.max(0, maker - grades.acceleratedFrom()) *
        (grades.acceleratedBy() - 1)
      : 0;
  return Math.min(maker + extra, grades.weapon[grade - 1]!());
}

export function partProduct(
  p: Product,
  catalog: ReadonlyMap<string, Product>,
  limits: ReturnType<typeof workshopLimits>,
): Product | undefined {
  const t = technologyOf(p.id);
  const base = catalog.get(plainPartId(p.id));
  if (
    !base ||
    t === 1 ||
    !p.recipe ||
    !p.id.startsWith("component:") ||
    t > limits.technology
  )
    return;
  const q = gradedPartOrder(base, t, limits.technology);
  if (!q) return;
  const inputs = { ...q.ordinary };
  const add = (id: string, n: number) => {
    if (n) inputs[id] = (inputs[id] ?? 0) + n;
  };
  for (const bill of [q.refined, q.blanks])
    for (const [key, n] of Object.entries(bill)) add(stockKey(key, q.grade), n);
  add("iron-ingot", q.supportIronKg);
  return {
    ...p,
    costCredits: q.costCredits,
    recipe: {
      ...p.recipe,
      id: "workshop/part/" + p.id,
      inputs,
      seconds: q.assemblySeconds,
      energyKj: Math.ceil(
        (p.recipe.energyKj * q.assemblySeconds) / p.recipe.seconds,
      ),
    },
  };
}
export function workshopProducts(
  p: Product,
  limits: ReturnType<typeof workshopLimits>,
): Product[] {
  const r = p.recipe;
  if (
    !r ||
    !gradedMaterial(p.id) ||
    !["smelter", "chemical_refinery"].includes(r.facility)
  )
    return [];
  const products: Product[] = [];
  function add(
    kind: string,
    grade: number,
    inputs: Bill,
    output: number,
    seconds: number,
    slag: number,
  ) {
    const id = stockKey(p.id, grade);
    products.push({
      ...p,
      id,
      recycled: undefined,
      recipe: {
        id: "workshop/" + kind + "/" + id,
        facility: r!.facility,
        seconds,
        energyKj: Math.round((r!.energyKj * seconds) / r!.seconds),
        output,
        inputs,
        waste: { slag },
      },
    });
  }
  const raw = Object.keys(r.inputs)[0]!;
  if (limits.grade >= 2 && gradedMaterial(raw))
    add(
      "smelt",
      2,
      { [stockKey(raw, 2)]: r.inputs[raw]! },
      r.output,
      r.seconds,
      r.waste?.slag ?? 0,
    );
  for (const grade of MATERIAL_GRADES) {
    const pass = refiningPass(grade, 1, limits);
    if (pass)
      add(
        "refine",
        pass.grade,
        { [stockKey(p.id, grade)]: pass.inputKg },
        pass.outputKg,
        pass.seconds,
        pass.slagKg,
      );
  }
  return products;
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
  open: Technology = technologyLimit(),
) {
  const industry = rank(skills.industry);
  const refining = Math.max(
    machine >= grades.plant3() ? 3 : machine >= grades.plant2() ? 2 : 1,
    industry >= grades.skill3() ? 3 : industry >= grades.skill2() ? 2 : 1,
  );
  return {
    grade: Math.min(minimumGrade[open], refining) as MaterialGrade,
    technology: Math.min(
      open,
      Math.max(
        machine,
        1 + Math.floor(rank(skills.engineering) / grades.engineering()),
      ),
    ) as Technology,
    yieldKg: Math.min(
      grades.batch() - 1,
      grades.yield() + Math.floor(industry / grades.bonus()),
    ),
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
  const inputKg = grades.batch() * batches,
    outputKg = limits.yieldKg * batches;
  if (!Number.isSafeInteger(batches * grades.seconds())) return undefined;
  return {
    grade: (from + 1) as MaterialGrade,
    batches,
    inputKg,
    outputKg,
    slagKg: inputKg - outputKg,
    seconds: batches * grades.seconds(),
  };
}

/** Start with the ordinary manufacturing recipe, including machining allowance and the
 * jump drive's lattice. Only the core survives. Separate sacrificial metal blanks can
 * travel in batches, without multiplying installed mass, repairs or salvage. */
export function gradedPartOrder(
  base: Product,
  technology: Technology,
  open: Technology = technologyLimit(),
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
  const preciseKg = Math.min(
    kg,
    grades.tooling(),
    FACTORY_PROFILES.fabricator_sm.bufferUnits,
  );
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
export function gradeHint(limit: MaterialGrade) {
  if (limit > 1) return;
  const why =
    technologyLimit() < 3
      ? "Technology 3 is closed"
      : "Needs Industry " +
        grades.skill2() +
        " or a T" +
        grades.plant2() +
        " machine";
  return (
    "G2 closed · " +
    why +
    ". To use better stock, choose Use as G1 in your bag."
  );
}
