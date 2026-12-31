import { positiveOverlap } from "@sidereal/sim/layout-geometry";
import { cargoBeamObjects } from "@sidereal/sim/cargo-containers";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { constructionCollision } from "./construction-doors";
import { factoryObstacles } from "./factory-floor-space";
import { deckOf } from "./cover";
import type { BuildQueueStep } from "@sidereal/sim/ship-build-queue";
import { surfaceRepairId } from "@sidereal/sim/surface-damage";
/** Battle damage belongs to a surface in its local frame. No shooter, inventory, or private
 * equipment identity is part of the projection. A stationary mark never needs a clock tick. */
import {
  Range,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { BATTLE_MARKS as rules } from "@sidereal/content/battle-marks";
import {
  deriveInterior,
  prefabOrigin,
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { STRUCTURE_MATERIALS } from "@sidereal/content/ship-materials";
import { RECOVERY } from "@sidereal/content/recycling";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { roomIdsAtPoint } from "@sidereal/sim/interior-visibility";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import {
  addImpact,
  expireImpacts,
  WINDOW_SILL_M,
  SHIP_WINDOW_SILL_M,
  WINDOW_TOP_M,
  type SurfaceImpact,
} from "@sidereal/sim/surface-damage";
import type world from "./index";
import type { ShotHit } from "./combat-impact";
import {
  GLASS_BROKEN,
} from "@sidereal/sim/breakable-glass";
import { screenIdFromPane } from "@sidereal/sim/broken-screens";
import { activeCharacterFor } from "./active-character";
import { notifyScreensBroken, notifyScreensMended } from "./broken-screens";
import { touchShipAtmosphere } from "./airlock-field";
import { deckVisibilityGraphFor, visitedDeck } from "./interior-visibility";
import { visibleShipIds } from "./shared-world-views";
import {
  logicDeviceState,
  shipPrefabBinding,
  type ShipPrefabBinding,
} from "./ship-logic";
import { renewStationSights } from "./station-sight-changes";
import { stationPlace, stationSight, type StationPlace } from "./station-visit";
import { lockKey } from "./station-lock-rights";
import { shutReason } from "./station-shops";
import {
  openGaps,
  type PaneGap,
  type SurfaceRow,
} from "./surface-damage-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = { id: string; shipId: string; localX: number; localY: number };
const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
const frame = (shipId: string, deckId: string) =>
  JSON.stringify([shipId, deckId]);
type Batch = Map<string, SurfaceRow>;

function patch(
  ctx: Context,
  batch: Batch,
  shipId: string,
  deckId: string,
  roomId: string,
  side = "",
) {
  const id = JSON.stringify([shipId, deckId, roomId, side]);
  let row = batch.get(id);
  if (!row) {
    const old = ctx.db.surfaceDamage.id.find(id);
    row = old
      ? {
          ...old,
          marks: [...old.marks],
          panes: [...old.panes],
          gaps: [...old.gaps],
        }
      : {
          id,
          shipId,
          deckId,
          roomId,
          side,
          marks: [],
          panes: [],
          gaps: [],
          visibleFrame: frame(shipId, deckId),
          openFrame: "",
          dueMs: 0,
        };
    batch.set(id, row);
  }
  return row;
}

function showHull(db: Context["db"], { id, shipId, side, marks }: SurfaceRow) {
  const table = db.hullMarksShown;
  const shown = { id, shipId, side, marks };
  if (table.id.find(id)) table.id.update(shown);
  else table.insert(shown);
}

function save(db: Context["db"], row: SurfaceRow) {
  const batch = pending.get(db);
  if (batch?.has(row.id)) {
    batch.set(row.id, row);
    return;
  }
  const table = db.surfaceDamage;
  const old = table.id.find(row.id);
  if (!row.marks.length && !row.panes.length) {
    if (old) {
      table.id.delete(row.id);
      if (row.side) db.hullMarksShown.id.delete(row.id);
    }
    return;
  }
  row.openFrame = row.gaps.length ? row.shipId : "";
  // Hull rows use the same due index for publication that station rows use for expiry.
  // A repair with no shots pending can update the visible side immediately.
  if (row.side) {
    if (!row.dueMs) showHull(db, row);
  } else
    row.dueMs = Math.min(
      ...row.marks.map((m) => m.expiresMs),
      ...row.panes.map((m) => m.expiresMs),
    );
  if (old) table.id.update(row);
  else table.insert(row);
}

/** Fixed glass only. Powered leaves, shop shutters, private bays and windows to space
 * never become shortcuts. The station's usual witnesses still handle the shot itself. */
function stationPane(
  ctx: Context,
  place: StationPlace,
  targetId: string,
): PaneGap | undefined {
  if (place.hangarId) return;
  const { station, stationId, deck } = place;
  const pane = station.decks
    .get(deck)
    ?.openings.find((o) => o.id === targetId && o.kind === "window");
  if (!pane) return;
  const {
    rooms,
    a: [ax, ay],
    b: [bx, by],
  } = pane;
  for (const id of rooms) {
    const room = station.rooms.get(id);
    if (
      !room ||
      room.access !== "public" ||
      room.kind !== "room" ||
      room.secret ||
      (room.area && room.area !== "public") ||
      room.lockGrade ||
      room.entries
    )
      return;
    for (const shop of STATION_SHOPS)
      if (
        shop.planId === station.plan.id &&
        "room" in shop.place &&
        shop.place.room === id &&
        shutReason(
          ctx,
          { stationId, plan: station.plan, furnish: station.furnish },
          shop,
        )
      )
        return;
  }
  for (const door of ctx.db.stationDoorState.by_station.filter(stationId))
    if (
      door.locked &&
      station.plan.doors.some(
        (d) =>
          d.id === door.wayId && (rooms.includes(d.a) || rooms.includes(d.b)),
      )
    )
      return;
  return {
    targetId,
    edgeId: targetId,
    roomA: rooms[0],
    roomB: rooms[1],
    ax,
    ay,
    bx,
    by,
    sillM: WINDOW_SILL_M,
  };
}

function shipPane(
  ctx: Context,
  shipId: string,
  targetId: string,
): PaneGap | undefined {
  if (
    !targetId.startsWith("wall-") ||
    !ctx.db.ship.id.find(shipId)?.owner.isEqual(ctx.sender)
  )
    return;
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return;
  return paneFor(
    ctx.db,
    shipId,
    binding,
    deriveInterior(binding.doc, 0, binding.catalog),
    targetId,
  );
}

function paneFor(
  db: ReadContext["db"],
  shipId: string,
  binding: ShipPrefabBinding,
  interior: ReturnType<typeof deriveInterior>,
  targetId: string,
): PaneGap | undefined {
  const { doc } = binding;
  const pane = interior.partitions[Number(targetId.slice(5))];
  if (!pane || (pane.type !== "window" && pane.type !== "wall.glazed")) return;
  const [roomA, roomB] = pane.rooms;
  if (!roomA || !roomB || roomA === roomB) return;
  const restricted = (kind: string, id: string) => {
    const lock = db.propertyLock?.id.find(lockKey(shipId, kind, id));
    return !!lock && lock.mode !== "Open";
  };
  for (const id of pane.rooms) {
    const room = doc.rooms.find((r) => r.id === id);
    if (
      !room ||
      restricted("private", room.id) ||
      ["bridge", "cockpit", "airlock", "cargo", "armory"].includes(room.type)
    )
      return;
    for (const door of interior.doors) {
      if (!door.rooms.includes(id)) continue;
      if (door.exterior) return;
      const device = binding.logic?.doors.find((d) => d.doorId === door.id);
      if (device && restricted("door", device.deviceId)) return;
      const state = device && logicDeviceState(db, binding, device.deviceId);
      if (state?.kind === "door" && state.locked) return;
    }
  }
  const mid = pane.a.map((v, i) => (v + pane.b[i]) / 2);
  const edge = doc.edges.find(
    (e) =>
      e.deck === 0 &&
      e.type === pane.type &&
      mid.every(
        (v, i) =>
          v >= Math.min(e.a[i], e.b[i]) && v <= Math.max(e.a[i], e.b[i]),
      ),
  );
  if (!edge) return;
  const toShip = prefabToShipMetres(doc),
    [ax, ay] = toShip(pane.a),
    [bx, by] = toShip(pane.b);
  const index = Math.floor(Math.hypot(mid[0] - edge.a[0], mid[1] - edge.a[1]));
  const edgeId =
    Math.hypot(edge.a[0] - edge.b[0], edge.a[1] - edge.b[1]) > 1
      ? edge.id + "@" + index
      : edge.id;
  return {
    targetId,
    edgeId,
    roomA,
    roomB,
    ax,
    ay,
    bx,
    by,
    sillM: SHIP_WINDOW_SILL_M,
  };
}

function paneRoom(
  gap: PaneGap,
  roomAt: (x: number, y: number) => string | undefined,
) {
  const width = Math.hypot(gap.bx - gap.ax, gap.by - gap.ay);
  return roomAt(
    (gap.ax + gap.bx) / 2 + (0.2 * (gap.by - gap.ay)) / width,
    (gap.ay + gap.by) / 2 - (0.2 * (gap.bx - gap.ax)) / width,
  );
}

/** Partition numbers and room UUIDs are local to a build. Match the unit segments
 * in plan coordinates, then resolve the new visibility, glass and pressure data.
 * An old hit must never turn a newly protected boundary into a shortcut. */
export function rebindSurfaces(
  ctx: Context,
  shipId: string,
  before: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  keepMarks: boolean,
  archive?: (row: SurfaceRow, action: "deleted" | "updated") => void,
) {
  const { db } = ctx;
  const rows = [...(db.surfaceDamage?.by_ship.filter(shipId) ?? [])];
  if (!rows.length) return;
  const instance = db.constructionInstance.id.find(shipId)!;
  const binding = shipPrefabBinding(db, shipId);
  if (!binding) throw Error("Missing replacement ship plan");
  const [ox, oy] = prefabOrigin(before),
    [nx, ny] = prefabOrigin(binding.doc);
  const move = (hit: SurfaceImpact) => ({
    ...hit,
    x: hit.x + (ny - oy),
    y: hit.y + (ox - nx),
  });
  // Rebase both copies without publishing a waiting burst ahead of its deadline.
  if (ox !== nx || oy !== ny) {
    for (const row of rows) {
      if (!row.side) continue;
      archive?.(row, "updated");
      if (row.dueMs) {
        const shown = db.hullMarksShown.id.find(row.id);
        if (shown)
          db.hullMarksShown.id.update({
            ...shown,
            marks: shown.marks.map(move),
          });
      }
      save(db, { ...row, marks: row.marks.map(move) });
    }
  }
  const inside = rows.filter((row) => !row.side);
  if (!inside.length) return;
  const old = deriveInterior(before, 0, catalog);
  const next = deriveInterior(binding.doc, 0, binding.catalog);
  // deriveInterior orders endpoints along the positive plan axis.
  const key = (p: (typeof next.partitions)[number]) =>
    JSON.stringify([p.a, p.b]);
  const byPlace = new Map(next.partitions.map((p, i) => [key(p), "wall-" + i]));
  const batch: Batch = new Map();
  for (const row of inside)
    batch.set(row.id, { ...row, marks: [], panes: [], gaps: [] });
  for (const row of inside) {
    const deck = db.constructionDeck.id.find(row.deckId);
    if (!deck || deck.instanceId !== shipId) continue;
    const graph = deckVisibilityGraphFor(instance, deck);
    if (!graph) throw Error("Missing replacement deck");
    const roomAt = (x: number, y: number) => roomIdsAtPoint(graph, x, y)[0];
    const transfer = (hit: SurfaceImpact, pane: boolean) => {
      let targetId = hit.targetId;
      if (targetId.startsWith("wall-")) {
        const wall = old.partitions[Number(targetId.slice(5))];
        const id = wall && byPlace.get(key(wall));
        if (!id) return;
        targetId = id;
      }
      const gap = pane
        ? paneFor(db, shipId, binding, next, targetId)
        : undefined;
      if (pane && !gap) return;
      const moved = move(hit);
      const { x, y } = moved;
      const room =
        (gap
          ? paneRoom(gap, roomAt)
          : roomAt(x + 0.03 * hit.nx, y + 0.03 * hit.ny)) || roomAt(x, y);
      if (!room) return;
      const dest = patch(ctx, batch, shipId, row.deckId, room);
      (gap ? dest.panes : dest.marks).push({ ...moved, targetId });
      if (gap && hit.hits === 3) dest.gaps.push(gap);
    };
    for (const p of row.panes) transfer(p, true);
    if (keepMarks) for (const m of row.marks) transfer(m, false);
  }
  for (const row of batch.values()) {
    const prior = db.surfaceDamage.id.find(row.id);
    if (
      prior &&
      JSON.stringify([prior.marks, prior.panes, prior.gaps]) ===
        JSON.stringify([row.marks, row.panes, row.gaps])
    )
      continue;
    if (prior)
      archive?.(
        prior,
        row.marks.length || row.panes.length ? "updated" : "deleted",
      );
    save(db, row);
  }
}

/** A pull of the trigger is one atomic step, including all pellets. No DB write per viewer. */
export function deckHits(
  ctx: Context,
  actor: Actor,
  deckId: string,
  weaponId: string,
  hits: ShotHit[],
  slope: number,
  floor: boolean,
) {
  if (!rules.enabled || !ctx.db.surfaceDamage || !deckId) return;
  const { shipId } = actor;
  const place = stationPlace(ctx, actor);
  const instance = !place && ctx.db.constructionInstance.id.find(shipId);
  const deck = instance && ctx.db.constructionDeck.id.find(deckId);
  const graph =
    instance &&
    deck &&
    deck.instanceId === shipId &&
    deckVisibilityGraphFor(instance, deck);
  if (!place && !graph) return;
  const atMs = nowMs(ctx),
    batch: Batch = new Map();
  let changed = false,
    brokenScreens: Set<string> | undefined;
  const panes = new Map<string, PaneGap | undefined>();
  const roomAt = (x: number, y: number) =>
    place
      ? place.station.roomAt(place.deck, x, y)?.id
      : graph
        ? roomIdsAtPoint(graph, x, y)[0]
        : undefined;
  for (const hit of hits) {
    const kind = hit.kind === "none" && floor ? "floor" : hit.kind;
    if (!["wall", "glass", "hull", "object", "floor"].includes(kind)) continue;
    const [x, y] = hit.point,
      z = kind === "floor" ? 0 : 1.3 + slope * hit.distanceM;
    if (z < 0) continue;
    const normal = kind === "floor" ? [0, 0, 1] : hit.normal;
    if (!normal) continue;
    const [nx, ny, nz] = normal;
    const targetId = hit.targetId;
    if (kind === "object" && !targetId.startsWith("mount:")) {
      // Do not disclose a container, machine or placed item id.
      if (
        !place?.station.decks
          .get(place.deck)
          ?.blockers.some((b) => b.id === targetId) &&
        !targetId.startsWith("prop:") &&
        !targetId.startsWith("socket:")
      )
        continue;
    }
    if (
      kind === "wall" &&
      (place
        ? place.station.decks
            .get(place.deck)
            ?.openings.some((o) => o.id === targetId)
        : !targetId.startsWith("wall-"))
    )
      continue;
    if (kind === "glass" && !panes.has(targetId))
      panes.set(
        targetId,
        place
          ? stationPane(ctx, place, targetId)
          : shipPane(ctx, shipId, targetId),
      );
    const gap = panes.get(targetId);
    const inPane = gap && z >= gap.sillM && (!place || z < WINDOW_TOP_M);
    // Both sides address the same pane, even in a turned wing.
    const roomId = inPane
      ? paneRoom(gap, roomAt)
      : roomAt(x + 0.03 * nx, y + 0.03 * ny);
    const room = roomId || roomAt(x, y);
    if (!room) continue;
    const row = patch(ctx, batch, shipId, deckId, room);
    const expiresMs = place
      ? atMs + 1000 * (inPane ? rules.paneSeconds : rules.markSeconds)
      : 0;
    const mark = {
      targetId,
      kind,
      weaponId,
      x,
      y,
      z,
      nx,
      ny,
      nz,
      hits: 1,
      atMs,
      expiresMs,
    };
    addImpact(row, mark, !!inPane, rules.room, rules.mergeM);
    if (
      inPane &&
      row.panes.some((p) => p.targetId === targetId && p.hits === 3) &&
      !row.gaps.some((g) => g.targetId === targetId)
    ) {
      row.gaps.push(gap);
      changed = true;
    }
    const screenId = screenIdFromPane(targetId);
    if (
      screenId &&
      row.panes.some((p) => p.targetId === targetId && p.hits >= GLASS_BROKEN)
    ) {
      brokenScreens ??= new Set();
      brokenScreens.add(screenId);
    }
  }
  for (const row of batch.values()) save(ctx.db, row);
  if (brokenScreens) notifyScreensBroken(ctx, shipId, deckId, brokenScreens);
  if (changed) {
    if (place) renewStationSights(ctx.db, shipId);
    else touchShipAtmosphere(ctx, shipId);
  }
}

/** Only the current reducer's synchronous step owns this buffer. Never reuse it on rollback. */
const pending = new WeakMap<ReadContext["db"], Batch>();
export function batchHullHits<T>(ctx: Context, step: () => T): T {
  if (!rules.enabled || pending.has(ctx.db)) return step();
  const batch: Batch = new Map();
  pending.set(ctx.db, batch);
  try {
    const result = step();
    pending.delete(ctx.db);
    for (const row of batch.values()) save(ctx.db, row);
    return result;
  } finally {
    pending.delete(ctx.db);
  }
}
export function hullHit(
  ctx: Context,
  shipId: string,
  [x, y]: readonly number[],
  weaponId: string,
  outward?: readonly number[],
  roofM?: number,
) {
  if (!rules.enabled || !ctx.db.surfaceDamage) return;
  const len =
    outward && Math.hypot(...outward)
      ? Math.hypot(...outward)
      : Math.hypot(x, y) || 1;
  const nx = (outward?.[0] ?? x) / len,
    ny = (outward?.[1] ?? y) / len;
  const side =
    Math.abs(nx) > Math.abs(ny)
      ? nx > 0
        ? "starboard"
        : "port"
      : ny > 0
        ? "fore"
        : "aft";
  const batch = pending.get(ctx.db);
  const row = patch(ctx, batch ?? new Map(), shipId, "", "", side);
  // The first hit sets a deadline. Later commands must not push it back.
  row.dueMs ||= nowMs(ctx) + 1000 / rules.hullHz;
  addImpact(
    row,
    {
      targetId: "hull",
      kind: "hull",
      weaponId,
      x,
      y,
      z: roofM ?? 1.3,
      nx: roofM ? 0 : nx,
      ny: roofM ? 0 : ny,
      nz: roofM ? 1 : 0,
      hits: 1,
      atMs: nowMs(ctx),
      expiresMs: 0,
    },
    false,
    rules.side,
    rules.mergeM,
  );
  if (!batch) save(ctx.db, row);
}

/** Test the volume the pane will occupy, including a fixed pane above its sill.
 * Use current collision geometry so a crate moved after the quote also stops the work. */
function obstructed(db: ReadContext["db"], row: SurfaceRow, gap: PaneGap) {
  const { shipId, deckId } = row;
  const { ax, ay, bx, by } = gap;
  const dx = bx - ax,
    dy = by - ay,
    length = Math.hypot(dx, dy);
  if (!length) return true;
  const near = (
    { localX: x, localY: y }: { localX: number; localY: number },
    radius: number,
  ) => {
    const t = Math.min(
      1,
      Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (length * length)),
    );
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) < radius;
  };
  for (const c of db.character.by_ship.filter(shipId))
    if (
      !db.evaBody.characterId.find(c.id) &&
      deckOf({ db }, c.id) === deckId &&
      near(c, 0.36)
    )
      return true;
  for (const gear of db.placedGear?.by_ship.filter(shipId) ?? [])
    if (
      gear.deckId === deckId &&
      near(gear, ABILITY_RULES.gearRadiusM + 0.0625)
    )
      return true;
  const x = (-dy * 0.0625) / length,
    y = (dx * 0.0625) / length;
  const pane: [number, number][] = [
    [ax + x, ay + y],
    [bx + x, by + y],
    [bx - x, by - y],
    [ax - x, ay - y],
  ];
  const crosses = (vertices: [number, number][], topM?: number) =>
    (topM === undefined || topM > gap.sillM) && positiveOverlap(pane, vertices);
  if (row.dueMs) {
    const crates = [
      ...(db.shipCargoContainer?.by_ship.filter(shipId) ?? []),
    ].filter((c) => c.deckId === deckId);
    return (
      cargoBeamObjects(crates).some((c) => crosses(c.polygon, c.z[1])) ||
      factoryObstacles({ db }, shipId, deckId).some((o) =>
        crosses(o.vertices, o.topM),
      )
    );
  }
  const instance = db.constructionInstance.id.find(shipId);
  return (
    !instance ||
    constructionCollision({ db }, instance, deckId).obstacles.some(
      (o) =>
        // Built-in furniture was already here when the intact ship was installed.
        /^(ship-cargo|cargo-carrier|factory|prefab-furnishing):/.test(o.id) &&
        crosses(o.vertices, o.topM),
    )
  );
}

