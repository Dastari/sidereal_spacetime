import { t, table } from "spacetimedb/server";

// The same public figures as the item card. No source, seed, bag position or maker ID.
const card = t.object("OfferedItem", {
  itemId: t.string(),
  definitionId: t.string(),
  quantity: t.u32(),
  grade: t.u8(),
  itemRevision: t.u64(),
  weaponRevision: t.u64(),
  quality: t.string(),
  itemLevel: t.u32(),
  statsJson: t.string(),
  makerName: t.string(),
  mark: t.u8(),
  skin: t.string(),
  silenced: t.bool(),
  effectsJson: t.string(),
});
const side = t.object("TradeSide", {
  name: t.string(),
  credits: t.u64(),
  items: t.array(card),
  accepted: t.bool(),
});
const terms = {
  id: t.string().primaryKey(),
  revision: t.u64(),
  expires: t.u64(),
  unlock: t.u64(),
  change: t.string(),
};
export const playerTrade = table(
  { name: "player_trade" },
  {
    ...terms,
    requester: t.string().unique(),
    recipient: t.string().unique(),
    shipId: t.string(),
    deckId: t.string(),
    left: side,
    right: side,
    stamps: t.array(t.string()),
  },
);
// A decline blocks only the same ordered pair, even after dismissing the notice.
export const tradeDecline = table(
  {
    name: "trade_decline",
    indexes: [
      { accessor: "by_expiry", algorithm: "btree", columns: ["expires"] },
    ],
  },
  { pair: t.string().primaryKey(), expires: t.u64() },
);
export const tradeNotice = table(
  { name: "trade_notice" },
  { characterId: t.string().primaryKey(), id: t.string(), message: t.string() },
);
// Permanent, like currency_change. The same id ties the two wallet entries to this swap.
export const tradeRecord = table(
  { name: "trade_record" },
  {
    id: t.string().primaryKey(),
    createdMicros: t.u64(),
    requester: t.string(),
    recipient: t.string(),
    revision: t.u64(),
    left: side,
    right: side,
    receivedIds: t.array(t.string()),
  },
);
export const tradeStatus = t.row("TradeStatus", {
  ...terms,
  incoming: t.bool(),
  mine: side,
  theirs: side,
  message: t.string(),
});
