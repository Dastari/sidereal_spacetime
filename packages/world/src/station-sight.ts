import { cameraDesks, onCameraShift } from "@sidereal/sim/station-posts";
import { stationEvacuated } from "./station-state";
import { lockKey } from "./station-lock-rights";
/**
 * Who sees whom on a station (#728): the server side of
 * `@sidereal/sim/watch-sight`. An arena's drones are one group that notices
 * together. A station's security is another: its patrols and its cameras. What
 * follows from being noticed is decided by the drones and by the Watch.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { lampShines } from "./crew-presentation";
import { GUN_ITEMS } from "@sidereal/content/gun-items";
import { silencerFor } from "@sidereal/content/silencers";
import type { BeamObject, PrefabBeamModel } from "@sidereal/sim/prefab-beam";
import {
  beamAround,
  CAMERA_HEALTH,
  CAMERA_RANGE_M,
  CAMERA_REPAIR_MS,
  cameraEyes,
  cameraHead,
  cameraInRay,
  cameraReaches,
  cameraSwings,
  cameraTowards,
  cameraWatcher,
  type CameraEye,
  type CameraWatch,
} from "@sidereal/sim/station-cameras";
import {
  stationDeckId,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { factoryCover } from "./factory-floor-space";
import { stationBeamModel } from "@sidereal/sim/station-walk";
import {
  bestSighting,
  clearLine,
  conspicuous,
  inView,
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
import { completedWorldSteps } from "./world-clock";
import { activeCharacterFor } from "./active-character";
import { bodyInStance } from "./crew-stance";
import { hasSilencer } from "./gun-looks";
import { stationPassages } from "./station-passages";
import { stationPower } from "./station-power";
import { stationPlace, stationPlaceOf, stationSight } from "./station-visit";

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
    armed:
      !!aim &&
      aimIsFresh(
        aim.active,
        aim.updatedMicros,
        now,
        aim.updatedStep,
        completedWorldSteps(ctx.db),
      ),
    dark,
    lamp: lampShines(ctx, body.id),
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
  !!ctx.db.lockCircuit?.id.find(lockKey(stationId, "lights", roomId)) ||
  stationPower(ctx, stationId).room(roomId).level === "emergency";
export const bodyInSight = (
  at: { x: number; y: number },
  conduct: Conduct,
  offset = 0,
): SeenBody => ({
  x: at.x,
  y: at.y,
  heightM: offset + (conduct.crouched ? CROUCHED_M : STANDING_M),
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
      look(
        group.id.endsWith(SECURITY) &&
          seen &&
          seen.watcher.id !== old?.watcherId
          ? undefined
          : old,
        seen?.rate ?? 0,
        p.at,
        group.memory,
        now,
      ),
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
const decks = new Map<
  string,
  { key: string; lines: BeamObject[]; beam: PrefabBeamModel }
>();
/** The beam model of a deck as its doors and production lines are now, kept
 * while they stay so. */
