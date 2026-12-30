import { publicRockId, rockFieldAlias } from "./public-rock";
import { isGoodOpen } from "@sidereal/content/technology";
import { veinGrades } from "@sidereal/content/material-grades";
import { perEconomy } from "@sidereal/content/economy-factors";
import { FIELDS as FIELD_RULES } from "@sidereal/content/economy-private";
/**
 * Server authority for procedural asteroid field entities (#1180, #1045):
 * - Caches compiled procedural fields per (systemId, map revision) to avoid per-tick JSON.parse.
 * - Generates nearby rocks strictly on demand from (field + seed + 400 m spatial cell).
 * - Stores DB rows ONLY for touched rocks (`asteroid_rock_state`): zero writes while idle.
 * - Feeds only flight-plane rocks near active ships into `stepSystemSpace`, strictly inside
 *   the remaining 64-body contact-island budget (#361, #1169).
 */
import { keepClear, type KeepClear, type KeepClearDb } from "./station-rocks";
import {
  DEFAULT_FIELD_RESPAWN_SECONDS,
  isProceduralField,
  type AsteroidField,
  type MapBody,
  type ProceduralFieldRock,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import {
  FIELD_LIMITS,
  fieldRocksInCell,
  fieldWorldBounds,
  relocatedFieldRock,
  type FieldWorldBounds,
} from "@sidereal/sim/asteroid-fields";
import type { RigidBody } from "@sidereal/sim/collision";
import {
  neighboringSpatialCells,
  SPATIAL_CELL_WIDTH_METERS,
  SPACE_DISCOVERY_RADIUS_METERS,
  spatialCell,
  withinSpaceDiscovery,
} from "@sidereal/sim/spatial-cells";
import { MINING_LIMITS, veinAppearanceForMaterial } from "@sidereal/sim/mining";
import { CARVING, isMassive } from "@sidereal/sim/rock-carving";
import { cellAt, cellOnLine } from "@sidereal/sim/rock-pieces";
import type { SpaceMover } from "./shared-world-physics";
import {
  MAX_INTERIOR_ROCK_RADIUS,
  giantById,
  giantsAlong,
  sightPastGiants,
  type GiantReadDb,
} from "./giant-asteroids";
import { placedCellOf, remembers } from "./ship-place";
import { markNow } from "./view-marks";
import {
  cutRockPiece,
  findRockPiece,
  forgetRockPieces,
  isPieceId,
  mineralsOf,
  pieceAsRock,
  rockPiecesIn,
  solidBody,
  solidForm,
  type PieceReadDb,
  type PieceWriteDb,
} from "./rock-pieces";
import {
  amountsSeen,
  oreSeen,
  withContents,
  type SecretDb,
} from "./rock-secrets";
import { rockSightM } from "@sidereal/sim/rock-horizon";
import { prepareFogDensity } from "@sidereal/sim/ambience";
import { spaceRegion } from "@sidereal/sim/space-background";
import { rowsOfStep } from "./step-memory";
import { onPlane, ROCK_BANDS } from "@sidereal/sim/rock-bands";

/** Static obstacle mass matching `stationRigidBody` so ships deflect off rocks without moving them. */
const ROCK_OBSTACLE_MASS_KG = 1e12;
/** No field grows faster than this. */
const MICROS_MIN = BigInt(FIELD_LIMITS.minRespawnSeconds) * 1_000_000n;
/** Rocks further than this clearance from every active mover stay out of the contact solver. */
export const FIELD_PHYSICS_RANGE_M = 220;

export interface TouchedRockVein {
  selected?: number;
  index: number;
  materialId: string;
  remainingUnits: number;
  cutUnits: number;
}

export interface AsteroidRockStateRow {
  rockId: string;
  systemId: string;
  fieldId: string;
  cellX: bigint;
  cellY: bigint;
  veinsJson: string;
  depleted: boolean;
  depletedUntilMicros: bigint;
  respawnCount: number;
  findClaimed: boolean;
  updatedMicros: bigint;
  cellsLeft: string;
}

export interface FieldReadDb
  extends PieceReadDb, KeepClearDb, SecretDb, GiantReadDb {
  systemMapDefinition?: {
    id: {
      find(
        id: string,
      ):
        | { id: string; revision: bigint; documentJson: string }
        | null
        | undefined;
    };
  };
  asteroidRockState?: {
    count?(): bigint;
    rockId: {
      find(id: string): AsteroidRockStateRow | null | undefined;
    };
    by_system: {
      filter(systemId: string): Iterable<AsteroidRockStateRow>;
    };
    by_field?: {
      filter(key: [string, string]): Iterable<AsteroidRockStateRow>;
    };
    by_cell?: {
      filter(key: [string, bigint, bigint]): Iterable<AsteroidRockStateRow>;
    };
  };
}

export interface FieldWriteDb
  extends Omit<FieldReadDb, "asteroidRockPiece">, PieceWriteDb {
  asteroidRockState: {
    rockId: {
      find(id: string): AsteroidRockStateRow | null | undefined;
      update(row: AsteroidRockStateRow): unknown;
      delete(id: string): unknown;
    };
    insert(row: AsteroidRockStateRow): unknown;
    by_system: {
      filter(systemId: string): Iterable<AsteroidRockStateRow>;
    };
    by_field: {
      filter(key: [string, string]): Iterable<AsteroidRockStateRow>;
    };
  };
}

interface CompiledFieldEntry {
  readonly field: AsteroidField;
  readonly bounds: FieldWorldBounds;
}

/** Can a rock of this field lie at the height of the ships? */
const reachesPlane = ({ field, bounds }: CompiledFieldEntry) =>
  isMassive(field.maxRadius) ||
  (bounds.minH <= ROCK_BANDS.hullM && bounds.maxH >= -ROCK_BANDS.hullM);

interface CompiledSystemFields {
  mark?: bigint;
  readonly tuning: string;
  readonly revision: bigint;
  readonly documentJson: string;
  /** Stations and gates have no rock near them. */
  readonly clear: KeepClear;
  readonly bodies: ReadonlyMap<string, MapBody>;
  readonly fields: readonly CompiledFieldEntry[];
  readonly maxRockRadius: number;
  readonly legacy: readonly CompiledFieldEntry[];
  fogAt(point: { x: number; y: number }): number;
  readonly cellCache: Map<string, readonly ProceduralFieldRock[]>;
}

const fieldTuning = perEconomy(() =>
  JSON.stringify([FIELD_RULES, isGoodOpen("titanium-ore")]),
);
const FIELD_CACHE = new Map<string, CompiledSystemFields>();
const MAX_CACHE_SYSTEMS = 32;
const MAX_CACHED_CELLS_PER_SYSTEM = 1024;

export function clearCompiledFieldCache() {
  FIELD_CACHE.clear();
}

function cachedFieldRocksInCell(
  compiled: CompiledSystemFields,
  entry: CompiledFieldEntry,
  systemId: string,
  cellX: number,
  cellY: number,
): readonly ProceduralFieldRock[] {
  const key = `${entry.field.id}:${cellX},${cellY}`;
  const hit = compiled.cellCache.get(key);
  if (hit !== undefined) return hit;
  const rocks = fieldRocksInCell(entry.field, compiled.bodies, cellX, cellY, {
    systemId,
    bounds: entry.bounds,
  }).flatMap((rock) =>
    compiled.clear.blocks(rock)
      ? []
      : // What the field draws for it here everybody could work out. See `rock-secrets.ts`.
        [{ ...rock, veins: [], find: undefined }],
  );
  if (compiled.cellCache.size >= MAX_CACHED_CELLS_PER_SYSTEM) {
    compiled.cellCache.clear();
  }
  compiled.cellCache.set(key, rocks);
  return rocks;
}

const FIELDS = Symbol("compiled fields");
/** The map of a system is one long document and every moving ship asks for it, so a world step reads
 * it once (#616). No step writes a map after its first ship has moved. */
function compiledFieldsFor(
  db: FieldReadDb,
  systemId: string,
): CompiledSystemFields | undefined {
  const known = rowsOfStep(
    db,
    FIELDS,
    () => new Map<string, CompiledSystemFields | undefined>(),
  );
  if (!known) return readFields(db, systemId);
  if (!known.has(systemId)) known.set(systemId, readFields(db, systemId));
  return known.get(systemId);
}
function readFields(
  db: FieldReadDb,
  systemId: string,
): CompiledSystemFields | undefined {
  const cached = FIELD_CACHE.get(systemId),
    clear = keepClear(db, systemId),
    tuning = fieldTuning();
  const mark = remembers(db)
    ? markNow(db, "system-scape|" + systemId)
    : undefined;
  if (
    cached &&
    mark !== undefined &&
    cached.mark === mark &&
    cached.tuning === tuning &&
    cached.clear.key === clear.key
  ) {
    return cached;
  }
  const row = db.systemMapDefinition?.id.find(systemId);
  if (!row) {
    FIELD_CACHE.delete(systemId);
    return undefined;
  }
  if (
    cached &&
    cached.tuning === tuning &&
    cached.revision === row.revision &&
    cached.documentJson === row.documentJson &&
    cached.clear.key === clear.key
  ) {
    if (mark !== undefined) cached.mark = mark;
    return cached;
  }
  let doc: SystemMapDocument;
  try {
    doc = JSON.parse(row.documentJson) as SystemMapDocument;
  } catch {
    return undefined;
  }
  const bodies = new Map<string, MapBody>(
    (doc.bodies ?? []).map((b) => [b.id, b]),
  );
  const fields: CompiledFieldEntry[] = [],
    legacy: CompiledFieldEntry[] = [];
  let maxRockRadius = 0;
  for (const field of doc.fields ?? []) {
    if (!isProceduralField(field)) {
      legacy.push({ field, bounds: fieldWorldBounds(field, bodies) });
      continue;
    }
    const adjusted = {
      ...field,
      materials: field.materials
        ?.filter((m) => isGoodOpen(m.materialId))
        .map((m) => ({
          ...m,
          chancePct: Math.min(
            100,
            m.chancePct *
              FIELD_RULES.veins *
              (m.materialId === "copper-ore" ? FIELD_RULES.copper : 1),
          ),
          richness: {
            small: m.richness.small * FIELD_RULES.richness,
            medium: m.richness.medium * FIELD_RULES.richness,
            large: m.richness.large * FIELD_RULES.richness,
          },
        })),
      finds: field.finds?.map((f) => ({
        ...f,
        chancePct: Math.min(
          100,
          f.chancePct * FIELD_RULES.finds * FIELD_RULES.findsByRarity[f.rarity],
        ),
      })),
    };
    fields.push({ field: adjusted, bounds: fieldWorldBounds(field, bodies) });
    if (field.maxRadius > maxRockRadius) maxRockRadius = field.maxRadius;
  }
  let ambience: ReturnType<typeof prepareFogDensity> | undefined;
  const compiled: CompiledSystemFields = {
    mark,
    legacy,
    fogAt(p) {
      ambience ??= prepareFogDensity(spaceRegion(doc));
      return ambience({ x: p.x, y: p.y, height: 0 });
    },
    tuning,
    revision: row.revision,
    documentJson: row.documentJson,
    clear,
    bodies,
    fields,
    maxRockRadius,
    cellCache: new Map(),
  };
  if (FIELD_CACHE.size >= MAX_CACHE_SYSTEMS) FIELD_CACHE.clear();
  FIELD_CACHE.set(systemId, compiled);
  return compiled;
}

/** Resolve a generated rock against sparse touched-rock state (returns undefined if depleted). */
function applyRockState(
  field: AsteroidField,
  { bodies, clear }: CompiledSystemFields,
  rock: ProceduralFieldRock,
  state: AsteroidRockStateRow | null | undefined,
): ProceduralFieldRock | undefined {
  if (!state) return rock;
  if (state.depleted) return undefined;
  if (state.respawnCount > 0) {
    const moved = relocatedFieldRock(field, bodies, rock, state.respawnCount);
    return clear.blocks(moved) ? undefined : moved;
  }
  return rock;
}

/** Resolve a deterministic procedural rock by its `rockId` (`${systemId}:${fieldId}:${cellX}:${cellY}:${slot}`). */
export function parseProceduralRockId(rockId: string):
  | {
      systemId: string;
      fieldId: string;
      cellX: number;
      cellY: number;
      slot: number;
    }
  | undefined {
  const parts = rockId.split(":");
  if (parts.length < 5) return undefined;
  const slot = Number(parts[parts.length - 1]);
  const cellY = Number(parts[parts.length - 2]);
  const cellX = Number(parts[parts.length - 3]);
  if (
    !Number.isInteger(slot) ||
    !Number.isInteger(cellX) ||
    !Number.isInteger(cellY)
  )
    return undefined;
  const systemId = parts[0]!;
  const fieldId = parts.slice(1, parts.length - 3).join(":");
  if (!systemId || !fieldId) return undefined;
  return { systemId, fieldId, cellX, cellY, slot };
}

export interface ResolvedProceduralRock {
  /** Interior pieces have their own veins and no map field. */
  readonly field?: AsteroidField;
  readonly rock: ProceduralFieldRock;
  readonly state: AsteroidRockStateRow | null | undefined;
}

/**
 * Look up a procedural field rock, or a piece of one, by its id in O(1) cell work.
 * Returns undefined if the rock does not exist or is currently depleted.
 */
export function resolveProceduralFieldRock(
  db: FieldReadDb,
  systemId: string,
  rockId: string,
): ResolvedProceduralRock | undefined {
  // Restore the server key before any piece, cell, scan or depletion lookup.
  // Old clients and simulation callers still use the original id.
  if (rockId.startsWith(systemId + ":@")) {
    const end = rockId.indexOf(":", systemId.length + 1);
    if (end < 0) return undefined;
    const alias = rockId.slice(systemId.length + 1, end);
    const entry = compiledFieldsFor(db, systemId)?.fields.find(
      ({ field }) => rockFieldAlias(field.id) === alias,
    );
    if (!entry) return undefined;
    rockId = systemId + ":" + entry.field.id + rockId.slice(end);
  }
  if (isPieceId(rockId)) {
    const piece = findRockPiece(db, systemId, rockId);
    if (!piece || piece.rock.fieldId.startsWith("in:")) return piece;
    const field = compiledFieldsFor(db, systemId)?.fields.find(
      (e) => e.field.id === piece.rock.fieldId,
    )?.field;
    return field && { field, ...piece };
  }
  const parsed = parseProceduralRockId(rockId);
  if (!parsed || parsed.systemId !== systemId) return undefined;
  const compiled = compiledFieldsFor(db, systemId);
  if (!compiled) return undefined;
  const entry = compiled.fields.find((e) => e.field.id === parsed.fieldId);
  if (!entry) return undefined;
  const rocks = cachedFieldRocksInCell(
    compiled,
    entry,
    systemId,
    parsed.cellX,
    parsed.cellY,
  );
  const base = rocks.find((r) => r.id === rockId);
  if (!base) return undefined;
  const state = db.asteroidRockState?.rockId.find(rockId);
  const rock = applyRockState(entry.field, compiled, base, state);
  if (!rock) return undefined;
  return {
    field: entry.field,
    rock: withContents(db, entry.field, rock, state),
    state,
  };
}

/** Authoritative remaining vein state for a procedural rock (clamped strictly to generated totals). */
export function readRockVeins(
  rock: ProceduralFieldRock,
  state: AsteroidRockStateRow | null | undefined,
): TouchedRockVein[] {
  let saved: TouchedRockVein[] | undefined;
  if (state && state.veinsJson && state.veinsJson !== "[]") {
    try {
      const parsed = JSON.parse(state.veinsJson);
      if (Array.isArray(parsed)) saved = parsed as TouchedRockVein[];
    } catch {
      saved = undefined;
    }
  }
  const byIndex = new Map<number, TouchedRockVein>(
    (saved ?? []).map((v) => [v.index, v]),
  );
  return rock.veins.map((v) => {
    const row = byIndex.get(v.index);
    const remaining =
      row && row.materialId === v.materialId
        ? Math.max(0, Math.min(v.totalUnits, Math.floor(row.remainingUnits)))
        : v.totalUnits;
    const cut = Math.max(0, v.totalUnits - remaining);
    const selected = Math.min(
      remaining,
      row?.selected ??
        (isPieceId(rock.id)
          ? 0
          : veinGrades(rock.fieldId, v.materialId, v.totalUnits)[2]),
    );
    return {
      index: v.index,
      materialId: v.materialId,
      remainingUnits: remaining,
      cutUnits: cut,
      ...(selected || row?.selected !== undefined ? { selected } : {}),
    };
  });
}

function relocatedRocksInCell(
  db: FieldReadDb,
  compiled: CompiledSystemFields,
  systemId: string,
  cellX: number,
  cellY: number,
): ProceduralFieldRock[] {
  const byCell = db.asteroidRockState?.by_cell;
  if (!byCell) return [];
  const out: ProceduralFieldRock[] = [];
  for (const state of byCell.filter([systemId, BigInt(cellX), BigInt(cellY)])) {
    if (state.depleted || state.respawnCount <= 0) continue;
    const parsed = parseProceduralRockId(state.rockId);
    if (!parsed) continue;
    const entry = compiled.fields.find((e) => e.field.id === parsed.fieldId);
    if (!entry) continue;
    const base = cachedFieldRocksInCell(
      compiled,
      entry,
      systemId,
      parsed.cellX,
      parsed.cellY,
    ).find((r) => r.id === state.rockId);
    if (!base) continue;
    const relocated = relocatedFieldRock(
      entry.field,
      compiled.bodies,
      base,
      state.respawnCount,
    );
    if (!compiled.clear.blocks(relocated)) out.push(relocated);
  }
  return out;
}

/** An observer only gains distant silhouettes. All other rock views,
 * including surveys of ore and cut surfaces, use the old eye check. */
export function fieldRockHorizon(
  db: FieldReadDb,
  systemId: string,
  observer: { x: number; y: number },
) {
  const compiled = compiledFieldsFor(db, systemId);
  const through = sightPastGiants(db, systemId, () => observer, true);
  let mist: number | undefined;
  const density = () => (mist ??= compiled?.fogAt(observer) ?? 0);
  const horizon = (radius: number) =>
    rockSightM(radius) > SPACE_DISCOVERY_RADIUS_METERS
      ? rockSightM(radius, density())
      : SPACE_DISCOVERY_RADIUS_METERS;
  const sees = (rock: { x: number; y: number; radius: number }) => {
    if (withinSpaceDiscovery(observer, rock)) return !through || through(rock);
    const dx = observer.x - rock.x,
      dy = observer.y - rock.y,
      d2 = dx * dx + dy * dy;
    return (
      d2 <= horizon(rock.radius) ** 2 &&
      d2 <= rockSightM(rock.radius, compiled?.fogAt(rock)) ** 2 &&
      (!through || through(rock))
    );
  };
  const here = placedCellOf(observer)?.() ?? spatialCell(observer);
  function cellsFor(
    bounds: Pick<FieldWorldBounds, "minX" | "minY" | "maxX" | "maxY">,
    maxRadius: number,
  ) {
    const W = SPATIAL_CELL_WIDTH_METERS;
    const far = rockSightM(maxRadius);
    if (
      (here.cellX + 1) * W + far < bounds.minX ||
      here.cellX * W - far > bounds.maxX ||
      (here.cellY + 1) * W + far < bounds.minY ||
      here.cellY * W - far > bounds.maxY
    )
      return [];
    const range = horizon(maxRadius),
      x0 = Math.floor(Math.max(observer.x - range, bounds.minX) / W),
      x1 = Math.floor(Math.min(observer.x + range, bounds.maxX) / W),
      y0 = Math.floor(Math.max(observer.y - range, bounds.minY) / W),
      y1 = Math.floor(Math.min(observer.y + range, bounds.maxY) / W);
    const out = [];
    for (let cellY = y0; cellY <= y1; cellY++)
      for (let cellX = x0; cellX <= x1; cellX++) {
        const dx = Math.max(
            0,
            Math.abs(observer.x - (cellX + 0.5) * W) - W / 2,
          ),
          dy = Math.max(0, Math.abs(observer.y - (cellY + 0.5) * W) - W / 2);
        if (dx * dx + dy * dy <= range * range) out.push({ cellX, cellY });
      }
    return out;
  }
  return { sees, cellsFor, compiled, through };
}

/**
 * Within eye range by default. Only the silhouette view supplies a lookout.
 * Never leaks private vein or find contents into the public projection.
 */
export function nearbyProceduralFieldRocks(
  db: FieldReadDb,
  systemId: string,
  observer: { x: number; y: number },
  inStation: (rock: {
    x: number;
    y: number;
    height: number;
    radius: number;
  }) => boolean,
  lookout?: ReturnType<typeof fieldRockHorizon>,
): ProceduralFieldRock[] {
  const compiled = lookout ? lookout.compiled : compiledFieldsFor(db, systemId);
  const past = lookout
    ? lookout.through
    : sightPastGiants(db, systemId, () => observer);
  const visible =
    lookout?.sees ??
    ((r: { x: number; y: number; radius: number }) =>
      withinSpaceDiscovery(observer, r) && (!past || past(r)));
  if (!compiled?.fields.length && !past) return [];

  const cells = neighboringSpatialCells(
    placedCellOf(observer)?.() ?? spatialCell(observer),
  );
  const seen = new Set<string>();
  const result: ProceduralFieldRock[] = [];
  if (compiled?.fields.length) {
    // Query displaced rocks only in cells that overlap a visible field.
    // No table-wide count dependency when someone mines in another system.
    const changed = new Map<string, { cellX: number; cellY: number }>();
    for (const entry of compiled.fields) {
      const near =
        lookout?.cellsFor(entry.bounds, entry.field.maxRadius) ?? cells;
      for (const cell of near) {
        if (lookout) changed.set(cell.cellX + "," + cell.cellY, cell);
        const rocks = cachedFieldRocksInCell(
          compiled,
          entry,
          systemId,
          cell.cellX,
          cell.cellY,
        );
        for (const rock of rocks) {
          if (!visible(rock)) continue;
          const state = db.asteroidRockState?.rockId.find(rock.id);
          if (state && (state.respawnCount > 0 || state.depleted)) continue;
          if (!inStation(rock)) {
            seen.add(rock.id);
            result.push(rock);
          }
        }
      }
    }
    for (const cell of lookout ? changed.values() : cells) {
      for (const rock of relocatedRocksInCell(
        db,
        compiled,
        systemId,
        cell.cellX,
        cell.cellY,
      )) {
        if (seen.has(rock.id)) continue;
        if (visible(rock) && !inStation(rock)) {
          seen.add(rock.id);
          result.push(rock);
        }
      }
    }
  }
  for (const row of rockPiecesIn(db, systemId, cells))
    if (withinSpaceDiscovery(observer, row) && (!past || past(row)))
      result.push(pieceAsRock(row).rock);
  return result;
}

export interface NearbyFieldRockVeinSummary {
  selectedUnits: number;
  rockId: string;
  systemId: string;
  primaryMaterialId: string;
  veinAppearance: string;
  remainingUnits: number;
  totalUnits: number;
  hasFind: boolean;
  findKind: string;
  findClaimed: boolean;
  known: boolean;
}

/** What an observer may know of what is in the rocks nearby: the first ore of each. Amounts, and any
 * other ore, only of what was cut free or lies within `scannerM`; what is hidden only from close by. */
export function nearbyProceduralFieldRockVeins(
  db: FieldReadDb,
  systemId: string,
  observer: { x: number; y: number },
  inStation: (rock: {
    x: number;
    y: number;
    height: number;
    radius: number;
  }) => boolean,
  scannerM = 0,
  cap = 128,
): NearbyFieldRockVeinSummary[] {
  const rocks = nearbyProceduralFieldRocks(db, systemId, observer, inStation);
  rocks.sort(
    (a, b) =>
      Math.hypot(a.x - observer.x, a.y - observer.y) -
        Math.hypot(b.x - observer.x, b.y - observer.y) ||
      (a.id < b.id ? -1 : 1),
  );
  const out: NearbyFieldRockVeinSummary[] = [];
  for (const { id, x, y } of rocks.slice(0, cap)) {
    const found = resolveProceduralFieldRock(db, systemId, id);
    if (!found) continue;
    const { rock, state } = found,
      gapM = Math.hypot(x - observer.x, y - observer.y) - rock.radius,
      amounts =
        gapM > scannerM
          ? amountsSeen(db, found, () => solidCells(db, rock))
          : undefined,
      find = gapM <= MINING_LIMITS.revealFindRangeM ? rock.find : undefined;
    const veins = readRockVeins(rock, state).filter(
      ({ index }) => amounts?.has(index) ?? true,
    );
    const totalUnits = veins.reduce(
      (sum, v) => sum + v.remainingUnits + v.cutUnits,
      0,
    );
    const remainingUnits = veins.reduce((sum, v) => sum + v.remainingUnits, 0);
    const primary =
      veins.find((v) => v.remainingUnits > 0)?.materialId ??
      rock.veins[0]?.materialId ??
      "";
    const known = !amounts || veins.length > 0,
      veinAppearance =
        primary && (remainingUnits > 0 || !known)
          ? veinAppearanceForMaterial(primary)
          : "none";
    out.push({
      rockId: publicRockId(rock.id),
      systemId,
      primaryMaterialId: primary,
      selectedUnits: !known
        ? 0
        : veins
            .filter((v) => v.materialId === primary)
            .reduce((n, v) => n + (v.selected ?? 0), 0),
      veinAppearance,
      remainingUnits,
      totalUnits,
      hasFind: !!find,
      findKind: find?.kind ?? "",
      findClaimed: !!find && !!state?.findClaimed,
      known,
    });
  }
  return out;
}

/**
 * Nearby flight-plane procedural field rocks as static physics obstacles for `stepSystemSpace`.
 * Bounded strictly to `maxBodies` (nearest clearance first) so active ships and stations
 * never lose their solver slots (#361, #1169). Performs zero DB writes.
 */
export function nearbyFieldPhysicsBodies(
  db: FieldReadDb,
  systemId: string,
  movers: readonly SpaceMover[],
  maxBodies: number,
  inStation?: (rock: {
    x: number;
    y: number;
    height: number;
    radius: number;
  }) => boolean,
): RigidBody[] {
  if (maxBodies <= 0 || !movers.length) return [];
  const compiled = compiledFieldsFor(db, systemId);
  if (!compiled || !compiled.fields.length) return [];

  // Only fields whose vertical span can intersect the flight plane participate in ship collisions.
  const activeFields = compiled.fields.filter(reachesPlane);
  if (!activeFields.length) return [];

  // Bucket movers into the exact cells intersecting their physics bubble (at most 4 cells per mover).
  const reach = FIELD_PHYSICS_RANGE_M + compiled.maxRockRadius;
  const W = SPATIAL_CELL_WIDTH_METERS;
  const cellMovers = new Map<
    string,
    { cellX: number; cellY: number; movers: SpaceMover[] }
  >();
  for (const mover of movers) {
    const minCx = Math.floor((mover.x - reach) / W);
    const maxCx = Math.floor((mover.x + reach) / W);
    const minCy = Math.floor((mover.y - reach) / W);
    const maxCy = Math.floor((mover.y + reach) / W);
    for (let cellX = minCx; cellX <= maxCx; cellX++) {
      for (let cellY = minCy; cellY <= maxCy; cellY++) {
        const key = `${cellX},${cellY}`;
        let bucket = cellMovers.get(key);
        if (!bucket) {
          bucket = { cellX, cellY, movers: [] };
          cellMovers.set(key, bucket);
        }
        bucket.movers.push(mover);
      }
    }
  }

  const candidates: { clearance: number; rock: ProceduralFieldRock }[] = [];
  for (const entry of activeFields) {
    const { field, bounds } = entry;
    for (const { cellX, cellY, movers: localMovers } of cellMovers.values()) {
      const cellMinX = cellX * W;
      const cellMinY = cellY * W;
      if (
        cellMinX + W < bounds.minX ||
        cellMinX > bounds.maxX ||
        cellMinY + W < bounds.minY ||
        cellMinY > bounds.maxY
      ) {
        continue;
      }
      const rocks = cachedFieldRocksInCell(
        compiled,
        entry,
        systemId,
        cellX,
        cellY,
      );
      for (const raw of rocks) {
        const state = db.asteroidRockState?.rockId.find(raw.id);
        const rock = applyRockState(field, compiled, raw, state);
        if (!rock) continue;
        if (!onPlane(rock)) continue;
        if (inStation?.(rock)) continue;
        const maxDist = FIELD_PHYSICS_RANGE_M + rock.radius;
        const maxDistSq = maxDist * maxDist;
        let nearestSq = Infinity;
        for (const mover of localMovers) {
          const dx = rock.x - mover.x;
          const dy = rock.y - mover.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < nearestSq) nearestSq = dSq;
        }
        if (nearestSq <= maxDistSq) {
          candidates.push({
            clearance: Math.sqrt(nearestSq) - rock.radius,
            rock,
          });
        }
      }
    }
  }

  if (!candidates.length) return [];
  candidates.sort(
    (a, b) => a.clearance - b.clearance || (a.rock.id < b.rock.id ? -1 : 1),
  );
  // Fixed field rocks collide only with dynamic movers (never with each other or stations).
  const solidFor = new Set(movers.map((m) => m.id));
  return candidates.slice(0, maxBodies).map(({ rock }) => ({
    id: rock.id,
    x: rock.x,
    y: rock.y,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    massKg: ROCK_OBSTACLE_MASS_KG,
    inertia: ROCK_OBSTACLE_MASS_KG * rock.radius * rock.radius,
    radius: rock.radius,
    halfLength: 0,
    solidFor,
  }));
}

