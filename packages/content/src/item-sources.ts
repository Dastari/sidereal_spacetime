/**
 * Where every thing comes from (#1045, owner rule of 2026-12-24: whatever is new needs a source that
 * fits the economy). Worked out from the recipes, the rocks and the shops, so a new thing is answered
 * by its family; `item-sources.test.ts` fails when something has no origin. Places stay general:
 * what players should find out for themselves is "Not told".
 */
import { arenaPrize } from "./arena-prizes";
import { isContraband } from "./contraband";
import { factorOf } from "./economy-factors";
import { PLASMA_STORM, type Bill, type Facility } from "./industry-core";
import { inventoryDefinition } from "./inventory";
import { manufacturingCatalog } from "./manufacturing";
import { uniqueQuality } from "./item-rolls";
import { isFound } from "./never-made";
import { blueprintOf } from "./research";
import { shipPart, shipPartItemId } from "./ship-part-items";
import {
  isFleetDrop,
  isHandmade,
  isLoot,
  STATION_SHOPS,
  shopOffers,
} from "./station-shops";

export type ItemSource =
  | {
      readonly kind: "made";
      readonly facility: Facility | typeof PLASMA_STORM;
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
/** Belts carry exact product IDs. Reuse the catalogue without exposing its mutable entries. */
export const productName = (id: string) => catalog().get(id)?.name;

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
        // The same shop stands on more than one station.
        if (!sellers.get(item)?.includes(shop.id))
          sellers.set(item, [...(sellers.get(item) ?? []), shop.id]);
  }
  return sellers.get(id) ?? [];
}