export function deckBeam(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  deck: number,
): PrefabBeamModel | undefined {
  const passages = stationPassages(ctx, stationId),
    key = `${station.plan.revision}:${[...passages.doors].sort().join()}`,
    id = `${stationId}/${deck}`,
    lines = factoryCover(ctx, stationId, stationDeckId(stationId, deck)),
    old = decks.get(id);
  if (
    old?.key === key &&
    old.lines.length === lines.length &&
    old.lines.every((part, i) => part === lines[i])
  )
    return old.beam;
  const built = stationBeamModel(station, deck, passages);
  if (!built) return undefined;
  const beam = { ...built, objects: [...built.objects, ...lines] };
  decks.set(id, { key, lines, beam });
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
const cameraKey = (stationId: string, cameraId: string) =>
  `${stationId}/${cameraId}`;
/** Only an attended, powered desk can turn a feed into a witness. */
export function deskOperator(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  now: number,
) {
  if (!onCameraShift(now) || stationEvacuated(ctx, stationId)) return;
  const power = stationPower(ctx, stationId);
  return cameraDesks(station).find(({ room, id }) => {
    const state = ctx.db.characterVitals?.characterId.find(
      stationId + "/post:" + id,
    )?.state;
    return (
      (!state || state === "active") &&
      power.room(room).level === "mains" &&
      !ctx.db.lockCircuit?.id.find(lockKey(stationId, "cameras", room))
    );
  });
}
/** The cameras of a deck that work now, near one of these places. */
export function workingCameras(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  deck: number,
  places: readonly { x: number; y: number }[],
  now: number,
): Watcher[] {
  if (!deskOperator(ctx, stationId, station, now)) return [];
  const works = worksNow(ctx, stationId, now);
  return [...cameraEyes(station).values()]
    .filter(
      (c) =>
        c.deck === deck &&
        places.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < CAMERA_RANGE_M) &&
        works(c),
    )
    .map((c) => {
      const watch = ctx.db.stationCameraWatch?.id.find(
        cameraKey(stationId, c.id),
      );
      return cameraWatcher(
        c,
        now,
        watch ?? undefined,
        watch?.seen ? personHere(ctx, stationId, watch.characterId) : undefined,
      );
    });
}
/** Has light and is whole. */
export function worksNow(ctx: Context, stationId: string, now: number) {
  const power = stationPower(ctx, stationId);
  return (c: CameraEye) =>
    !ctx.db.lockCircuit?.id.find(lockKey(stationId, "cameras", c.room)) &&
    power.room(c.room).level === "mains" &&
    hangs(ctx, stationId, c.id, now);
}
const hangs = (
  ctx: Context,
  stationId: string,
  cameraId: string,
  now: number,
) => {
  const fault = ctx.db.stationCameraFault?.id.find(
    cameraKey(stationId, cameraId),
  );
  return !fault || fault.health > 0 || fault.brokenUntilMs <= now;
};
function personHere(ctx: Context, stationId: string, characterId: string) {
  const body = ctx.db.character.id.find(characterId);
  return body?.shipId === stationId
    ? { x: body.localX, y: body.localY }
    : undefined;
}

/** Somebody a camera may turn after. */
export interface Followed {
  characterId: string;
  deck: number;
  body: SeenBody;
  /** False: only a camera that has them already keeps them. */
  caught: boolean;
}
/** A bang that cameras turn to, and which of them it reaches. */
export interface Bang {
  deck: number;
  x: number;
  y: number;
  atMs: number;
  reaches: (at: { deck: number; x: number; y: number }) => boolean;
}
/** Shots that go on turn a camera that already looks there no sooner than this. */
const BANG_AGAIN_MS = SIGHT.camera.holdMs * 0.75;
/**
 * Cameras leave their swing for whoever security has noticed and who is in their
 * own view, stay with them, and look at the place where they lost them for a
 * moment (#949). One that follows nobody looks for a moment to where it banged
 * (#951). Costs no write while a camera turns.
 */
