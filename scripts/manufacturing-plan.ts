// Inspect manufacturing without connecting to a game database.
import {
  FACILITIES,
  INDUSTRY_REVISION,
  manufacturingCatalog,
  productionPlan,
} from "@sidereal/content/manufacturing";
const products = manufacturingCatalog();
const [target, quantity] = process.argv.slice(2);
const meta = { status: "Proposed", revision: INDUSTRY_REVISION };
if (!target) {
  console.log(
    JSON.stringify(
      {
        ...meta,
        products: [...products.values()],
        facilities: Object.entries(FACILITIES).map(
          ([id, [powerKw, minimumCycleS]]) => ({ id, powerKw, minimumCycleS }),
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