export function stepSurfaceDamage(ctx: Context) {
  const now = nowMs(ctx);
  const due = new Range(
    { tag: "excluded", value: 0 },
    { tag: "included", value: now },
  );
  const changed = new Set<string>();
  for (const row of [...ctx.db.surfaceDamage.by_due.filter(due)]) {
    if (row.side) {
      // Include this step's hits and repairs. The scheduler may run inside a firing batch.
      const current = pending.get(ctx.db)?.get(row.id) ?? row;
      save(ctx.db, { ...current, dueMs: 0 });
      continue;
    }
    const next = expireImpacts(row, now);
    for (const p of row.panes) {
      if (p.expiresMs > now || p.hits !== 3) continue;
      const gap = row.gaps.find((g) => g.targetId === p.targetId);
      if (gap && obstructed(ctx.db, row, gap))
        next.panes.push({ ...p, expiresMs: now + 1000 * rules.retrySeconds });
    }
    const gaps = row.gaps.filter((g) =>
      next.panes.some((p) => p.targetId === g.targetId),
    );
    const mendedScreen = row.panes.some(
      (p) =>
        !!screenIdFromPane(p.targetId) &&
        !next.panes.some((n) => n.targetId === p.targetId),
    );
    if (gaps.length !== row.gaps.length) changed.add(row.shipId);
    save(ctx.db, { ...row, ...next, gaps });
    if (mendedScreen) notifyScreensMended(ctx, row.shipId, row.deckId);
  }
  for (const id of changed) renewStationSights(ctx.db, id);
}

