/**
 * Strip It (#471): what is left of a weapon, a piece of armour or a tool that somebody takes apart.
 * It gives one of the materials it is made of, and at most half as many units as went into it, so
 * taking a thing apart and making it again always loses. What nobody can make gives nothing.
 */
import { isInventoryItem } from "./inventory";
import { itemSources } from "./item-sources";
import { pieceBill } from "./research";

export interface StrippedPart {
  readonly id: string;
  readonly units: number;
}
type Thing = {
  readonly id: string;
  readonly category?: string;
  readonly equipSlot?: string;
};
/** The choices, the biggest first. Without the mastery only the first can be kept. */
export function strippedParts(d: Thing): readonly StrippedPart[] {
  if (!(["weapon", "tool"].includes(d.category ?? "") || wearable(d)))
    return [];
  const made = itemSources(d).find((s) => s.kind === "made"),
    bill = made?.output === 1 ? made.inputs : pieceBill(d.id);
  if (!bill) return [];
  const most = Math.floor(Object.values(bill).reduce((a, b) => a + b, 0) / 2);
  return Object.entries(bill)
    .filter(([id]) => isInventoryItem(id))
    .map(([id, units]) => ({ id, units: Math.min(units, most) }))
    .filter((part) => part.units > 0)
    .sort((a, b) => b.units - a.units);
}
const wearable = (d: Thing) => !d.category && !!d.equipSlot;
