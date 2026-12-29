import { table, t } from "spacetimedb/server";
const byShip = [
  {
    accessor: "by_ship",
    algorithm: "btree" as const,
    columns: ["shipId"] as ["shipId"],
  },
];
const place = {
  shipId: t.string(),
  deckId: t.string(),
  roomId: t.string(),
  x: t.f64(),
  y: t.f64(),
  strength: t.f64(),
};
const direction = { dx: t.f64(), dy: t.f64(), characterId: t.string() };
/** One hot spot per room. At zero strength only a cooling scorch remains. */
export const roomFire = table(
  { name: "room_fire", indexes: byShip },
  {
    id: t.string().primaryKey(),
    ...place,
    age: t.f64(),
    absent: t.f64(),
    spread: t.bool(),
    updatedMicros: t.u64(),
  },
);
export const fireSpray = table(
  { name: "fire_spray", indexes: byShip },
  {
    id: t.string().primaryKey(),
    ...place,
    ...direction,
    untilMicros: t.u64(),
  },
);
export const fireSceneProjection = t.row("FireScene", {
  id: t.string().primaryKey(),
  amount: t.f64(),
  variant: t.string(),
  kind: t.string(),
  stationId: t.string(),
  ...place,
  ...direction,
});