type InStation = (rock: {
  x: number;
  y: number;
  height: number;
  radius: number;
}) => boolean;
/** Every rock and piece at the height of the ships that a circle meets on a straight way. Zero DB
 * writes. */
export function fieldRocksAlong(
  db: FieldReadDb,
  systemId: string,
  from: { x: number; y: number },
  to: { x: number; y: number },
  pad: number,
  inStation?: InStation,
): ProceduralFieldRock[] {
  const found = giantsAlong(db, systemId, from, to, pad).map(
      ({ rock }) => rock,
    ),
    compiled = compiledFieldsFor(db, systemId);
  if (!compiled?.fields.length && !found.length) return found;

  const reach =
      pad +
      Math.max(
        compiled?.maxRockRadius ?? 0,
        found.length ? MAX_INTERIOR_ROCK_RADIUS : 0,
      ) +
      2,
    minX = Math.min(from.x, to.x) - reach,
    maxX = Math.max(from.x, to.x) + reach,
    minY = Math.min(from.y, to.y) - reach,
    maxY = Math.max(from.y, to.y) + reach;
  const W = SPATIAL_CELL_WIDTH_METERS,
    cells: { cellX: number; cellY: number }[] = [];
  const dx = to.x - from.x,
    dy = to.y - from.y,
    far = dx * dx + dy * dy;
  // A long way crosses few of the cells around it.
  const beside = Math.sqrt(far) * (reach + W * Math.SQRT1_2);
  for (let cellX = Math.floor(minX / W); cellX <= maxX / W; cellX++)
    for (let cellY = Math.floor(minY / W); cellY <= maxY / W; cellY++)
      if (
        Math.abs(
          ((cellX + 0.5) * W - from.x) * dy - ((cellY + 0.5) * W - from.y) * dx,
        ) <= beside
      )
        cells.push({ cellX, cellY });

  const meets = (rock: ProceduralFieldRock) => {
    if (!onPlane(rock)) return false;
    const x = rock.x - from.x,
      y = rock.y - from.y,
      t = far && Math.max(0, Math.min(1, (x * dx + y * dy) / far)),
      apart = pad + rock.radius + 2;
    return (x - t * dx) ** 2 + (y - t * dy) ** 2 <= apart * apart;
  };
  if (compiled?.fields.length) {
    const fields = compiled.fields.filter(
      (entry) =>
        reachesPlane(entry) &&
        entry.bounds.maxX >= minX &&
        entry.bounds.minX <= maxX &&
        entry.bounds.maxY >= minY &&
        entry.bounds.minY <= maxY,
    );
    // A rock is where it was made; one that came back elsewhere is found by its cell below. So most
    // rocks are too far away before anybody asks what happened to them (#616).
    for (const entry of fields)
      for (const { cellX, cellY } of cells)
        for (const rock of cachedFieldRocksInCell(
          compiled,
          entry,
          systemId,
          cellX,
          cellY,
        )) {
          if (!meets(rock)) continue;
          const state = db.asteroidRockState?.rockId.find(rock.id);
          if (state && (state.respawnCount > 0 || state.depleted)) continue;
          if (!inStation?.(rock)) found.push(rock);
        }
    for (const { cellX, cellY } of cells)
      for (const rock of relocatedRocksInCell(
        db,
        compiled,
        systemId,
        cellX,
        cellY,
      ))
        if (meets(rock) && !inStation?.(rock)) found.push(rock);
  }
  for (const row of rockPiecesIn(db, systemId, cells)) {
    const { rock } = pieceAsRock(row);
    if (meets(rock)) found.push(rock);
  }
  return found;
}

