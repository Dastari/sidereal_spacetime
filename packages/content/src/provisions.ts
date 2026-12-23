import type { InventoryDefinition } from "./inventory";

/**
 * Food and drink sold on stations (#490). Items to carry and stack only: eating
 * and drinking have no rule yet, so nothing here heals, feeds or boosts.
 */
export interface Provision {
  id: string;
  name: string;
  kind: "food" | "drink";
  massKg: number;
  /** Proposed price in credits. */
  price: number;
  about: string;
  /** Picture drawn by the canvas kit. */
  shape: "bowl" | "wrap" | "bar" | "box" | "cup" | "bottle" | "can" | "glass";
}
export const PROVISIONS: readonly Provision[] = [
  {
    id: "food-noodle-bowl",
    name: "Noodle bowl",
    kind: "food",
    massKg: 0.5,
    price: 14,
    about: "Hot noodles in broth with greens, in a bowl with a lid.",
    shape: "bowl",
  },
  {
    id: "food-dumplings",
    name: "Steamed dumplings",
    kind: "food",
    massKg: 0.3,
    price: 11,
    about: "Six dumplings in a folded box.",
    shape: "box",
  },
  {
    id: "food-bean-stew",
    name: "Bean stew",
    kind: "food",
    massKg: 0.5,
    price: 12,
    about: "A thick stew from the station garden, in a bowl with a lid.",
    shape: "bowl",
  },
  {
    id: "food-garden-wrap",
    name: "Garden wrap",
    kind: "food",
    massKg: 0.3,
    price: 9,
    about: "Greens and beans rolled in flat bread.",
    shape: "wrap",
  },
  {
    id: "food-ration-bar",
    name: "Ration bar",
    kind: "food",
    massKg: 0.2,
    price: 6,
    about: "A pressed oat and nut bar in a sealed sleeve.",
    shape: "bar",
  },
  {
    id: "drink-coffee",
    name: "Black coffee",
    kind: "drink",
    massKg: 0.3,
    price: 5,
    about: "A lidded cup of coffee.",
    shape: "cup",
  },
  {
    id: "drink-tea",
    name: "Green tea",
    kind: "drink",
    massKg: 0.3,
    price: 5,
    about: "A lidded cup of tea.",
    shape: "cup",
  },
  {
    id: "drink-water",
    name: "Water",
    kind: "drink",
    massKg: 0.5,
    price: 3,
    about: "Half a litre of filtered water in a returnable bottle.",
    shape: "bottle",
  },
  {
    id: "drink-citrus-fizz",
    name: "Citrus fizz",
    kind: "drink",
    massKg: 0.4,
    price: 6,
    about: "A cold can of sparkling citrus.",
    shape: "can",
  },
  {
    id: "drink-ring-tonic",
    name: "Ring tonic",
    kind: "drink",
    massKg: 0.4,
    price: 18,
    about:
      "The house drink of the Zenith bar, alcohol free, in a sealed glass.",
    shape: "glass",
  },
];
const byId = new Map(PROVISIONS.map((p) => [p.id, p]));
export const provision = (id: string) => byId.get(id);

export const PROVISION_DEFINITIONS: readonly InventoryDefinition[] =
  PROVISIONS.map(({ id, name, kind, massKg }) => ({
    id,
    name,
    width: 1,
    height: 1,
    massKg,
    assetId: "supply-crate",
    role: kind === "food" ? "Food" : "Drink",
    maxStack: 4,
  }));
