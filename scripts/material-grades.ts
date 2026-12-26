/** Offline sensitivity check for "Material Grades and Late Technology".
 * Run with npx tsx scripts/material-grades.ts. No change to the release switch. */
import {
  manufacturingCatalog,
  productionPlan,
  type Bill,
} from "@sidereal/content/manufacturing";
import {
  CRYSTAL_CHARGE,
  TECHNOLOGIES,
  type Technology,
} from "@sidereal/content/technology";
import { MAPPED_FIELDS } from "@sidereal/content/mapped-fields";
import { playerShipComponents } from "@sidereal/content/ship-components-source";
import { estimateFieldStats } from "@sidereal/sim/asteroid-fields";
import { MINING_LIMITS, miningChunkDurationMicros } from "@sidereal/sim/mining";
import {
  gradedPartOrder,
  refiningPass,
  workshopLimits,
} from "../packages/content/src/material-grades";

const catalog = manufacturingCatalog();
const components = playerShipComponents();
const total = (bill: Bill) => Object.values(bill).reduce((a, b) => a + b, 0);
const scenarios = [
  { pilots: 1, laser: "sm", industry: 4, lanes: 1, hold: 1200 },
  { pilots: 5, laser: "sm", industry: 4, lanes: 5, hold: 1200 },
  { pilots: 1, laser: "md", industry: 8, lanes: 4, hold: 3600 },
];

function simulate(id: string, t: Technology, crew: (typeof scenarios)[number]) {
  const base = catalog.get("component:" + id)!;
  const order = gradedPartOrder(base, t, 5)!;
  const limits = workshopLimits(
    5,
    { industry: crew.industry, engineering: 0 },
    5,
  );
  const inputs = { ...order.ordinary };
  if (order.supportIronKg) inputs["iron-ingot"] = order.supportIronKg;
  const graded = { ...order.refined };
  for (const [good, kg] of Object.entries(order.blanks))
    graded[good] = (graded[good] ?? 0) + kg;
  // Charge the cut crystal once, after the last pass. A drive can also need uncharged cuts.
  const { from, to, unitsAMinute } = CRYSTAL_CHARGE;
  const charge = graded[to] ?? 0;
  if (charge) {
    graded[from] = (graded[from] ?? 0) + charge;
    delete graded[to];
  }
  let passSeconds = 0;
  for (const [good, kg] of Object.entries(graded)) {
    // Ordinary iron and copper, selected G2 nickel and titanium from the storm and G2 quartz from Acubens.
    const start = good === "iron-ingot" || good === "copper-cathode" ? 1 : 2;
    let need = kg;
    for (let grade = order.grade; grade > start; grade--) {
      const pass = refiningPass(grade === 3 ? 2 : 1, need, limits)!;
      need = pass.inputKg;
      passSeconds += pass.seconds;
    }
    inputs[good] = (inputs[good] ?? 0) + need;
  }
  // Use the catalogue's whole-batch expansion, including the dormant 12 -> 6 titanium recipe.
  const recipes = new Map(catalog);
  recipes.set(base.id, { ...base, recipe: { ...base.recipe!, inputs } });
  const plan = productionPlan(recipes, base.id);
  const kg = total(plan.sources);
  const rate = components.find((c) => c.id === "mining-laser." + crew.laser)!
    .tool!.rateKgPerS;
  const chunk = MINING_LIMITS.chunkUnits;
  const seconds = Number(miningChunkDurationMicros(rate, 1, chunk)) / 1e6;
  // One fifth of field time cutting useful veins, six minutes per return load.
  const field = (Math.ceil(kg / chunk) * seconds) / 0.2;
  const haul = Math.ceil(kg / crew.hold) * 360;
  const storm = Math.ceil(charge / (unitsAMinute / 2)) * 30;
  const active = (field + haul + storm) / crew.pilots / 3600;
  // A separate machine clock: serialize upstream runs per lane, assemble only once.
  const machine =
    ((total(plan.seconds) - base.recipe!.seconds + passSeconds) / crew.lanes +
      order.assemblySeconds) /
    3600;
  return {
    order,
    sources: plan.sources,
    kg,
    active: +active.toFixed(2),
    machine: +machine.toFixed(2),
  };
}

for (const { fields } of MAPPED_FIELDS)
  for (const f of fields)
    console.log(
      f.id,
      JSON.stringify(estimateFieldStats(f).expectedUnitsPerCycle),
    );
for (const id of [
  "reactor.sm",
  "ion-drive.md",
  "shield-generator.sm",
  "warp-drive.lg",
  "autocannon.md",
]) {
  for (const t of TECHNOLOGIES) {
    const estimates = scenarios.map((crew) => simulate(id, t, crew));
    const { order, sources } = estimates[0];
    console.log(
      JSON.stringify({
        id,
        t,
        order,
        sources,
        estimates: estimates.map(({ kg, active, machine }) => ({
          kg,
          active,
          machine,
        })),
      }),
    );
  }
}