/** The cells that are left of a rock, for those who only look. Ships, shots and people meet these, and
 * the picture is made from them. */
export function solidCells(
  db: FieldReadDb,
  rock: Pick<ProceduralFieldRock, "id" | "x" | "y" | "radius" | "seed">,
) {
  const giant = giantById(db, rock.id);
  if (giant) return giant.form;
  const piece = isPieceId(rock.id)
    ? db.asteroidRockPiece?.id.find(rock.id)
    : undefined;
  return solidForm(
    rock,
    piece,
    piece
      ? piece.cellsLeft
      : db.asteroidRockState?.rockId.find(rock.id)?.cellsLeft,
  );
}
/** Rocks near the straight way to this place, no farther ahead than `aheadM`: what a ship that a computer
 * flies looks out for, a pirate as well as the autopilot. */
export function rocksOnTheWay(
  db: FieldReadDb,
  systemId: string,
  from: { x: number; y: number },
  to: { x: number; y: number },
  aheadM: number,
  besideM: number,
) {
  const part = Math.min(
    1,
    aheadM / (Math.hypot(to.x - from.x, to.y - from.y) || 1),
  );
  return fieldRocksAlong(
    db,
    systemId,
    from,
    { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part },
    besideM,
  );
}

/** The rocks that are carved, on the way of a ship in supercruise: they end it. A field of small ones is
 * flown through. */
