import type { InventoryDefinition } from "./inventory";
import type { ShipComponentDefinition } from "./ship-components";
import { isJumpPart } from "./jump-parts";
import { playerShipComponents } from "./ship-components-source";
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
/** Single parts of other families: what a player needs to change the inside of a
 * small ship (#1001), and to mine (#1180). */
const FITTINGS: Readonly<Record<string, string>> = {
  "life-support.sm": "Ship life support",
  "computer-core.sm": "Ship computer",
  "sensor-dish.sm": "Ship sensor",
  "crew-bunk.sm": "Ship cabin",
  "hydroponics.sm": "Ship cabin",
  "console.navigation.sm": "Ship bridge",
  "airlock.exterior.md": "Ship door",
  "mining-laser.sm": "Ship mining laser",
  "mining-laser.md": "Ship mining laser",
  "tractor-projector.sm": "Ship tractor beam",
  "tractor-projector.md": "Ship tractor beam",
};
const roleOf = (c: ShipComponentDefinition): string | undefined =>
  FITTINGS[c.id] ?? (FAMILIES as Partial<Record<string, string>>)[c.family];
const isSold = (c: ShipComponentDefinition) =>
  c.status === "proposed" &&
  !!roleOf(c) &&
  // Side guns are built with a ship. No shop has them yet.
  !(c.family === "weapon" && c.mount.frame === "face") &&
  // Anything larger does not go into a cargo container. A jump drive waits at the Freight exchange
  // until it is built in; the largest one is too heavy for the parts ship.
  (c.sizeClass === "SM" ||
    c.sizeClass === "MD" ||
    (isJumpPart(c.id) && c.sizeClass === "LG"));

/** The largest crate takes 3,600 kg on 16 by 12 squares, so a part takes one
 * square for every 18.75 kg: a crate fills up in weight and in room together. */
const KG_PER_SQUARE = 18.75;
function crated(massKg: number) {
  // A jump drive takes the whole floor of the largest crate, and its weight keeps it out.
  const squares = Math.min(16 * 12, Math.ceil(massKg / KG_PER_SQUARE));
  if (squares === 16 * 12) return { width: 16, height: 12 };
  const height = squares <= 4 ? 2 : squares <= 24 ? 4 : squares <= 48 ? 6 : 8;
  return { width: Math.max(2, Math.ceil(squares / height)), height };
}

export const shipPartItemId = (componentId: string) => `part.${componentId}`;
const parts = playerShipComponents().filter(isSold);
const byItem = new Map(parts.map((c) => [shipPartItemId(c.id), c]));
export const shipPart = (definitionId: string) => byItem.get(definitionId);
export const isShipFitting = (componentId: string) => componentId in FITTINGS;

export const SHIP_PART_DEFINITIONS: readonly InventoryDefinition[] = parts.map(
  (c) => ({
    id: shipPartItemId(c.id),
    name: c.name,
    massKg: c.massKg,
    ...crated(c.massKg),
    assetId: "supply-crate",
    role: roleOf(c)!,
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
