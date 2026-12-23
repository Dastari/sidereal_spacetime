/**
 * Who sees whom on a station (#728): the server side of
 * `@sidereal/sim/watch-sight`. An arena's drones are one group that notices
 * together. A station's security is another: its patrols and its cameras. What
 * follows from being noticed is decided by the drones and by the Watch.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { GUN_ITEMS } from "@sidereal/content/gun-items";
import { silencerFor } from "@sidereal/content/silencers";
import type { PrefabBeamModel } from "@sidereal/sim/prefab-beam";
import {
  beamAround,
  CAMERA_HEALTH,
  CAMERA_RANGE_M,
  CAMERA_REPAIR_MS,
  cameraEyes,
  cameraInRay,
  cameraWatcher,
} from "@sidereal/sim/station-cameras";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { stationBeamModel } from "@sidereal/sim/station-walk";
import {
  bestSighting,
  clearLine,
  conspicuous,
  look,
  SIGHT,
  STANDING_M,
  CROUCHED_M,
  startled,
  type Conduct,
  type Memory,
  type Notice,
  type SeenBody,
  type SightKind,
  type Watcher,
} from "@sidereal/sim/watch-sight";
import { aimIsFresh } from "@sidereal/sim/combat";
import { activeCharacterFor } from "./active-character";
import { bodyInStance } from "./crew-stance";
import { hasSilencer } from "./gun-looks";
import { stationPassages } from "./station-passages";
import { stationPower } from "./station-power";
import { stationPlaceOf } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export type NoticeRow = NonNullable<
  ReturnType<Context["db"]["stationNotice"]["id"]["find"]>
>;
/** What a station's security is called as a group: `<stationId>/security`. */
export const SECURITY = "/security";
/** Looks happen this often. */
export const SIGHT_BEAT_MS = 200;
/** A shot shows the shooter this long. */
const SHOT_SHOWS_MS = 1_000;
const SILENCED: ReadonlySet<string> = new Set(
  GUN_ITEMS.filter(({ silenced }) => silenced).map(({ id }) => id),
);
/** Is the gun this person fires a quiet one: made that way, or with a silencer on it? */
export const firesQuietly = (
  ctx: Context,
  characterId: string,
  definitionId: string,
) =>
  SILENCED.has(definitionId) ||
  (!!silencerFor(definitionId) &&
    [...ctx.db.inventoryItem.by_character.filter(characterId)].some(
      (item) =>
        item.equipmentSlot === "hand" &&
        item.definitionId === definitionId &&
        hasSilencer(ctx.db, item),
    ));
const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** True once in each beat, for a step that is `sinceMs` after the last one. */
export const looksNow = (now: number, sinceMs: number) =>
  Math.floor(now / SIGHT_BEAT_MS) !==
  Math.floor((now - Math.max(1, sinceMs)) / SIGHT_BEAT_MS);

// --------------------------------------------------------------------- conduct

/** Crouching as the shots know it: aiming, a vault and a seat all stand up. */
const isCrouched = (ctx: Context, id: string) =>
  bodyInStance(
    ctx.db,
    { id, localX: 0, localY: 0 },
    ctx.timestamp.microsSinceUnixEpoch,
  ).crouched;

export function conductOf(
  ctx: Context,
  body: { id: string; sprinting?: boolean },
  dark: boolean,
): Conduct {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    aim = ctx.db.combatAim?.characterId.find(body.id),
    shot = ctx.db.combatAction?.characterId.find(body.id);
  return {
    crouched: isCrouched(ctx, body.id),
    running: !!body.sprinting,
    armed: !!aim && aimIsFresh(aim.active, aim.updatedMicros, now),
    dark,
    ...(shot?.shotMicros &&
      now - shot.shotMicros < BigInt(SHOT_SHOWS_MS) * 1000n && {
        fired: firesQuietly(ctx, body.id, shot.definitionId)
          ? ("quiet" as const)
          : ("loud" as const),
      }),
  };
}
/** Is the light of a room gone? */
export const isDark = (ctx: Context, stationId: string, roomId: string) =>
  stationPower(ctx, stationId).room(roomId).level === "emergency";
export const bodyInSight = (
  at: { x: number; y: number },
  conduct: Conduct,
): SeenBody => ({
  x: at.x,
  y: at.y,
  heightM: conduct.crouched ? CROUCHED_M : STANDING_M,
  shows: conspicuous(conduct),
});

// ---------------------------------------------------------------------- groups

const noticeKey = (groupId: string, characterId: string) =>
  `${groupId}|${characterId}`;
export const noticeOf = (ctx: Context, groupId: string, characterId: string) =>
  ctx.db.stationNotice.id.find(noticeKey(groupId, characterId)) ?? undefined;

