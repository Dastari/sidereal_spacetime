import { table, t } from "spacetimedb/server";

/**
 * Authoritative active character selection per account (GitHub Issue #294).
 * Private table — never subscribed directly; clients read `own_active_character`.
 */
export const activeCharacterSession = table(
  { name: "active_character_session" },
  {
    owner: t.identity().primaryKey(),
    characterId: t.string(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

/**
 * Idempotency receipts for `select_character` operations (keyed by `${owner}:${operationId}`).
 * Bounded per owner via rolling pruning so accounts can never be locked out.
 */
export const characterSelectionReceipt = table(
  {
    name: "character_selection_receipt",
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    key: t.string().primaryKey(),
    owner: t.identity(),
    requestJson: t.string(),
    characterId: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
  },
);

/** Public filtered projection for `own_active_character`. */
export const activeCharacterProjection = t.row("ActiveCharacterStatus", {
  characterId: t.string().primaryKey(),
  revision: t.u64(),
  updatedMicros: t.u64(),
});
