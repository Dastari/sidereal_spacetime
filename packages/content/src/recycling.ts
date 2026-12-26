import { perEconomy, tunedRow } from "./economy-factors";
/**
 * What a recycler takes besides scrap (#1045, #422): worn and unwanted things of metal, by hand. They
 * count as scrap by the metal that is in them, and a quarter is lost, before the recipes of the
 * recycler lose their part. So nothing gives back what it cost to make. What nobody can make, such as
 * a unique, gives nothing: it should not be lost by one press.
 */
import { FACTORY_PROFILES } from "./factory";
import { inventoryDefinition, isInventoryItem } from "./inventory";
import { itemSources } from "./item-sources";
import { shipPart } from "./ship-part-items";

export const SCRAP = "raw-scrap";
/** Kept of the metal in a thing. */
export const SCRAP_SHARE = 0.75;
export const MACHINE_RECOVERY = 0.5;
export const RECOVERY = tunedRow(
  "recovery",
  "Recycling",
  { kept: SCRAP_SHARE, machine: MACHINE_RECOVERY, hull: 0.1 },
  {
    kept: ["Metal kept by recycler", "share", 0.01, 1, 3],
    machine: ["Destroyed machine", "share", 0, 1, 3],
    hull: ["Destroyed hull and parts", "share", 0, 0.5, 3],
  },
  true,
);
const BARS: readonly string[] = [
  "iron-ingot",
  "copper-cathode",
  "nickel-ingot",
];

const byRevision = perEconomy(() => new Map<string, number>());
/** Kilograms of metal in one unit, worked out down to the bars it was made of. */
function metalIn(id: string): number {
  const metals = byRevision();
  if (BARS.includes(id)) return 1;
  let kg = metals.get(id);
  if (kg === undefined) {
    metals.set(id, 0);
    const made = itemSources({ id }).find((s) => s.kind === "made");
    kg =
      Object.entries(made?.inputs ?? {}).reduce(
        (sum, [part, n]) => sum + n * metalIn(part),
        0,
      ) / (made?.output ?? 1);
    if (isInventoryItem(id)) kg = Math.min(kg, inventoryDefinition(id).massKg);
    metals.set(id, kg);
  }
  return kg;
}
/** Scrap out of one, before rounding. Zero: a recycler does not take it. Bars are metal already,
 * ammunition would go off, ship parts go to the yard, which gives all of their material back, and
 * what is heavier than its slot holds does not go in. */
export function scrapShare(id: string): number {
  if (id === SCRAP || BARS.includes(id) || shipPart(id) || /ammo/.test(id))
    return 0;
  const kg = metalIn(id) * RECOVERY.kept;
  return kg < 0.3 || kg > FACTORY_PROFILES.recycler.bufferUnits ? 0 : kg;
}
/** Whole units of scrap out of so many. A single thing gives one at least. */
export function scrapOf(id: string, units = 1): number {
  const each = scrapShare(id);
  if (!each || units < 1) return 0;
  return (inventoryDefinition(id).maxStack ?? 1) > 1
    ? Math.floor(each * units + 1e-9)
    : Math.max(1, Math.floor(each));
}