export interface Watched {
  characterId: string;
  owner: NoticeRow["owner"];
  /** In the frame of the watchers. */
  body: SeenBody;
  /** Station frame, to remember. */
  at: { x: number; y: number };
  reason: string;
  /** Who could see them where they are, and what is in between. */
  watchers: readonly Watcher[];
  line: (watcher: Watcher, body: SeenBody) => boolean;
}
/** One look of a group at everybody it cares about. People it no longer cares
 * about are out of its sight; `gone` people are forgotten at once. */
export function groupLooks(
  ctx: Context,
  group: { id: string; stationId: string; memory: Memory },
  people: readonly Watched[],
  now: number,
  gone: (characterId: string) => boolean,
) {
  const { stationNotice } = ctx.db,
    known = new Map(
      [...stationNotice.by_group.filter(group.id)].map((row) => [
        row.characterId,
        row,
      ]),
    );
  for (const p of people) {
    const old = known.get(p.characterId),
      seen = bestSighting(p.watchers, p.body, p.line);
    known.delete(p.characterId);
    save(
      ctx,
      group,
      p,
      old,
      look(old, seen?.rate ?? 0, p.at, group.memory, now),
      seen?.watcher,
    );
  }
  for (const old of known.values())
    save(
      ctx,
      group,
      old,
      old,
      gone(old.characterId) ? undefined : look(old, 0, old, group.memory, now),
    );
}
function save(
  ctx: Context,
  group: { id: string; stationId: string },
  person: Pick<Watched, "characterId" | "owner" | "reason">,
  old: NoticeRow | undefined,
  next: Notice | undefined,
  watcher?: Watcher,
) {
  const { stationNotice } = ctx.db;
  if (!next) {
    if (old) stationNotice.id.delete(old.id);
    return;
  }
  if (next === old && (!person.reason || old.reason === person.reason)) return;
  const row: NoticeRow = {
    id: noticeKey(group.id, person.characterId),
    groupId: group.id,
    stationId: group.stationId,
    characterId: person.characterId,
    owner: person.owner,
    level: next.level,
    rate: next.rate,
    atMs: next.atMs,
    seen: next.seen,
    alerted: next.alerted,
    x: mm(next.x),
    y: mm(next.y),
    watcherId: watcher?.id ?? old?.watcherId ?? "",
    watcherKind: watcher?.kind ?? old?.watcherKind ?? "",
    reason: person.reason,
  };
  if (old) stationNotice.id.update(row);
  else stationNotice.insert(row);
}
/** Somebody shot or struck one of the group, or right beside it. */
export function startleGroup(
  ctx: Context,
  group: { id: string; stationId: string },
  characterId: string,
  watcher?: Watcher,
) {
  const body = ctx.db.character.id.find(characterId);
  if (!body || !ctx.db.stationNotice) return;
  const old = noticeOf(ctx, group.id, characterId);
  if (old?.alerted && old.seen) return;
  save(
    ctx,
    group,
    { characterId, owner: body.owner, reason: old?.reason ?? "" },
    old,
    startled({ x: body.localX, y: body.localY }, nowMs(ctx)),
    watcher,
  );
}
export function forgetNotices(ctx: Context, characterId: string) {
  const body = ctx.db.character.id.find(characterId);
  if (!body || !ctx.db.stationNotice) return;
  for (const n of [...ctx.db.stationNotice.by_owner.filter(body.owner)])
    if (n.characterId === characterId) ctx.db.stationNotice.id.delete(n.id);
}

// --------------------------------------------------------------------- cameras

/** Walls near a camera. A door that moved makes a new model, so one set for each
 * state of the doors is kept, and only for the latest few. */
const near = new WeakMap<PrefabBeamModel, Map<string, PrefabBeamModel>>();
const decks = new Map<string, { key: string; beam: PrefabBeamModel }>();
/** The beam model of a deck as its doors are now, kept while they stay so. */
export function deckBeam(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  deck: number,
): PrefabBeamModel | undefined {
  const passages = stationPassages(ctx, stationId),
    key = `${station.plan.revision}:${[...passages.doors].sort().join()}`,
    id = `${stationId}/${deck}`,
    old = decks.get(id);
  if (old?.key === key) return old.beam;
  const beam = stationBeamModel(station, deck, passages);
  if (!beam) return undefined;
  decks.set(id, { key, beam });
  return beam;
}
export function eyeLine(beam: PrefabBeamModel) {
  return (watcher: Watcher, body: SeenBody) => {
    let model = beam;
    if (watcher.kind === "camera") {
      let own = near.get(beam);
      if (!own) near.set(beam, (own = new Map()));
      model =
        own.get(watcher.id) ??
        beamAround(beam, watcher.x, watcher.y, CAMERA_RANGE_M);
      own.set(watcher.id, model);
    }
    return clearLine(
      model,
      watcher,
      SIGHT[watcher.kind].eyeM,
      body,
      body.heightM,
    );
  };
}
const faultKey = (stationId: string, cameraId: string) =>
  `${stationId}/${cameraId}`;
