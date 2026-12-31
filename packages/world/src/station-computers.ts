import { stationStaff } from "./station-staff";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { cameraEyes } from "@sidereal/sim/station-cameras";
import { investigate } from "./station-witness";
import type world from "./index";
import { stationPieceRows } from "@sidereal/content/station-things";
import { lockRules } from "@sidereal/content/station-panels";
import { READ_REACH_M } from "@sidereal/sim/station-readables";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { wingToStation } from "@sidereal/sim/station-structure";
import {
  stationStructureOf,
  stationPlace,
  type StationPlace,
} from "./station-visit";
import { stationPower } from "./station-power";
import { isPieceScreenBroken, SCREEN_BROKEN_NOTICE } from "./broken-screens";
import {
  areaRight,
  learnCode,
  ticket,
  lockKey,
  validPass,
} from "./station-lock-rights";
import { nearbyLock, type Lock } from "./station-locks";
import { stationLive, secureDoor } from "./station-ways";
import { carriedItems } from "./law-case";
import { isTestCopy } from "./armoury";
import { lastingSecret } from "./lasting-secret";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = NonNullable<ReturnType<Read["db"]["character"]["id"]["find"]>>;

export function computerAt(
  ctx: Read,
  place: StationPlace,
  selected: string,
): Lock | undefined {
  const { station, stationId } = place,
    room = place.room && station.rooms.get(place.room);
  if (!room || room.secret) return;
  const wing = station.plan.wings.find((w) => w.id === room.wing)!;
  let best: Lock | undefined,
    distance = READ_REACH_M;
  for (const { id, row } of stationPieceRows(station.furnish, room.id)) {
    if (id !== selected) continue;
    if (!/^(top\.(monitor|terminal)|screen\.wall\.)/.test(row[0])) continue;
    const [x, y] = wingToStation(wing, [row[1], row[2]]),
      gap = Math.hypot(x - place.x, y - place.y);
    if (gap > distance) continue;
    distance = gap;
    best = {
      methods: room.entries?.[id]?.method,
      kind: "computer",
      codeGroup:
        room.computers?.[id]?.codeGroup ??
        room.terminalCodeGroup ??
        station.plan.terminalCodeGroup,
      localId: id,
      target: lockKey(stationId, "computer", id),
      room: room.id,
      label: "Terminal",
      grade: room.computers?.[id]?.grade ?? 2,
      property: false,
      powered: stationPower(ctx, stationId).room(room.id).level === "mains",
      broken: isPieceScreenBroken(ctx.db, place, room.id, id),
      mode: "Locked",
    };
  }
  return best;
}

