/**
 * The yard of a station that builds small ships for sale (#1036, #434). Pure: the server steps it once
 * an hour, and the window shows the same price that the server asks.
 */
import type { Bill } from "@sidereal/content/industry-core";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabStats,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  addBill,
  materialCredits,
  shipMaterials,
} from "@sidereal/content/ship-materials";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import { shopOffers, STATION_SHOPS } from "@sidereal/content/station-shops";
import { YARD, YARD_SHIPS } from "@sidereal/content/yard-ships";
import type { StockedShelf } from "./station-economy";

export interface YardShip {
  readonly prefab: ShipPrefabDocumentV1;
  readonly lengthM: number;
  readonly beamM: number;
  /** Everything in it as material, one unit is one kilogram. */
  readonly bill: Readonly<Bill>;
  readonly massKg: number;
  /** What its parts and its hull cost one by one in the shops, from full shelves. */
  readonly price: number;
}
const known = new Map<string, YardShip>();
export function yardShip(prefabId: string): YardShip | undefined {
  if (!YARD_SHIPS.includes(prefabId)) return undefined;
  let ship = known.get(prefabId);
  if (ship) return ship;
  const prefab = prefabById(prefabId);
  if (!prefab) throw Error(`Unknown yard ship ${prefabId}`);
  const catalog = defaultPrefabComponentCatalog();
  const { built, parts } = shipMaterials(prefab, catalog);
  const { lengthM, beamM } = prefabStats(prefab, catalog);
  const bill = addBill(addBill({}, built), parts);
  const credits = prefab.mounts.reduce(
    (sum, { component }) => sum + partPrice(shipPartItemId(component)),
    materialCredits(built),
  );
  ship = {
    ...{ prefab, lengthM, beamM, bill },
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