export function massiveFieldRocksAlong(
  db: FieldReadDb,
  systemId: string,
  from: { x: number; y: number },
  to: { x: number; y: number },
  hullM: number,
) {
  const compiled = compiledFieldsFor(db, systemId),
    found = new Map(
      giantsAlong(db, systemId, from, to, hullM).map(({ rock }) => [
        rock.id,
        rock,
      ]),
    );
  if (!compiled || !isMassive(compiled.maxRockRadius))
    return [...found.values()];
  const dx = to.x - from.x,
    dy = to.y - from.y,
    pad = hullM + compiled.maxRockRadius + 2;
  for (const { field, bounds } of compiled.fields) {
    if (!isMassive(field.maxRadius)) continue;
    // The way is up to 200 km long and a field a few across: ask only for the part that crosses it.
    let start = 0,
      end = 1;
    for (const [at, way, min, max] of [
      [from.x, dx, bounds.minX, bounds.maxX],
      [from.y, dy, bounds.minY, bounds.maxY],
    ]) {
      const a = (min - pad - at) / way,
        b = (max + pad - at) / way;
      if (way) {
        start = Math.max(start, Math.min(a, b));
        end = Math.min(end, Math.max(a, b));
      } else if (at < min - pad || at > max + pad) end = -1;
    }
    if (start > end) continue;
    const point = (t: number) => ({ x: from.x + dx * t, y: from.y + dy * t });
    for (const rock of fieldRocksAlong(
      db,
      systemId,
      point(start),
      point(end),
      hullM,
    ))
      if (isMassive(rock.radius)) found.set(rock.id, rock);
  }
  return [...found.values()];
}

