import type { InventoryDefinition } from "./inventory";
import type { ItemRollView } from "./item-presentation";
import type { WeaponDefinition } from "./weapons";

/** Bound snapshot fan-out independently of the plain text limit. */
export const MAX_CHAT_LINKS = 8;

/** Offsets in the delivered plain JS string. Never includes a bag or instance key. */
export type ChatLink = { start: number; end: number } & (
  | { kind: "skill"; id: string }
  | {
      kind: "item";
      definition: InventoryDefinition;
      quantity: number;
      grade?: number;
      weapon?: WeaponDefinition;
      roll?: ItemRollView;
    }
);
