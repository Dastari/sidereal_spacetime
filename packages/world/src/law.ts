/**
 * The Common Watch and contraband (#718): scans, the case that a find opens, and
 * the interview room. How a person answers is in law-answer.ts. Nobody is shot at
 * for goods; station-watch.ts answers attacks, and nothing here touches it.
 *
 * A scan that finds nothing writes one private row and tells nobody. Chances and
 * places are in contraband-places.ts, which the browser never gets.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { questFails } from "./rules/quests";
import { LAW, LAW_ROOMS } from "@sidereal/content/contraband";
import { lawDemand, seedShare } from "@sidereal/sim/contraband";
import { chainStep } from "@sidereal/sim/item-rolls";
import {
  stationToWing,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { isDead } from "./combat-damage";
import {
  PATROL_SCAN_M,
  SCAN_FINDS,
  SCAN_LINES,
  SCAN_REMEMBERS_MS,
  type ScanKind,
} from "./contraband-places";
import { forgetReach, lookForContacts } from "./contraband";
import { nothingIsLost } from "./drones";
import { carriedContraband, caseGoods, loadOf } from "./law-case";
import { placeInStationRoom } from "./station-plan-host";
import { leaveStationSeat } from "./station-seats";
import {
  stationPeople,
  stationPlaceOf,
  stationStructureOf,
} from "./station-visit";
import {
  report,
  reportOf,
  scanWitnesses,
  type Report,
} from "./station-witness";
import { watchFloors } from "./station-watch";
import { cutBoost } from "./substances";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Person = { id: string; owner: Context["sender"] };

const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
export const lawRoomsOf = (station: CompiledStation) =>
  Object.hasOwn(LAW_ROOMS, station.plan.id)
    ? LAW_ROOMS[station.plan.id]
    : undefined;

// ---------------------------------------------------------------------- scans

/** A number nobody can foretell: one more step of the private chain that item
 * rolls use, under an id of its own. */
const CHAIN = 1;
function privateShare(ctx: Context, about: string) {
  const old = ctx.db.itemRollChain.id.find(CHAIN),
    { seed, link } = chainStep(
      old?.link ?? ctx.newUuidV4().toString(),
      `scan:${about}`,
      ctx.timestamp.microsSinceUnixEpoch,
    );
  if (old) ctx.db.itemRollChain.id.update({ id: CHAIN, link });
  else ctx.db.itemRollChain.insert({ id: CHAIN, link });
  return seedShare(seed);
}
/** One scan of a person: one roll for the goods they have on them. The same or
 * fewer goods are not rolled for again until SCAN_REMEMBERS_MS later. */
