import type { InventoryDefinition } from "@sidereal/content/inventory";

/** One piece that a player sold here and that has no shelf (#1438). There is only this one, with the
 * bonuses it has. */
export interface UsedPiece {
  readonly itemId: string;
  readonly definition: InventoryDefinition;
  readonly credits: number;
}
/** Why it cannot be bought now, as the words on the button. */
export const usedBlock = (
  piece: UsedPiece,
  view: {
    readonly connected?: boolean;
    readonly closed?: string;
    readonly balance?: number;
    /** Why nothing can be bought from where the customer stands. */
    readonly atShelf?: string;
  },
) =>
  !view.connected
    ? "Offline"
    : (view.closed ??
      view.atShelf ??
      ((view.balance ?? 0) < piece.credits ? "Not enough credits" : undefined));
