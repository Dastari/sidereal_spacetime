import { publicRockId } from "./public-rock";
import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";
import { depotOf } from "@sidereal/content/star-systems";
import type { StarTraits } from "@sidereal/content/stars";
import { keepClear, rockInStation } from "./station-rocks";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import { stationStructureFor } from "./station-plans";
import {
  bodiesChanged,
  placedCellOf,
  remembers,
  vicinityOf,
} from "./ship-place";
import { markNow, noteChange } from "./view-marks";
import { activeCharacterFor } from "./active-character";
import { spaceVista } from "@sidereal/content/environment";
import { celestialAsset } from "@sidereal/content/celestial-assets";
import { publishZones } from "./zones";
import { planMapGates, type MapGateHooks } from "./system-gates";
import { settledHeight } from "@sidereal/sim/rock-bands";
import {
  chartFor,
  chartLabels,
  mentionedStationPlans,
} from "./chart-visibility";
import { spaceRegion } from "@sidereal/sim/space-background";
import {
  t,
  SenderError,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import {
  mapBodyName,
  mapBodyMetadata,
  newSystemMap,
  systemCenter,
  type FieldAsteroid,
  type MapBody,
  type MapDepot,
  type MapGate,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { generateMapFields } from "@sidereal/sim/system-map";
import {
  neighboringSpatialCells,
  spatialCell,
} from "@sidereal/sim/spatial-cells";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
import {
  nearbyProceduralFieldRocks,
  fieldRockHorizon,
  depleteFieldRock,
  proceduralRocksNear,
  pruneFieldRockStates,
} from "./asteroid-fields";
type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export const systemScapeProjection = t.row("SystemScapeProjection", {
  id: t.string().primaryKey(),
  backgroundId: t.string(),
  regionsJson: t.string(),
});
type Rows = Pick<ReadContext, "db">;
function liveBodies(ctx: Rows, systemId: string): MapBody[] {
  return [...ctx.db.systemBody.by_system.filter(systemId)]
    .filter((b) => b.kind !== "asteroid")
    .map((b) => {
      const m = ctx.db.bodyWorldMotion.bodyId.find(b.id);
      if (!m || m.systemId !== systemId)
        throw Error("Missing celestial motion");
      return {
        ...mapBodyMetadata(b.id),
        appearance: b.appearance,
        seed: b.seed,
        id: b.id,
        name: b.name || mapBodyName(b.id, b.authoredKey),
        kind: b.kind,
        radius: b.radius,
        x: m.x,
        y: m.y,
        height: b.height,
        // Only when it has some: a map without them stays the same text.
        ...(b.starJson ? { star: JSON.parse(b.starJson) as StarTraits } : {}),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
// The first system is older than its map. Until one is saved, this is its sky, and a saved one begins
// with it: changing a planet must not change what everybody sees behind it.
const STARTER_SKY = {
    backgroundId: "orion-veil",
    radius: 76_000_000,
    feather: 2_000_000,
  },
  STARTER_BANK = {
    ...{ id: "orion-bank", shape: "ellipsoid" as const, x: 2000, y: 0 },
    ...{ height: 0, width: 1800, length: 1200, depth: 480, feather: 175 },
    ...{ vertices: [], backgroundId: "veil-expanse" },
  };
// Only presentation geometry, never seed bodies or undiscovered contacts.
const starterScape = {
  id: SHARED_SYSTEM_SEED.systemId,
  backgroundId: STARTER_SKY.backgroundId,
  regionsJson: JSON.stringify({
    center: { x: -15000120, y: 210, height: 0 },
    ...STARTER_SKY,
    fields: [STARTER_BANK],
  }),
};
function liveGates(ctx: Rows, systemId: string): MapGate[] {
  const rows = ctx.db.transitGateStructure?.by_system.filter(systemId);
  if (!rows) return [];
  return [...rows]
    .map((g): MapGate => {
      let look: string | undefined;
      try {
        const spec = JSON.parse(g.specJson) as { look?: unknown };
        if (typeof spec.look === "string" && spec.look) look = spec.look;
      } catch {
        // Ignore malformed specJson in minimal fixtures.
      }
      return {
        id: g.gateId,
        name: g.name,
        x: g.x,
        y: g.y,
        heading: g.heading,
        ...(look ? { look } : {}),
        ...(g.destinationSystemId
          ? { destinationSystemId: g.destinationSystemId }
          : {}),
        ...(g.destinationGateId
          ? { destinationGateId: g.destinationGateId }
          : {}),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
function liveDepots(ctx: Rows, systemId: string): MapDepot[] {
  const depot = depotOf(systemId, (id) =>
    ctx.db.transitGateStructure?.gateId.find(id),
  );
  if (!depot) return [];
  const { gateId: _, ...onMap } = depot;
  return [onMap];
}
function firstMap(ctx: Rows, id: string, bodies: MapBody[]): SystemMapDocument {
  const gates = liveGates(ctx, id),
    depots = liveDepots(ctx, id),
    map: SystemMapDocument = {
      ...newSystemMap(id, bodies),
      name: "Bosona system",
      ...(gates.length ? { gates } : {}),
      ...(depots.length ? { depots } : {}),
    };
  if (id !== starterScape.id) return map;
  const { backgroundId } = STARTER_BANK;
  return {
    ...{ ...map, ...STARTER_SKY },
    zones: [{ name: spaceVista(backgroundId).name, ...STARTER_BANK }],
  };
}
function projection(ctx: Rows, id: string) {
  const stored = ctx.db.systemMapDefinition.id.find(id),
    bodies = liveBodies(ctx, id);
  const doc: SystemMapDocument = stored
    ? JSON.parse(stored.documentJson)
    : firstMap(ctx, id, bodies);
  // The world has the gates, a map only shows them: gates change without their map as well.
  // Also when there are none, so that undo takes away the first one.
  if (ctx.db.transitGateStructure) doc.gates = liveGates(ctx, id);
  const depots = liveDepots(ctx, id);
  if (doc.depots === undefined) {
    if (depots.length) doc.depots = depots;
  }
  // One that went along with its gate.
  else
    doc.depots = doc.depots.map((d) => {
      const live = depots.find((l) => l.id === d.id);
      return live ? { ...d, x: live.x, y: live.y } : d;
    });
  doc.bodies = bodies.map((b) => ({
    ...b,
    name: doc.bodies.find((old) => old.id === b.id)?.name ?? b.name,
    parentId:
      doc.bodies.find((old) => old.id === b.id)?.parentId === undefined
        ? b.parentId
        : doc.bodies.find((old) => old.id === b.id)!.parentId,
  }));
  return {
    id,
    revision: stored?.revision ?? 0n,
    documentJson: JSON.stringify(doc),
  };
}
function activeAdmissions(ctx: ReadContext) {
  const session = ctx.db.activeCharacterSession?.owner?.find(ctx.sender);
  if (session) {
    const row = ctx.db.worldAdmission.characterId.find(session.characterId);
    return row ? [row] : [];
  }
  if (ctx.db.character?.by_owner) {
    const active = activeCharacterFor(ctx.db, ctx.sender);
    if (!active) return [];
    const row = ctx.db.worldAdmission.characterId.find(active.id);
    return row ? [row] : [];
  }
  return [...ctx.db.worldAdmission.by_owner.filter(ctx.sender)];
}
/** The map of a system is large and nearly always the same as the last time.
 * Cache per systemId and guard with a `view_mark` so views skip decoding the
 * whole `system_map_definition` row across the ABI when unchanged (#3084). */
const SCAPE_CACHE_MAX = 64;
const EVICTED_SCAPE_MAX = 1024;
const scapeTopic = (id: string) => "system-scape|" + id;
type MentionedPlans = ReturnType<typeof mentionedStationPlans>;
interface ScapeEntry {
  mark: bigint | undefined;
  missing: boolean;
  json: string;
  backgroundId: string;
  regionsJson: string;
  mentionedPlans: MentionedPlans;
  chartCache: Map<string, string>;
}
interface EvictedScape {
  mark: bigint | undefined;
  missing: boolean;
  len: number;
  h1: number;
  h2: number;
}
const scapeCache = new Map<string, ScapeEntry>();
const evictedScapes = new Map<string, EvictedScape>();
function textFingerprint(text: string): [number, number] {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return [h1 >>> 0, h2 >>> 0];
}
function putScapeCache(id: string, entry: ScapeEntry) {
  evictedScapes.delete(id);
  if (!scapeCache.has(id) && scapeCache.size >= SCAPE_CACHE_MAX) {
    const oldest = scapeCache.entries().next();
    if (!oldest.done) {
      const [oldId, oldEntry] = oldest.value;
      scapeCache.delete(oldId);
      if (oldEntry.mark !== undefined) {
        if (evictedScapes.size >= EVICTED_SCAPE_MAX) {
          const drop = evictedScapes.keys().next();
          if (!drop.done) evictedScapes.delete(drop.value);
        }
        const [h1, h2] = oldEntry.missing
          ? [0, 0]
          : textFingerprint(oldEntry.json);
        evictedScapes.set(oldId, {
          mark: oldEntry.mark,
          missing: oldEntry.missing,
          len: oldEntry.json.length,
          h1,
          h2,
        });
      }
    }
  }
  scapeCache.set(id, entry);
}
export function noteSystemMapChanged(db: object, systemId: string) {
  noteChange(db, scapeTopic(systemId));
}
/** World step (once a second): initializes missing marks after an upgrade and
 * catches any manual SQL edit to `system_map_definition` (including evicted entries). */
export function checkSystemScapes(
  db: Pick<Context["db"], "systemMapDefinition"> & { viewMark?: unknown },
) {
  if (!db.viewMark || !db.systemMapDefinition) return;
  const seen = new Set<string>();
  for (const row of db.systemMapDefinition.iter()) {
    seen.add(row.id);
    const topic = scapeTopic(row.id);
    const mark = markNow(db, topic);
    const cached = scapeCache.get(row.id);
    if (
      mark === undefined ||
      (cached &&
        cached.mark === mark &&
        (cached.missing || cached.json !== row.documentJson))
    ) {
      noteChange(db, topic);
      continue;
    }
    if (!cached && evictedScapes.size) {
      const evicted = evictedScapes.get(row.id);
      if (!evicted) continue;
      if (evicted.mark !== mark) {
        evictedScapes.delete(row.id);
        continue;
      }
      const changed =
        evicted.missing ||
        evicted.len !== row.documentJson.length ||
        (() => {
          const [h1, h2] = textFingerprint(row.documentJson);
          return h1 !== evicted.h1 || h2 !== evicted.h2;
        })();
      if (changed) {
        evictedScapes.delete(row.id);
        noteChange(db, topic);
      }
    }
  }
  for (const [id, cached] of scapeCache) {
    if (seen.has(id) || cached.missing) continue;
    noteChange(db, scapeTopic(id));
  }
  if (evictedScapes.size) {
    for (const [id, evicted] of [...evictedScapes]) {
      if (seen.has(id)) continue;
      evictedScapes.delete(id);
      if (!evicted.missing) noteChange(db, scapeTopic(id));
    }
  }
}
function buildScapeEntry(
  id: string,
  json: string,
  mark: bigint | undefined,
): ScapeEntry {
  const prev = scapeCache.get(id);
  if (prev && !prev.missing && prev.json === json) {
    prev.mark = mark;
    return prev;
  }
  const doc = JSON.parse(json) as SystemMapDocument;
  const regionsJson = JSON.stringify(spaceRegion(doc));
  const entry: ScapeEntry = {
    mark,
    missing: false,
    json,
    backgroundId: doc.backgroundId,
    regionsJson,
    mentionedPlans: mentionedStationPlans(regionsJson),
    chartCache: new Map(),
  };
  putScapeCache(id, entry);
  return entry;
}
function projectScape(ctx: ReadContext, entry: ScapeEntry) {
  const { backgroundId, regionsJson, mentionedPlans, chartCache } = entry;
  // A cached chart may be shared only by accounts with the same omissions.
  const labels = chartLabels(ctx, regionsJson, mentionedPlans);
  if (!labels) return { backgroundId, regionsJson };
  let chart = chartCache.get(labels.key);
  if (!chart) {
    chart = JSON.stringify(chartFor(JSON.parse(regionsJson), labels));
    chartCache.set(labels.key, chart);
  }
  return { backgroundId, regionsJson: chart };
}
export function admittedSystemScapes(ctx: ReadContext) {
  const ids = new Set<string>();
  for (const a of activeAdmissions(ctx)) {
    const actor = ctx.db.character.id.find(a.characterId);
    // Read `ship_place` directly when available so ship renames, refits or
    // flight-binding updates (`aboard|shipId`) never re-run this view.
    const shipSystem =
      ctx.db.shipPlace?.shipId.find(a.shipId)?.systemId ??
      shipMotionOf(ctx.db, a.shipId)?.systemId;
    if (
      actor?.connected &&
      actor.owner.isEqual(ctx.sender) &&
      // Aboard, or on a station with the ship in the same system: the chart is there as well.
      (actor.shipId === a.shipId ||
        ctx.db.stationVisit?.characterId.find(actor.id)) &&
      shipSystem === a.systemId
    )
      ids.add(a.systemId);
  }
  return [...ids].flatMap((id) => systemScape(ctx, id) ?? []);
}
export function systemScape(ctx: ReadContext, id: string) {
  const mark = remembers(ctx.db) ? markNow(ctx.db, scapeTopic(id)) : undefined;
  if (mark !== undefined) {
    const cached = scapeCache.get(id);
    if (cached && cached.mark === mark) {
      if (cached.missing)
        return id === starterScape.id ? starterScape : undefined;
      return { id, ...projectScape(ctx, cached) };
    }
  }
  const row = ctx.db.systemMapDefinition.id.find(id);
  if (!row) {
    if (mark !== undefined) {
      putScapeCache(id, {
        mark,
        missing: true,
        json: "",
        backgroundId: "",
        regionsJson: "",
        mentionedPlans: [],
        chartCache: new Map(),
      });
    }
    return id === starterScape.id ? starterScape : undefined;
  }
  return {
    id,
    ...projectScape(ctx, buildScapeEntry(id, row.documentJson, mark)),
  };
}

/** The rocks of all fields of this map, in place of those that were there. */
export function writeMapFields(
  ctx: Context,
  doc: SystemMapDocument,
  population = generateMapFields(doc),
) {
  for (const row of ctx.db.fieldAsteroid.by_system.filter(doc.id))
    ctx.db.fieldAsteroid.id.delete(row.id);
  for (const rock of population) {
    const cell = spatialCell(rock);
    ctx.db.fieldAsteroid.insert({
      id: `${doc.id}:${rock.id}`,
      systemId: doc.id,
      fieldId: rock.fieldId,
      x: rock.x,
      y: rock.y,
      height: settledHeight(rock.height, rock.radius),
      radius: rock.radius,
      seed: rock.seed,
      resourcesJson: JSON.stringify(rock.resources),
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
    });
  }
}
const MAP_EDITS_MOST = 1000;
/** The map of a system as it is now, with the live places of its bodies. */
export const liveSystemMap = (ctx: Rows, id: string) => projection(ctx, id);
export const systemMapName = (ctx: Rows, id: string): string =>
  (JSON.parse(liveSystemMap(ctx, id).documentJson) as SystemMapDocument).name;
export interface MapBodyArchiveHooks extends MapGateHooks {
  onDeleteBody?: (
    body: Record<string, unknown>,
    motion: Record<string, unknown>,
  ) => void;
  restoreBody?: (id: string) =>
    | {
        body: {
          authoredKey: string;
          name: string;
          massKg: number;
          charted: boolean;
        };
        motion: {
          vx: number;
          vy: number;
          heading: number;
          omega: number;
          serverTick: bigint;
        };
      }
    | undefined;
}
/**
 * A checked map becomes the live one: bodies, rocks, zones, a new revision, and the maps before and
 * after for the record. The caller has asked for the right and knows what is there now.
 */
export function putSystemMap(
  ctx: Context,
  doc: SystemMapDocument,
  editId: string,
  hooks?: MapBodyArchiveHooks,
  /** Only the checks: nothing is written, and the revision is that of now. */
  trial = false,
  /** New rocks that would stand on a ship or a person are taken away, as if they were mined, and come
   * back elsewhere. Otherwise the map is refused. */
  makeRoom = false,
): bigint {
  const { db } = ctx,
    old = db.systemMapDefinition.id.find(doc.id),
    system = db.worldSystem.id.find(doc.id),
    bodies = liveBodies(ctx, doc.id);
  if (!system && [...db.worldSystem.iter()].length >= 32)
    throw new SenderError("System budget exceeded");
  const ships = [...shipMotionsIn(db, doc.id)],
    evas = [...(db.evaBody?.iter() ?? [])].filter((e) => e.systemId === doc.id),
    stations = [...(db.stationPlanHost?.by_system.filter(doc.id) ?? [])]
      .filter((s) => s.stage !== "off")
      .flatMap((host) => {
        const station = stationStructureFor(db, host);
        return station ? [{ host, station }] : [];
      }),
    overShip = (at: MapBody | FieldAsteroid) =>
      ships.some(
        (s) => Math.hypot(s.x - at.x, s.y - at.y, at.height) < at.radius + 100,
      ) ||
      evas.some(
        (e) => Math.hypot(e.x - at.x, e.y - at.y, at.height) < at.radius + 100,
      ),
    overStation = (b: MapBody) =>
      stations.some(
        ({ host, station }) =>
          Math.hypot(stationDistanceM(host, b, station), b.height) <
          b.radius + 100,
      );
  for (const b of doc.bodies) {
    const prior = bodies.find((p) => p.id === b.id);
    const appearance = b.appearance ?? prior?.appearance;
    const asset = appearance ? celestialAsset(appearance) : undefined;
    if (appearance !== prior?.appearance && !asset)
      throw new SenderError("Choose an approved Genesis asset");
    if (asset && (b.kind === "star") !== (asset.kind === "star"))
      throw new SenderError("Genesis asset must match the celestial type");
    if (
      asset?.seed !== undefined &&
      b.seed !== undefined &&
      b.seed !== asset.seed
    )
      throw new SenderError(
        "The authored star uses its fixed composition seed",
      );
    if (
      prior &&
      prior.x === b.x &&
      prior.y === b.y &&
      prior.height === b.height &&
      b.radius <= prior.radius
    )
      continue;
    if (overShip(b))
      throw new SenderError("Celestial edit overlaps a live ship safety area");
    if (overStation(b))
      throw new SenderError("Celestial edit overlaps a live station");
  }
  if ([...db.systemMapEdit.by_system.filter(doc.id)].length >= MAP_EDITS_MOST)
    throw new SenderError(
      "System edit history full; operator archival required",
    );
  const beforeJson = system ? projection(ctx, doc.id).documentJson : "",
    before = beforeJson
      ? (JSON.parse(beforeJson) as SystemMapDocument)
      : undefined,
    space = (d: SystemMapDocument) =>
      JSON.stringify([d.fields, d.zones ?? [], d.radius, systemCenter(d)]),
    // The same fields make the same rocks.
    population =
      before && space(before) === space(doc)
        ? undefined
        : generateMapFields(doc);
  if (population?.some(overShip))
    throw new SenderError("Asteroid field overlaps a live ship safety area");
  // Rocks that are there already are in nobody's way.
  const clear = keepClear(db, doc.id),
    known = new Set(before?.fields.map((f) => JSON.stringify(f))),
    fresh = {
      ...doc,
      fields: doc.fields.filter((f) => !known.has(JSON.stringify(f))),
    },
    inTheWay = [...ships, ...evas].flatMap((s) =>
      proceduralRocksNear(fresh, s, 100, clear),
    );
  if (inTheWay.length && !makeRoom)
    throw new SenderError("Asteroid field overlaps a live ship safety area");
  const writeGates = planMapGates(ctx, doc, hooks);
  if (trial) return old?.revision ?? 0n;
  if (!system)
    db.worldSystem.insert({
      id: doc.id,
      // From revision 2 on a star is a danger to ships, as in every other system.
      seedRevision: 2n,
      seedSha256: "map-authored",
      migrationRevision: 2n,
      lastSimulationTick: 0n,
    });
  for (const { id } of bodies)
    if (!doc.bodies.some((b) => b.id === id)) {
      const oldBody = db.systemBody.id.find(id),
        oldMotion = db.bodyWorldMotion.bodyId.find(id);
      if (oldBody && oldMotion) hooks?.onDeleteBody?.(oldBody, oldMotion);
      db.worldDrift.id.delete(id);
      db.bodyWorldMotion.bodyId.delete(id);
      db.systemBody.id.delete(id);
    }
  for (const b of doc.bodies) {
    const row = db.systemBody.id.find(b.id),
      motion = db.bodyWorldMotion.bodyId.find(b.id),
      cell = spatialCell(b),
      at = {
        ...{ x: b.x, y: b.y },
        ...{ cellX: BigInt(cell.cellX), cellY: BigInt(cell.cellY) },
      };
    if (row && motion) {
      if (row.systemId !== doc.id)
        throw new SenderError(`${b.name} belongs to another system`);
      if (row.kind !== b.kind)
        throw new SenderError(`${b.name} is a ${row.kind} and stays one`);
      db.worldDrift.id.delete(b.id);
      db.systemBody.id.update({
        ...row,
        // Only a name of its own is kept; the known planets have theirs from the content.
        name: b.name === mapBodyName(b.id, row.authoredKey) ? "" : b.name,
        height: b.height,
        radius: b.radius,
        appearance: b.appearance ?? row.appearance,
        seed: b.seed ?? row.seed,
        starJson: b.star ? JSON.stringify(b.star) : "",
      });
      db.bodyWorldMotion.bodyId.update({ ...motion, ...at });
      continue;
    }
    if (row || motion || !b.appearance)
      throw new SenderError(`${b.name} cannot be put into the world`);
    const kept = hooks?.restoreBody?.(b.id);
    db.systemBody.insert({
      ...{ id: b.id, systemId: doc.id, kind: b.kind },
      charted: kept?.body.charted ?? true,
      authoredKey: kept?.body.authoredKey ?? b.name,
      name: kept?.body.name ?? b.name,
      ...{ appearance: b.appearance, seed: b.seed ?? 1 },
      ...{ radius: b.radius, height: b.height },
      massKg: kept?.body.massKg ?? 0,
      starJson: b.star ? JSON.stringify(b.star) : "",
    });
    db.bodyWorldMotion.insert({
      ...{ bodyId: b.id, systemId: doc.id, ...at },
      vx: kept?.motion.vx ?? 0,
      vy: kept?.motion.vy ?? 0,
      heading: kept?.motion.heading ?? 0,
      omega: kept?.motion.omega ?? 0,
      serverTick: kept?.motion.serverTick ?? 0n,
    });
  }
  bodiesChanged(db);
  writeGates?.();
  if (population) writeMapFields(ctx, doc, population);
  pruneFieldRockStates(db, doc.id, new Set(doc.fields.map((f) => f.id)));
  for (const rock of inTheWay)
    depleteFieldRock(
      db,
      doc.id,
      rock,
      ctx.timestamp.microsSinceUnixEpoch,
      doc.fields.find(({ id }) => id === rock.fieldId)?.respawnSeconds,
    );
  const revision = (old?.revision ?? 0n) + 1n,
    row = { id: doc.id, revision, documentJson: JSON.stringify(doc) };
  if (old) db.systemMapDefinition.id.update(row);
  else db.systemMapDefinition.insert(row);
  noteSystemMapChanged(db, doc.id);
  publishZones(ctx, doc, revision);
  db.systemMapEdit.insert({
    id: editId,
    systemId: doc.id,
    principal: ctx.sender,
    revision,
    beforeJson,
    afterJson: row.documentJson,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  return revision;
}
/** The names of the other players who are in a star system now. */
export function othersIn(ctx: Context, systemId: string): string[] {
  return [...ctx.db.worldAdmission.by_system.filter(systemId)]
    .flatMap(({ characterId }) => {
      const c = ctx.db.character.id.find(characterId);
      return c?.connected && !c.owner.isEqual(ctx.sender) ? [c.name] : [];
    })
    .sort();
}
export const nearbyFieldProjection = t.row("NearbyFieldAsteroid", {
  id: t.string().primaryKey(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  height: t.f64(),
  radius: t.f64(),
  seed: t.u32(),
});
/** Resource occurrences remain private until a future scanning/mining permission contract. */
export function nearbyFieldAsteroids(ctx: ReadContext) {
  const result: ReturnType<typeof fieldRocksAt> = [];
  for (const admission of activeAdmissions(ctx)) {
    const actor = ctx.db.character.id.find(admission.characterId),
      ship = shipMotionOf(ctx.db, admission.shipId);
    if (
      !actor?.connected ||
      actor.shipId !== admission.shipId ||
      !actor.owner.isEqual(ctx.sender) ||
      !ship ||
      ship.systemId !== admission.systemId
    )
      continue;
    for (const rock of fieldRocksAt(
      ctx,
      ship.systemId,
      vicinityOf(ctx.db, ship),
    )) {
      rock.id = publicRockId(rock.id);
      result.push(rock);
    }
  }
  return result;
}
export function fieldRocksAt(
  ctx: ReadContext,
  systemId: string,
  from: { x: number; y: number },
) {
  const result: {
    id: string;
    systemId: string;
    x: number;
    y: number;
    height: number;
    radius: number;
    seed: number;
    distSq: number;
  }[] = [];
  const inStation = rockInStation(ctx.db, ctx.sender, systemId);
  const lookout = fieldRockHorizon(ctx.db, systemId, from);
  // Legacy fields have rows. Use their actual bounds so a map with
  // only procedural fields needs no legacy rock lookups.
  const legacy = lookout.compiled?.legacy;
  const cells = new Map<string, { cellX: number; cellY: number }>();
  for (const { field, bounds } of legacy ?? [])
    for (const cell of lookout.cellsFor(bounds, field.maxRadius))
      cells.set(cell.cellX + "," + cell.cellY, cell);
  const table = ctx.db.fieldAsteroid;
  const search = legacy
    ? cells.values()
    : neighboringSpatialCells(placedCellOf(from)?.() ?? spatialCell(from));
  for (const { cellX, cellY } of search)
    for (const rock of table.by_cell.filter([
      systemId,
      BigInt(cellX),
      BigInt(cellY),
    ])) {
      if (lookout.sees(rock) && !inStation(rock))
        result.push({
          id: rock.id,
          systemId: rock.systemId,
          x: rock.x,
          y: rock.y,
          height: rock.height,
          radius: rock.radius,
          seed: rock.seed,
          distSq: (rock.x - from.x) ** 2 + (rock.y - from.y) ** 2,
        });
    }
  // Procedural fields generate deterministically on demand with zero static rows.
  for (const rock of nearbyProceduralFieldRocks(
    ctx.db,
    systemId,
    from,
    inStation,
    lookout,
  )) {
    result.push({
      id: rock.id,
      systemId: systemId,
      x: rock.x,
      y: rock.y,
      height: rock.height,
      radius: rock.radius,
      seed: rock.seed,
      distSq: (rock.x - from.x) ** 2 + (rock.y - from.y) ** 2,
    });
  }
  return result
    .sort((a, b) => a.distSq - b.distSq || a.id.localeCompare(b.id))
    .slice(0, 128)
    .map(({ distSq: _distSq, ...row }) => row);
}
