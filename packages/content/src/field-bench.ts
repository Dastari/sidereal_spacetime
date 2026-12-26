import { perEconomy } from "./economy-factors";
/**
 * Field Bench (#1465): what somebody can make out of their bag without a bench. The recipes are those
 * of the small fabricator; only the time is longer.
 */
import type { Bill } from "./industry-core";
import { itemSources } from "./item-sources";
import { ABILITY_RULES } from "./progression";

/** Patch kits, medkits of every size and power cells. */
export const FIELD_PRODUCTS = [
  "patch-kit",
  "medkit",
  "medkit-ampoule",
  "medkit-cuff",
  "power-cell",
] as const;
export interface FieldRecipe {
  readonly id: string;
  readonly output: number;
  readonly inputs: Readonly<Bill>;
  readonly ms: number;
}
const byRevision = perEconomy(() => new Map<string, FieldRecipe | undefined>());
export function fieldRecipe(id: string): FieldRecipe | undefined {
  const known = byRevision();
  if (known.has(id)) return known.get(id);
  const made = (FIELD_PRODUCTS as readonly string[]).includes(id)
      ? itemSources({ id }).find((s) => s.kind === "made")
      : undefined,
    recipe = made && {
      id,
      output: made.output,
      inputs: made.inputs,
      ms: made.seconds * ABILITY_RULES.fieldTimes * 1000,
    };
  known.set(id, recipe);
  return recipe;
}
/** Everything that this material goes into. */
export const fieldRecipesWith = (material: string) =>
  FIELD_PRODUCTS.flatMap((id) => {
    const recipe = fieldRecipe(id);
    return recipe?.inputs[material] ? [recipe] : [];
  });
