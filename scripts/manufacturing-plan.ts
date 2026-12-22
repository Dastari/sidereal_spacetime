import { SHIP_THEME_IDS } from "@sidereal/content/ship-prefab";
import {
  MACHINE_CLIPS,
  MACHINE_SIZES,
  machineLayout,
  machineModelPath,
  FACTORY_PROFILES,
  transportFor,
} from "@sidereal/content/factory";
// Inspect manufacturing without connecting to a game database.
import {
  FACILITIES,
  INDUSTRY_REVISION,
  manufacturingCatalog,
  productionPlan,
} from "@sidereal/content/manufacturing";
const products = manufacturingCatalog();
const [target, quantity] = process.argv.slice(2);
const meta = {
  status: "Proposed",
  revision: INDUSTRY_REVISION,
  catalogueRevision: 2,
};
if (!target) {
  console.log(
    JSON.stringify(
      {
        ...meta,
        products: [...products.values()].map((p) => ({
          ...p,
          transport: transportFor(p),
        })),
        facilities: Object.entries(FACILITIES).map(
          ([id, [powerKw, minimumCycleS]]) => ({
            id,
            powerKw,
            minimumCycleS,
            ...FACTORY_PROFILES[id as keyof typeof FACTORY_PROFILES],
            variants: MACHINE_SIZES.map((size) => ({
              size,
              ...machineLayout(id as keyof typeof FACTORY_PROFILES, size),
              ...(size === "sm"
                ? { manual: { inputStacks: 1, outputStacks: 1 } }
                : {}),
              clips: MACHINE_CLIPS,
              models: Object.fromEntries(
                SHIP_THEME_IDS.map((theme) => [
                  theme,
                  "assets/art-library/" +
                    machineModelPath(
                      id as keyof typeof FACTORY_PROFILES,
                      theme,
                      size,
                    ),
                ]),
              ),
            })),
          }),
        ),
      },
      null,
      2,
    ),
  );
} else {
  const units = Number(quantity ?? 1);
  const product = products.get(target);
  if (!product || !Number.isSafeInteger(units) || units <= 0) {
    console.error(
      "Expected a catalogue ID and an optional positive whole quantity. Try repair-drone 2 or ship:fed.l.bastion 1.",
    );
    process.exitCode = 1;
  } else {
    const { stages, ...totals } = productionPlan(products, target, units);
    console.log(
      JSON.stringify(
        {
          ...meta,
          product,
          units,
          ...totals,
          stages: stages.map(({ product, cycles }) => {
            const r = products.get(product)!.recipe!;
            return {
              product,
              cycles,
              facility: r.facility,
              process: FACTORY_PROFILES[r.facility].process,
              fuelKj: FACTORY_PROFILES[r.facility].fuelKw * r.seconds * cycles,
              heatKj: FACTORY_PROFILES[r.facility].heatKw * r.seconds * cycles,
              transport: transportFor(products.get(product)!),
              seconds: r.seconds * cycles,
              output: r.output * cycles,
              inputsPerCycle: r.inputs,
            };
          }),
        },
        null,
        2,
      ),
    );
  }
}
