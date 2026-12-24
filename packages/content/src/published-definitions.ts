/**
 * What was published in developer mode and written back into the project by
 * `scripts/definitions_to_project.py` (#876). It stands over the catalogues of the code, so a new
 * world starts with the published values. A world that already runs keeps its own registry.
 */
import published from "./published-definitions.json";

type Published<T> = Readonly<Record<string, T>>;

/** The catalogue with every published entry in the place of its own, and new ones at the end. */
export function publishedOver<T extends { readonly id: string }>(
  catalogue: readonly T[],
  over: Published<T> = published.item as unknown as Published<T>,
): readonly T[] {
  const known = new Set(catalogue.map(({ id }) => id));
  return [
    ...catalogue.map((d) => (Object.hasOwn(over, d.id) ? over[d.id]! : d)),
    ...Object.values(over).filter(({ id }) => !known.has(id)),
  ];
}
export const PUBLISHED_WEAPONS = published.weapon;
