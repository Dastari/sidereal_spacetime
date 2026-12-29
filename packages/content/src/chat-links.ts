import type { InventoryDefinition } from "./inventory";
import type { ItemRollView } from "./item-presentation";
import type { WeaponDefinition } from "./weapons";

/** Bound snapshot fan-out independently of the plain text limit. */
export const MAX_CHAT_LINKS = 8;

/** Offsets in the delivered plain JS string. Never includes a bag or instance key. */
type Link<Item> = { start: number; end: number } & (
  | { kind: "skill"; id: string }
  | ({
      kind: "item";
      quantity: number;
      grade?: number;
      roll?: ItemRollView;
    } & Item)
);

/** Only send explicit pins when different from the catalogue's implicit revisions. */
export type ChatReceiptLink = Link<{
  definitionId: string;
  pin?: [itemRevision: string, weaponRevision: string];
}>;

/** Resolved by the reader from public definitions before the UI sees it. */
export type ChatLink = Link<{
  definition: InventoryDefinition;
  weapon?: WeaponDefinition;
}>;
