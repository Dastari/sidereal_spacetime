/**
 * An ammunition crate (#1605): an ordinary cargo crate with the racks of a magazine inside. The rounds
 * of a magazine that is taken out of a ship move into it: loose, in stacks of 64, they would need ten
 * times the floor. It stands on the cargo grid, so the guns are filled from it. Pure.
 */
import {
  CARGO_CONTAINER_SPECS,
  type CargoContainerSizeClass,
} from "@sidereal/content/cargo-containers";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { shipAmmoTag } from "@sidereal/content/item-tags";
import {
  SHIP_AMMO_DEFINITIONS,
  shipAmmoTypeOf,
} from "@sidereal/content/ship-ammunition";
import { stackLimit } from "./inventory";
import {
  buildPlacesPolicy,
  type ContainerSlotPolicy,
} from "./inventory-slot-policy";
import { AMMO_MAGAZINE_KIND, type RoundsIn } from "./ship-ammo-store";

export const AMMO_CRATE_LABEL = "Ammunition crate";
/** Smallest first. */
export const AMMO_CRATE_SIZES = [
  "cargo-crate-small",
  "cargo-crate-medium",
  "cargo-crate-large",
] as const satisfies readonly CargoContainerSizeClass[];
/** What a place for shells carries, as in the large magazine. */
const KG_PER_PLACE = 200;

export interface AmmoCrate {
  width: number;
  height: number;
  maxMassKg: number;
  policy: ContainerSlotPolicy;
  items: (RoundsIn & { definitionId: string })[];
}

/** One crate of this size with as many of these rounds as go into it, and the rounds that do not. */
export function packAmmoCrate(
  sizeClass: CargoContainerSizeClass,
  rounds: Readonly<Record<string, number>>,
): { crate: AmmoCrate; rest: Record<string, number> } {
  const { gridWidth, gridHeight, maxMassKg } = CARGO_CONTAINER_SPECS[sizeClass],
    rest = { ...rounds },
    kinds = SHIP_AMMO_DEFINITIONS.filter(({ id }) => (rest[id] ?? 0) > 0),
    shells = SHIP_AMMO_DEFINITIONS.filter((d) => (d.maxStack ?? 1) > 1),
    shellPlace = {
      width: Math.max(...shells.map((d) => d.width)),
      height: Math.max(...shells.map((d) => d.height)),
      allowedTags: shells.map((d) => shipAmmoTag(shipAmmoTypeOf(d.id))),
    };
  const rows: (typeof shellPlace)[][] = [],
    items: AmmoCrate["items"] = [];
  let y = 0,
    kg = 0;
  /** A row of places, filled with these kinds one after the other. */
  const row = (place: typeof shellPlace, ids: readonly string[]) => {
    const across = Math.floor(gridWidth / place.width);
    if (!across || y + place.height > gridHeight) return false;
    for (let i = 0; i < across; i++) {
      const id = ids.find((k) => rest[k]! > 0);
      if (!id) break;
      const round = inventoryDefinition(id),
        quantity = Math.min(
          rest[id]!,
          stackLimit({ slotPolicy: { maxKgPerSlot: KG_PER_PLACE } }, round),
          Math.floor((maxMassKg - kg) / round.massKg + 1e-9),
        );
      if (quantity <= 0) break;
      rest[id]! -= quantity;
      kg += quantity * round.massKg;
      items.push({
        ...{ definitionId: id, x: i * place.width, y, rotated: false },
        quantity,
      });
    }
    rows.push(Array.from({ length: across }, () => place));
    y += place.height;
    return true;
  };
  // The long pieces first: shells go wherever there is room left.
  for (const { id, width, height, maxStack = 1 } of kinds) {
    if (maxStack > 1) continue;
    const place = {
      ...{ width, height },
      allowedTags: [shipAmmoTag(shipAmmoTypeOf(id))],
    };
    for (let before = -1; rest[id]! > 0 && before !== rest[id];) {
      before = rest[id]!;
      if (!row(place, [id])) break;
    }
  }
  while (row(shellPlace, kinds.map((d) => d.id).filter(isShell)));
  const { policy, ...size } = buildPlacesPolicy(AMMO_MAGAZINE_KIND, rows);
  return {
    crate: {
      ...size,
      maxMassKg,
      policy: { ...policy, maxKgPerSlot: KG_PER_PLACE },
      items,
    },
    rest: Object.fromEntries(Object.entries(rest).filter(([, n]) => n > 0)),
  };
}
const isShell = (id: string) =>
  (SHIP_AMMO_DEFINITIONS.find((d) => d.id === id)?.maxStack ?? 1) > 1;
