import { Range } from "spacetimedb/server";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { jobOpen } from "@sidereal/sim/station-jobs";
import { lastingSecret } from "./lasting-secret";
import { lockRules } from "@sidereal/content/station-panels";
import { isShipCrew } from "./ship-crew-access";
import { welcomeAt } from "./own-station";
import type { StationRoom } from "@sidereal/content/station-plan";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export const lockKey = (station: string, kind: string, id: string) =>
  JSON.stringify([station, kind, id]);
export const ticket = (who: string, target: string) =>
  JSON.stringify([who, target]);
export const validPass = (ctx: Context, who: string, target: string) => {
  const pass = ctx.db.accessPass?.id.find(ticket(who, target));
  return pass && pass.until > ctx.timestamp.microsSinceUnixEpoch
    ? pass.source
    : undefined;
};
export function issuePass(
  ctx: Context,
  who: string,
  target: string,
  source: string,
  until = ctx.timestamp.microsSinceUnixEpoch +
    BigInt(lockRules.release) * 1000000n,
) {
  const id = ticket(who, target),
    row = { id, source, until };
  if (ctx.db.accessPass.id.find(id)) ctx.db.accessPass.id.update(row);
  else ctx.db.accessPass.insert(row);
}
export function areaRight(
  ctx: Context,
  station: string,
  room: StationRoom,
  who: string,
) {
  if (!room.area || room.area === "public") return false;
  if (validPass(ctx, who, lockKey(station, "room", room.id))) return true;
  if (room.jobId)
    for (const job of ctx.db.characterJob.by_character.filter(who))
      if (
        job.stationId === station &&
        job.jobId === room.jobId &&
        jobOpen(job.state)
      )
        return true;
  return (
    !!room.questId &&
    !!ctx.db.characterQuest.id.find(room.questId + "|" + who)?.open
  );
}
type CodeDevice = {
  target: string;
  kind: string;
  room: string;
  codeGroup?: string;
};
const terminalKey = (station: string, lock: CodeDevice) =>
  lockKey(
    station,
    "terminal-code",
    JSON.stringify(
      lock.codeGroup ? ["group", lock.codeGroup] : ["room", lock.room],
    ),
  );
/** A learned terminal code is knowledge, never a standing access pass.
 * Only the character who earned it can see the hint. */
export function savedCode(
  ctx: Context,
  who: string,
  station: string,
  lock: CodeDevice,
) {
  const learned =
    lock.kind === "computer" && validPass(ctx, who, terminalKey(station, lock));
  return (
    learned ||
    (!lock.codeGroup
      ? validPass(ctx, who, lockKey(station, "code", lock.room))
      : undefined)
  );
}
export function rememberTerminal(
  ctx: Context,
  who: string,
  station: string,
  lock: CodeDevice,
) {
  const key = terminalKey(station, lock);
  if (validPass(ctx, who, key)) return false;
  const bytes = lastingSecret(ctx.db, "terminal-code", key);
  if (!bytes) return false;
  issuePass(
    ctx,
    who,
    key,
    Array.from(bytes.slice(0, 6), (b) => String(b % 10)).join(""),
    (1n << 64n) - 1n,
  );
  return true;
}
export function learnCode(
  ctx: Context,
  who: string,
  station: string,
  room: string,
) {
  const day = ctx.timestamp.microsSinceUnixEpoch / 86400000000n;
  const key = lockKey(station, "code", room);
  const bytes = lastingSecret(
    ctx.db,
    "daily-room-code",
    JSON.stringify([key, who, String(day)]),
  );
  if (bytes)
    issuePass(
      ctx,
      who,
      key,
      Array.from(bytes.slice(0, 6), (b) => String(b % 10)).join(""),
      (day + 1n) * 86400000000n,
    );
}
export function propertyAllows(
  ctx: Read,
  shipId: string,
  kind: string,
  id: string,
  actor: { id: string; shipId: string; owner: Read["sender"] },
  now?: bigint,
) {
  const lock = ctx.db.propertyLock?.id.find(lockKey(shipId, kind, id));
  if (
    !lock ||
    lock.mode === "Open" ||
    ctx.db.ship.id.find(shipId)?.owner.isEqual(actor.owner)
  )
    return true;
  if (lock.mode === "Guests") return welcomeAt(ctx.db, shipId, actor);
  return lock.mode === "Crew" && isShipCrew(ctx, actor, shipId, now);
}

export function expirePasses(ctx: Context) {
  const rows = ctx.db.accessPass;
  if (!rows?.count()) return;
  const due = new Range(null, {
    tag: "included",
    value: ctx.timestamp.microsSinceUnixEpoch,
  });
  for (const row of rows.by_expiry.filter(due)) rows.id.delete(row.id);
}
