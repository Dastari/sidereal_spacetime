import type { InventoryDefinition } from "./inventory";
import type { ShipComponentDefinition } from "./ship-components";
import { buildShipComponentCatalog } from "./ship-components-source";
import { drawnSizeM } from "./ship-part-sizes";

/**
 * Ship components as goods (#490): one crated part, too heavy to carry, that
 * travels in cargo containers. Size, mass and price come from the component
 * catalogue. Owning one does not fit it to a ship. Values are proposals.
 */
const FAMILIES = {
  propulsion: "Ship engine",
  power: "Ship power",
  thermal: "Ship cooling",
  weapon: "Ship gun",
  ammunition: "Ship magazine",
  defense: "Ship defence",
} as const;
type PartFamily = keyof typeof FAMILIES;
const isSold = (
  c: ShipComponentDefinition,
): c is ShipComponentDefinition & { family: PartFamily } =>
  c.status === "proposed" &&
  c.family in FAMILIES &&
  // Anything larger does not go into a cargo container.
  (c.sizeClass === "SM" || c.sizeClass === "MD");

/** The largest crate takes 3,600 kg on 16 by 12 squares, so a part takes one
 * square for every 18.75 kg: a crate fills up in weight and in room together. */
const KG_PER_SQUARE = 18.75;
function crated(massKg: number) {
  const squares = Math.ceil(massKg / KG_PER_SQUARE);
  const height = squares <= 4 ? 2 : squares <= 24 ? 4 : squares <= 48 ? 6 : 8;
  return { width: Math.max(2, Math.ceil(squares / height)), height };
}

export const shipPartItemId = (componentId: string) => `part.${componentId}`;
const parts = buildShipComponentCatalog().components.filter(isSold);
const byItem = new Map(parts.map((c) => [shipPartItemId(c.id), c]));
export const shipPart = (definitionId: string) => byItem.get(definitionId);

export const SHIP_PART_DEFINITIONS: readonly InventoryDefinition[] = parts.map(
  (c) => ({
    id: shipPartItemId(c.id),
    name: c.name,
    massKg: c.massKg,
    ...crated(c.massKg),
    assetId: "supply-crate",
    role: FAMILIES[c.family],
  }),
);

/** The size of a part in words (#917): the tiles it covers and its own size. Its
 * mount says something else: a drive hangs on one tile of the hull and is three
 * long. */
export function shipPartSize(definitionId: string) {
  const part = shipPart(definitionId),
    size = part && drawnSizeM(part.id);
  if (!size) return undefined;
  const [along, up, across] = size,
    cover = (n: number) => Math.ceil(n - 0.05),
    [x, y] = [cover(along), cover(across)];
  return {
    tiles: `${x} × ${y} ${x * y === 1 ? "tile" : "tiles"}`,
    metres: `${along.toFixed(1)} × ${across.toFixed(1)} m`,
    high: `${up.toFixed(1)} m`,
  };
}