export function scan(
  ctx: Context,
  person: Person,
  stationId: string,
  kind: ScanKind,
) {
  if (
    ctx.db.lawCase.characterId.find(person.id) ||
    nothingIsLost(ctx, person.id)
  )
    return;
  const place = stationPlaceOf(ctx, person.id);
  if (
    place?.stationId !== stationId ||
    reportOf(ctx, stationId, person.id, "scan")
  )
    return;
  const eyes = scanWitnesses(ctx, place, person.id, kind);
  if (!eyes.length) return;
  const goods = carriedContraband(ctx.db, person.id);
  if (!goods.length) return;
  const now = nowMs(ctx),
    id = `${person.id}|${kind}`,
    pass = ctx.db.scanPass.id.find(id),
    { count } = loadOf(goods);
  if (
    pass &&
    now - Number(pass.atMicros) / 1000 < SCAN_REMEMBERS_MS &&
    count <= pass.load
  )
    return;
  if (privateShare(ctx, id) < SCAN_FINDS[kind]) {
    if (pass) ctx.db.scanPass.id.delete(id);
    report(ctx, place, person.id, "scan", eyes, itemsOf(goods));
    return;
  }
  const row = {
    id,
    load: count,
    atMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (pass) ctx.db.scanPass.id.update(row);
  else ctx.db.scanPass.insert(row);
}
const itemsOf = (goods: ReturnType<typeof carriedContraband>) =>
  JSON.stringify(goods.map((g) => [g.id, g.quantity ?? 1]));
export function finishScan(ctx: Context, r: Report) {
  const person = ctx.db.character.id.find(r.characterId);
  if (
    !person ||
    ctx.db.lawCase.characterId.find(person.id) ||
    nothingIsLost(ctx, person.id)
  )
    return;
  const goods = caseGoods(ctx.db, person.id, {
    itemsJson: r.detail,
    goodsJson: "",
  });
  if (goods.length) openCase(ctx, person, r.stationId, goods);
}
function openCase(
  ctx: Context,
  person: Person,
  stationId: string,
  goods: ReturnType<typeof carriedContraband>,
) {
  const at = ctx.timestamp.microsSinceUnixEpoch,
    id = `${LAW.factionId}|${person.id}`,
    old = ctx.db.lawRecord.id.find(id),
    { value } = loadOf(goods),
    { finds, fine, waitMs } = lawDemand(
      old
        ? { finds: old.finds, lastFindMs: Number(old.lastFindMicros) / 1000 }
        : undefined,
      value,
      nowMs(ctx),
    );
  const record = {
    id,
    characterId: person.id,
    factionId: LAW.factionId,
    finds,
    lastFindMicros: at,
  };
  if (old) ctx.db.lawRecord.id.update(record);
  else ctx.db.lawRecord.insert(record);
  const counts = new Map<string, number>();
  for (const g of goods)
    counts.set(
      g.definitionId,
      (counts.get(g.definitionId) ?? 0) + (g.quantity ?? 1),
    );
  ctx.db.lawCase.insert({
    characterId: person.id,
    owner: person.owner,
    stationId,
    factionId: LAW.factionId,
    stage: "open",
    goodsJson: JSON.stringify([...counts]),
    itemsJson: itemsOf(goods),
    value,
    finds,
    fine,
    waitMs,
    waitLeftMs: waitMs,
    countedMicros: at,
    openedMicros: at,
  });
  questFails(ctx, person.id, "caught");
}

// ----------------------------------------------------------------------- step

/** What a look every step would cost too much for. As with the Watch's own look,
 * the time of the last one is not a row; if it is lost, the next step looks. */
const LOOK_MS = 300;
const looked = new Map<string, number>();
/** On which side of a scanner each person was. Lost, it starts anew from where
 * they stand, and nobody is scanned twice for it. */
const sides = new Map<string, number>();

/** Once per world step for a station with people on it, before they walk. */
export function stepStationLaw(ctx: Context, stationId: string) {
  const station = stationStructureOf(ctx, stationId);
  // Older test databases have no such table.
  if (!station || !ctx.db.lawCase) return;
  const house = station.plan.id === "nelcynda";
  if (!house) watchLines(ctx, stationId, station);
  const now = nowMs(ctx),
    last = looked.get(stationId) ?? 0;
  if (now < last + LOOK_MS && now >= last) return;
  looked.set(stationId, now);
  lookForContacts(ctx, stationId, station);
  for (const { body } of stationPeople(ctx, stationId))
    if (nothingIsLost(ctx, body.id)) cutBoost(ctx, body.id);
  if (house) return;
  patrolScans(ctx, stationId, station);
  stepCases(ctx, stationId, station);
}
function watchLines(ctx: Context, stationId: string, station: CompiledStation) {
  const lines = Object.hasOwn(SCAN_LINES, station.plan.id)
    ? SCAN_LINES[station.plan.id]!
    : [];
  for (const { room, y } of lines) {
    const at = station.rooms.get(room),
      wing = station.plan.wings.find(({ id }) => id === at?.wing);
    if (!at || !wing) continue;
    for (const p of stationPeople(ctx, stationId)) {
      const inside =
        p.deck === at.deck && station.roomAt(p.deck, p.x, p.y)?.id === room;
      if (!inside) {
        sides.delete(p.body.id);
        continue;
      }
      const side = stationToWing(wing, [p.x, p.y])[1] < y ? -1 : 1,
        before = sides.get(p.body.id);
      if (before === side) continue;
      sides.set(p.body.id, side);
      if (before && p.body.connected && !isDead(ctx, p.body.id))
        scan(ctx, p.body, stationId, "arch");
    }
  }
}
function patrolScans(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
) {
  const byDeck = new Map<number, { id: string; x: number; y: number }[]>();
  const dronesOn = (deck: number) => {
    let list = byDeck.get(deck);
    if (!list) {
      list = watchFloors(station, stationId, deck)
        .flatMap((id) => [...ctx.db.stationDrone.by_arena.filter(id)])
        .filter((d) => d.intent !== "dead");
      byDeck.set(deck, list);
    }
    return list;
  };
  for (const p of stationPeople(ctx, stationId)) {
    if (!p.body.connected || isDead(ctx, p.body.id)) continue;
    const near = dronesOn(p.deck).filter(
      (d) => Math.hypot(d.x - p.x, d.y - p.y) <= PATROL_SCAN_M,
    );
    if (!near.length || !carriedContraband(ctx.db, p.body.id).length) continue;
    // Only by a drone that sees them: not from behind, not through a wall. A
    // camera sees them too, but has no scanner.
    scan(ctx, p.body, stationId, "patrol");
  }
}

// ------------------------------------------------------------ interview room

/** The longest stretch one look counts, so that no pause of the server and no
 * time spent logged out is ever counted as waiting. */
const COUNT_MS = 1_000;
export const roomOf = (
  ctx: Context,
  characterId: string,
  stationId: string,
) => {
  const place = stationPlaceOf(ctx, characterId);
  return place?.stationId === stationId ? place.room : undefined;
};
/** Out of the interview room, or false when there is no free floor now. */
export function letOut(
  ctx: Context,
  characterId: string,
  stationId: string,
  rooms: { answer: readonly string[]; wait: string },
) {
  // The room has chairs, and nobody is taken away sitting.
  leaveStationSeat(ctx, characterId);
  return rooms.answer.some(
    (room) =>
      placeInStationRoom(ctx, characterId, stationId, room) &&
      roomOf(ctx, characterId, stationId) !== rooms.wait,
  );
}
function stepCases(ctx: Context, stationId: string, station: CompiledStation) {
  const rooms = lawRoomsOf(station);
  if (!rooms) return;
  for (const row of [...ctx.db.lawCase.by_station.filter(stationId)]) {
    if (row.stage === "open") continue;
    const inside = roomOf(ctx, row.characterId, stationId) === rooms.wait;
    if (row.stage === "served") {
      // The wait ends here. The door releases from inside, even for a visitor.
      ctx.db.lawCase.characterId.delete(row.characterId);
      continue;
    }
    // They walked out, left the station or died: the case is open again, and
    // the time that they did wait still counts.
    if (!inside) {
      ctx.db.lawCase.characterId.update({ ...row, stage: "open" });
      continue;
    }
    if (
      !ctx.db.character.id.find(row.characterId)?.connected ||
      isDead(ctx, row.characterId)
    )
      continue;
    const since =
      Number(ctx.timestamp.microsSinceUnixEpoch - row.countedMicros) / 1000;
    if (since < COUNT_MS) continue;
    const waitLeftMs = Math.max(
      0,
      Math.round(row.waitLeftMs - Math.min(since, 1.5 * COUNT_MS)),
    );
    ctx.db.lawCase.characterId.update({
      ...row,
      waitLeftMs,
      countedMicros: ctx.timestamp.microsSinceUnixEpoch,
      stage: waitLeftMs ? "waiting" : "served",
    });
  }
  // Staff doors release from inside. Unrelated visitors leave on foot.
}
/** They leave the station: a wait stops, and the case stays. */
export function leaveLaw(ctx: Context, characterId: string) {
  forgetReach(ctx, characterId);
  sides.delete(characterId);
  const row = ctx.db.lawCase?.characterId.find(characterId);
  if (row?.stage === "waiting")
    ctx.db.lawCase.characterId.update({ ...row, stage: "open" });
  else if (row?.stage === "served")
    ctx.db.lawCase.characterId.delete(characterId);
}

// ----------------------------------------------------------------------- view

export function ownLawCase(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    row = actor && ctx.db.lawCase.characterId.find(actor.id);
  if (!row) return [];
  const {
    owner: _,
    countedMicros: _c,
    openedMicros: _o,
    itemsJson: _i,
    ...own
  } = row;
  return [own];
}
