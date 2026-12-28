import { publicRockId } from "./public-rock";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import { LET_GO } from "@sidereal/sim/supercruise";
import { gateParts } from "@sidereal/sim/jump-gate";
import { isBackdrop } from "@sidereal/content/shared-system";
import type world from "./index";
import { activeCharacterIdFor } from "./active-character";
import { shipSystemOf } from "./ship-motion";
import { stationKnownTo } from "./station-near";
import { systemScape } from "./system-map";
import { knownGates, lookOf, parseTransitStructureSpec } from "./transit-gate";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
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
    db.evaBody.characterId.find(id) ||
    shipSystemOf(db, row.shipId) !== admission.systemId ||
    !db.worldSystem.id.find(row.systemId)
  )
    return;
  if (row.mode === "cruise") {
    const cruise = db.shipTransit.shipId.find(row.shipId);
    if (
      !cruise ||
      cruise.reason ||
      cruise.systemId !== admission.systemId ||
      row.systemId !== cruise.systemId
    )
      return;
    if (cruise.ending && cruise.ending !== LET_GO) return;
    if (!cruise.ending && (cruise.goalX !== row.x || cruise.goalY !== row.y))
      return;
    return row;
  }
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
    .filter((g) => {
      const look = lookOf(g);
      return (
        !look ||
        gateParts(g.gateId, look, g).every((p) => {
          const stage = db.stationPlanHost.stationId.find(p.stationId)?.stage;
          return stage === "public" || stage === "testers";
        })
      );
    })
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, 8)
    .map((s) => {
      const spec = parseTransitStructureSpec(s.specJson);
      return {
        id: s.gateId,
        x: s.x,
        y: s.y,
        heading: s.heading,
        look: spec.look ?? "",
        factionId: spec.factionPaletteId,
      };
    });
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
      : (db.shipArrivalRocks.shipId.find(row.shipId)?.rocks ?? []);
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
    rocks:
      page < 2
        ? []
        : rocks
            .slice((page - 2) * 32, (page - 1) * 32)
            .map((rock) => ({ ...rock, id: publicRockId(rock.id) })),
  }));
}
