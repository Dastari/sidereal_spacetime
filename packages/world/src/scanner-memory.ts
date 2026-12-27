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
import {
  EXPLORATION_CHUNK_M,
  EXPLORATION_PAGE_CHUNKS,
} from "@sidereal/sim/exploration";
import type world from "./index";
import { ownScannerPlot } from "./ship-mount-activation";
import { scannerMarks } from "./scanner-marks";
import { shipMotionOf } from "./ship-motion";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { isRunningDark } from "./ship-running-dark";
import {
  ownWorldAdmission,
  spaceObserver,
  visibleShipMotion,
} from "./shared-world-views";
import { flightSurvey, dueForSurvey } from "./scanner-survey";
import { isShipCrew } from "./ship-crew-access";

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
type Contact = Omit<Fix, "seenMs">;
export function recordFixes(
  log: string | undefined,
  contacts: Contact[],
  now: number,
) {
  const live = new Map<string, Fix>();
  for (const {
    contactId,
    systemId,
    x,
    y,
    channel,
    station,
    receiver,
  } of contacts) {
    live.set(contactId, {
      contactId,
      systemId,
      x,
      y,
      channel,
      station,
      seenMs: 0,
      receiver,
    });
    if (live.size === LIMIT) break;
  }
  const previous: Fix[] = log ? JSON.parse(log) : [];
  const lost = previous
    .filter((p) => !live.has(p.contactId))
    .map((p) => (p.seenMs ? p : { ...p, seenMs: now }))
    .sort((a, b) => b.seenMs - a.seenMs);
  return JSON.stringify([...live.values(), ...lost].slice(0, LIMIT));
}

type Context = ReducerCtx<InferSchema<typeof world>>;
/** The map belongs to the tab that opened it. A loss of all reception
 * starts the clock here, even if the pilot next logs in days later. */
export function endScans(ctx: Context, characterId: string, last: boolean) {
  const focus = ctx.db.explorationFocus?.characterId.find(characterId);
  if (focus && (last || focus.connectionId === ctx.connectionId?.toHexString()))
    ctx.db.explorationFocus.characterId.delete(characterId);
  if (!last) return;
  const row = ctx.db.scannerMemory?.characterId.find(characterId);
  if (!row) return;
  const log = recordFixes(
    row.log,
    [],
    Number(ctx.timestamp.microsSinceUnixEpoch / 1000n),
  );
  if (log !== row.log)
    ctx.db.scannerMemory.characterId.update({ characterId, log });
}
export function rememberScans(
  { db, timestamp }: Context,
  crew: Iterable<{ id: string; owner: Identity; shipId: string }>,
  completedSteps: number,
  positions?: ReadonlyMap<string, import("./ship-motion").ShipMotionRow>,
) {
  if (!db.scannerMemory) return;
  let survey: ReturnType<typeof flightSurvey> | undefined;
  for (const { id: characterId, owner: sender, shipId: receiver } of crew) {
    if (!dueForSurvey(receiver, completedSteps)) continue;
    survey ??= flightSurvey(db, positions);
    const ctx = { db, sender },
      current = db.scannerMemory.characterId.find(characterId);
    const origin = spaceObserver(ctx);
    if (!origin || origin.admitted.characterId !== characterId) continue;
    const { shipId, systemId } = origin.admitted;
    const plot = ownScannerPlot(ctx, undefined, survey)[0];
    const contacts: Contact[] =
      plot?.echoes.map((e) => ({ ...e, systemId, receiver: shipId })) ?? [];
    // Reuse this step's personal 400 m visibility answer. A suit has no
    // anchored contact row, so it measures from the body itself.
    const ids = origin.observerId
      ? db.spaceContacts.observerId.find(origin.observerId)
      : undefined;
    const visible =
      ids?.systemId === systemId
        ? (JSON.parse(ids.shipsJson) as string[])
        : visibleShipMotion(ctx).map((m) => m.shipId);
    const mark = scannerMarks(db, characterId, shipId);
    if (mark)
      for (const id of visible) {
        if (id === shipId) continue;
        const point = shipMotionOf(db, id);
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
          station: false,
          systemId,
          channel: "Visual",
        });
      }
    if (!contacts.length && !current) continue;
    const log = recordFixes(
      current?.log,
      contacts,
      Number(timestamp.microsSinceUnixEpoch / 1000n),
    );
    if (!current) db.scannerMemory.insert({ characterId, log });
    else if (current.log !== log)
      db.scannerMemory.characterId.update({ characterId, log });
  }
}
const PAGE = EXPLORATION_CHUNK_M * EXPLORATION_PAGE_CHUNKS;
export function onPage(
  focus: { pageX: number; pageY: number; systemId: string } | null | undefined,
  point: { x: number; y: number; systemId: string },
) {
  return (
    !!focus &&
    point.systemId === focus.systemId &&
    Math.abs(Math.floor(point.x / PAGE) - focus.pageX) <= 1 &&
    Math.abs(Math.floor(point.y / PAGE) - focus.pageY) <= 1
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
  // Eye and remote observations can contribute history but never become
  // live bearings. Revoke an aboard share even between two survey ticks.
  let allowed: boolean | undefined;
  const hasReceiver = () =>
    (allowed ??=
      !ctx.db.evaBody.characterId.find(actor.characterId) &&
      (ctx.db.ship.id.find(actor.shipId)?.owner.isEqual(ctx.sender) ||
        isShipCrew(
          ctx,
          { id: actor.characterId, shipId: actor.shipId },
          actor.shipId,
        )));
  return fixes.flatMap(({ receiver, ...f }) => {
    if (f.systemId !== actor.systemId) return [];
    if (!f.seenMs) return receiver === actor.shipId && hasReceiver() ? [f] : [];
    return onPage(anchor, f) || onPage(focus, f) ? [f] : [];
  });
}
