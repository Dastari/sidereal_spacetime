/**
 * Where a thing comes from (#1045), in the words of the definitions room. The table itself belongs
 * to the economy; this only reads it.
 */
import { nameText, type PropertyGroup } from "@sidereal/canvas-ui/kit";
import {
  inventoryDefinition,
  isInventoryItem,
} from "@sidereal/content/inventory";
import { hasOrigin, itemSources } from "@sidereal/content/item-sources";
import { batchSeconds, isFacility } from "@sidereal/content/machine-numbers";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { FACILITY_NAMES } from "@sidereal/canvas-ui/machines";
import type { Facility } from "@sidereal/content/industry-core";

type Bill = Readonly<Record<string, number>>;
export type ItemSource =
  | {
      readonly kind: "made";
      readonly facility: string;
      readonly seconds: number;
      readonly output: number;
      readonly inputs: Bill;
      readonly waste?: Bill;
    }
  | { readonly kind: "mined"; readonly from: string }
  | { readonly kind: "found"; readonly where: string }
  | {
      readonly kind: "shop";
      readonly shops: readonly string[];
      /** Why only a shop has it for now. */
      readonly reason?: string;
    };
type Definition = { readonly id: string };
export interface SourceTable {
  readonly of: (definition: Definition) => readonly ItemSource[];
  /** The rule of the economy, which also fails the check of the project. */
  readonly hasOrigin: (definition: Definition) => boolean;
  readonly itemName: (id: string) => string;
  readonly shopName: (id: string) => string;
}

/** One machine, one name across build list, tooltips, windows and developer views. */
const machineName = (id: string) =>
  FACILITY_NAMES[id as Facility] ??
  (id[0]!.toUpperCase() + id.slice(1)).replace(
    /_(sm|md|lg|xl)$|_/g,
    (_, size) => (size ? ` ${String(size).toUpperCase()}` : " "),
  );
const secondsOf = (facility: string, seconds: number) =>
  isFacility(facility) ? batchSeconds({ facility, seconds }) : seconds;
const KINDS = {
  made: "Made",
  mined: "Mined",
  found: "Found",
  shop: "Shop",
} as const;

/** For the table, so everything without a source can be filtered. */
export function sourceWords(sources: readonly ItemSource[]) {
  const kinds = Object.keys(KINDS).filter((k) =>
    sources.some(({ kind }) => kind === k),
  ) as (keyof typeof KINDS)[];
  if (!kinds.length) return "None";
  if (kinds.length === 1 && kinds[0] === "shop") return "Shop only";
  return kinds.map((k) => KINDS[k]).join(", ");
}
/** What to say when the rule finds no origin. A shop sells things, it does not make them. */
export const sourceWarning = (sources: readonly ItemSource[]) =>
  sources.length
    ? "Only a shop has it. Nothing says where the shop gets it"
    : "Nothing makes it, and it is not mined or found anywhere";

export function sourceGroup(
  sources: readonly ItemSource[],
  warning: string | undefined,
  names: Pick<SourceTable, "itemName" | "shopName">,
): PropertyGroup {
  const fields: { label: string; value: string }[] = [],
    add = (label: string, value: string) => fields.push({ label, value }),
    bill = (label: string, of: Bill) => {
      for (const [id, n] of Object.entries(of))
        add(label, `${n} × ${nameText(names.itemName(id))}`);
    };
  for (const s of sources) {
    if (s.kind === "made") {
      add(
        "Made in",
        `${machineName(s.facility)}, ${s.output} in ${secondsOf(s.facility, s.seconds)} s`,
      );
      bill("Needs", s.inputs);
      bill("Leaves", s.waste ?? {});
    } else if (s.kind === "mined") add("Mined", s.from);
    else if (s.kind === "found") add("Found", s.where);
    else {
      for (const id of s.shops) add("Sold by", nameText(names.shopName(id)));
      if (s.reason) add("Why only there", s.reason);
    }
  }
  return {
    id: "source",
    title: "Where it comes from",
    fields: [
      ...(warning
        ? [
            {
              ...{
                id: "source-none",
                label: "No source",
                kind: "fact" as const,
              },
              ...{ value: warning, tone: "warning" as const },
            },
          ]
        : []),
      ...fields.map(({ label, value }, i) => ({
        ...{ id: `source-${i}`, label, value, kind: "fact" as const },
      })),
    ],
  };
}

/** Connects the definitions room to the economy's live table of item sources (#1045, #1077). */
export function gameItemSources(): SourceTable {
  let catalog: ReturnType<typeof manufacturingCatalog> | undefined;
  const shops = new Map(STATION_SHOPS.map((s) => [s.id, s.name]));
  return {
    of: itemSources,
    hasOrigin,
    itemName(id) {
      catalog ??= manufacturingCatalog();
      const fromCatalog = catalog.get(id)?.name;
      if (fromCatalog) return fromCatalog;
      const bare = id.replace(/^(item|component):/, "");
      return isInventoryItem(bare) ? inventoryDefinition(bare).name : bare;
    },
    shopName: (id) => shops.get(id) ?? id,
  };
}
