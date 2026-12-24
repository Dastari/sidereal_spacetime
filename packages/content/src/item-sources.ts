/**
 * Where every thing comes from (#1045, owner rule of 2026-12-24: whatever is new needs a source that
 * fits the economy). Worked out from the recipes, the rocks and the shops, so a new thing is answered
 * by its family; `item-sources.test.ts` fails when something has no origin. Places stay general:
 * what players should find out for themselves is "Not told".
 */
import { isContraband } from "./contraband";
import type { Bill, Facility } from "./industry-core";
import { manufacturingCatalog } from "./manufacturing";
import { isFound } from "./never-made";
import { shipPart } from "./ship-part-items";
import { STATION_SHOPS, shopOffers } from "./station-shops";

export type ItemSource =
  | {
      readonly kind: "made";
      readonly facility: Facility;
      readonly seconds: number;
      readonly output: number;
      readonly inputs: Readonly<Bill>;
      /** Left over beside it. */
      readonly waste?: Readonly<Bill>;
    }
  | { readonly kind: "mined"; readonly from: string }
  | { readonly kind: "found"; readonly where: string }
  | {
      readonly kind: "shop";
      readonly shops: readonly string[];
      /** Why only a shop has it for now. */
      readonly reason?: string;
    };
type Thing = { readonly id: string };

/** Things that only come from outside the map, by id, each with the reason. None today. */
const ONLY_FROM_SHOPS: Readonly<Record<string, string>> = {};

let known: ReturnType<typeof manufacturingCatalog> | undefined;
const catalog = () => (known ??= manufacturingCatalog());
/** An item, a ship part under its own id or as a crate, or a material. */
const productOf = ({ id }: Thing) =>
  catalog().get("component:" + (shipPart(id)?.id ?? id)) ??
  catalog().get("item:" + id) ??
  catalog().get(id);

let sellers: Map<string, string[]> | undefined;
function shopsWith(id: string): readonly string[] {
  if (!sellers) {
    sellers = new Map();
    for (const shop of STATION_SHOPS)
      for (const item of new Set(shopOffers(shop).map((o) => o.definitionId)))
        sellers.set(item, [...(sellers.get(item) ?? []), shop.id]);
  }
  return sellers.get(id) ?? [];
}

export function itemSources(d: Thing): readonly ItemSource[] {
  const sources: ItemSource[] = [];
  const product = productOf(d);
  if (product && !product.setAside) {
    const { recipe, source } = product;
    if (recipe) {
      const { facility, seconds, output, inputs, waste } = recipe;
      sources.push({
        ...{ kind: "made", facility, seconds, output, inputs },
        ...(waste && { waste }),
      });
    } else if (source === "left over") {
      for (const { recipe: from } of catalog().values()) {
        const output = from?.waste?.[product.id];
        if (from && output)
          sources.push({
            ...{ kind: "made", facility: from.facility, output },
            ...{ seconds: from.seconds, inputs: from.inputs },
          });
      }
    } else if (source === "recovered wreckage")
      sources.push({ kind: "found", where: "Wrecks" });
    else if (source) sources.push({ kind: "mined", from: source });
  }
  if (isContraband(d.id)) sources.push({ kind: "found", where: "Not told" });
  else if (isFound(d.id))
    sources.push({ kind: "found", where: "Won or given, never made" });
  const part = shipPart("part." + d.id) ? "part." + d.id : d.id,
    shops = shopsWith(part),
    reason = ONLY_FROM_SHOPS[d.id];
  if (shops.length)
    sources.push({ kind: "shop", shops, ...(reason && { reason }) });
  return sources;
}
/** A shop sells things, it does not make them: alone it is an origin only with a reason. */
export const isOrigin = (source: ItemSource) =>
  source.kind !== "shop" || !!source.reason;
export const hasOrigin = (d: Thing) => itemSources(d).some(isOrigin);

/** Credits of the material and energy in one, or undefined for what is never made. */
export function materialWorth(d: Thing): number | undefined {
  const recipe = productOf(d)?.recipe;
  if (!recipe) return undefined;
  const parts = Object.entries(recipe.inputs).reduce(
    (sum, [id, units]) => sum + units * catalog().get(id)!.costCredits,
    0,
  );
  return (parts + recipe.energyKj / 1000) / recipe.output;
}
