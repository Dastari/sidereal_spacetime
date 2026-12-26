import { factorOf } from "./economy-factors";
import type { InventoryDefinition } from "./inventory";

// One inventory unit is one round. Shells come in crates, a footprint even when partly empty; a
// missile and a torpedo are single long pieces. Unit masses match the ship component catalog, but
// for the missile: there 45 kg count with its launch canister, and one person in a suit, with air and a
// rifle, has to carry it to the launcher (#1628).
// Prices are provisional credits per round, and at least 1.25 times the material in the recipe
// (#750); rearming at a station charges the same.
const rounds: readonly {
  type: string;
  name: string;
  massKg: number;
  maxStack: number;
  /** Cells of the grid, for a piece without a crate. */
  size?: readonly [number, number];
  price: number;
}[] = [
  {
    type: "pd-20mm",
    name: "20 mm point defence",
    massKg: 0.12,
    maxStack: 64,
    price: 2,
  },
  {
    type: "ac-30mm",
    name: "30 mm autocannon",
    massKg: 0.4,
    maxStack: 64,
    price: 4,
  },
  {
    type: "flak-40mm",
    name: "40 mm flak",
    massKg: 1.2,
    maxStack: 32,
    price: 10,
  },
  {
    type: "cannon-60mm",
    name: "60 mm cannon",
    massKg: 2.5,
    maxStack: 16,
    price: 21,
  },
  { type: "rail-slug", name: "Rail slug", massKg: 6, maxStack: 12, price: 48 },
  {
    type: "missile-std",
    name: "Standard missile",
    massKg: 12,
    maxStack: 1,
    size: [4, 1],
    price: 340,
  },
  {
    type: "torpedo-hvy",
    name: "Heavy torpedo",
    massKg: 600,
    maxStack: 1,
    size: [6, 2],
    price: 4440,
  },
];

export function shipAmmoItemId(ammoType: string): string {
  return "ship-ammo-" + ammoType;
}

export const shipAmmoTypeOf = (itemId: string): string =>
  itemId.slice("ship-ammo-".length);

/** "30 mm autocannon", in a sentence. */
export const shipAmmoName = (ammoType: string): string =>
  rounds.find((r) => r.type === ammoType)?.name ?? ammoType;

/** The price that the game was written with. */
export function writtenAmmoPrice(ammoType: string): number {
  const round = rounds.find((r) => r.type === ammoType);
  if (!round) throw new Error("Unknown ship ammunition type");
  return round.price;
}
export const shipAmmoPrice = (ammoType: string): number =>
  Math.max(
    1,
    Math.round(
      writtenAmmoPrice(ammoType) * factorOf(shipAmmoItemId(ammoType), "price"),
    ),
  );

export const SHIP_AMMO_DEFINITIONS: readonly InventoryDefinition[] = rounds.map(
  ({ type, name, massKg, maxStack, size }) => ({
    id: shipAmmoItemId(type),
    name: size ? name : name + " crate",
    massKg,
    maxStack,
    width: size?.[0] ?? 3,
    height: size?.[1] ?? 2,
    assetId: "supply-crate",
    role: "Ship ammunition",
  }),
);
