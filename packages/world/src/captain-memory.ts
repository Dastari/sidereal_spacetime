import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { MASTERS } from "@sidereal/content/npcs";
import { CAPTAIN_RULES as rules } from "@sidereal/content/shop-economy";
import { SPACE_DISCOVERY_RADIUS_METERS as eyes } from "@sidereal/sim/spatial-cells";
import { shipIdentifies } from "./space-witness";
import { isShipClamped } from "./station-berths";
import { isDead } from "./combat-damage";
import type { ShipMotionRow } from "./ship-motion";
import type { Captain } from "./captains";
import { witnesses } from "./station-witness";
import { stationPlaceOf } from "./station-visit";
import { npcPlaces } from "@sidereal/sim/npc-places";

type Context = ReducerCtx<InferSchema<typeof world>>;
const key = (npc: string, who: string) => JSON.stringify([npc, who]);
export const memory = (
  ctx: Pick<ViewCtx<InferSchema<typeof world>>, "db">,
  npc: string,
  who: string,
) => ctx.db.captainMemory.id.find(key(npc, who));
export function remember(
  ctx: Context,
  npc: string,
  who: string,
  event: "attacker" | "escort" | "rival" | "offer" | "rescue",
) {
  const id = key(npc, who),
    table = ctx.db.captainMemory,
    old = table.id.find(id);
  if (old?.event === "attacker") return;
  const row = {
    id,
    event:
      event === "offer" || (old?.event === "rescue" && event === "escort")
        ? (old?.event ?? "")
        : event,
    volunteer: event !== "attacker" && (event === "offer" || !!old?.volunteer),
  };
  if (!old) table.insert(row);
  else if (old.event !== row.event || old.volunteer !== row.volunteer)
    table.id.update(row);
}

/** Called at impact only, after shipIdentifies. A missile keeps the launcher's identity.
 * A radio report to security is separate and can still be interrupted. */
export function captainSawHit(
  ctx: Context,
  target: string,
  source: string,
  operator?: string,
) {
  const id = ctx.db.freighter?.shipId.find(target)?.deliveryId;
  if (!id?.startsWith("captain.")) return;
  const who = operator ?? ctx.db.station.shipId.find(source)?.occupantId;
  if (!who) return;
  remember(ctx, id, who, "attacker");
  const row = ctx.db.merchantCaptain.id.find(id);
  if (row?.escort === who)
    ctx.db.merchantCaptain.id.update({
      ...row,
      escort: "",
      covered: false,
      alongside: 0n,
    });
}

/** Only a clerk who actually saw the competing sale can tell the captain
 * waiting for that same market. No attribution from a change of price. */
export function competingSale(
  ctx: Context,
  stationId: string,
  shopId: string,
  item: string,
  who: string,
) {
  const waiting = [
    ...(ctx.db.merchantCaptain?.by_port.filter(stationId) ?? []),
  ].filter(
    (r) => r.item === item && (r.stage === "flight" || r.stage === "waiting"),
  );
  if (!waiting.length) return;
  const place = stationPlaceOf(ctx, who);
  const clerk =
    place &&
    [...npcPlaces(place.station).values()].find((n) => n.shopId === shopId);
  if (
    !clerk ||
    !witnesses(ctx, who).some(
      (w) => w.kind === "keeper" && w.id === clerk.pieceId,
    )
  )
    return;
  for (const captain of waiting) remember(ctx, captain.id, who, "rival");
}

/** First volunteer to hold close cover. No credit for passengers, an
 * unattended ship, a hidden ship, or two brief flybys. */
export function cover(
  ctx: Context,
  row: Captain,
  ship: ShipMotionRow,
  ships: readonly ShipMotionRow[],
) {
  if (!row.fee || row.covered) return;
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  let escort = "";
  for (const other of ships) {
    if (
      Math.hypot(ship.x - other.x, ship.y - other.y) > eyes ||
      isShipClamped(db, other.shipId)
    )
      continue;
    const pilot = db.station.shipId.find(other.shipId)?.occupantId;
    if (!pilot || !memory(ctx, row.id, pilot)?.volunteer) continue;
    const actor = db.character.id.find(pilot);
    if (
      !actor?.connected ||
      actor.shipId !== other.shipId ||
      db.evaBody.characterId.find(pilot) ||
      isDead(ctx, pilot) ||
      !shipIdentifies(ctx, ship.shipId, other.shipId)
    )
      continue;
    escort = pilot;
    if (pilot === row.escort) break;
  }
  if (escort !== row.escort)
    db.merchantCaptain.id.update({
      ...row,
      escort,
      alongside: escort ? now : 0n,
    });
  else if (escort && now - row.alongside >= BigInt(rules.cover) * 1_000_000n)
    db.merchantCaptain.id.update({ ...row, covered: true });
}

export const masterOf = (id: string) => MASTERS.find((m) => m.id === id);