export function clearSurfaceDamage(db: Context["db"], shipId: string) {
  const batch = pending.get(db);
  if (batch)
    for (const [id, row] of batch) if (row.shipId === shipId) batch.delete(id);
  for (const row of [...(db.surfaceDamage?.by_ship.filter(shipId) ?? [])]) {
    db.surfaceDamage.id.delete(row.id);
    if (row.side) db.hullMarksShown.id.delete(row.id);
  }
}
export function cleanMarks(
  db: Context["db"],
  shipId: string,
  clean: (mark: SurfaceImpact) => boolean,
) {
  const batch = pending.get(db);
  function cleanRow(row: SurfaceRow) {
    const marks = row.marks.filter((m) => !clean(m));
    if (marks.length !== row.marks.length) save(db, { ...row, marks });
  }
  for (const row of db.surfaceDamage?.by_ship.filter(shipId) ?? [])
    if (!batch?.has(row.id)) cleanRow(row);
  if (batch)
    for (const row of batch.values()) if (row.shipId === shipId) cleanRow(row);
}
export function replacePane(
  db: Context["db"],
  row: SurfaceRow,
  targetId: string,
) {
  const keep = (p: { targetId: string }) => p.targetId !== targetId;
  save(db, {
    ...row,
    panes: row.panes.filter(keep),
    marks: row.marks.filter(keep),
    gaps: row.gaps.filter(keep),
  });
}

