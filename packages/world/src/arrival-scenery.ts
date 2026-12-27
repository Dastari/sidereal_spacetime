import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { isBackdrop } from "@sidereal/content/shared-system";
import type world from "./index";
import { activeCharacterIdFor } from "./active-character";
import { stationKnownTo } from "./station-near";
import { shipMotionOf } from "./ship-motion";
import { fieldRocksAt, systemScape } from "./system-map";
import { knownGates, parseTransitStructureSpec } from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const LAST_PAGE = 5;
export function advanceArrival(
  ctx: Context,
  shipId: string,
  mode: "gate" | "drive",
  systemId: string,
  x: number,
  y: number,
  phase: { phaseStartedAtMicros: bigint; phaseDurationMicros: bigint },
) {
  const table = ctx.db.shipArrival;
  if (!table) return;
  const { phaseStartedAtMicros: startMicros, phaseDurationMicros: duration } =
    phase;
  const elapsed = ctx.timestamp.microsSinceUnixEpoch - startMicros;
  const page =
    duration > 0n
      ? Math.min(LAST_PAGE, Math.max(0, Number((10n * elapsed) / duration)))
      : LAST_PAGE;
  const old = table.shipId.find(shipId);
  if (
    old &&
    old.page >= page &&
    old.startMicros === startMicros &&
    old.systemId === systemId &&
    old.x === x &&
    old.y === y &&
    old.mode === mode
  )
    return;
  const row = { shipId, mode, startMicros, systemId, x, y, page };
  if (old) table.shipId.update(row);
  else table.insert(row);
}
export function endArrival(ctx: Context, shipId: string) {
  ctx.db.shipArrival?.shipId.delete(shipId);
}

/** Check the travel row before reading frequently changing crew or motion rows.
 * The normal view of a pilot who isn't travelling depends only on the session,
 * admission and one absent key. Ownership of a ship never qualifies. */
export function aboardArrival({ db, sender }: ReadContext) {
  const id = activeCharacterIdFor(db, sender);
  if (!id) return;
  const admission = db.worldAdmission.characterId.find(id);
  if (!admission?.owner.isEqual(sender)) return;
  const row = db.shipArrival.shipId.find(admission.shipId);
  if (!row) return;
  const actor = db.character.id.find(id);
  if (
    !actor?.connected ||
    !actor.owner.isEqual(sender) ||
    actor.shipId !== row.shipId ||
    db.stationVisit.characterId.find(id) ||
    shipMotionOf(db, row.shipId)?.systemId !== admission.systemId ||
    !db.worldSystem.id.find(row.systemId)
  )
    return;
  const flight =
    row.mode === "drive"
      ? db.shipJumpDrive.shipId.find(row.shipId)
      : [...db.transitGateState.by_active_ship.filter(row.shipId)].find(
          (s) => s.phase === "transit",
        );
  if (
    flight?.phase !== "transit" ||
    flight.phaseStartedAtMicros !== row.startMicros
  )
    return;
  return row;
}

/** Presentation only. No player structures, inhabitants, resources, discoveries,
 * routes, moving objects or gate state. Each later page leaves earlier rows alone. */
export function ownArrivalScenery(ctx: ReadContext) {
  const row = aboardArrival(ctx);
  if (!row) return [];
  const { db, sender } = ctx,
    { startMicros, systemId, x, y, mode } = row;
  const distance = (p: { x: number; y: number }) =>
    Math.hypot(p.x - x, p.y - y);
  const priority = (p: { x: number; y: number; radius: number }) =>
    p.radius / Math.max(1, distance(p));
  const stations = [...db.stationPlanHost.by_system.filter(systemId)]
    .filter(
      (s) =>
        (s.stage === "public" || s.stage === "testers") &&
        stationKnownTo(db, s, sender) &&
        distance(s) <= 10000,
    )
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, 8)
    .map(
      ({ stationId: id, planId, planRevision, x, y, heading, factionId }) => ({
        id,
        planId,
        planRevision,
        x,
        y,
        heading,
        factionId,
      }),
    );
  const gates = knownGates(db, systemId, sender, (p) => distance(p) <= 10000)
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, 8)
    .map((s) => ({
      id: s.gateId,
      x: s.x,
      y: s.y,
      heading: s.heading,
      look: parseTransitStructureSpec(s.specJson).look ?? "",
    }));
  const sky = row.page >= 1 ? systemScape(ctx, systemId) : undefined;
  const bodies =
    row.page < 1
      ? []
      : [...db.systemBody.by_system.filter(systemId)]
          .flatMap(
            ({
              id,
              charted,
              kind,
              seed,
              radius,
              height,
              appearance,
              starJson,
            }) => {
              if (!charted || !isBackdrop(kind)) return [];
              const at = db.bodyWorldMotion.bodyId.find(id);
              return at?.systemId === systemId
                ? [
                    {
                      id,
                      kind,
                      seed,
                      radius,
                      height,
                      appearance,
                      starJson: starJson ?? "",
                      x: at.x,
                      y: at.y,
                    },
                  ]
                : [];
            },
          )
          .sort((a, b) => priority(b) - priority(a))
          .slice(0, 16);
  const rocks =
    row.page < 2
      ? []
      : fieldRocksAt(ctx, systemId, row)
          .sort((a, b) => priority(b) - priority(a))
          .map(({ id, x, y, height, radius, seed }) => ({
            id,
            x,
            y,
            height,
            radius,
            seed,
          }));
  return Array.from({ length: row.page + 1 }, (_, page) => ({
    page,
    startMicros,
    systemId,
    x,
    y,
    mode,
    stations: page === 0 ? stations : [],
    gates: page === 0 ? gates : [],
    bodies: page === 1 ? bodies : [],
    backgroundId: page === 1 ? (sky?.backgroundId ?? "") : "",
    regionsJson: page === 1 ? (sky?.regionsJson ?? "") : "",
    rocks: page < 2 ? [] : rocks.slice((page - 2) * 32, (page - 1) * 32),
  }));
}
