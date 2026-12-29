import { REPAIR_DEFAULTS } from "@sidereal/content/industry-core";
/**
 * The yard of a station that builds small ships for sale (#1036, #434). Pure: the server steps it once
 * an hour, and the window shows the same price that the server asks.
 */
import {
  CARGO_CONTAINER_SPECS,
  type CargoContainerSizeClass,
} from "@sidereal/content/cargo-containers";
import { perEconomy } from "@sidereal/content/economy-factors";
import type { Bill } from "@sidereal/content/industry-core";
import { materialWorth } from "@sidereal/content/item-sources";
import { STATION_CORE_PLAN, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabStats,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  addBill,
  crateMaterials,
  materialCredits,
  partMaterials,
  shipMaterials,
} from "@sidereal/content/ship-materials";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import { shopOffers, STATION_SHOPS } from "@sidereal/content/station-shops";
import { YARD, YARD_SHIPS } from "@sidereal/content/yard-ships";
import {
  buildDroneSpecFor,
  repairQueueSteps,
  STATION_BUILD_DRONES,
} from "./ship-build-queue";
import { firstCrate } from "./first-crate";
import { takesMore, type StockedShelf } from "./station-economy";
import { SHOP_TERMS, BUY_BACK } from "@sidereal/content/shop-economy";

export interface YardShip {
  readonly prefab: ShipPrefabDocumentV1;
  readonly lengthM: number;
  readonly beamM: number;
  /** The empty crate on its cargo grid, part of the price. */
  readonly crate?: CargoContainerSizeClass;
  /** Everything in it as material, one unit is one kilogram. */
  readonly bill: Readonly<Bill>;
  readonly massKg: number;
  /** What its parts, its hull and its crate cost one by one in the shops, from full shelves. */
  readonly price: number;
}
const knownNow = perEconomy(() => new Map<string, YardShip>());
export function yardShip(prefabId: string): YardShip | undefined {
  if (!YARD_SHIPS.includes(prefabId)) return undefined;
  const known = knownNow();
  let ship = known.get(prefabId);
  if (ship) return ship;
  const prefab = prefabById(prefabId);
  if (!prefab) throw Error(`Unknown yard ship ${prefabId}`);
  const catalog = defaultPrefabComponentCatalog();
  const { built, parts } = shipMaterials(prefab, catalog);
  const { lengthM, beamM } = prefabStats(prefab, catalog);
  const crate = firstCrate(prefab),
    crateBill = crate ? crateMaterials(crate) : {};
  const bill = addBill(addBill(addBill({}, built), parts), crateBill);
  const credits = prefab.mounts.reduce(
    (sum, { component }) => sum + partPrice(shipPartItemId(component)),
    materialCredits(built) + materialCredits(crateBill),
  );
  ship = {
    ...{ prefab, lengthM, beamM, crate, bill },
    massKg: Object.values(bill).reduce((sum, n) => sum + n, 0),
    price: Math.round(credits / 10) * 10,
  };
  known.set(prefabId, ship);
  return ship;
}
function partPrice(definitionId: string) {
  for (const shop of STATION_SHOPS)
    if (!shop.faction)
      for (const offer of shopOffers(shop))
        if (offer.definitionId === definitionId && offer.quality === "common")
          return offer.price;
  throw Error(`No shop sells ${definitionId}`);
}

/** What the server remembers about one design at one station. */
export interface YardState {
  readonly prefabId: string;
  /** Finished and for sale. */
  readonly stock: number;
  /** What is worked into the next one. */
  readonly done: Readonly<Bill>;
  /** What the last hour lacked. */
  readonly waitsFor: readonly string[];
  /** When work on it last ended or a ship was sold: the longest ago comes first. */
  readonly sinceMicros: bigint;
}
export const kilograms = (bill: Readonly<Bill>) =>
  Object.values(bill).reduce((sum, n) => sum + n, 0);

/** The one the yard works on: what it has begun, or else what has been missing longest. */
export function yardWorksOn(yard: readonly YardState[]): YardState | undefined {
  const open = yard.filter(({ stock }) => stock < YARD.most);
  return (
    open.find(({ done }) => kilograms(done) > 0) ??
    [...open].sort((a, b) =>
      a.sinceMicros < b.sinceMicros
        ? -1
        : a.sinceMicros > b.sinceMicros
          ? 1
          : 0,
    )[0]
  );
}

/** One hour of work: material from the shelves that are more than half full, and nothing from
 * anywhere else. Undefined when no ship is wanted. */
export function yardRound(
  yard: readonly YardState[],
  shelves: readonly StockedShelf[],
  nowMicros: bigint,
):
  | { state: YardState; taken: { shelf: StockedShelf; units: number }[] }
  | undefined {
  const state = yardWorksOn(yard);
  const ship = state && yardShip(state.prefabId);
  if (!ship) return undefined;
  const done: Bill = { ...state.done },
    taken: { shelf: StockedShelf; units: number }[] = [],
    waitsFor: string[] = [];
  let left: number = YARD.kgAnHour;
  for (const [id, needed] of Object.entries(ship.bill)) {
    const missing = needed - (done[id] ?? 0);
    if (missing <= 0) continue;
    const shelf = shelves.find(({ offer }) => offer.definitionId === id);
    const spare = shelf
      ? shelf.quantity - Math.ceil(shelf.offer.full * YARD.leaves)
      : 0;
    if (!shelf || spare <= 0) {
      waitsFor.push(id);
      continue;
    }
    const units = Math.min(missing, spare, left);
    if (units <= 0) continue;
    left -= units;
    addBill(done, { [id]: units });
    taken.push({ shelf, units });
  }
  const ready = Object.entries(ship.bill).every(
    ([id, needed]) => (done[id] ?? 0) >= needed,
  );
  return {
    state: ready
      ? {
          ...state,
          stock: state.stock + 1,
          done: {},
          waitsFor: [],
          sinceMicros: nowMicros,
        }
      : { ...state, done, waitsFor },
    taken,
  };
}