type ShownSurface = Pick<SurfaceRow, "id" | "shipId" | "side" | "marks"> &
  Partial<Pick<SurfaceRow, "deckId" | "roomId" | "panes">>;
export function visibleSurfaceDamage(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];
  const visible: ShownSurface[] = [];
  const rows = (shipId: string, deckId: string) =>
    ctx.db.surfaceDamage.by_visible_frame.filter(frame(shipId, deckId));
  const place = stationPlace(ctx, actor);
  if (place) {
    const sight = stationSight(ctx, place);
    for (const row of rows(place.stationId, place.deckId))
      if (sight.seesRoom(row.roomId)) visible.push(row);
  } else {
    const visit = visitedDeck(ctx);
    if (visit) {
      const inside = [...rows(visit.instance.id, visit.deck.id)];
      if (inside.length) {
        const sight = visit.visibility();
        for (const row of inside)
          if (sight.isRoomVisible(row.roomId)) visible.push(row);
      }
    }
  }
  for (const shipId of visibleShipIds(ctx))
    for (const row of ctx.db.hullMarksShown.by_ship.filter(shipId))
      visible.push(row);
  return visible.flatMap(projectSurface);
}

/** Keep one write and one eviction order per side. Only the small groups containing
 * a new or evicted mark change on the wire. Positions stay fixed when hits merge. */
