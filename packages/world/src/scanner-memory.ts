/** One small log per character. All positions come from the same authorised
 * scanner returns as the plot. Losing reception freezes a fix once. Neither
 * elapsed time nor a ship moving out of sight writes the log again. */
import {
  t,
  table,
  type ReducerCtx,
  type InferSchema,
  type ViewCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import { remoteReturns, onPage } from "./scanner-remote";
import { flightSurveySeconds } from "@sidereal/content/economy-private";
import { economyFactors } from "@sidereal/content/economy-factors";
import type world from "./index";
import { flightReturns, stillReceiving } from "./ship-mount-activation";
import { scannerMarks } from "./scanner-marks";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { isRunningDark } from "./ship-running-dark";
import {
  ownWorldAdmission,
  spaceObserver,
  visibleShipMotion,
} from "./shared-world-views";
import { flightSurvey, dueForSurvey, surveyStep } from "./scanner-survey";

/** Live, already filtered updates. The history table is written separately
 * only when a return ends or a checkpoint is due. */
export const scannerReception = table(
  { name: "scanner_reception" },
  {
    characterId: t.string().primaryKey(),
    sourceId: t.string(),
    key: t.string(),
    sample: t.string(),
    sampledMs: t.f64(),
    checkpointMs: t.f64(),
  },
);
export const scannerMemory = table(
  { name: "scanner_memory" },
  {
    characterId: t.string().primaryKey(),
    log: t.string(),
  },
);
export const rememberedEcho = t.row("RememberedEcho", {
  contactId: t.string().primaryKey(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  channel: t.string(),
  station: t.bool(),
  seenMs: t.f64(),
});
type Fix = {
  contactId: string;
  systemId: string;
  x: number;
  y: number;
  channel: string;
  station: boolean;
  seenMs: number;
  receiver?: string;
};
const LIMIT = 32;
type Contact = Omit<Fix, "seenMs"> & { seenMs?: number };

const CHECKPOINT_MS = 10000;
type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type Reception = NonNullable<
  ReturnType<Db["scannerReception"]["characterId"]["find"]>
>;
export function recordFixes(
  log: string | undefined,
  contacts: readonly Contact[],
  now: number,
) {
  const prior: Fix[] = log ? JSON.parse(log) : [];
  const fixes = new Map<string, Fix>();
  for (const hit of contacts) {
    if (fixes.size === LIMIT) break;
    const { contactId, x, y, station, channel, systemId } = hit;
    fixes.set(contactId, {
      contactId,
      x,
      y,
      station,
      channel,
      systemId,
      seenMs: hit.seenMs ?? now,
    });
  }
  for (const f of prior) {
    if (fixes.size === LIMIT) break;
    if (!fixes.has(f.contactId)) fixes.set(f.contactId, f);
  }
  return JSON.stringify([...fixes.values()]);
}
function save(db: Db, characterId: string, ended: Contact[], now: number) {
  if (!ended.length) return;
  const table = db.scannerMemory,
    current = table.characterId.find(characterId);
  const log = recordFixes(current?.log, ended, now);
  if (!current) table.insert({ characterId, log });
  else if (log !== current.log) table.characterId.update({ characterId, log });
}
/** A lost fix comes exclusively from the previous filtered sample. Never
 * read the departing target's current position, even on revocation. */
function finish(db: Db, current: Reception) {
  save(db, current.characterId, JSON.parse(current.sample), current.sampledMs);
  db.scannerReception.characterId.delete(current.characterId);
}
export function endScans(ctx: Context, characterId: string, last: boolean) {
  const focus = ctx.db.explorationFocus?.characterId.find(characterId);
  if (focus && (last || focus.connectionId === ctx.connectionId?.toHexString()))
    ctx.db.explorationFocus.characterId.delete(characterId);
  if (!last) return;
  const current = ctx.db.scannerReception?.characterId.find(characterId);
  if (current) finish(ctx.db, current);
}
function update(
  db: Db,
  now: number,
  characterId: string,
  sourceId: string,
  key: string,
  contacts: Contact[],
) {
  const table = db.scannerReception,
    current = table.characterId.find(characterId);
  if (!contacts.length) {
    if (current) finish(db, current);
    return;
  }
  const sample = JSON.stringify(contacts);
  if (!current) {
    table.insert({
      characterId,
      sourceId,
      key,
      sample,
      sampledMs: now,
      checkpointMs: now,
    });
    return;
  }
  const checkpoint = now - current.checkpointMs >= CHECKPOINT_MS;
  if (
    !checkpoint &&
    current.sample === sample &&
    current.sourceId === sourceId &&
    current.key === key
  )
    return;
  const active = new Set(contacts.map((c) => c.contactId));
  const ended = (JSON.parse(current.sample) as Contact[]).filter(
    (c) => !active.has(c.contactId),
  );
  // Even on loss, use the timestamp of the saved measurement. A stationary
  // return need not update its row between checkpoints.
  save(
    db,
    characterId,
    checkpoint
      ? [...ended, ...contacts.map((c) => ({ ...c, seenMs: now }))]
      : ended,
    current.sampledMs,
  );
  table.characterId.update({
    characterId,
    sourceId,
    key,
    sample,
    sampledMs: now,
    checkpointMs: checkpoint ? now : current.checkpointMs,
  });
}
export function updateBearings(
  { db, timestamp }: Context,
  crew: Iterable<{ id: string; owner: Identity; shipId: string }>,
  completedSteps: number,
  positions?: ReadonlyMap<string, ShipMotionRow>,
) {
  if (!db.scannerReception || !surveyStep(completedSteps)) return;
  const now = Number(timestamp.microsSinceUnixEpoch / 1000n);
  const interval = flightSurveySeconds.read(economyFactors());
  let survey: ReturnType<typeof flightSurvey> | undefined;
  const scenes = new Map<
    string,
    ReturnType<typeof import("./scanner-signals").signalsFor>
  >();
  for (const { id: characterId, owner: sender, shipId } of crew) {
    if (!dueForSurvey(shipId, completedSteps)) continue;
    if (
      !dueForSurvey(shipId, completedSteps, interval) &&
      !db.explorationFocus.characterId.find(characterId)
    )
      continue;
    const ctx = { db, sender },
      admission = ownWorldAdmission(ctx)[0];
    if (
      !admission ||
      admission.characterId !== characterId ||
      admission.shipId !== shipId
    ) {
      const previous = db.scannerReception.characterId.find(characterId);
      if (previous) finish(db, previous);
      continue;
    }
    const { systemId } = admission;
    survey ??= flightSurvey(db, positions);
    const feed = flightReturns(ctx, shipId, characterId, systemId, survey);
    const mark = scannerMarks(db, characterId, shipId);
    const contacts: Contact[] = [];
    if (feed && mark)
      for (const { contactId, x, y, station, channel } of feed.hits) {
        contacts.push({
          contactId: mark(contactId),
          x,
          y,
          station,
          channel,
          systemId,
          receiver: shipId,
        });
        if (contacts.length === LIMIT) break;
      }
    // Reuse the contact set from this very step. A suit has its own eye position.
    const eyes = db.spaceContacts.observerId.find(shipId);
    if (
      mark &&
      (eyes?.shipsJson !== JSON.stringify([shipId]) ||
        db.evaBody.characterId.find(characterId))
    ) {
      const origin = spaceObserver(ctx);
      if (origin) {
        const ids =
          origin.observerId === shipId
            ? eyes
            : origin.observerId
              ? db.spaceContacts.observerId.find(origin.observerId)
              : undefined;
        const visible =
          ids?.systemId === systemId
            ? (JSON.parse(ids.shipsJson) as string[])
            : visibleShipMotion(ctx).map((m) => m.shipId);
        for (const id of visible) {
          if (contacts.length === LIMIT) break;
          if (id === shipId) continue;
          const point = positions?.get(id) ?? shipMotionOf(db, id);
          if (
            point?.systemId !== systemId ||
            Math.hypot(origin.point.x - point.x, origin.point.y - point.y) >
              SPACE_DISCOVERY_RADIUS_METERS ||
            !origin.seesShip(point)
          )
            continue;
          contacts.push({
            contactId: mark(isRunningDark(db, id) ? id + "|dark" : id),
            x: Math.round(point.x / 100) * 100,
            y: Math.round(point.y / 100) * 100,
            channel: "Visual",
            station: false,
            systemId,
          });
        }
      }
    }
    // No remote pictures outside a current chart session. Use the same page,
    // character, power and grant checks as the live view, with no receiver field
    // so remote returns never become flight bearings.
    if (
      contacts.length < LIMIT &&
      db.explorationFocus.characterId.find(characterId)
    )
      for (const remote of remoteReturns(ctx, scenes))
        for (const { x, y, contactId, channel, station } of remote.echoes) {
          if (contacts.length === LIMIT) break;
          contacts.push({ x, y, contactId, channel, station, systemId });
        }
    update(db, now, characterId, shipId, feed?.key ?? "", contacts);
  }
}
export function flightBearings(ctx: Read) {
  const [actor] = ownWorldAdmission(ctx);
  if (!actor) return [];
  const { characterId, shipId, systemId } = actor;
  const row = ctx.db.scannerReception.characterId.find(characterId);
  if (
    !row ||
    row.sourceId !== shipId ||
    !row.key ||
    !stillReceiving(ctx, shipId, characterId, row.key)
  )
    return [];
  return (JSON.parse(row.sample) as Contact[]).flatMap(({ receiver, ...f }) =>
    receiver === shipId && f.systemId === systemId ? [{ ...f, seenMs: 0 }] : [],
  );
}
export function ownScannerHistory(
  ctx: Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">,
) {
  const [actor] = ownWorldAdmission(ctx);
  if (!actor) return [];
  const row = ctx.db.scannerMemory.characterId.find(actor.characterId);
  if (!row) return [];
  const anchor = ctx.db.explorationAnchor.characterId.find(actor.characterId),
    requested = ctx.db.explorationFocus.characterId.find(actor.characterId),
    session =
      requested && ctx.db.authSession.connectionId.find(requested.connectionId),
    focus =
      session?.game && session.owner.isEqual(ctx.sender)
        ? requested
        : undefined;
  const fixes: Fix[] = JSON.parse(row.log);
  const current = ctx.db.scannerReception.characterId.find(actor.characterId);
  const active = new Set(
    current
      ? (JSON.parse(current.sample) as Contact[]).map((c) => c.contactId)
      : [],
  );
  return fixes.filter(
    (f) =>
      f.seenMs > 0 &&
      f.systemId === actor.systemId &&
      !active.has(f.contactId) &&
      (onPage(anchor, f) || onPage(focus, f)),
  );
}
