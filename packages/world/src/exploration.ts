import type { Identity } from "spacetimedb";
import {
  SenderError,
  type ReducerCtx,
  type InferSchema,
  type ViewCtx,
} from "spacetimedb/server";
import {
  EXPLORATION_PAGE_CHUNKS as PAGE,
  EXPLORATION_CHUNK_M,
  EXPLORATION_OVERVIEW_CELL_M,
  EXPLORATION_CELL_M,
  addExploredCells,
  decodeExplorationChunk,
  explorationPatches,
  overviewPatches,
  type ExplorationPatch,
} from "@sidereal/sim/exploration";
import {
  MAX_SPACE_COORDINATE_METERS,
  SPACE_DISCOVERY_RADIUS_METERS,
} from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { discoverGiants } from "./giant-discovery";
import { payMapAreas } from "./progression";
import { shipMotionOf } from "./ship-motion";
import { ownWorldAdmission, spaceObserver } from "./shared-world-views";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const PAGE_M = EXPLORATION_CHUNK_M * PAGE;
/** The stored place may be this old, or this far away (#558: 1.5 s keeps cursor WAL low while
 * distance flushing at 100 m still preserves continuous discovery trails at speed). */
const CURSOR_MICROS = 1_500_000n,
  CURSOR_M = SPACE_DISCOVERY_RADIUS_METERS / 4;
/** Four steps after the oldest stored place: a gap longer than that is no path. */
const BRIDGE_MICROS = CURSOR_MICROS + 200_000n;
const RATIO = EXPLORATION_OVERVIEW_CELL_M / EXPLORATION_CELL_M;
const signature = (
  characterId: string,
  systemId: string,
  level: number,
  x: number,
  y: number,
) => JSON.stringify([characterId, systemId, level, x, y]);
const pageKey = (
  characterId: string,
  systemId: string,
  level: number,
  x: number,
  y: number,
) =>
  signature(
    characterId,
    systemId,
    level,
    Math.floor(x / PAGE),
    Math.floor(y / PAGE),
  );

function apply(
  ctx: Context,
  characterId: string,
  systemId: string,
  level: number,
  patches: readonly ExplorationPatch[],
) {
  const chunks = ctx.db.explorationChunk;
  const firstVisits: ExplorationPatch[] = [];
  for (const p of patches) {
    const { chunkX, chunkY } = p;
    const key = signature(characterId, systemId, level, chunkX, chunkY);
    const old = chunks.key.find(key);
    if (old?.exploredCount === 4096) continue;
    const next = addExploredCells(old ?? undefined, p.indices);
    if (!next) continue;
    if (old) chunks.key.update({ ...old, ...next });
    else {
      chunks.insert({
        key,
        characterId,
        systemId,
        level,
        chunkX,
        chunkY,
        page: pageKey(characterId, systemId, level, chunkX, chunkY),
        ...next,
      });
      firstVisits.push(p);
    }
  }
  return firstVisits;
}

/** Last position surveyed in this module instance so a moving ship does not re-sweep the
 * same 100 m exploration cells 20 times/sec while waiting for `CURSOR_MICROS` to flush (#361). */
const LAST_SURVEYED = new Map<
  string,
  {
    systemId: string;
    shipId: string;
    revision: bigint;
    eva: boolean;
    x: number;
    y: number;
    cursorX: number;
    cursorY: number;
    cursorMicros: bigint;
  }
>();
const MAX_LAST_SURVEYED = 1024;
/** A ship that moved less than this since its place was stored has nothing new to survey. */
const RESTING_M = 1;
/** Minimum travel (metres) before re-sweeping the 100 m exploration grid between cursor flushes. */
const SURVEY_STEP_M = 12;