/** What the yard gets out of a ship that it buys back, and what it pays when its purse allows. */
export interface UsedShip {
  /** Every part and the whole hull as material, without what mending it would take. */
  readonly bill: Readonly<Bill>;
  /** Unharmed parts, which go on a shelf whole: the item and what it is made of. */
  readonly whole: readonly { item: string; bill: Readonly<Bill> }[];
  readonly credits: number;
}
type Damage = Parameters<typeof repairQueueSteps>[1] & {
  readonly paneGlass?: number;
};
const materialsNow = perEconomy(
  () =>
    new WeakMap<
      ShipPrefabDocumentV1,
      { all: Bill; mounts: { id: string; item: string; bill: Bill }[] }
    >(),
);
/** Crates cost nothing to put down, so one counts and no bigger than the one that the design came with:
 * taking it away and putting down others never earns anything. */
function countedCrate(
  doc: ShipPrefabDocumentV1,
  aboard: readonly CargoContainerSizeClass[],
): Bill {
  const came = firstCrate(prefabById(doc.id) ?? doc);
  if (!came || !aboard.length) return {};
  const kg = (size: CargoContainerSizeClass) =>
    CARGO_CONTAINER_SPECS[size].tareMassKg;
  const most = [...aboard].sort((a, b) => kg(b) - kg(a))[0]!;
  return crateMaterials(kg(most) < kg(came) ? most : came);
}
/** The core is one crafted item, not a collection of separately purchased ship parts.
 * The initial crate and installed kit come with it. Pay only the net change since deployment
 * at the ship rate, including deductions for missing or damaged parts. No sale history needed. */
function buyBack(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  bill: Bill,
) {
  const value = materialCredits(bill);
  if (doc.id !== STATION_CORE_PLAN.id) return Math.floor(BUY_BACK.ship * value);
  const { built, parts } = shipMaterials(STATION_CORE_PLAN, catalog);
  const crate = firstCrate(STATION_CORE_PLAN);
  const initial =
    materialCredits(built) +
    materialCredits(parts) +
    (crate ? materialCredits(crateMaterials(crate)) : 0);
  const core = BUY_BACK.crafted * (materialWorth({ id: "station-core" }) ?? 0);
  const capped = Math.min(BUY_BACK.ship * initial, core);
  return Math.max(0, Math.floor(capped + BUY_BACK.ship * (value - initial)));
}

/** As it stands there now, with every change its owner made (#1036). A part in a ship may have been
 * made by its owner, so it counts as its material, like everything that players make. */
export function usedShip(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  damage: Damage,
  /** The crates on its floor, all empty. */
  crates: readonly CargoContainerSizeClass[] = [],
  repairs = REPAIR_DEFAULTS,
): UsedShip {
  const materials = materialsNow();
  let known = materials.get(doc);
  if (!known) {
    const { built, parts } = shipMaterials(doc, catalog);
    known = {
      all: addBill(addBill({}, built), parts),
      mounts: doc.mounts.map(({ id, component }) => ({
        ...{ id, item: shipPartItemId(component) },
        bill: partMaterials(component, catalog.get(component)!.massKg),
      })),
    };
    materials.set(doc, known);
  }
  const bill = addBill({ ...known.all }, countedCrate(doc, crates));
  if (damage.voxels.length || damage.components.length) {
    const { required } = repairQueueSteps(
      doc,
      damage,
      catalog,
      buildDroneSpecFor(STATION_BUILD_DRONES.tier),
      STATION_BUILD_DRONES.count,
      undefined,
      repairs,
    );
    for (const [id, n] of Object.entries(required))
      addBill(bill, { [id]: -Math.min(n, bill[id] ?? 0) });
  }
  if (damage.paneGlass)
    addBill(bill, { glass: -Math.min(damage.paneGlass, bill.glass ?? 0) });
  const harmed = new Set(damage.components.map(({ objectId }) => objectId));
  return {
    bill,
    whole: known.mounts.filter(({ id }) => !harmed.has(`mount:${id}`)),
    credits: buyBack(doc, catalog, bill),
  };
}

/** Where all of it goes: whole parts on a shelf that has room, everything else as material. What no
 * shop here deals in has no shelf. */
export function yardIntake(
  { bill, whole }: UsedShip,
  shelves: readonly StockedShelf[],
): { definitionId: string; units: number; shelf?: StockedShelf }[] {
  const shelfOf = (id: string) =>
    shelves.find(
      ({ shop, offer }) =>
        !shop.faction &&
        offer.definitionId === id &&
        offer.quality === "common",
    );
  const left: Bill = { ...bill },
    parts: Record<string, number> = {};
  for (const part of whole) {
    const shelf = shelfOf(part.item),
      put = parts[part.item] ?? 0;
    if (
      !shelf ||
      !takesMore(shelf.quantity + put, shelf.offer.full, SHOP_TERMS) ||
      // Mending the hull may have used up some of the same metal.
      Object.entries(part.bill).some(([id, n]) => (left[id] ?? 0) < n)
    )
      continue;
    parts[part.item] = put + 1;
    addBill(left, part.bill, -1);
  }
  return Object.entries({ ...parts, ...left }).map(([definitionId, units]) => ({
    ...{ definitionId, units },
    shelf: shelfOf(definitionId),
  }));
}