export function followWithCameras(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
  people: readonly Followed[],
  sightOn: (deck: number) =>
    | {
        watchers: readonly Watcher[];
        line: (watcher: Watcher, body: SeenBody) => boolean;
      }
    | undefined,
  now: number,
  bangs: readonly Bang[] = [],
) {
  const { stationCameraWatch } = ctx.db;
  if (!stationCameraWatch) return;
  const rows = new Map(
      [...stationCameraWatch.by_station.filter(stationId)].map((row) => [
        row.cameraId,
        row,
      ]),
    ),
    caught = people.filter((p) => p.caught);
  if (!rows.size && !caught.length && !bangs.length) return;
  if (!deskOperator(ctx, stationId, station, now)) {
    for (const row of rows.values()) stationCameraWatch.id.delete(row.id);
    return;
  }
  const eyes = cameraEyes(station),
    works = worksNow(ctx, stationId, now),
    write = (c: CameraEye, watch: CameraWatch, characterId: string) => {
      const row = {
        id: cameraKey(stationId, c.id),
        stationId,
        cameraId: c.id,
        deck: c.deck,
        characterId,
        ...watch,
        fromYaw: mm(watch.fromYaw),
        goalYaw: mm(watch.goalYaw),
      };
      if (rows.has(c.id)) stationCameraWatch.id.update(row);
      else stationCameraWatch.insert(row);
    };
  // Only cameras of a deck with something to look at, or with a row.
  const decks = new Set([...caught, ...bangs].map(({ deck }) => deck));
  for (const c of eyes.values()) {
    const row = rows.get(c.id);
    if (!row && !decks.has(c.deck)) continue;
    if (row && !works(c)) {
      stationCameraWatch.id.delete(row.id);
      continue;
    }
    const here = sightOn(c.deck),
      eye = here?.watchers.find(({ id }) => id === c.id),
      sees = (p: Followed) =>
        !!eye &&
        p.deck === c.deck &&
        inView(eye, p.body) > 0 &&
        here!.line(eye, p.body);
    const old = row?.seen
        ? people.find((p) => p.characterId === row.characterId && sees(p))
        : undefined,
      who =
        old ??
        (eye
          ? caught
              .map((p) => ({
                p,
                away: Math.hypot(p.body.x - c.x, p.body.y - c.y),
              }))
              .sort((a, b) => a.away - b.away)
              .find(({ p }) => sees(p))?.p
          : undefined);
    if (who) {
      if (row?.seen && row.characterId === who.characterId) continue;
      write(
        c,
        {
          fromYaw: cameraHead(
            c,
            now,
            row,
            row?.seen ? personHere(ctx, stationId, row.characterId) : undefined,
          ),
          goalYaw: cameraTowards(c, who.body),
          atMs: now,
          seen: true,
        },
        who.characterId,
      );
    } else if (row?.seen) {
      const at = personHere(ctx, stationId, row.characterId);
      write(
        c,
        {
          fromYaw: cameraHead(c, now, row, at),
          goalYaw: at ? cameraTowards(c, at) : row.goalYaw,
          atMs: now,
          seen: false,
        },
        row.characterId,
      );
    } else {
      const bang = bangs.find(
        (b) =>
          b.deck === c.deck &&
          (!row || (b.atMs > row.atMs && now - row.atMs > BANG_AGAIN_MS)) &&
          now - b.atMs < BANG_AGAIN_MS &&
          cameraReaches(c, b) &&
          works(c) &&
          b.reaches(c),
      );
      if (bang)
        write(
          c,
          {
            fromYaw: cameraHead(c, now, row),
            goalYaw: cameraTowards(c, bang),
            atMs: now,
            seen: false,
          },
          "",
        );
      else if (row && cameraSwings(c, now, row))
        stationCameraWatch.id.delete(row.id);
    }
  }
}

/** The first whole camera a shot over a station deck meets. */
export function cameraInShot(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
  angle: number,
  maxDistanceM: number,
  slope: number,
) {
  // They hang high: a level shot costs no look.
  if (!ctx.db.stationCameraFault || slope <= 0) return undefined;
  const place = stationPlaceOf(ctx, actor.id);
  if (!place || place.stationId !== actor.shipId) return undefined;
  const now = nowMs(ctx),
    hit = cameraInRay(
      place.station,
      place.deck,
      [actor.localX, actor.localY],
      angle,
      maxDistanceM,
      slope,
      (id) => hangs(ctx, place.stationId, id, now),
    );
  return (
    hit && {
      cameraId: hit.camera.id,
      distanceM: hit.distanceM,
      point: [
        actor.localX + Math.sin(angle) * hit.distanceM,
        actor.localY + Math.cos(angle) * hit.distanceM,
      ] as [number, number],
    }
  );
}
/** Damage to a camera that a shot met. */
export function hitCamera(
  ctx: Context,
  characterId: string,
  cameraId: string,
  damage: number,
  /** Asked while the camera still hangs. */
  witness: () => unknown,
) {
  const place = ctx.db.stationCameraFault && stationPlaceOf(ctx, characterId);
  if (!place || !(damage > 0)) return undefined;
  const { stationCameraFault } = ctx.db,
    id = cameraKey(place.stationId, cameraId),
    old = stationCameraFault.id.find(id),
    now = nowMs(ctx);
  // Another pellet of the same shot broke it.
  if (old && old.health <= 0 && old.brokenUntilMs > now) return undefined;
  const seen = !!witness();
  const health =
    (old && old.brokenUntilMs > now ? old.health : CAMERA_HEALTH) - damage;
  const row = {
    id,
    stationId: place.stationId,
    cameraId,
    health: Math.max(0, health),
    brokenUntilMs: now + CAMERA_REPAIR_MS,
  };
  if (old) stationCameraFault.id.update(row);
  else stationCameraFault.insert(row);
  return {
    stationId: place.stationId,
    health: row.health,
    broken: health <= 0,
    seen,
  };
}
/** Repaired cameras lose their row. */
export function repairCameras(ctx: Context, stationId: string, now: number) {
  for (const f of [
    ...(ctx.db.stationCameraFault?.by_station.filter(stationId) ?? []),
  ])
    if (f.brokenUntilMs <= now) ctx.db.stationCameraFault.id.delete(f.id);
}

