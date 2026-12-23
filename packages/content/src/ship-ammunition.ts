import type { InventoryDefinition } from "./inventory";

// One inventory unit is one round. The footprint is a crate even when partly empty.
// Unit masses match the ship component catalog. Prices are provisional credits per round, and at
// least 1.25 times the material in the recipe (#750); rearming at a station charges the same.
const rounds = [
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
    massKg: 45,
    maxStack: 8,
    price: 340,
  },
  {
    type: "torpedo-hvy",
    name: "Heavy torpedo",
    massKg: 600,
    maxStack: 1,
    price: 4440,
  },
];

export function shipAmmoItemId(ammoType: string): string {
  return "ship-ammo-" + ammoType;
}

export function shipAmmoPrice(ammoType: string): number {
  const round = rounds.find((r) => r.type === ammoType);
  if (!round) throw new Error("Unknown ship ammunition type");
  return round.price;
}

export const SHIP_AMMO_DEFINITIONS: readonly InventoryDefinition[] = rounds.map(
  ({ type, name, massKg, maxStack }) => ({
    id: shipAmmoItemId(type),
    name: name + " crate",
    massKg,
    maxStack,
    width: 3,
    height: 2,
    assetId: "supply-crate",
    role: "Ship ammunition",
  }),
);
