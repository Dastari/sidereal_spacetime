import { perEconomy, tunedRow } from "./economy-factors";
import type { Bill, Recipe } from "./industry-core";

type Batch = Pick<Recipe, "inputs" | "output" | "seconds" | "waste">;
const registered = new Map<string, Batch>();
/** One registration even when the offline planner, the factory and the editor build separate catalogues. */
export function tuneBatch(id: string, name: string, batch: Batch): Batch {
  const prior = registered.get(id);
  if (prior) return prior;
  const amounts = (kind: string, bill: Bill) =>
    tunedRow(
      id + ":" + kind,
      kind,
      bill,
      Object.fromEntries(
        Object.entries(bill).map(([material, units]) => [
          material,
          [
            name + " · " + material.replaceAll("-", " "),
            "units",
            kind === "Recipe waste" ? 0 : 1,
            Math.max(units * 5, 100),
          ],
        ]),
      ),
      true,
    );
  const inputs = amounts("Recipe inputs", batch.inputs);
  const waste = batch.waste && amounts("Recipe waste", batch.waste);
  const time = tunedRow(
    id,
    "Recipe times",
    { seconds: batch.seconds },
    { seconds: [name, "s", 1, Math.max(86400, batch.seconds * 10)] },
    true,
  );
  const yieldRow = tunedRow(
    id,
    "Recipe outputs",
    { output: batch.output },
    { output: [name, "units", 1, Math.max(100, batch.output * 10)] },
    true,
  );
  const made = {
    inputs,
    ...(waste && { waste }),
    get seconds() {
      return time.seconds;
    },
    get output() {
      return yieldRow.output;
    },
  };
  registered.set(id, made);
  return made;
}

/** Pin a concrete bill to each revision. Work in progress takes copies into escrow. */
export function recipeReader(recipe: Recipe, name: string) {
  const batch = tuneBatch(recipe.id, name, recipe);
  return perEconomy(() => {
    const { inputs, seconds, output, waste } = batch;
    return {
      ...recipe,
      inputs: { ...inputs },
      seconds,
      output,
      energyKj: (recipe.energyKj * seconds) / recipe.seconds,
      ...(waste && { waste: { ...waste } }),
    };
  });
}