// ----------------------------------------------------------------------- views

/** Where the caller's character visits. Reads the character only when no session
 * says which one plays: that row changes with every step they walk. */
/** The visit of the caller, for views. */
export function visitOf(ctx: ReadContext) {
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
      reason:
        n.groupId.endsWith(SECURITY) &&
        ctx.db.witnessReport?.id.find(
          JSON.stringify([n.stationId, n.characterId, n.reason]),
        )?.sent
          ? "reported"
          : n.reason,
    }));
}
export function visibleBrokenCameras(ctx: ReadContext) {
  const visit = visitOf(ctx);
  if (!visit) return [];
  const place = stationPlaceOf(ctx, visit.characterId);
  if (!place) return [];
  const sight = stationSight(ctx, place),
    eyes = cameraEyes(place.station);
  const broken = new Set(
    [...ctx.db.stationCameraFault.by_station.filter(visit.stationId)]
      .filter((r) => r.health <= 0)
      .map((r) => r.cameraId),
  );
  const off = new Set(
    [...(ctx.db.lockCircuit?.by_station.filter(visit.stationId) ?? [])]
      .filter((r) => r.kind === "cameras")
      .map((r) => r.localId),
  );
  return [...eyes].flatMap(([cameraId, c]) =>
    (off.has(c.room) || broken.has(cameraId)) && sight.seesRoom(c.room)
      ? [{ cameraId }]
      : [],
  );
}
/** Cameras in the rooms in sight that left their swing, and whom they follow if the reader sees that
 * person anyway. One in another room would tell that somebody is there (#1786). */
export function visibleWatchingCameras(
  ctx: ViewCtx<InferSchema<typeof world>>,
) {
  const visit = visitOf(ctx);
  if (!visit) return [];
  let rows = [
    ...ctx.db.stationCameraWatch.by_station.filter(visit.stationId),
  ].filter(({ deck }) => deck === visit.deck);
  const actor = rows.length
      ? activeCharacterFor(ctx.db, ctx.sender)
      : undefined,
    place = actor && stationPlace(ctx, actor);
  if (!place) return [];
  const sight = stationSight(ctx, place),
    eyes = cameraEyes(place.station);
  rows = rows.filter(({ cameraId }) => {
    const room = eyes.get(cameraId)?.room;
    return room !== undefined && sight.seesRoom(room);
  });
  // The lens can follow a sound alone. For a named subject use the same
  // hangar and person visibility as stationPeople and visibleStationBodies,
  // without subscribing to the movements of everyone else in the station.
  const known = (id: string) => {
    if (!id || id === visit.characterId) return true;
    if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return false;
    const subject = stationPlaceOf(ctx, id);
    return (
      !!subject &&
      subject.stationId === place.stationId &&
      (!subject.hangarId || subject.hangarId === place.hangarId) &&
      sight.seesPerson(subject)
    );
  };
  return rows.map(
    ({ cameraId, characterId, fromYaw, goalYaw, atMs, seen }) => ({
      cameraId,
      characterId: known(characterId) ? characterId : "",
      fromYaw,
      goalYaw,
      atMs,
      seen,
    }),
  );
}
/** Watchers of a kind for drones that are awake. */
export const droneWatcher = (
  d: { id: string; x: number; y: number; yaw: number; intent: string },
  kind: SightKind,
): Watcher[] =>
  d.intent === "dead" || d.intent === "wake"
    ? []
    : [{ id: d.id, kind, x: d.x, y: d.y, yaw: d.yaw }];
