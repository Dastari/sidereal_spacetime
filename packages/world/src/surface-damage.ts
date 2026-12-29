import type { BuildQueueStep } from "@sidereal/sim/ship-build-queue";
import { walkablePane, surfaceRepairId } from "@sidereal/sim/surface-damage";
/** Battle damage belongs to a surface in its local frame. No shooter, inventory, or private
 * equipment identity is part of the projection. A stationary mark never needs a clock tick. */
import {
  Range,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { BATTLE_MARKS as rules } from "@sidereal/content/battle-marks";
import { deriveInterior } from "@sidereal/content/ship-prefab";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { roomIdsAtPoint } from "@sidereal/sim/interior-visibility";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import {
  addImpact,
  expireImpacts,
  WINDOW_SILL_M,
  WINDOW_TOP_M,
  type SurfaceImpact,
} from "@sidereal/sim/surface-damage";
import type world from "./index";
import type { ShotHit } from "./combat-impact";
import { activeCharacterFor } from "./active-character";
import { touchShipAtmosphere } from "./airlock-field";
import { deckVisibilityGraphFor, visitedDeck } from "./interior-visibility";
import { visibleShipIds } from "./shared-world-views";
import { logicDeviceState, shipPrefabBinding } from "./ship-logic";
import { renewStationSights } from "./station-sight-changes";
import { stationPlace, stationSight, type StationPlace } from "./station-visit";
import { lockKey } from "./station-lock-rights";
import { shutReason } from "./station-shops";
import type { PaneGap, SurfaceRow } from "./surface-damage-tables";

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

function save(db: Context["db"], row: SurfaceRow) {
  const table = db.surfaceDamage;
  const old = table.id.find(row.id);
  if (!row.marks.length && !row.panes.length) {
    if (old) table.id.delete(row.id);
    return;
  }
  row.openFrame = row.gaps.length ? row.shipId : "";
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
    full: false,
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
  const { doc, catalog } = binding;
  const interior = deriveInterior(doc, 0, catalog);
  const pane = interior.partitions[Number(targetId.slice(5))];
  if (!pane || (pane.type !== "window" && pane.type !== "wall.glazed")) return;
  const [roomA, roomB] = pane.rooms;
  if (!roomA || !roomB || roomA === roomB) return;
  const restricted = (kind: string, id: string) => {
    const lock = ctx.db.propertyLock?.id.find(lockKey(shipId, kind, id));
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
      const state =
        device && logicDeviceState(ctx.db, binding, device.deviceId);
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
    full: pane.type === "wall.glazed",
  };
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
  let changed = false;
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
    const inPane =
      gap && (gap.full || (z >= WINDOW_SILL_M && z < WINDOW_TOP_M));
    // Both sides address the same pane, even in a turned wing.
    const width = gap && Math.hypot(gap.bx - gap.ax, gap.by - gap.ay);
    const roomId =
      inPane && width
        ? roomAt(
            (gap.ax + gap.bx) / 2 + (0.2 * (gap.by - gap.ay)) / width,
            (gap.ay + gap.by) / 2 - (0.2 * (gap.bx - gap.ax)) / width,
          )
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
  }
  for (const row of batch.values()) save(ctx.db, row);
  if (changed) {
    if (place) renewStationSights(ctx.db, shipId);
    else touchShipAtmosphere(ctx, shipId);
  }
}

/** Only the current reducer's synchronous step owns this buffer. Never reuse it on rollback. */
const pending = new WeakMap<Context, Batch>();
export function batchHullHits<T>(ctx: Context, step: () => T): T {
  if (!rules.enabled || pending.has(ctx)) return step();
  const batch: Batch = new Map();
  pending.set(ctx, batch);
  try {
    const result = step();
    for (const row of batch.values()) save(ctx.db, row);
    return result;
  } finally {
    pending.delete(ctx);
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
  const batch = pending.get(ctx);
  const row = patch(ctx, batch ?? new Map(), shipId, "", "", side);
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

export function mendStationSurfaces(ctx: Context) {
  const now = nowMs(ctx);
  const due = new Range(
    { tag: "excluded", value: 0 },
    { tag: "included", value: now },
  );
  const changed = new Set<string>();
  for (const row of [...ctx.db.surfaceDamage.by_due.filter(due)]) {
    const next = expireImpacts(row, now);
    const gaps = row.gaps.filter((g) =>
      next.panes.some((p) => p.targetId === g.targetId),
    );
    if (gaps.length !== row.gaps.length) changed.add(row.shipId);
    save(ctx.db, { ...row, ...next, gaps });
  }
  for (const id of changed) renewStationSights(ctx.db, id);
}

export function clearSurfaceDamage(db: Context["db"], shipId: string) {
  for (const row of [...(db.surfaceDamage?.by_ship.filter(shipId) ?? [])])
    db.surfaceDamage.id.delete(row.id);
}
export function cleanMarks(
  db: Context["db"],
  shipId: string,
  clean: (mark: SurfaceImpact) => boolean,
) {
  for (const row of db.surfaceDamage?.by_ship.filter(shipId) ?? []) {
    const marks = row.marks.filter((m) => !clean(m));
    if (marks.length !== row.marks.length) save(db, { ...row, marks });
  }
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

export function visibleSurfaceDamage(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];
  const visible: SurfaceRow[] = [];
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
    for (const row of rows(shipId, "")) if (row.side) visible.push(row);
  return visible.map(({ id, shipId, deckId, roomId, side, marks, panes }) => ({
    id,
    shipId,
    deckId,
    roomId,
    side,
    marks,
    panes,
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
  const row = db.surfaceDamage.id.find(key);
  if (!row || row.shipId !== shipId || row.dueMs) return;
  const hit = (pane ? row.panes : row.marks).find(
    (p) => surfaceRepairId(key, p, pane) === id,
  );
  if (!hit) return;
  const gap = pane && row.gaps.find((g) => g.targetId === hit.targetId);
  if (gap && walkablePane(gap)) {
    for (const c of db.character.by_ship.filter(shipId)) {
      if (
        db.constructionLocation.characterId.find(c.id)?.deckId !== row.deckId ||
        db.evaBody.characterId.find(c.id)
      )
        continue;
      const x = Math.max(
          Math.min(gap.ax, gap.bx),
          Math.min(c.localX, Math.max(gap.ax, gap.bx)),
        ),
        y = Math.max(
          Math.min(gap.ay, gap.by),
          Math.min(c.localY, Math.max(gap.ay, gap.by)),
        );
      if (Math.hypot(c.localX - x, c.localY - y) < 0.4) return;
    }
  }
  return {
    row,
    hit,
    pane,
    finish(ctx: Context) {
      if (pane) {
        replacePane(ctx.db, row, hit.targetId);
        if (gap) touchShipAtmosphere(ctx, shipId);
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
  if (!work) return false;
  if (work.pane) work.finish(ctx);
  else
    save(ctx.db, {
      ...work.row,
      marks: work.row.marks.filter((m) => m.atMs > work.hit.atMs),
    });
  return true;
}