/** Where somebody who is not outside looks from: the station they are on, or else their ship. */
function looksFrom(
  db: Context["db"],
  actor: { id: string; shipId: string },
  systemId: string,
) {
  const visit = db.stationVisit?.characterId.find(actor.id),
    host = visit && db.stationPlanHost?.stationId.find(visit.stationId);
  return host?.systemId === systemId ? host : shipMotionOf(db, actor.shipId);
}
/** On a ship or station that has not moved since its place was stored there is nothing new to see.
 * `stepExploration` below comes to the same end. With a crowd on a station nearly every call ends here (#2544). */
function restsHere(ctx: Context, actor: { id: string; shipId: string }) {
  const { db } = ctx,
    admitted = db.worldAdmission.characterId.find(actor.id),
    cursor = admitted && db.explorationCursor.characterId.find(actor.id);
  if (
    !cursor ||
    cursor.eva ||
    cursor.systemId !== admitted.systemId ||
    cursor.shipId !== actor.shipId ||
    cursor.revision !== admitted.revision ||
    db.evaBody.characterId.find(actor.id)
  )
    return false;
  const at = looksFrom(db, actor, cursor.systemId);
  return !!at && Math.hypot(at.x - cursor.x, at.y - cursor.y) < RESTING_M;
}

/** Nothing to survey and nothing to store, known from the last survey and four rows. A ship moves a few
 * metres in a step, so most steps end here (#616). `stepExploration` below comes to the same end. */
function surveyedHere(ctx: Context, actor: { id: string; shipId: string }) {
  const last = LAST_SURVEYED.get(actor.id);
  if (!last || last.eva || last.shipId !== actor.shipId) return false;
  const at = looksFrom(ctx.db, actor, last.systemId),
    waited = ctx.timestamp.microsSinceUnixEpoch - last.cursorMicros;
  return (
    at?.systemId === last.systemId &&
    // A ship that lies still is surveyed for good, however long ago that was.
    (Math.hypot(at.x - last.cursorX, at.y - last.cursorY) < RESTING_M ||
      (waited > 0n &&
        waited < CURSOR_MICROS &&
        Math.hypot(at.x - last.cursorX, at.y - last.cursorY) < CURSOR_M &&
        Math.hypot(at.x - last.x, at.y - last.y) < SURVEY_STEP_M)) &&
    ctx.db.worldAdmission.characterId.find(actor.id)?.revision ===
      last.revision &&
    ctx.db.explorationCursor.characterId.find(actor.id)?.micros ===
      last.cursorMicros &&
    !ctx.db.evaBody.characterId.find(actor.id)
  );
}