/**
 * Nearest flight-plane procedural field rocks overlapping a single mover's swept
 * path this tick. Tested per mover outside the shared 64-body contact island so
 * every ship is stopped by rocks it sees even when 60 ships are active (#1180).
 * Zero DB writes.
 */
export function nearbyFieldRocksForMover(
  db: FieldReadDb,
  systemId: string,
  mover: {
    id: string;
    x: number;
    y: number;
    nextX: number;
    nextY: number;
    boundRadius: number;
  },
  inStation?: InStation,
  maxRocks = 8,
): RigidBody[] {
  if (maxRocks <= 0) return [];
  const near = fieldRocksAlong(
    db,
    systemId,
    mover,
    { x: mover.nextX, y: mover.nextY },
    mover.boundRadius,
    inStation,
  );
  if (near.length > maxRocks) {
    const apart = ({ x, y }: ProceduralFieldRock) =>
      (x - mover.x) ** 2 + (y - mover.y) ** 2;
    near.sort((a, b) => apart(a) - apart(b) || (a.id < b.id ? -1 : 1));
  }
  const solidFor = new Set([mover.id]);
  return near.slice(0, maxRocks).flatMap((rock) => {
    const body = solidBody(
      rock.id,
      solidCells(db, rock),
      mover,
      { x: mover.nextX, y: mover.nextY },
      mover.boundRadius + CARVING.cellM,
    );
    return body
      ? {
          ...body,
          vx: 0,
          vy: 0,
          heading: 0,
          omega: 0,
          massKg: ROCK_OBSTACLE_MASS_KG,
          inertia: ROCK_OBSTACLE_MASS_KG * rock.radius * rock.radius,
          halfLength: 0,
          solidFor,
        }
      : [];
  });
}
/** Is there rock in this circle? */
export const rockInCircle = (
  db: FieldReadDb,
  systemId: string,
  at: { x: number; y: number },
  radius: number,
  except?: string,
) =>
  fieldRocksAlong(db, systemId, at, at, radius).some(
    (rock) =>
      rock.id !== except &&
      !!solidBody(rock.id, solidCells(db, rock), at, at, radius),
  );