/** The cameras of a deck that work now, near one of these places. */
export function workingCameras(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  deck: number,
  places: readonly { x: number; y: number }[],
  now: number,
): Watcher[] {
  const power = stationPower(ctx, stationId);
  return [...cameraEyes(station).values()]
    .filter(
      (c) =>
        c.deck === deck &&
        places.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < CAMERA_RANGE_M) &&
        power.room(c.room).level !== "emergency" &&
        (ctx.db.stationCameraFault?.id.find(faultKey(stationId, c.id))
          ?.brokenUntilMs ?? 0) <= now,
    )
    .map((c) => cameraWatcher(c, now));
}
/** A shot ended here: does a camera hang there? Returns the camera it hit. */
export function hitCamera(
  ctx: Context,
  actor: { id: string; localX: number; localY: number },
  angle: number,
  distanceM: number,
  damage: number,
  /** Asked while the camera still hangs. */
  witness: () => unknown,
) {
  const place = ctx.db.stationCameraFault && stationPlaceOf(ctx, actor.id);
  if (!place || !(damage > 0)) return undefined;
  const hit = cameraInRay(
    place.station,
    place.deck,
    [actor.localX, actor.localY],
    angle,
    distanceM,
  );
  if (!hit) return undefined;
  const { stationCameraFault } = ctx.db,
    id = faultKey(place.stationId, hit.id),
    old = stationCameraFault.id.find(id),
    now = nowMs(ctx);
  // Already hanging in pieces.
  if (old && old.brokenUntilMs > now) return undefined;
  const seen = !!witness();
  const health =
    (old && !old.brokenUntilMs ? old.health : CAMERA_HEALTH) - damage;
  const row = {
    id,
    stationId: place.stationId,
    cameraId: hit.id,
    health: Math.max(0, health),
    brokenUntilMs: health > 0 ? 0 : now + CAMERA_REPAIR_MS,
  };
  if (old) stationCameraFault.id.update(row);
  else stationCameraFault.insert(row);
  return {
    stationId: place.stationId,
    cameraId: hit.id,
    broken: health <= 0,
    seen,
  };
}
/** Repaired cameras lose their row. */
export function repairCameras(ctx: Context, stationId: string, now: number) {
  for (const f of [
    ...(ctx.db.stationCameraFault?.by_station.filter(stationId) ?? []),
  ])
    if (f.brokenUntilMs && f.brokenUntilMs <= now)
      ctx.db.stationCameraFault.id.delete(f.id);
}

// ----------------------------------------------------------------------- views

/** Where the caller's character visits. Reads the character only when no session
 * says which one plays: that row changes with every step they walk. */
function visitOf(ctx: ReadContext) {
  const id =
      ctx.db.activeCharacterSession.owner.find(ctx.sender)?.characterId ??
      activeCharacterFor(ctx.db, ctx.sender)?.id,
    visit =
      id === undefined ? undefined : ctx.db.stationVisit.characterId.find(id);
  return visit?.owner.isEqual(ctx.sender) ? visit : undefined;
}
/** Who has noticed the caller. A player learns only of themselves. */
export function ownStationNotices(ctx: ReadContext) {
  const visit = visitOf(ctx);
  if (!visit) return [];
  return [...ctx.db.stationNotice.by_owner.filter(ctx.sender)]
    .filter(
      (n) =>
        n.characterId === visit.characterId && n.stationId === visit.stationId,
    )
    .map((n) => ({
      id: n.id,
      group: n.groupId.endsWith(SECURITY) ? "security" : "arena",
      level: n.level,
      rate: n.rate,
      atMs: n.atMs,
      seen: n.seen,
      alerted: n.alerted,
      watcherId: n.watcherId,
      watcherKind: n.watcherKind,
      reason: n.reason,
    }));
}
export function visibleBrokenCameras(ctx: ReadContext) {
  const visit = visitOf(ctx);
  if (!visit) return [];
  return [...ctx.db.stationCameraFault.by_station.filter(visit.stationId)]
    .filter(({ brokenUntilMs }) => brokenUntilMs > 0)
    .map(({ cameraId }) => ({ cameraId }));
}
/** Watchers of a kind for drones that are awake. */
export const droneWatcher = (
  d: { id: string; x: number; y: number; yaw: number; intent: string },
  kind: SightKind,
): Watcher[] =>
  d.intent === "dead" || d.intent === "wake"
    ? []
    : [{ id: d.id, kind, x: d.x, y: d.y, yaw: d.yaw }];
