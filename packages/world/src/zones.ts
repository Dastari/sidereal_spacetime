import { chartLabels } from "./chart-visibility";
import { newSystemMap, mapBodyName } from "@sidereal/content/system-map";
import type { ReducerCtx, ViewCtx, InferSchema } from "spacetimedb/server";
import type world from "./index";
import type { SystemMapDocument } from "@sidereal/content/system-map";
import {
  compileZones,
  zoneMembership,
  zoneChanges,
  sweepZones,
  ZONE_LIMITS,
  type CompiledZone,
  type ZoneChange,
  type ZoneWork,
} from "@sidereal/sim/zones";
import { areaHazards, fullAreaAmbience } from "@sidereal/content/ambience";
import { areaHazard, type Hazard } from "@sidereal/sim/area-hazards";
import { areaRules, NO_AREA_RULES } from "@sidereal/sim/area-rules";
import type { MotionSegment } from "@sidereal/sim/collision";
import { fieldInteriorDistance } from "@sidereal/sim/space-background";
import type { ShipMotionRow } from "./shared-world";
import { ownWorldAdmission } from "./shared-world-views";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
interface Transition extends ZoneChange {
  segment: number;
  sequence: string;
  tick: string;
  reason: string;
  mapRevision: string;
}
const PARSED_ZONES = new Map<string, CompiledZone[]>();
function compiledZonesFor(
  systemId: string,
  rows: readonly { id: string; revision: bigint; definitionJson: string }[],
): CompiledZone[] {
  const key =
    systemId + "|" + rows.map((r) => `${r.id}:${r.revision}`).join(",");
  const cached = PARSED_ZONES.get(key);
  if (cached) return cached;
  if (PARSED_ZONES.size >= 32) PARSED_ZONES.clear();
  const zones = rows
    .map((r) => JSON.parse(r.definitionJson) as CompiledZone)
    .sort(
      (a, b) => a.level - b.level || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  PARSED_ZONES.set(key, zones);
  return zones;
}
function planState(
  ctx: Context,
  systemId: string,
  ship: Pick<ShipMotionRow, "shipId" | "x" | "y">,
  zones: CompiledZone[],
  revision: bigint,
  trace: readonly MotionSegment[],
  tick: bigint,
  reason: string,
  work: ZoneWork,
  priorZones: CompiledZone[] = zones,
) {
  const old = ctx.db.shipZoneState.shipId.find(ship.shipId);
  let active: string[] =
    old && old.systemId === systemId
      ? JSON.parse(old.activeJson)
      : zoneMembership(zones, { ...ship, height: 0 });
  let sequence = old?.sequence ?? 0n;
  let segment = 0;
  const pending: (Omit<
    Transition,
    "sequence" | "tick" | "mapRevision"
  > | null)[] = [];
  const append = (changes: ZoneChange[], why: string) => {
    for (const c of changes) {
      if (why === "movement" && c.fraction === 0 && !c.entered) {
        let prior = -1;
        for (let i = pending.length - 1; i >= 0; i--) {
          const e = pending[i];
          if (
            e?.segment === segment - 1 &&
            e.reason === "movement" &&
            e.fraction === 1 &&
            e.entered &&
            e.zoneId === c.zoneId
          ) {
            prior = i;
            break;
          }
        }
        if (prior >= 0) {
          pending[prior] = null;
          continue;
        }
      }
      pending.push({ ...c, segment, reason: why });
    }
  };
  const initial = zoneMembership(zones, { ...ship, height: 0 });
  append(
    zoneChanges(
      [
        ...priorZones,
        ...zones.filter((z) => !priorZones.some((p) => p.id === z.id)),
      ],
      active,
      initial,
      0,
    ),
    reason,
  );
  active = initial;
  for (const s of trace) {
    if (s.bodyId !== ship.shipId) continue;
    segment++;
    if (s.kind === "correction") {
      const next = zoneMembership(zones, { ...s.to, height: 0 });
      append(zoneChanges(zones, active, next), "physics-correction");
      active = next;
    } else {
      const result = sweepZones(
        zones,
        { ...s.from, height: 0 },
        { ...s.to, height: 0 },
        active,
        work,
      );
      append(result.changes, "movement");
      active = result.active;
    }
  }
  const hasEvents = pending.some(Boolean);
  const activeJson = JSON.stringify(active);
  if (
    !hasEvents &&
    old &&
    old.systemId === systemId &&
    old.mapRevision === revision &&
    old.sequence === sequence &&
    old.activeJson === activeJson
  )
    return undefined;
  let history: Transition[] = old ? JSON.parse(old.transitionsJson) : [];
  for (const event of pending)
    if (event) {
      sequence++;
      history.push({
        ...event,
        sequence: sequence.toString(),
        tick: tick.toString(),
        mapRevision: revision.toString(),
      });
    }
  if (history.length > ZONE_LIMITS.history)
    history = history.slice(-ZONE_LIMITS.history);
  return {
    shipId: ship.shipId,
    systemId,
    mapRevision: revision,
    stateRevision: (old?.stateRevision ?? 0n) + 1n,
    sequence,
    earliestSequence: history.length
      ? BigInt(history[0].sequence)
      : sequence + 1n,
    activeJson,
    transitionsJson: JSON.stringify(history),
  };
}
function write(ctx: Context, row: NonNullable<ReturnType<typeof planState>>) {
  if (ctx.db.shipZoneState.shipId.find(row.shipId))
    ctx.db.shipZoneState.shipId.update(row);
  else ctx.db.shipZoneState.insert(row);
}
export function publishZones(
  ctx: Context,
  doc: SystemMapDocument,
  revision: bigint,
) {
  const zones = compileZones(doc),
    tick = ctx.timestamp.microsSinceUnixEpoch / 50000n;
  const priorZones = [...ctx.db.systemZone.by_system.filter(doc.id)].map(
    (r) => JSON.parse(r.definitionJson) as CompiledZone,
  );
  const work = { remaining: 6_000_000 };
  const plans = [...shipMotionsIn(ctx.db, doc.id)].map((ship) =>
    planState(
      ctx,
      doc.id,
      ship,
      zones,
      revision,
      [],
      tick,
      "map-edit",
      work,
      priorZones,
    ),
  );
  // A strike already has a target during its 1.5 second warning. Turning off its
  // source cancels that warning and hit, without touching an overlapping storm.
  if (ctx.db.shipLightning?.count()) {
    const active = new Set(
      zones
        .filter((z) => !z.root && areaHazards(z.ambience)?.strikes)
        .map((z) => z.id),
    );
    const removed = new Set(
      priorZones
        .filter((z) => !active.has(z.id))
        .map((z) => JSON.stringify([doc.id, z.id])),
    );
    for (const strike of [...ctx.db.shipLightning.iter()])
      if (!strike.result && removed.has(strike.zoneKey))
        ctx.db.shipLightning.shipId.delete(strike.shipId);
  }
  for (const old of ctx.db.systemZone.by_system.filter(doc.id))
    ctx.db.systemZone.id.delete(old.id);
  for (const z of zones)
    ctx.db.systemZone.insert({
      id: JSON.stringify([doc.id, z.id]),
      systemId: doc.id,
      zoneId: z.id,
      revision,
      definitionJson: JSON.stringify(z),
    });
  for (const row of plans) if (row) write(ctx, row);
}
/** Called only with accepted solver traces. All plans are prepared before database writes. */
export function stepZones(
  ctx: Context,
  systemId: string,
  ships: readonly ShipMotionRow[],
  trace: readonly MotionSegment[],
  tick: bigint,
): boolean {
  const rows = [...ctx.db.systemZone.by_system.filter(systemId)];
  if (!rows.length) {
    const map = ctx.db.systemMapDefinition.id.find(systemId);
    if (!map) {
      const bodies = [...ctx.db.systemBody.by_system.filter(systemId)]
        .filter((b) => b.kind !== "asteroid")
        .map((b) => {
          const motion = ctx.db.bodyWorldMotion.bodyId.find(b.id)!;
          return {
            id: b.id,
            name: b.name || mapBodyName(b.id, b.authoredKey || b.id),
            kind: b.kind,
            radius: b.radius,
            x: motion.x,
            y: motion.y,
            height: b.height,
          };
        });
      const doc = newSystemMap(systemId, bodies);
      doc.name = "System " + systemId.slice(0, 60);
      publishZones(ctx, doc, 0n);
    } else publishZones(ctx, JSON.parse(map.documentJson), map.revision);
    return stepZones(ctx, systemId, ships, trace, tick);
  }
  const zones = compiledZonesFor(systemId, rows);
  const traceByBody = new Map<string, MotionSegment[]>();
  for (const seg of trace) {
    let list = traceByBody.get(seg.bodyId);
    if (!list) {
      list = [];
      traceByBody.set(seg.bodyId, list);
    }
    list.push(seg);
  }
  const emptyTrace: readonly MotionSegment[] = [];
  const work = { remaining: 6_000_000 };
  const plans = ships.map((ship) =>
    planState(
      ctx,
      systemId,
      ship,
      zones,
      rows[0].revision,
      traceByBody.get(ship.shipId) ?? emptyTrace,
      tick,
      "reconcile",
      work,
    ),
  );
  for (const row of plans) if (row) write(ctx, row);
  return plans.some(Boolean);
}
const AREA_HAZARDS = new WeakMap<CompiledZone[], Hazard[]>();
/** The areas of a system that harm ships. What is said of a whole system never does. */
export function areaHazardsOf(
  db: Pick<ReadContext["db"], "systemZone">,
  systemId: string,
): Hazard[] {
  const zones = compiledZonesFor(systemId, [
    ...db.systemZone.by_system.filter(systemId),
  ]);
  let found = AREA_HAZARDS.get(zones);
  if (!found) {
    found = zones.flatMap((z) => {
      const own = z.root ? undefined : areaHazards(z.ambience);
      return own ? [areaHazard(z, own)] : [];
    });
    AREA_HAZARDS.set(zones, found);
  }
  return found;
}
/** The areas that harm all the time, as circles round them: what flies by itself goes round. One that holds
 * the ship or its goal is no obstacle, else it could never leave or arrive. */
export function harmfulAreas(
  db: Pick<ReadContext["db"], "systemZone">,
  systemId: string,
  inside: readonly { x: number; y: number }[],
) {
  const hazards = new Map(areaHazardsOf(db, systemId).map((h) => [h.id, h]));
  if (!hazards.size) return [];
  return compiledZonesFor(systemId, [
    ...db.systemZone.by_system.filter(systemId),
  ]).flatMap((z) => {
    if (!hazards.get(z.id)?.harm || z.band || Math.abs(z.height) >= z.depth / 2)
      return [];
    const radius = z.vertices.length
      ? Math.max(...z.vertices.map((v) => Math.hypot(v.x, v.y)))
      : z.shape === "box"
        ? Math.hypot(z.width, z.length) / 2
        : Math.max(z.width, z.length) / 2;
    return inside.some((p) => Math.hypot(p.x - z.x, p.y - z.y) <= radius)
      ? []
      : [{ x: z.x, y: z.y, radius, name: z.name }];
  });
}
/** A scanner samples the field at both ends of the return. Rocks and
 * loose cargo have no ship zone row. Keep the same band and priority rules. */
export function sensorShareAt(db: ReadContext["db"], systemId: string) {
  const zones = compiledZonesFor(systemId, [
    ...db.systemZone.by_system.filter(systemId),
  ]);
  const ruled = zones.filter(
    (z) =>
      z.ambience &&
      fullAreaAmbience(z.ambience).rules?.sensorShare !== undefined,
  );
  return ({ x, y }: { x: number; y: number }) => {
    if (!ruled.length) return 1;
    const point = { x, y, height: 0 };
    return areaRules(
      ruled.filter((z) => !z.band || fieldInteriorDistance(z, point) > 0),
      zoneMembership(zones, point),
    ).sensorShare;
  };
}

/** Reads the rules of the areas a ship is in (`ambience.rules`). Made anew for each step or view, because it
 * reads the areas of a system once. */
export function areaRulesReader(db: ReadContext["db"]) {
  const ruled = new Map<string, CompiledZone[]>();
  return ({
    shipId,
    systemId,
    x,
    y,
  }: Pick<ShipMotionRow, "shipId" | "systemId" | "x" | "y">) => {
    let zones = ruled.get(systemId);
    if (!zones) {
      zones = compiledZonesFor(systemId, [
        ...db.systemZone.by_system.filter(systemId),
      ]).filter((z) => z.ambience && fullAreaAmbience(z.ambience).rules);
      ruled.set(systemId, zones);
    }
    const state = zones.length && db.shipZoneState.shipId.find(shipId);
    if (!state || state.systemId !== systemId) return NO_AREA_RULES;
    const active = JSON.parse(state.activeJson) as string[];
    return areaRules(
      // The box of a belt also holds what it goes round.
      zones.filter(
        (z) => !z.band || fieldInteriorDistance(z, { x, y, height: 0 }) > 0,
      ),
      active,
    );
  };
}
export function ownShipZones(ctx: ReadContext) {
  const result = [];
  for (const admission of ownWorldAdmission(ctx)) {
    const motion = shipMotionOf(ctx.db, admission.shipId),
      row = ctx.db.shipZoneState.shipId.find(admission.shipId);
    if (
      row &&
      motion?.systemId === admission.systemId &&
      row.systemId === admission.systemId
    ) {
      const labels = chartLabels(ctx, row.activeJson + row.transitionsJson);
      if (!labels) result.push(row);
      else
        result.push({
          ...row,
          activeJson: JSON.stringify(
            (JSON.parse(row.activeJson) as string[]).map(labels.id),
          ),
          transitionsJson: JSON.stringify(
            (JSON.parse(row.transitionsJson) as Transition[]).map((t) => ({
              ...t,
              zoneId: labels.id(t.zoneId),
            })),
          ),
        });
    }
  }
  return result;
}