/** The rocks that a shot in the plane of the ships can hit on its way: those that stop a ship. Each is
 * the place where the first solid cell of the rock is met. */
export const fieldRocksForShot = (
  db: FieldReadDb,
  systemId: string,
  from: { x: number; y: number },
  to: { x: number; y: number },
  inStation?: InStation,
  /** Half the width of what flies there. */
  pad = 0,
): { id: string; x: number; y: number; radius: number }[] =>
  fieldRocksAlong(db, systemId, from, to, pad, inStation).flatMap((rock) => {
    const { frame, grid, left, inFrame } = solidCells(db, rock),
      half = frame.radius / grid.n,
      far = Math.hypot(to.x - from.x, to.y - from.y),
      [ux, uy] = [(to.x - from.x) / far, (to.y - from.y) / far],
      // Something wide meets the cell that is the first on any line of its way.
      beside = (rock.y - from.y) * ux - (rock.x - from.x) * uy,
      least = Math.max(-pad, beside - rock.radius),
      wide = Math.min(pad, beside + rock.radius) - least,
      lines = Math.max(0, Math.ceil(wide / half / 2)),
      found = { along: Infinity, x: 0, y: 0 };
    for (let i = 0; i <= lines; i++) {
      const side = pad && least + (lines && (wide * i) / lines),
        shift = ({ x, y }: { x: number; y: number }) => ({
          x: x - uy * side,
          y: y + ux * side,
        }),
        start = shift(from),
        met = cellOnLine(left, grid.n, inFrame(start), inFrame(shift(to)));
      if (met < 0) continue;
      // Where the line enters that cell.
      const { x, y } = cellAt(met, grid.n),
        enter = (c: number, u: number) =>
          u ? (c - Math.sign(u) * half) / u : -Infinity,
        along =
          Math.max(
            0,
            enter(frame.x + x * frame.radius - start.x, ux),
            enter(frame.y + y * frame.radius - start.y, uy),
          ) + half;
      if (along < found.along)
        Object.assign(found, {
          ...{ along, x: start.x + ux * along, y: start.y + uy * along },
        });
    }
    const { along, x, y } = found;
    return along < Infinity ? [{ id: rock.id, x, y, radius: half }] : [];
  });