export function projectSurface({
  id,
  shipId,
  deckId = "",
  roomId = "",
  side,
  marks,
  panes = [],
}: ShownSurface) {
  const row = { id, shipId, deckId, roomId, side, marks, panes };
  if (!side) return [row];
  const groups = new Map<number, SurfaceImpact[]>();
  for (const m of marks) {
    let hash =
      Math.imul(Math.round(m.x * 1000), 73856093) ^
      Math.imul(Math.round(m.y * 1000), 19349663) ^
      Math.imul(Math.round(m.z * 1000), 83492791);
    hash ^= hash >>> 16;
    const key = hash & 15;
    const items = groups.get(key);
    if (items) items.push(m);
    else groups.set(key, [m]);
  }
  return Array.from(groups, ([key, marks]) => ({
    ...row,
    id: id + "#" + key,
    marks,
  }));
}

/** The work may be overtaken by another repair or a refit. Never close on a body. */
export function surfaceWork(db: ReadContext["db"], shipId: string, id: string) {
  const pane = id.startsWith("pane:");
  if (!pane && !id.startsWith("mark:")) return;
  if (id.length > 1024) return;
  let key;
  try {
    key = JSON.parse(id.slice(5))?.[0];
  } catch {
    return;
  }
  if (typeof key !== "string") return;
  const row = pending.get(db)?.get(key) ?? db.surfaceDamage.id.find(key);
  if (!row || row.shipId !== shipId || (!row.side && row.dueMs)) return;
  const hit = (pane ? row.panes : row.marks).find(
    (p) => surfaceRepairId(key, p, pane) === id,
  );
  if (!hit) return;
  const gap = pane && row.gaps.find((g) => g.targetId === hit.targetId);
  return {
    blocked: () => !!gap && obstructed(db, row, gap),
    row,
    hit,
    pane,
    finish(ctx: Context) {
      if (pane) {
        replacePane(ctx.db, row, hit.targetId);
        if (gap) touchShipAtmosphere(ctx, shipId);
        if (screenIdFromPane(hit.targetId))
          notifyScreensMended(ctx, shipId, row.deckId);
      } else
        save(ctx.db, { ...row, marks: row.marks.filter((m) => m !== hit) });
    },
  };
}

