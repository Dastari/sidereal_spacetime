import { table, t } from "spacetimedb/server";
export const authSession = table(
  {
    name: "auth_session",
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    connectionId: t.string().primaryKey(),
    owner: t.identity(),
    kind: t.string(),
    game: t.bool(),
    expiresMicros: t.u64(),
  },
);
/** Only the game page knows its in-memory renewal key. Never project either value. */
export const gameplayClient = table(
  { name: "gameplay_client" },
  {
    owner: t.identity().primaryKey(),
    connectionId: t.string(),
    pageKey: t.string(),
  },
);
export const retiredIdentity = table(
  {
    name: "retired_identity",
    indexes: [
      { accessor: "by_target", algorithm: "btree", columns: ["target"] },
    ],
  },
  {
    source: t.identity().primaryKey(),
    target: t.identity(),
    characterId: t.string(),
    linkedMicros: t.u64(),
  },
);
/**
 * Derived per-owner game view read gate (#758).
 *
 * `auth_session` changes on token refresh (`bind_game_session`) and multi-tab socket
 * connects/disconnects, while views only care whether the owner currently has any live
 * non-retired game session. Writing this row only when `allowed` flips avoids re-running
 * ~100 subscribed views on every session refresh or extra socket lifecycle event.
 */
export const gameReadAccess = table(
  { name: "game_read_access" },
  {
    owner: t.identity().primaryKey(),
    allowed: t.bool(),
  },
);
export const identityLink = table(
  {
    name: "identity_link",
    indexes: [
      { accessor: "by_source", algorithm: "btree", columns: ["source"] },
      { accessor: "by_target", algorithm: "btree", columns: ["target"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    operationKey: t.string().unique(),
    source: t.identity(),
    target: t.identity(),
    characterId: t.string(),
    characterName: t.string(),
    shipId: t.string(),
    expiresMicros: t.u64(),
    accepted: t.bool(),
    acceptOperationId: t.string(),
    receiptIdsJson: t.string(),
  },
);