/** The rocks of a map this near to a place, for `putSystemMap`. It looks only at the 9 cells around it. */
export function proceduralRocksNear(
  doc: Pick<SystemMapDocument, "id" | "bodies" | "fields">,
  point: { x: number; y: number; height?: number },
  clearanceM = 100,
  /** No rock is there, so none is in the way. */
  clear?: KeepClear,
): ProceduralFieldRock[] {
  const proceduralFields = doc.fields.filter((f) => isProceduralField(f));
  const found: ProceduralFieldRock[] = [];
  if (!proceduralFields.length) return found;
  const bodies = new Map<string, MapBody>(doc.bodies.map((b) => [b.id, b]));
  const cells = neighboringSpatialCells(spatialCell(point));
  const h = point.height ?? 0;
  for (const field of proceduralFields) {
    const bounds = fieldWorldBounds(field, bodies);
    for (const cell of cells) {
      const rocks = fieldRocksInCell(field, bodies, cell.cellX, cell.cellY, {
        systemId: doc.id,
        bounds,
      });
      for (const rock of rocks) {
        if (
          Math.hypot(rock.x - point.x, rock.y - point.y, rock.height - h) <
            rock.radius + clearanceM &&
          !clear?.blocks(rock)
        )
          found.push(rock);
      }
    }
  }
  return found;
}

/** The form of the rocks near an observer that are no longer whole, and what a massive one shows of its
 * ore. A small whole one has no row at all: its picture follows from its seed and its first ore. */
export function nearbyRockForms(
  db: FieldReadDb,
  systemId: string,
  observer: { x: number; y: number },
  inStation: InStation,
) {
  const compiled = compiledFieldsFor(db, systemId);
  const past = sightPastGiants(db, systemId, () => observer);
  if (!compiled?.fields.length && !past) return [];
  const cells = neighboringSpatialCells(
      placedCellOf(observer)?.() ?? spatialCell(observer),
    ),
    ids = new Set(
      compiled && isMassive(compiled.maxRockRadius)
        ? nearbyProceduralFieldRocks(
            ...([db, systemId, observer, inStation] as const),
          ).flatMap(({ id, radius }) =>
            isMassive(radius) && !isPieceId(id) ? [id] : [],
          )
        : [],
    );
  for (const { cellX, cellY } of cells)
    for (const state of db.asteroidRockState?.by_cell?.filter([
      systemId,
      BigInt(cellX),
      BigInt(cellY),
    ]) ?? [])
      if (!state.depleted && state.cellsLeft) ids.add(state.rockId);
  for (const row of rockPiecesIn(db, systemId, cells)) ids.add(row.id);
  return [...ids].flatMap((id) => {
    const found = resolveProceduralFieldRock(db, systemId, id);
    if (
      !found ||
      !withinSpaceDiscovery(observer, found.rock) ||
      (past && !past(found.rock))
    )
      return [];
    const { rock, state } = found,
      piece = isPieceId(id) ? db.asteroidRockPiece?.id.find(id) : undefined,
      form = solidCells(db, rock),
      { frame } = form,
      { skin, ore, minerals } = isMassive(frame.radius)
        ? oreSeen(db, found, form)
        : { skin: "", ore: "", minerals: "" };
    return [
      {
        ...{
          rockId: publicRockId(id),
          systemId,
          seed: rock.seed,
          rockRadius: frame.radius,
        },
        ...{ frameX: frame.x, frameY: frame.y },
        ...{ fromX: piece?.fromX ?? rock.x, fromY: piece?.fromY ?? rock.y },
        ...{ cellsLeft: state?.cellsLeft ?? "", minerals, skin, ore },
      },
    ];
  });
}

/** Record partial mining or find claim on a single touched rock. Untouched rocks stay rowless. */
export function touchFieldRock(
  db: FieldWriteDb,
  systemId: string,
  rock: Pick<ProceduralFieldRock, "id" | "fieldId" | "cellX" | "cellY">,
  patch: {
    readonly veins?: readonly TouchedRockVein[];
    readonly findClaimed?: boolean;
    readonly cellsLeft?: string;
  },
  nowMicros: bigint,
): AsteroidRockStateRow {
  if (isPieceId(rock.id)) {
    cutRockPiece(db, rock.id, patch.veins, patch.cellsLeft, nowMicros);
    return findRockPiece(db, systemId, rock.id)!.state;
  }
  const existing = db.asteroidRockState.rockId.find(rock.id);
  const next: AsteroidRockStateRow = {
    rockId: rock.id,
    systemId,
    fieldId: rock.fieldId,
    cellX: BigInt(rock.cellX),
    cellY: BigInt(rock.cellY),
    veinsJson:
      patch.veins !== undefined
        ? JSON.stringify(patch.veins)
        : (existing?.veinsJson ?? "[]"),
    depleted: existing?.depleted ?? false,
    depletedUntilMicros: existing?.depletedUntilMicros ?? 0n,
    respawnCount: existing?.respawnCount ?? 0,
    findClaimed: patch.findClaimed ?? existing?.findClaimed ?? false,
    updatedMicros: nowMicros,
    cellsLeft: patch.cellsLeft ?? existing?.cellsLeft ?? "",
  };
  if (existing) db.asteroidRockState.rockId.update(next);
  else db.asteroidRockState.insert(next);
  return next;
}

/** Mark an emptied or broken rock depleted until `nowMicros + respawnSeconds` (default ~3 days). A
 * piece just goes: the rock that it came from is already waiting. */
