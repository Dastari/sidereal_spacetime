import type { InventoryDefinition } from "./inventory";

/**
 * Covers for the outside parts of a ship: items that are fitted to a ship and change its look, never a figure
 * (wiki `Ships/Ship Covers`). One item covers every part of its kind on the ship. A fitted one is stored
 * with the ship (`ship_cover`) and not among the items; taken off, it is the same item again.
 */
export type ShipCoverKind = "engines" | "radiators" | "thrusters" | "dishes";
interface ShipCover {
  kind: ShipCoverKind;
  id: string;
  name: string;
  about: string;
  massKg: number;
  price: number;
  /** The components it has a shape for. */
  parts: readonly string[];
}
const sizes = (part: string, ...sizes: string[]) =>
  sizes.map((size) => `${part}.${size}`);
export const SHIP_COVERS: readonly ShipCover[] = [
  {
    kind: "engines",
    id: "ship-cover-engines",
    name: "Engine hoods",
    about: "Hoods past the nozzles, so that the glow shows from behind only.",
    massKg: 12,
    price: 900,
    parts: [
      ...sizes("thrust-block", "sm", "md", "lg", "xl"),
      ...sizes("ion-drive", "sm", "md", "lg", "xl"),
      ...sizes("ion-drive.salvaged", "sm", "md", "lg", "xl"),
      ...sizes("resonance-drive.aurelian", "sm", "md", "lg"),
    ],
  },
  {
    kind: "radiators",
    id: "ship-cover-radiators",
    name: "Radiator doors",
    about: "Slatted doors over the fans of the radiators.",
    massKg: 9,
    price: 600,
    parts: sizes("radiator", "sm", "md", "lg"),
  },
  {
    kind: "thrusters",
    id: "ship-cover-thrusters",
    name: "Thruster shutters",
    about: "Slatted shutters in front of the small steering jets.",
    massKg: 7,
    price: 500,
    parts: sizes("rcs", "sm", "md"),
  },
  {
    kind: "dishes",
    id: "ship-cover-dishes",
    name: "Dish hood",
    about: "A closed hood with narrow slits over the sensor dish.",
    massKg: 6,
    price: 400,
    parts: sizes("sensor-dish", "sm", "md", "lg"),
  },
];
const BY_ID = new Map(SHIP_COVERS.map((c) => [c.id, c]));
const BY_PART = new Map(
  SHIP_COVERS.flatMap((c) => c.parts.map((part) => [part, c.kind] as const)),
);
export const shipCoverItem = (id: string) => BY_ID.get(id);
export const shipCover = (kind: string) =>
  SHIP_COVERS.find((c) => c.kind === kind);
/** What kind of cover goes over this component, if any does. */
export const coverKindOf = (componentId: string) => BY_PART.get(componentId);
/** The kinds that a ship with these components has a place for, in the order of the list. */
export function coverKindsFor(components: Iterable<string>): ShipCoverKind[] {
  const kinds = new Set([...components].map(coverKindOf));
  return SHIP_COVERS.map((c) => c.kind).filter((kind) => kinds.has(kind));
}
/** `engines,dishes` as the server sends it. Unknown kinds are left out. */
export const readShipCovers = (text: string | undefined): ShipCoverKind[] =>
  (text ?? "").split(",").flatMap((kind) => shipCover(kind)?.kind ?? []);

export const SHIP_COVER_DEFINITIONS: readonly InventoryDefinition[] =
  SHIP_COVERS.map(({ id, name, massKg }) => ({
    id,
    name,
    width: 3,
    height: 2,
    massKg,
    assetId: "supply-crate",
    category: "utility",
    role: "Ship cover",
    maxStack: 1,
  }));