/** Called once per connected character after accepted ship and EVA movement. */
export function stepExploration(
  ctx: Context,
  actor: { id: string; owner: Identity; shipId: string },
) {
  if (restsHere(ctx, actor) || surveyedHere(ctx, actor)) return;
  const origin = spaceObserver({ db: ctx.db, sender: actor.owner });
  if (
    !origin ||
    origin.admitted.characterId !== actor.id ||
    origin.admitted.shipId !== actor.shipId
  )
    return;
  const { point, admitted } = origin;
  const { characterId, shipId, systemId, revision } = admitted;
  const { x, y } = point;
  const eva =
    ctx.db.evaBody.characterId.find(characterId)?.systemId === systemId;
  // A field jump does not grant visual discovery along an unseen path.
  if (!eva && ctx.db.shipTransit?.shipId.find(shipId)?.reason === "") return;
  const cursors = ctx.db.explorationCursor;
  const last = cursors.characterId.find(characterId);
  const same =
    last &&
    last.systemId === systemId &&
    last.shipId === shipId &&
    last.revision === revision &&
    last.eva === eva;
  // Suppress repeated scans on a resting ship. A small positional tolerance also absorbs solver jitter.
  const moved = same ? Math.hypot(x - last.x, y - last.y) : Infinity;
  if (moved < RESTING_M) return;
  const micros = ctx.timestamp.microsSinceUnixEpoch;
  const prevSurvey = same ? LAST_SURVEYED.get(characterId) : undefined;
  const sameSurvey = Boolean(
    last &&
    prevSurvey &&
    prevSurvey.systemId === systemId &&
    prevSurvey.shipId === shipId &&
    prevSurvey.revision === revision &&
    prevSurvey.eva === eva &&
    prevSurvey.cursorMicros === last.micros &&
    prevSurvey.cursorX === last.x &&
    prevSurvey.cursorY === last.y,
  );
  const pageX = Math.floor(x / PAGE_M),
    pageY = Math.floor(y / PAGE_M);
  const needsCursorFlush =
    !same ||
    !last ||
    micros <= last.micros ||
    micros - last.micros >= CURSOR_MICROS ||
    moved >= CURSOR_M;
  if (
    sameSurvey &&
    !needsCursorFlush &&
    Math.hypot(x - prevSurvey!.x, y - prevSurvey!.y) < SURVEY_STEP_M
  )
    return;
  discoverGiants(ctx, origin);
  const bridgeFrom = sameSurvey ? prevSurvey! : (last ?? undefined);
  const bridge =
    same &&
    micros > last.micros &&
    micros - last.micros <= BRIDGE_MICROS &&
    moved <=
      Math.hypot(origin.center.vx, origin.center.vy) *
        (Number(BRIDGE_MICROS) / 1e6) +
        25;
  const first = apply(
    ctx,
    characterId,
    systemId,
    0,
    explorationPatches(point, bridge ? bridgeFrom : undefined),
  );
  if (first.length) {
    apply(ctx, characterId, systemId, 1, overviewPatches(first));
    payMapAreas(ctx, characterId, first.length);
  }
  const anchor = ctx.db.explorationAnchor;
  const previous = anchor.characterId.find(characterId);
  const turned =
    previous?.systemId !== systemId ||
    previous.pageX !== pageX ||
    previous.pageY !== pageY;
  // Every step surveys, but the place is stored less often: a step reaches much less far than the
  // survey, so the line from an older place shows nothing else. A new page is always stored, so that
  // a ship that comes to rest beside the older place turns the page back.
  let nextCursorX = last?.x ?? x;
  let nextCursorY = last?.y ?? y;
  let nextCursorMicros = last?.micros ?? micros;
  if (needsCursorFlush || turned) {
    const cursor = {
      ...{ characterId, shipId, systemId, revision, eva },
      ...{ x, y, micros },
    };
    if (last) cursors.characterId.update(cursor);
    else cursors.insert(cursor);
    nextCursorX = x;
    nextCursorY = y;
    nextCursorMicros = micros;
  }
  if (LAST_SURVEYED.size >= MAX_LAST_SURVEYED) LAST_SURVEYED.clear();
  LAST_SURVEYED.set(characterId, {
    systemId,
    shipId,
    revision,
    eva,
    x,
    y,
    cursorX: nextCursorX,
    cursorY: nextCursorY,
    cursorMicros: nextCursorMicros,
  });
  if (!turned) return;
  const next = { characterId, systemId, pageX, pageY };
  if (previous) anchor.characterId.update(next);
  else anchor.insert(next);
}

// This changes only which already explored pages the owner is reading. The latest
// session to ask owns the optional focus. A closed session can never keep it active.
export function setExplorationFocus(
  ctx: Context,
  args: { systemId: string; chunkX: number; chunkY: number; active: boolean },
) {
  const [a] = ownWorldAdmission(ctx);
  if (!ctx.connectionId || !a || a.systemId !== args.systemId)
    throw new SenderError("Active system required");
  const connectionId = ctx.connectionId.toHexString();
  const focus = ctx.db.explorationFocus;
  const current = focus.characterId.find(a.characterId);
  if (!args.active) {
    if (current?.connectionId === connectionId)
      focus.characterId.delete(a.characterId);
    return;
  }
  const limit = Math.ceil(MAX_SPACE_COORDINATE_METERS / EXPLORATION_CHUNK_M);
  if (
    ![args.chunkX, args.chunkY].every(
      (n) => Number.isInteger(n) && Math.abs(n) <= limit,
    )
  )
    throw new SenderError("Invalid exploration page");
  const pageX = Math.floor(args.chunkX / PAGE),
    pageY = Math.floor(args.chunkY / PAGE);
  if (
    current &&
    current.connectionId === connectionId &&
    current.systemId === a.systemId &&
    current.pageX === pageX &&
    current.pageY === pageY
  )
    return;
  const next = {
    characterId: a.characterId,
    systemId: a.systemId,
    connectionId,
    pageX,
    pageY,
  };
  if (current) focus.characterId.update(next);
  else focus.insert(next);
}