export function itemSources(d: Thing): readonly ItemSource[] {
  const sources: ItemSource[] = [];
  const product = productOf(d);
  if (product && !product.setAside) {
    const { recipe, source, charged } = product;
    if (recipe) {
      const { facility, seconds, output, inputs, waste } = recipe;
      sources.push({
        ...{ kind: "made", facility, seconds, output, inputs },
        ...(waste && { waste }),
      });
    } else if (charged) {
      const { seconds, output, inputs } = charged;
      sources.push({
        ...{ kind: "made", facility: PLASMA_STORM },
        ...{ seconds, output, inputs },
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
  if (product?.recycled) {
    const { facility, seconds, output, inputs } = product.recycled;
    sources.push({ kind: "made", facility, seconds, output, inputs });
  }
  if (isContraband(d.id)) sources.push({ kind: "found", where: "Not told" });
  else if (isFleetDrop(d.id))
    sources.push({ kind: "found", where: "Wrecks of raiding ships" });
  else if (arenaPrize(d.id))
    sources.push({ kind: "found", where: "Won from the drones in an arena" });
  else if (isFound(d.id))
    sources.push({
      kind: "found",
      where: uniqueQuality(d.id)
        ? "Won or given, never made"
        : "Crates in asteroid fields and wrecks of warships",
    });
  // Shapes of armour that no shop sells and no machine offers.
  else if (isLoot(d.id) && !isHandmade(d.id))
    sources.push({ kind: "found", where: "Crates in asteroid fields" });
  if (blueprintOf(d.id))
    sources.push({
      kind: "found",
      where: "Made at a research desk, once somebody has studied its set",
    });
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

/** What the recipe list counts for one, at the base prices of today. */
export const costNow = (id: string) =>
  catalog().get(id)!.costCredits *
  factorOf(
    id.startsWith("component:")
      ? shipPartItemId(id.slice("component:".length))
      : id.replace(/^item:/, ""),
    "price",
  );
/** Credits of the material and energy in one, or undefined for what is never made. */
export function materialWorth(d: Thing): number | undefined {
  const product = productOf(d),
    recipe = product?.recipe ?? product?.charged;
  if (!recipe) return undefined;
  const parts = Object.entries(recipe.inputs).reduce(
    (sum, [id, units]) => sum + units * costNow(id),
    0,
  );
  return (parts + recipe.energyKj / 1000) / recipe.output;
}

/** Credits for one that is dug out of a rock, as the recipe list counts it. Undefined for the rest. */
export function rawWorth(d: Thing): number | undefined {
  const product = productOf(d);
  return product?.source &&
    !(product.recipe ?? product.charged) &&
    !product.setAside
    ? costNow(product.id)
    : undefined;
}

const FACILITY_VERB: Readonly<Record<Facility | typeof PLASMA_STORM, string>> =
  {
    extractor: "extract",
    smelter: "smelt",
    chemical_refinery: "refine",
    polymer_plant: "make",
    composite_fabricator: "make",
    advanced_alloy_forge: "press",
    biotech_vat: "grow",
    capital_forge: "forge",
    drydock: "assemble",
    fabricator_sm: "craft",
    fabricator_md: "craft",
    fabricator_lg: "craft",
    recycler: "recycle",
    [PLASMA_STORM]: "charge",
  };

const FACILITY_NAME: Readonly<Record<Facility | typeof PLASMA_STORM, string>> =
  {
    extractor: "Extractor",
    smelter: "Smelter",
    chemical_refinery: "Refinery",
    polymer_plant: "Polymer plant",
    composite_fabricator: "Composite fabricator",
    advanced_alloy_forge: "Press",
    biotech_vat: "Plant vat",
    capital_forge: "Capital forge",
    drydock: "Drydock",
    fabricator_sm: "Fabricator",
    fabricator_md: "Fabricator",
    fabricator_lg: "Fabricator",
    recycler: "Recycler",
    [PLASMA_STORM]: "Plasma storm",
  };

function plainName(id: string): string {
  try {
    return inventoryDefinition(id).name;
  } catch {
    return productName(id) ?? id.replace(/^part\./, "").replace(/[-_.]+/g, " ");
  }
}

/**
 * Plain-words hint telling a player where to buy, craft, mine, or find an item (#1045, #986).
 * Derived directly from `itemSources` so guidance stays synced with the production chain table.
 */
export function describeItemWhere(definitionId: string): string {
  const sources = itemSources({ id: definitionId });
  const hints: string[] = [];
  const shopSource = sources.find(
    (s): s is Extract<ItemSource, { kind: "shop" }> => s.kind === "shop",
  );
  if (shopSource?.shops.length) {
    const names = [
      ...new Set(
        shopSource.shops
          .map((id) => STATION_SHOPS.find((shop) => shop.id === id)?.name)
          .filter(Boolean),
      ),
    ];
    if (names.length) hints.push(`buy at ${names.slice(0, 2).join(" or ")}`);
  }
  const made = sources.find(
    (s): s is Extract<ItemSource, { kind: "made" }> => s.kind === "made",
  );
  if (made) {
    const verb = FACILITY_VERB[made.facility] ?? "craft",
      where = made.facility === PLASMA_STORM ? " in a plasma storm" : "";
    const inputs = Object.keys(made.inputs)
      .slice(0, 2)
      .map(plainName)
      .join(" and ");
    if (inputs) {
      hints.push(`${verb} from ${inputs}${where}`);
    } else {
      hints.push(`${verb} at ${FACILITY_NAME[made.facility] ?? "Fabricator"}`);
    }
  }
  const mined = sources.find(
    (s): s is Extract<ItemSource, { kind: "mined" }> => s.kind === "mined",
  );
  if (mined) hints.push(`mine from ${mined.from}`);
  const found = sources.find(
    (s): s is Extract<ItemSource, { kind: "found" }> => s.kind === "found",
  );
  if (found && !hints.length) {
    hints.push(
      found.where === "Not told" ? "found in space" : found.where.toLowerCase(),
    );
  }
  return hints.length
    ? hints.join(" or ")
    : "bring it to your cargo hold or station storage";
}

/** Plain-words sentence explaining what material is missing and where to get it (#986). */
export function missingMaterialGuidance(
  missing: readonly {
    readonly definitionId: string;
    readonly quantity: number;
  }[],
  lead = "Waiting for",
): string {
  if (!missing.length) return "";
  const first = missing[0]!;
  const name = plainName(first.definitionId);
  const where = describeItemWhere(first.definitionId);
  const extra = missing.length > 1 ? ` and ${missing.length - 1} more` : "";
  return `${lead} ${first.quantity} ${name}${extra} — ${where}.`;
}
