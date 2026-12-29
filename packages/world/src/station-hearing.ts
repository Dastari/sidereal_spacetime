import { openGaps } from "./surface-damage-tables";
/**
 * Shots that are heard on a station (#951). A shot leaves a mark: here was a
 * bang, and it carries this far. Who hears it goes or turns there. Nothing says
 * who fired: that takes eyes, as always (station-sight.ts). The marks are rows of
 * `station_notice` in a group of their own, one for each room, without a person.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { lockRules } from "@sidereal/content/station-panels";
import { WEAPON_ROOMS } from "@sidereal/content/station-watch";
import {
  createSoundPaths,
  heardM,
  stationSoundPlan,
  type SoundPaths,
} from "@sidereal/sim/sound-path";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { stationPassages } from "./station-passages";
import { stationPlaceOf, stationStructureOf } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
export interface Heard {
  deck: number;
  /** Station frame, metres. */
  x: number;
  y: number;
  /** The last shot there. */
  atMs: number;
  /** How far it carries. */
  metres: number;
}
const GROUP = "/heard";
/** Somebody who heard it goes on looking for this long after the last shot. */
const heardMs = () => lockRules.heardSeconds * 1000;
/** A burst is one bang: its mark is written once in this time. */
const BURST_MS = 1_000;
const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;

/** Something went off on a station. Rooms made for shooting raise no alarm. */
export function bangAt(
  ctx: Context,
  stationId: string,
  at: { deck: number; x: number; y: number },
  metres: number,
) {
  const rows = ctx.db.stationNotice,
    station = rows && stationStructureOf(ctx, stationId);
  if (!station || !(metres > 0)) return;
  const room = station.roomAt(at.deck, at.x, at.y)?.id,
    { id: planId } = station.plan;
  if (
    room &&
    Object.hasOwn(WEAPON_ROOMS, planId) &&
    WEAPON_ROOMS[planId]!.includes(room)
  )
    return;
  const id = `${stationId}${GROUP}|${room ?? at.deck}`,
    now = nowMs(ctx),
    old = rows.id.find(id);
  if (old && now - old.atMs < BURST_MS && metres <= old.rate) return;
  const row = {
    id,
    groupId: stationId + GROUP,
    stationId,
    characterId: "",
    owner: ctx.databaseIdentity,
    level: 1,
    // In this group: metres it carries.
    rate: metres,
    atMs: now,
    seen: false,
    alerted: true,
    x: Math.round(at.x * 1000) / 1000,
    y: Math.round(at.y * 1000) / 1000,
    // In this group: the deck.
    watcherId: String(at.deck),
    watcherKind: "",
    reason: "shot",
  };
  if (old) rows.id.update(row);
  else rows.insert(row);
}
/** Somebody fired. */
export function bangOf(ctx: Context, characterId: string, metres: number) {
  const place = metres > 0 && stationPlaceOf(ctx, characterId);
  if (place) bangAt(ctx, place.stationId, place, metres);
}

/** The bangs people may still go and look for. */
export const bangsOn = (ctx: Context, stationId: string): Heard[] =>
  [...(ctx.db.stationNotice?.by_group.filter(stationId + GROUP) ?? [])]
    .filter(({ atMs }) => nowMs(ctx) - atMs < heardMs())
    .map(({ watcherId, x, y, atMs, rate }) => ({
      deck: Number(watcherId),
      x,
      y,
      atMs,
      metres: rate,
    }));
export function forgetBangs(ctx: Context, stationId: string) {
  for (const row of [
    ...ctx.db.stationNotice.by_group.filter(stationId + GROUP),
  ])
    if (nowMs(ctx) - row.atMs >= heardMs())
      ctx.db.stationNotice.id.delete(row.id);
}

const nets = new WeakMap<CompiledStation, Map<string, SoundPaths>>();
function hearingNet(ctx: Context, stationId: string, station: CompiledStation) {
  const broken = openGaps(ctx.db, stationId)
    .map((g) => g.edgeId)
    .sort();
  const key = JSON.stringify(broken);
  let known = nets.get(station);
  if (!known) nets.set(station, (known = new Map()));
  const cached = known.get(key);
  if (cached) return cached;
  // Layouts are shared by several stations. Bound the remembered combinations.
  if (known.size >= 8) known.delete(known.keys().next().value!);
  const net = createSoundPaths(stationSoundPlan(station, new Set(broken)));
  known.set(key, net);
  return net;
}
/** Whether somebody at a place hears a bang, by the way sound takes through the
 * rooms as the doors are now. */
export function hears(ctx: Context, stationId: string) {
  const station = stationStructureOf(ctx, stationId);
  let doors: ReadonlySet<string> | undefined, net: SoundPaths | undefined;
  return (bang: Heard, at: { deck: number; x: number; y: number }) => {
    // The way round is never shorter than the straight one.
    if (!station || Math.hypot(at.x - bang.x, at.y - bang.y) > bang.metres)
      return false;
    const open = (doors ??= stationPassages(ctx, stationId).doors);
    net ??= hearingNet(ctx, stationId, station);
    net.listen(bang, ({ id }) => (open.has(id) ? 0 : 1));
    const way = net.from(at.x, at.y, at.deck);
    return !!way && heardM(way) <= bang.metres;
  };
}
/** The last bang that somebody at a place heard, or undefined. For guards and
 * others with a post: go there, or look there (#967). */
export function heardAt(
  ctx: Context,
  stationId: string,
  at: { deck: number; x: number; y: number },
): Heard | undefined {
  const all = bangsOn(ctx, stationId);
  if (!all.length) return undefined;
  const hear = hears(ctx, stationId);
  return all.sort((a, b) => b.atMs - a.atMs).find((bang) => hear(bang, at));
}