/** Everything `from` has mapped in this system is on the map of `to` as well. Returns how many
 * areas were new. The receiver earns nothing. */
export function copyExploration(
  ctx: Context,
  from: string,
  to: string,
  systemId: string,
) {
  let added = 0;
  for (const row of [...ctx.db.explorationChunk.by_character.filter(from)]) {
    if (row.systemId !== systemId) continue;
    const bits = decodeExplorationChunk(row),
      indices: number[] = [];
    for (let i = 0; i < bits.length * 8; i++)
      if (bits[i >> 3]! & (1 << (i & 7))) indices.push(i);
    const { level, chunkX, chunkY } = row;
    const before =
      ctx.db.explorationChunk.key.find(
        signature(to, systemId, level, chunkX, chunkY),
      )?.exploredCount ?? 0;
    apply(ctx, to, systemId, level, [{ chunkX, chunkY, indices }]);
    if (level === 0)
      added +=
        ctx.db.explorationChunk.key.find(
          signature(to, systemId, level, chunkX, chunkY),
        )!.exploredCount - before;
  }
  return added;
}

export function ownExplorationChunks(ctx: Reader) {
  // This view reads historical terrain only. Do not depend on ship motion or worldSystem,
  // whose lastSimulationTick changes at 20 Hz. Live sensing still uses spaceObserver.
  let a;
  for (const row of ctx.db.worldAdmission.by_owner.filter(ctx.sender)) {
    if (a || !row.owner.isEqual(ctx.sender)) return [];
    a = row;
  }
  if (!a) return [];
  const actor = ctx.db.character.id.find(a.characterId);
  if (
    !actor?.connected ||
    !actor.owner.isEqual(ctx.sender) ||
    actor.shipId !== a.shipId
  )
    return [];

  const { characterId, systemId } = a;
  const anchor = ctx.db.explorationAnchor.characterId.find(characterId);
  const focus = ctx.db.explorationFocus.characterId.find(characterId);
  const pages = new Set<string>();
  function region(x: number, y: number) {
    for (const level of [0, 1]) {
      const scale = level === 0 ? 1 : RATIO;
      const px = Math.floor(x / scale),
        py = Math.floor(y / scale);
      for (let iy = py - 1; iy <= py + 1; iy++)
        for (let ix = px - 1; ix <= px + 1; ix++)
          pages.add(signature(characterId, systemId, level, ix, iy));
    }
  }
  if (anchor?.systemId === systemId) region(anchor.pageX, anchor.pageY);
  if (focus?.systemId === systemId) {
    const session = ctx.db.authSession.connectionId.find(focus.connectionId);
    if (session?.game && session.owner.isEqual(ctx.sender))
      region(focus.pageX, focus.pageY);
  }
  const result = [];
  for (const page of pages) {
    for (const row of ctx.db.explorationChunk.by_page.filter(page)) {
      if (row.characterId !== characterId || row.systemId !== systemId)
        continue;
      const { key, level, chunkX, chunkY, encoding, payload, exploredCount } =
        row;
      result.push({
        key,
        characterId,
        systemId,
        level,
        chunkX,
        chunkY,
        encoding,
        payload,
        exploredCount,
      });
    }
  }
  return result;
}