/** One finishing pass per marked room or hull side, and one replacement per pane. */
export function surfaceSteps(
  db: ReadContext["db"],
  shipId: string,
  origin: readonly number[],
) {
  const steps: BuildQueueStep[] = [];
  for (const row of db.surfaceDamage?.by_ship.filter(shipId) ?? []) {
    const plan = (p: SurfaceImpact, pane: boolean) => {
      const materialBill: Record<string, number> = pane
        ? { glass: rules.glass }
        : { "patch-kit": rules.kits };
      steps.push({
        kind: "repair-hull",
        label: pane ? "Replace glass" : "Mend surface",
        commands: [],
        units: 0,
        workSeconds: 0,
        durationMicros: "0",
        materialBill,
        backBill: {},
        targetPlanAt: [origin[0] + p.y, origin[1] - p.x],
        targetExterior: !!row.side,
        repair: {
          kind: "surface",
          damageId: surfaceRepairId(row.id, p, pane),
          broken: pane && p.hits === 3,
        },
      });
    };
    for (const p of row.panes) plan(p, true);
    if (row.marks.length) plan(row.marks[row.marks.length - 1], false);
  }
  return steps;
}
export function finishSurface(ctx: Context, shipId: string, id: string) {
  const work = surfaceWork(ctx.db, shipId, id);
  if (!work || work.blocked()) return false;
  if (work.pane) work.finish(ctx);
  else
    save(ctx.db, {
      ...work.row,
      marks: work.row.marks.filter((m) => m.atMs > work.hit.atMs),
    });
  return true;
}

/** A broken pane is worth only the destroyed structure share. Leave the frame and
 * glass from other pieces alone, including panes still present after this step. */
export function deductBrokenGlass(
  db: ReadContext["db"],
  shipId: string,
  design: ShipPrefabDocumentV1,
  after: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  back: Record<string, number>,
) {
  if (!back.glass) return;
  const broken = openGaps(db, shipId);
  if (!broken.length) return;
  const [ox, oy] = prefabOrigin(design);
  const panes = deriveInterior(after, 0, catalog).partitions.filter(
    (p) => p.type === "window" || p.type === "wall.glazed",
  );
  let glass = 0;
  for (const { ax, ay, bx, by } of broken) {
    const x = ox + (ay + by) / 2,
      y = oy - (ax + bx) / 2;
    if (
      panes.some(
        ({ a, b }) => (a[0] + b[0]) / 2 === x && (a[1] + b[1]) / 2 === y,
      )
    )
      continue;
    glass +=
      STRUCTURE_MATERIALS.window(Math.hypot(bx - ax, by - ay)).glass ?? 0;
  }
  const lost = glass - Math.floor(glass * RECOVERY.hull);
  if (back.glass <= lost) delete back.glass;
  else back.glass -= lost;
}