function controls(place: StationPlace, lock: Lock) {
  const room = place.station.rooms.get(lock.room)!;
  const policy = room.computers?.[lock.localId]?.controls ?? "All";
  const doors = [...stationWaysOf(place.station).doorways.values()].filter(
    (w) => {
      if (w.pad || w.pair || ![w.door.a, w.door.b].includes(room.id))
        return false;
      const target = place.station.rooms.get(w.inner);
      return (
        (!target?.entries?.[w.id] || target.entries[w.id].method === "All") &&
        !target?.secret &&
        !!target?.area &&
        target.area !== "public" &&
        !place.station.rooms.get(w.door.a)?.secret &&
        !place.station.rooms.get(w.door.b)?.secret
      );
    },
  );
  const actions = ["Messages"];
  if (doors.length && ["All", "Doors"].includes(policy))
    actions.push("Open doors", "Lock doors");
  if (policy === "All" || policy === "Systems")
    actions.push("Cameras off", "Lights off");
  if (
    policy === "All" &&
    Object.values(room.lockers ?? {}).some((c) => c.grade === 5)
  )
    actions.push("Write card");
  actions.push("Sign out");
  return { actions, doors };
}
export function consolePanel(ctx: Read, actor: Actor, lock: Lock) {
  if (!lock.powered || lock.broken || lock.kind !== "computer") return;
  const session = ctx.db.lockSession?.characterId.find(actor.id);
  if (!session || session.target !== lock.target) return;
  const place = stationPlace(ctx, actor)!;
  return {
    target: lock.target,
    grade: lock.grade,
    label: lock.label,
    status: session.message || "Local controls",
    actions: controls(place, lock).actions,
  };
}
export function computerAction(
  ctx: Context,
  actor: Actor,
  lock: Lock,
  action: string,
) {
  if (lock.broken) throw new SenderError(SCREEN_BROKEN_NOTICE);
  const place = stationPlace(ctx, actor)!;
  const { stationId, station } = place;
  const characterId = actor.id,
    rows = ctx.db.lockSession,
    old = rows.characterId.find(characterId);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const until = now + BigInt(lockRules.controlSeconds) * 1000000n;
  const { actions, doors } = controls(place, lock);
  if (action === "Sign in") {
    if (
      !stationStaff(ctx.db, actor.owner) &&
      !areaRight(ctx, stationId, station.rooms.get(lock.room)!, actor.id) &&
      !validPass(ctx, actor.id, lock.target)
    )
      throw new SenderError("Unlock the terminal first");
    const row = {
      characterId,
      stationId,
      target: lock.target,
      until,
      message: "",
    };
    // Passes admit one session. A learned code can be entered again.
    const source = validPass(ctx, actor.id, lock.target);
    if (source === "bypass" || source === "code")
      ctx.db.accessPass.id.delete(ticket(actor.id, lock.target));
    if (old) rows.characterId.update(row);
    else rows.insert(row);
    return;
  }
  if (
    !old ||
    old.target !== lock.target ||
    old.until <= now ||
    !actions.includes(action)
  )
    throw new SenderError("Sign in here first");
  if (action === "Sign out") {
    rows.characterId.delete(characterId);
    return;
  }
  let message = "";
  if (action === "Write card") {
    const slot = Object.entries(
      station.rooms.get(lock.room)!.lockers ?? {},
    ).find(([, c]) => c.grade === 5)![0];
    const blank = carriedItems(ctx.db, actor.id, () => true).find(
      (i) =>
        i.definitionId === "key-card" &&
        i.equipmentSlot === "hand" &&
        !isTestCopy(ctx, i.id),
    );
    const prior = blank && ctx.db.accessCard.itemId.find(blank.id);
    if (!blank || (prior && prior.until > now))
      throw new SenderError("Hold a blank card");
    const card = {
      itemId: blank.id,
      target: "secure:" + lockKey(stationId, "storage", slot),
      until: now + BigInt(lockRules.copySeconds) * 1000000n,
    };
    if (prior) ctx.db.accessCard.itemId.update(card);
    else ctx.db.accessCard.insert(card);
    message = "Card written";
  } else if (action === "Messages") {
    const note = lastingSecret(ctx.db, "computer-notes", lock.target);
    const record =
      doors.length && note && note[0] % 2 === 0
        ? doors[note[1] % doors.length]
        : undefined;
    if (record) learnCode(ctx, actor.id, stationId, record.inner);
    message = record ? "Door code saved" : "Shift note · Keep exits clear";
  } else if (action === "Open doors" || action === "Lock doors") {
    for (const way of doors) {
      const seal = lockKey(stationId, "seal", way.id);
      if (
        action === "Lock doors" &&
        (!stationLive(ctx, stationId).door(way.id)?.locked ||
          ctx.db.lockCircuit.id.find(seal))
      ) {
        secureDoor(ctx, stationId, way, true);
        switchFor(ctx, stationId, seal, "seal", way.id, until);
      }
      const key = lockKey(stationId, "release", way.id);
      if (action === "Open doors")
        switchFor(ctx, stationId, key, "release", way.id, until);
      else ctx.db.lockCircuit.id.delete(key);
    }
    message = action === "Open doors" ? "Release active" : "Doors locked";
  } else {
    const kind = action === "Lights off" ? "lights" : "cameras";
    switchFor(
      ctx,
      stationId,
      lockKey(stationId, kind, lock.room),
      kind,
      lock.room,
      until,
    );
    if (kind === "cameras") {
      const station = stationStructureOf(ctx, stationId);
      const eye =
        station &&
        [...cameraEyes(station).values()].find((e) => e.room === lock.room);
      if (station && eye) investigate(ctx, stationId, station, eye, "camera");
    }
    message = action;
  }
  rows.characterId.update({ ...old, message });
}
function switchFor(
  ctx: Context,
  stationId: string,
  id: string,
  kind: string,
  localId: string,
  until: bigint,
) {
  const row = {
    id,
    stationId,
    kind,
    localId,
    until,
    sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (ctx.db.lockCircuit.id.find(id)) ctx.db.lockCircuit.id.update(row);
  else ctx.db.lockCircuit.insert(row);
}
export function closeConsoles(ctx: Context, stationId: string) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [
    ...(ctx.db.lockCircuit?.by_station.filter(stationId) ?? []),
  ])
    if (row.until <= now) {
      if (row.kind === "seal") {
        const station = stationStructureOf(ctx, stationId);
        const way = station && stationWaysOf(station).doorways.get(row.localId);
        if (way && !way.pair && !way.pad)
          secureDoor(ctx, stationId, way, false);
      }
      ctx.db.lockCircuit.id.delete(row.id);
    }
  for (const row of [
    ...(ctx.db.lockSession?.by_station.filter(stationId) ?? []),
  ]) {
    const actor = ctx.db.character.id.find(row.characterId);
    const lock = actor?.connected && nearbyLock(ctx, actor);
    if (
      !lock ||
      lock.target !== row.target ||
      !lock.powered ||
      lock.broken ||
      row.until <= now
    )
      ctx.db.lockSession.characterId.delete(row.characterId);
  }
}
