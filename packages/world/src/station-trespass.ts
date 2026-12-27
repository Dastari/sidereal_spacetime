import { stationStaff } from "./station-staff";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { lockRules as rules } from "@sidereal/content/station-panels";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { stationToWing } from "@sidereal/sim/station-structure";
import {
  stationPeople,
  stationPlace,
  type StationPlace,
} from "./station-visit";
import { stationEvacuated } from "./station-state";
import { areaRight, lockKey, validPass } from "./station-lock-rights";
import { isDead } from "./combat-damage";
import { characterLevel } from "./item-gear";
import { placeInStationRoom } from "./station-plan-host";
import { leaveStationSeat } from "./station-seats";
import { shopKeyOf } from "./station-economy";
import { returnTaking } from "./station-lockers";
import { report, reportOf, witnesses, witnessWords } from "./station-witness";
type Ctx = ReducerCtx<InferSchema<typeof world>>;
type Warning = NonNullable<
  ReturnType<Ctx["db"]["areaWarning"]["characterId"]["find"]>
>;

function save(ctx: Ctx, row: Warning) {
  const t = ctx.db.areaWarning;
  if (t.characterId.find(row.characterId)) t.characterId.update(row);
  else t.insert(row);
}
/** The server placed them here. Until they leave the room, merely standing here is harmless. */
export function placedHere(
  ctx: Ctx,
  characterId: string,
  stationId: string,
  room?: string,
) {
  if (ctx.db.areaWarning && room)
    save(ctx, {
      characterId,
      stationId,
      room,
      stage: "placed",
      until: 0,
      forget: 0,
      message: "",
    });
}
function closed(ctx: Ctx, place: StationPlace) {
  return STATION_SHOPS.some(
    (shop) =>
      shop.planId === place.station.plan.id &&
      "room" in shop.place &&
      shop.place.room === place.room &&
      (!!shop.closed ||
        ctx.db.stationShopState.shopKey.find(
          shopKeyOf(place.stationId, shop.id),
        )?.open === false),
  );
}
/** Distance to the nearest threshold in this room, in wing coordinates. */
function exitOf(place: StationPlace) {
  const { station, room } = place,
    here = station.rooms.get(room!)!;
  const wing = station.plan.wings.find((w) => w.id === here.wing)!;
  const at = stationToWing(wing, [place.x, place.y]);
  let distance = Infinity,
    exit = "",
    best = Infinity;
  for (const d of station.plan.doors) {
    if (d.a !== room && d.b !== room) continue;
    const other = station.rooms.get(d.a === room ? d.b : d.a);
    if (!other || other.secret) continue;
    const i = d.axis === "x" ? 0 : 1;
    const gap = Math.hypot(
      Math.max(0, Math.abs(at[i] - d.at[i]) - d.width / 2),
      at[1 - i] - d.at[1 - i],
    );
    distance = Math.min(distance, gap);
    if (other.area === "restricted" || other.kind !== "room") continue;
    const score = gap + (other.area === "private" ? 1000 : 0);
    if (score < best) {
      best = score;
      exit = other.id;
    }
  }
  return { distance, exit };
}
export function checkAreas(ctx: Ctx, stationId: string) {
  const rows = ctx.db.areaWarning;
  if (!rows) return;
  const now = Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
  const evacuation = stationEvacuated(ctx, stationId);
  for (const { body } of stationPeople(ctx, stationId)) {
    const characterId = body.id,
      place = stationPlace(ctx, body);
    const room = place?.room && place.station.rooms.get(place.room);
    let old = rows.characterId.find(characterId);
    if (
      old &&
      (old.stationId !== stationId ||
        (old.stage === "placed" ? old.room !== place?.room : old.forget <= now))
    ) {
      rows.characterId.delete(characterId);
      old = null;
    }
    if (
      !place ||
      !room ||
      !body.connected ||
      evacuation ||
      isDead(ctx, characterId) ||
      stationStaff(ctx.db, body.owner) ||
      areaRight(ctx, stationId, room, characterId)
    ) {
      if (old && old.stage !== "placed") rows.characterId.delete(characterId);
      continue;
    }
    if (old?.stage === "escorted") continue;
    const session = ctx.db.lockSession.characterId.find(characterId);
    const foreign =
      !!ctx.db.lockWork.characterId.find(characterId) ||
      !!(
        session &&
        !["card", "code"].includes(
          validPass(ctx, characterId, session.target) ?? "",
        )
      );
    const same = old?.room === room.id;
    // Seeing a person beside a broken lock later is no evidence that they broke it.
    const lockReport = reportOf(ctx, stationId, characterId, "lock:" + room.id);
    const caught = foreign || (same && old?.stage === "caught" && !!lockReport);
    const area =
      room.area === "restricted"
        ? "red"
        : room.area === "private" || closed(ctx, place)
          ? "amber"
          : "";
    const clear = () => {
      if (!old || old.stage === "placed") return;
      if (old.stage === "first" || old.stage === "last") {
        if (old.message) rows.characterId.update({ ...old, message: "" });
      } else rows.characterId.delete(characterId);
    };
    if ((!area && !caught) || (old?.stage === "placed" && !caught)) {
      clear();
      continue;
    }
    const { distance, exit } = exitOf(place);
    const inside = distance > (room.lineM ?? 2) && old?.stage !== "placed";
    if (!inside && !caught) {
      clear();
      continue;
    }
    const eyes = witnesses(ctx, characterId);
    if (!eyes.length) {
      if (old?.stage === "attack" || old?.stage === "caught") clear();
      continue;
    }
    const local = eyes.find((e) => e.kind !== "camera");
    const call = report(
      ctx,
      place,
      characterId,
      (caught ? "lock:" : "area:") + room.id,
      eyes,
    );
    // The desk cannot issue a warning over a call it has yet to make.
    if (!local && !call?.sent) continue;
    const who = call?.sent ? "Reported" : witnessWords(local!);
    const alongside = eyes.some(
      (e) =>
        (e.kind === "patrol" || e.kind === "guard") &&
        place.station.roomAt(place.deck, e.x, e.y)?.id === room.id &&
        Math.hypot(e.x - place.x, e.y - place.y) <= rules.escortM,
    );
    if (
      same &&
      old?.message &&
      call?.sent &&
      !old.message.startsWith("Reported")
    ) {
      old = {
        ...old,
        message: ["Reported", ...old.message.split(" · ").slice(1)].join(" · "),
      };
      rows.characterId.update(old);
    }
    const set = (stage: string, message: string, seconds = 0) => {
      message = who + (message ? " · " + message : "");
      if (same && old?.stage === stage && old.message) return;
      const until = now + seconds * 1000;
      save(ctx, {
        stationId,
        characterId,
        room: room.id,
        stage,
        message,
        until,
        forget: until + rules.memorySeconds * 1000,
      });
    };
    if (
      inside &&
      area === "red" &&
      characterLevel(ctx, characterId) > rules.newLevel
    ) {
      set("attack", "");
      continue;
    }
    if (caught) {
      if (!same || old?.stage !== "caught") {
        set("caught", "Leave the lock", rules.guardSeconds);
        continue;
      }
      if (now < old!.until) continue;
    } else if (area === "amber") {
      const seconds = Math.max(
        rules.warningSeconds,
        Math.ceil(
          (Number.isFinite(distance) ? distance : 0) / rules.walkSpeed,
        ) + rules.warningSeconds,
      );
      if (!same || !old || !["first", "last"].includes(old.stage)) {
        const standing = ctx.db.stationStanding.id.find(
          lockKey(stationId, "standing", characterId),
        );
        if (
          room.area === "private" &&
          (standing?.value ?? 0) < -rules.warningDebt
        )
          set("last", "Last warning · Leave now", seconds);
        else set("first", "Private area · Please leave", seconds);
        continue;
      }
      if (!old.message) {
        set(
          old.stage,
          old.stage === "first"
            ? "Private area · Please leave"
            : "Last warning · Leave now",
          seconds,
        );
        continue;
      }
      if (old.until > now) continue;
      if (old.stage === "first") {
        set("last", "Last warning · Leave now", seconds);
        continue;
      }
    }
    if (!alongside || (caught && !call?.sent)) {
      if (area === "red" && !caught) set("leave", "Restricted · Leave now");
      continue;
    }
    leaveStationSeat(ctx, characterId);
    const fallback = place.station.plan.rooms.find(
      (r) =>
        !r.secret &&
        r.access === "public" &&
        !r.area &&
        r.deck === room.deck &&
        r.id !== room.id &&
        r.kind === "room",
    );
    if (
      !(exit && placeInStationRoom(ctx, characterId, stationId, exit)) &&
      !(
        fallback && placeInStationRoom(ctx, characterId, stationId, fallback.id)
      )
    )
      continue;
    ctx.db.lockSession.characterId.delete(characterId);
    ctx.db.lockWork.characterId.delete(characterId);
    let message = "Escorted out";
    if (caught) {
      returnTaking(ctx, characterId, stationId);
      const id = lockKey(stationId, "standing", characterId),
        table = ctx.db.stationStanding,
        prior = table.id.find(id);
      const value = Math.max(-100, (prior?.value ?? 0) - rules.standingLoss);
      const row = {
        id,
        value,
        sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
      };
      if (prior) table.id.update(row);
      else table.insert(row);
      message = "Escorted out · Standing " + value;
    }
    save(ctx, {
      stationId,
      characterId,
      room: room.id,
      stage: "escorted",
      message,
      until: now,
      forget: now + rules.guardSeconds * 1000,
    });
  }
}