export function depleteFieldRock(
  db: FieldWriteDb,
  systemId: string,
  rock: Pick<ProceduralFieldRock, "id" | "fieldId" | "cellX" | "cellY">,
  nowMicros: bigint,
  respawnSeconds = DEFAULT_FIELD_RESPAWN_SECONDS,
): void {
  if (isPieceId(rock.id)) {
    db.asteroidRockPiece.id.delete(rock.id);
    return;
  }
  const existing = db.asteroidRockState.rockId.find(rock.id);
  const until =
    nowMicros +
    BigInt(Math.max(1, Math.round(respawnSeconds * FIELD_RULES.respawn))) *
      1_000_000n;
  const next: AsteroidRockStateRow = {
    rockId: rock.id,
    systemId,
    fieldId: rock.fieldId,
    cellX: BigInt(rock.cellX),
    cellY: BigInt(rock.cellY),
    veinsJson: "[]",
    depleted: true,
    depletedUntilMicros: until,
    respawnCount: existing?.respawnCount ?? 0,
    findClaimed: existing?.findClaimed ?? false,
    updatedMicros: nowMicros,
    cellsLeft: "",
  };
  if (existing) db.asteroidRockState.rockId.update(next);
  else db.asteroidRockState.insert(next);
}

/**
 * Respawn depleted rocks whose ~3-day timer has elapsed, incrementing `respawnCount` so
 * each returned rock relocates deterministically inside its field with fresh veins. A rock that
 * somebody began and nobody touched for as long is renewed in the same way: its pieces are gone by
 * then, so no ore is in the field twice. No massive rock comes back around a ship.
 * Performs strictly zero DB writes while idle or when no rock is due.
 */
export function stepFieldRespawns(
  db: Partial<FieldWriteDb>,
  systemId: string,
  nowMicros: bigint,
  maxPerTick = 32,
  shipIn: (place: { x: number; y: number; radius: number }) => boolean = () =>
    false,
): number {
  const table = db.asteroidRockState;
  if (!table) return 0;
  const compiled = compiledFieldsFor(db, systemId);
  let respawned = 0;
  for (const row of table.by_system.filter(systemId)) {
    if (row.depleted) {
      if (!row.depletedUntilMicros || nowMicros < row.depletedUntilMicros)
        continue;
    } else {
      if (row.veinsJson === "[]" || nowMicros < row.updatedMicros + MICROS_MIN)
        continue;
      const field = compiled?.fields.find((e) => e.field.id === row.fieldId),
        seconds = field?.field.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS;
      if (
        !field ||
        nowMicros <
          row.updatedMicros +
            BigInt(Math.max(1, Math.round(seconds))) * 1_000_000n
      )
        continue;
    }
    let nextCount = row.respawnCount + 1;
    let nextCellX = row.cellX;
    let nextCellY = row.cellY;
    if (compiled) {
      const parsed = parseProceduralRockId(row.rockId);
      const entry =
        parsed && compiled.fields.find((e) => e.field.id === parsed.fieldId);
      if (parsed && entry) {
        const base = cachedFieldRocksInCell(
          compiled,
          entry,
          systemId,
          parsed.cellX,
          parsed.cellY,
        ).find((r) => r.id === row.rockId);
        if (base) {
          const place = () =>
            relocatedFieldRock(entry.field, compiled.bodies, base, nextCount);
          let moved = place();
          // Beside a station it takes the next place instead.
          for (let i = 0; i < 16 && compiled.clear.blocks(moved); i++) {
            nextCount++;
            moved = place();
          }
          if (isMassive(moved.radius) && shipIn(moved)) continue;
          nextCellX = BigInt(moved.cellX);
          nextCellY = BigInt(moved.cellY);
        }
      }
    }
    table.rockId.update({
      ...row,
      cellX: nextCellX,
      cellY: nextCellY,
      veinsJson: "[]",
      depleted: false,
      depletedUntilMicros: 0n,
      respawnCount: nextCount,
      findClaimed: false,
      updatedMicros: nowMicros,
      cellsLeft: "",
    });
    respawned++;
    if (respawned >= maxPerTick) break;
  }
  return respawned;
}

/** Remove touched-rock state rows belonging to fields no longer present in `validFieldIds`. */
export function pruneFieldRockStates(
  db: Partial<FieldWriteDb>,
  systemId: string,
  validFieldIds: ReadonlySet<string>,
): number {
  // What lies in a giant asteroid belongs to it, not to a field of the map.
  forgetRockPieces(
    db,
    systemId,
    ({ fieldId }) => validFieldIds.has(fieldId) || fieldId.startsWith("in:"),
  );
  const table = db.asteroidRockState;
  if (!table) return 0;
  let removed = 0;
  for (const row of [...table.by_system.filter(systemId)]) {
    if (!validFieldIds.has(row.fieldId)) {
      table.rockId.delete(row.rockId);
      removed++;
    }
  }
  return removed;
}

/** Active scanner only. Visit intersecting field cells from the centre out.
 * Stop after the first full ring of returns, without generating a whole
 * system or consulting secret ore or find state. */
export function scanFieldRocks(
  db: FieldReadDb,
  systemId: string,
  origin: { x: number; y: number },
  range: number,
  visit: (rock: ProceduralFieldRock) => boolean,
) {
  const compiled = compiledFieldsFor(db, systemId);
  if (!compiled?.fields.length) return;
  const { cellX: cx, cellY: cy } = spatialCell(origin),
    width = SPATIAL_CELL_WIDTH_METERS;
  const fields = compiled.fields.filter(
    ({ bounds: b }) =>
      b.minX <= origin.x + range &&
      b.maxX >= origin.x - range &&
      b.minY <= origin.y + range &&
      b.maxY >= origin.y - range,
  );
  if (!fields.length) return;
  const moved = db.asteroidRockState?.count?.() !== 0n;
  let enough = false;
  for (let ring = 0; ring <= Math.ceil(range / width) && !enough; ring++) {
    for (let x = cx - ring; x <= cx + ring; x++)
      for (
        let y = cy - ring;
        y <= cy + ring;
        y += Math.abs(x - cx) === ring ? 1 : 2 * ring
      ) {
        if (
          Math.hypot(
            (x + 0.5) * width - origin.x,
            (y + 0.5) * width - origin.y,
          ) >
          range + width * Math.SQRT1_2
        )
          continue;
        for (const entry of fields) {
          const b = entry.bounds;
          if (
            x * width > b.maxX ||
            (x + 1) * width < b.minX ||
            y * width > b.maxY ||
            (y + 1) * width < b.minY
          )
            continue;
          for (const rock of cachedFieldRocksInCell(
            compiled,
            entry,
            systemId,
            x,
            y,
          )) {
            const state = db.asteroidRockState?.rockId.find(rock.id);
            if (state && (state.respawnCount > 0 || state.depleted)) continue;
            if (visit(rock)) enough = true;
          }
        }
        if (moved)
          for (const rock of relocatedRocksInCell(db, compiled, systemId, x, y))
            if (visit(rock)) enough = true;
      }
  }
}
