import {
  EMPTY_BROKEN_SCREENS,
  GLASS_BROKEN,
  GLASS_STEP,
  brokenGlassIds,
  brokenScreenIds,
  glassOfScreen,
  nearestPointOnPane,
  shipGlassLookup,
  stationGlassLookup,
  upperVoidRailsOf,
  type BreakableGlass,
  type GlassUse,
} from "@sidereal/sim/breakable-glass";
import { machineScreens } from "@sidereal/sim/machine-screens";
import {
  castPrefabBeam,
  prefabBeamModel,
  withStanding,
} from "@sidereal/sim/prefab-beam";
import {
  readStationDeckId,
  stationDeckElevation,
  stationDeckId,
} from "@sidereal/sim/station-structure";
import { stationBeamModel } from "@sidereal/sim/station-walk";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { positiveOverlap } from "@sidereal/sim/layout-geometry";
import { cargoBeamObjects } from "@sidereal/sim/cargo-containers";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { constructionCollision } from "./construction-doors";
import { factoryCover, factoryObstacles } from "./factory-floor-space";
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
import { screenIdFromPane } from "@sidereal/sim/broken-screens";
import { activeCharacterFor } from "./active-character";
import { notifyScreensBroken, notifyScreensMended } from "./broken-screens";
import { touchShipAtmosphere } from "./airlock-field";
import { deckVisibilityGraphFor, visitedDeck } from "./interior-visibility";
import { visibleShipIds } from "./shared-world-views";
import {
  logicDeviceState,
  logicDoorOpen,
  shipPrefabBinding,
  type ShipPrefabBinding,
} from "./ship-logic";
import { stationPassages } from "./station-passages";
import { renewStationSights } from "./station-sight-changes";
import {
  stationPlace,
  stationSight,
  stationStructureOf,
  upOnGantryM,
  type StationPlace,
} from "./station-visit";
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

function flushRow(db: Context["db"], row: SurfaceRow) {
  pending.get(db)?.delete(row.id);
  save(db, row);
}

/** Whether a station opening (window or glass door) joins two unlocked, open public rooms. */
function stationOpeningPublic(
  ctx: Context,
  place: Pick<StationPlace, "station" | "stationId" | "hangarId">,
  opening: { id: string; rooms: readonly [string, string] },
): boolean {
  if (place.hangarId) return false;
  const { station, stationId } = place;
  if (stationWaysOf(station).doorways.get(opening.id)?.staffOnly) return false;
  const { rooms } = opening;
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
      return false;
    if (ctx.db.stationShopState) {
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
          return false;
    }
  }
  for (const door of ctx.db.stationDoorState?.by_station.filter(stationId) ??
    [])
    if (
      door.locked &&
      (door.wayId === opening.id ||
        station.plan.doors.some(
          (d) =>
            d.id === door.wayId && (rooms.includes(d.a) || rooms.includes(d.b)),
        ))
    )
      return false;
  return true;
}

/** Fixed glass only. Powered leaves, shop shutters, private bays and windows to space
 * never become shortcuts. The station's usual witnesses still handle the shot itself. */
function stationPane(
  ctx: Context,
  place: Pick<StationPlace, "station" | "stationId" | "deck" | "hangarId">,
  targetId: string,
): PaneGap | undefined {
  if (place.hangarId) return;
  const { station, deck } = place;
  const pane = station.decks
    .get(deck)
    ?.openings.find((o) => o.id === targetId && o.kind === "window");
  if (!pane || !stationOpeningPublic(ctx, place, pane)) return;
  const {
    rooms,
    a: [ax, ay],
    b: [bx, by],
  } = pane;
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

interface ResolvedGlass {
  use: GlassUse;
  pane?: BreakableGlass;
  gap?: PaneGap;
}

/** Resolve whether `targetId` is breakable glass on a station for `owner`.
 * Returns `undefined` for outer glass, glass floors/roofs, arena cover, and locked/private openings
 * (which take marks only). */
function resolveStationGlass(
  ctx: Context,
  place: Pick<
    StationPlace,
    "station" | "stationId" | "deck" | "deckId" | "hangarId"
  >,
  targetId: string,
  owner: Context["sender"] | undefined,
): ResolvedGlass | undefined {
  const { station, stationId, hangarId } = place;
  const ownsHangar =
    !hangarId ||
    (!!owner && !!ctx.db.ship?.id.find(hangarId)?.owner.isEqual(owner));

  if (targetId.startsWith("screen:station:machine:")) {
    if (!ownsHangar) return undefined;
    const raw = targetId.slice("screen:station:machine:".length);
    const hash = raw.indexOf("#");
    const lineId = hash < 0 ? raw : raw.slice(0, hash);
    const line = ctx.db.factoryLine?.id.find(lineId);
    if (!line || line.instanceId !== stationId || line.deckId !== place.deckId)
      return undefined;
    return { use: "screen" };
  }

  const pane = stationGlassLookup(station).byId.get(targetId);
  if (!pane) return undefined;

  if (pane.use === "window") {
    const gap = stationPane(ctx, place, targetId);
    return gap ? { use: "window", pane, gap } : undefined;
  }

  if (pane.use === "door") {
    if (hangarId) return undefined;
    const lastColon = targetId.lastIndexOf(":");
    const openingId = lastColon > 5 ? targetId.slice(5, lastColon) : "";
    const opening = station.decks
      .get(pane.deck)
      ?.openings.find((o) => o.id === openingId && o.kind === "glass");
    if (!opening || !stationOpeningPublic(ctx, place, opening))
      return undefined;
    return { use: "door", pane };
  }

  // Rails, stairs, lifts, dividers, cases and screens open no room boundary.
  if (!ownsHangar) return undefined;
  return { use: pane.use, pane };
}

function resolveShipGlass(
  ctx: Context,
  shipId: string,
  deckId: string,
  targetId: string,
  owner: Context["sender"] | undefined,
): ResolvedGlass | undefined {
  if (!owner || !ctx.db.ship.id.find(shipId)?.owner.isEqual(owner))
    return undefined;
  if (targetId.startsWith("screen:station:machine:")) {
    const raw = targetId.slice("screen:station:machine:".length);
    const hash = raw.indexOf("#");
    const lineId = hash < 0 ? raw : raw.slice(0, hash);
    const line = ctx.db.factoryLine?.id.find(lineId);
    if (!line || line.instanceId !== shipId || line.deckId !== deckId)
      return undefined;
    return { use: "screen" };
  }
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return undefined;
  if (targetId.startsWith("wall-")) {
    const gap = paneFor(
      ctx.db,
      shipId,
      binding,
      deriveInterior(binding.doc, 0, binding.catalog),
      targetId,
    );
    return gap ? { use: "window", gap } : undefined;
  }
  const pane = shipGlassLookup(binding.doc, binding.catalog).byId.get(targetId);
  return pane ? { use: pane.use, pane } : undefined;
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
  const oldGlass = shipGlassLookup(before, catalog);
  const nextGlass = shipGlassLookup(binding.doc, binding.catalog);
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
    const liveMachinePanes =
      db.factoryLine &&
      row.panes.some((p) => p.targetId.startsWith("screen:station:machine:"))
        ? new Map(
            machineScreens(
              db.factoryLine.by_instance.filter(shipId),
              row.deckId,
              0,
            ).map((s) => {
              const p = glassOfScreen(s);
              return [p.id, p] as const;
            }),
          )
        : undefined;
    const transfer = (hit: SurfaceImpact, pane: boolean) => {
      let targetId = hit.targetId;
      const moved = move(hit);
      if (pane && !targetId.startsWith("wall-")) {
        // Non-window ship glass (screens, cabin furniture, machine screens): rebind by
        // plan position so a refit that moves or removes a fixture never leaves a stale pane.
        let matched: BreakableGlass | undefined;
        const priorPane = oldGlass.byId.get(targetId);
        if (priorPane) {
          const omx = (priorPane.a[0] + priorPane.b[0]) / 2 + (ny - oy);
          const omy = (priorPane.a[1] + priorPane.b[1]) / 2 + (ox - nx);
          matched = nextGlass.all.find(
            (candidate) =>
              candidate.use === priorPane.use &&
              Math.hypot(
                (candidate.a[0] + candidate.b[0]) / 2 - omx,
                (candidate.a[1] + candidate.b[1]) / 2 - omy,
              ) <= 0.08 &&
              Math.abs(candidate.low - priorPane.low) <= 0.08 &&
              Math.abs(candidate.high - priorPane.high) <= 0.08,
          );
        } else if (liveMachinePanes?.has(targetId)) {
          const live = liveMachinePanes.get(targetId)!;
          const lmx = (live.a[0] + live.b[0]) / 2;
          const lmy = (live.a[1] + live.b[1]) / 2;
          if (Math.hypot(lmx - moved.x, lmy - moved.y) <= 0.25) matched = live;
        }
        if (!matched) return;
        targetId = matched.id;
        const { x, y } = moved;
        const mx = (matched.a[0] + matched.b[0]) / 2;
        const my = (matched.a[1] + matched.b[1]) / 2;
        const room =
          roomAt(x + 0.03 * hit.nx, y + 0.03 * hit.ny) ||
          roomAt(x, y) ||
          roomAt(mx + 0.1 * hit.nx, my + 0.1 * hit.ny) ||
          roomAt(mx, my);
        if (!room) return;
        const dest = patch(ctx, batch, shipId, row.deckId, room);
        dest.panes.push({ ...moved, targetId });
        return;
      }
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
  options?: { melee?: boolean },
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
  const atMs = nowMs(ctx);
  const shared = pending.get(ctx.db);
  const batch: Batch = shared ?? new Map();
  const gapRows = new Set<SurfaceRow>();
  let changed = false,
    brokenScreens: Set<string> | undefined;
  const resolved = new Map<string, ResolvedGlass | undefined>();
  const shooterOffset = place ? Math.max(0, upOnGantryM(place)) : 0;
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
      z = kind === "floor" ? 0 : 1.3 + shooterOffset + slope * hit.distanceM;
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
    if (kind === "glass" && !resolved.has(targetId))
      resolved.set(
        targetId,
        place
          ? resolveStationGlass(ctx, place, targetId, ctx.sender)
          : resolveShipGlass(ctx, shipId, deckId, targetId, ctx.sender),
      );
    const res = kind === "glass" ? resolved.get(targetId) : undefined;
    const gap = res?.gap;
    const inPane = gap ? z >= gap.sillM && (!place || z < WINDOW_TOP_M) : !!res;
    if (options?.melee && !inPane) continue;

    let targetDeckId = deckId;
    let impactZ = z;
    let room: string | undefined;
    if (inPane && gap) {
      room = paneRoom(gap, roomAt) || roomAt(x, y);
    } else if (inPane && place && res?.pane) {
      targetDeckId = stationDeckId(
        place.stationId,
        res.pane.deck,
        place.hangarId,
      );
      if (res.pane.deck !== place.deck) {
        impactZ =
          z +
          (stationDeckElevation(place.station.plan, place.deck) -
            stationDeckElevation(place.station.plan, res.pane.deck));
      }
      room =
        res.pane.room || roomAt(x + 0.03 * nx, y + 0.03 * ny) || roomAt(x, y);
    } else {
      room = roomAt(x + 0.03 * nx, y + 0.03 * ny) || roomAt(x, y);
      if (!room && inPane && res?.pane) {
        const mx = (res.pane.a[0] + res.pane.b[0]) / 2;
        const my = (res.pane.a[1] + res.pane.b[1]) / 2;
        room = roomAt(mx + 0.1 * nx, my + 0.1 * ny) || roomAt(mx, my);
      }
    }
    if (!room) continue;
    const row = patch(ctx, batch, shipId, targetDeckId, room);
    const expiresMs = place
      ? atMs + 1000 * (inPane ? rules.paneSeconds : rules.markSeconds)
      : 0;
    const mark: SurfaceImpact = {
      targetId,
      kind,
      weaponId,
      x,
      y,
      z: impactZ,
      nx,
      ny,
      nz,
      hits: 1,
      atMs,
      expiresMs,
    };
    addImpact(
      row,
      mark,
      !!inPane,
      rules.room,
      rules.mergeM,
      inPane ? GLASS_STEP[res!.use] : 1,
    );
    if (
      inPane &&
      gap &&
      row.panes.some((p) => p.targetId === targetId && p.hits === 3) &&
      !row.gaps.some((g) => g.targetId === targetId)
    ) {
      row.gaps.push(gap);
      changed = true;
      gapRows.add(row);
    }
    const screenId = screenIdFromPane(targetId);
    if (
      screenId &&
      row.panes.some((p) => p.targetId === targetId && p.hits >= GLASS_BROKEN)
    ) {
      brokenScreens ??= new Set();
      brokenScreens.add(screenId);
      if (shared) gapRows.add(row);
    }
  }
  if (!shared) {
    for (const row of batch.values()) save(ctx.db, row);
  } else if (gapRows.size) {
    for (const row of gapRows) flushRow(ctx.db, row);
  }
  if (brokenScreens) notifyScreensBroken(ctx, shipId, deckId, brokenScreens);
  if (changed) {
    if (place) renewStationSights(ctx.db, shipId);
    else touchShipAtmosphere(ctx, shipId);
  }
}

/** A thrown blast reaches only glass that is within radius and unobstructed by solid structure
 * or non-breakable barriers (locked/private doors and windows), shattering it at once when near. */
export function blastGlass(
  ctx: Context,
  blast: {
    shipId: string;
    deckId: string;
    x: number;
    y: number;
    radiusM: number;
    weaponId: string;
    owner?: Context["sender"];
  },
) {
  if (
    !rules.enabled ||
    !ctx.db.surfaceDamage ||
    !blast.deckId ||
    !(blast.radiusM > 0)
  )
    return;
  const { shipId, deckId, x, y, radiusM, weaponId, owner } = blast;
  const blastZ = 0.35;
  const nearRadiusM = radiusM * 0.65;
  const boundSq = (radiusM + 2.5) ** 2;

  const floor = readStationDeckId(deckId);
  let stationPlaceLike:
    | Pick<
        StationPlace,
        "station" | "stationId" | "deck" | "deckId" | "hangarId"
      >
    | undefined;
  let graph: ReturnType<typeof deckVisibilityGraphFor> | undefined;
  let candidates: { pane: BreakableGlass; zShift: number }[] = [];
  let model: ReturnType<typeof stationBeamModel> | undefined;
  let stationLookup: ReturnType<typeof stationGlassLookup> | undefined;

  if (floor) {
    const station = stationStructureOf(ctx, floor.stationId);
    if (!station) return;
    stationPlaceLike = {
      station,
      stationId: floor.stationId,
      deck: floor.deck,
      deckId,
      hangarId: floor.hangarId,
    };
    stationLookup = stationGlassLookup(station);
    for (const pane of stationLookup.byDeck.get(floor.deck) ?? [])
      candidates.push({ pane, zShift: 0 });
    for (const stair of stationWaysOf(station).stairs.values()) {
      if (stair.upper !== floor.deck || stair.lower === floor.deck) continue;
      const prefix = `stair:${stair.link.id}:`;
      const zShift =
        stationDeckElevation(station.plan, stair.lower) -
        stationDeckElevation(station.plan, floor.deck);
      for (const pane of stationLookup.byDeck.get(stair.lower) ?? []) {
        if (pane.id.startsWith(prefix)) candidates.push({ pane, zShift });
      }
    }
    const lines = factoryCover(ctx, floor.stationId, deckId);
    if (lines.length && ctx.db.factoryLine) {
      for (const s of machineScreens(
        ctx.db.factoryLine.by_instance.filter(floor.stationId),
        deckId,
        floor.deck,
        station,
      ))
        candidates.push({ pane: glassOfScreen(s), zShift: 0 });
    }
    const baseModel = stationBeamModel(
      station,
      floor.deck,
      stationPassages(ctx, floor.stationId, floor.hangarId),
    );
    if (!baseModel) return;
    model = withStanding(baseModel, () => lines);
  } else {
    const instance = ctx.db.constructionInstance.id.find(shipId);
    const deck = instance && ctx.db.constructionDeck.id.find(deckId);
    graph =
      instance && deck && deck.instanceId === shipId
        ? deckVisibilityGraphFor(instance, deck)
        : undefined;
    if (!instance || !graph) return;
    const binding = shipPrefabBinding(ctx.db, shipId);
    if (!binding) return;
    for (const pane of shipGlassLookup(binding.doc, binding.catalog).all)
      candidates.push({ pane, zShift: 0 });
    if (ctx.db.factoryLine) {
      for (const s of machineScreens(
        ctx.db.factoryLine.by_instance.filter(shipId),
        deckId,
        0,
      ))
        candidates.push({ pane: glassOfScreen(s), zShift: 0 });
    }
    const baseModel = prefabBeamModel(binding.doc, binding.catalog);
    const closed = baseModel.interiorDoors?.filter(
      (d) => logicDoorOpen(ctx.db, binding, d.id) === false,
    );
    const crates = [
      ...(ctx.db.shipCargoContainer?.by_ship.filter(shipId) ?? []),
    ].filter((c) => c.deckId === deckId);
    const standing = [
      ...cargoBeamObjects(crates, prefabOrigin(binding.doc)),
      ...factoryCover(ctx, shipId, deckId),
    ];
    model = withStanding(
      closed?.length
        ? { ...baseModel, segments: baseModel.segments.concat(closed) }
        : baseModel,
      () => standing,
    );
  }

  // First pass: distance filter + breakability rights check.
  type HitCandidate = {
    pane: BreakableGlass;
    zShift: number;
    res: ResolvedGlass;
    pt: ReturnType<typeof nearestPointOnPane>;
    d3: number;
  };
  const near: HitCandidate[] = [];
  const breakableIds = new Set<string>();
  for (const { pane, zShift } of candidates) {
    const mx = (pane.a[0] + pane.b[0]) / 2;
    const my = (pane.a[1] + pane.b[1]) / 2;
    if ((mx - x) ** 2 + (my - y) ** 2 > boundSq) continue;
    const pt = nearestPointOnPane(pane, x, y, blastZ - zShift);
    const pzLocal = pt.z + zShift;
    const d3 = Math.hypot(pt.x - x, pt.y - y, pzLocal - blastZ);
    if (d3 > radiusM) continue;
    const res = stationPlaceLike
      ? resolveStationGlass(ctx, stationPlaceLike, pane.id, owner)
      : resolveShipGlass(ctx, shipId, deckId, pane.id, owner);
    if (!res) continue;
    breakableIds.add(pane.id);
    near.push({ pane, zShift, res, pt, d3 });
  }
  if (!near.length) return;

  const atMs = nowMs(ctx);
  const shared = pending.get(ctx.db);
  const batch: Batch = shared ?? new Map();
  const gapRows = new Set<SurfaceRow>();
  let changed = false,
    brokenByDeck: Map<string, Set<string>> | undefined;
  const roomAt = (rx: number, ry: number) =>
    stationPlaceLike
      ? stationPlaceLike.station.roomAt(stationPlaceLike.deck, rx, ry)?.id
      : graph
        ? roomIdsAtPoint(graph, rx, ry)[0]
        : undefined;

  for (const { pane, zShift, res, pt, d3 } of near) {
    const pzLocal = pt.z + zShift;
    const dx = pt.x - x,
      dy = pt.y - y,
      d2 = Math.hypot(dx, dy);
    if (d2 > 0.05) {
      const hit = castPrefabBeam(
        model,
        [x, y],
        Math.atan2(dx, dy),
        d2 + 0.05,
        blastZ,
        (pzLocal - blastZ) / d2,
        { brokenGlass: breakableIds },
      );
      if (hit.kind !== "none" && hit.distanceM < d2 - 0.06) {
        const ownBlocker =
          hit.kind === "object" &&
          stationLookup?.byBlocker
            .get(hit.targetId)
            ?.some((p) => p.id === pane.id);
        if (!ownBlocker) continue;
        // For recessed furniture cases inside their own cabinet, require the blast to be on the glass side.
        const ex = pane.b[0] - pane.a[0],
          ey = pane.b[1] - pane.a[1],
          len = Math.hypot(ex, ey) || 1;
        const fx = ey / len,
          fy = -ex / len;
        if (!pane.faces?.length && (x - pt.x) * fx + (y - pt.y) * fy < -0.05)
          continue;
      }
    }
    const { gap } = res;
    let targetDeckId = deckId;
    let room: string | undefined;
    if (gap) {
      room = paneRoom(gap, roomAt) || roomAt(pt.x, pt.y);
    } else if (stationPlaceLike) {
      targetDeckId = stationDeckId(
        stationPlaceLike.stationId,
        pane.deck,
        stationPlaceLike.hangarId,
      );
      room =
        pane.room ||
        roomAt(pt.x + 0.03 * pt.nx, pt.y + 0.03 * pt.ny) ||
        roomAt(pt.x, pt.y);
    } else {
      const mx = (pane.a[0] + pane.b[0]) / 2;
      const my = (pane.a[1] + pane.b[1]) / 2;
      room =
        roomAt(pt.x + 0.03 * pt.nx, pt.y + 0.03 * pt.ny) ||
        roomAt(pt.x, pt.y) ||
        roomAt(mx + 0.1 * pt.nx, my + 0.1 * pt.ny) ||
        roomAt(mx, my);
    }
    if (!room) continue;
    const row = patch(ctx, batch, shipId, targetDeckId, room);
    const expiresMs = stationPlaceLike ? atMs + 1000 * rules.paneSeconds : 0;
    const step = d3 <= nearRadiusM ? GLASS_BROKEN : GLASS_STEP[res.use];
    addImpact(
      row,
      {
        targetId: pane.id,
        kind: "glass",
        weaponId,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        nx: pt.nx,
        ny: pt.ny,
        nz: pt.nz,
        hits: 1,
        atMs,
        expiresMs,
      },
      true,
      rules.room,
      rules.mergeM,
      step,
    );
    if (
      gap &&
      row.panes.some((p) => p.targetId === pane.id && p.hits === 3) &&
      !row.gaps.some((g) => g.targetId === pane.id)
    ) {
      row.gaps.push(gap);
      changed = true;
      gapRows.add(row);
    }
    const screenId = screenIdFromPane(pane.id);
    if (
      screenId &&
      row.panes.some((p) => p.targetId === pane.id && p.hits >= GLASS_BROKEN)
    ) {
      brokenByDeck ??= new Map();
      let set = brokenByDeck.get(targetDeckId);
      if (!set) {
        set = new Set();
        brokenByDeck.set(targetDeckId, set);
      }
      set.add(screenId);
      if (shared) gapRows.add(row);
    }
  }
  if (!shared) {
    for (const row of batch.values()) save(ctx.db, row);
  } else if (gapRows.size) {
    for (const row of gapRows) flushRow(ctx.db, row);
  }
  if (brokenByDeck) {
    for (const [targetDeckId, ids] of brokenByDeck)
      notifyScreensBroken(ctx, shipId, targetDeckId, ids);
  }
  if (changed) {
    if (stationPlaceLike) renewStationSights(ctx.db, shipId);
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

function characterNearSegment(
  db: ReadContext["db"],
  shipId: string,
  deckId: string,
  a: readonly [number, number],
  b: readonly [number, number],
  radius: number,
): boolean {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    lenSq = dx * dx + dy * dy;
  if (!(lenSq > 1e-12)) return false;
  for (const c of db.character.by_ship.filter(shipId)) {
    if (db.evaBody?.characterId.find(c.id)) continue;
    if (deckOf({ db }, c.id) !== deckId) continue;
    const t = Math.min(
      1,
      Math.max(0, ((c.localX - a[0]) * dx + (c.localY - a[1]) * dy) / lenSq),
    );
    if (Math.hypot(c.localX - a[0] - t * dx, c.localY - a[1] - t * dy) < radius)
      return true;
  }
  return false;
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
    const current = pending.get(ctx.db)?.get(row.id) ?? row;
    const next = expireImpacts(current, now);
    for (const p of current.panes) {
      if (p.expiresMs > now || p.hits !== 3) continue;
      const gap = current.gaps.find((g) => g.targetId === p.targetId);
      if (gap) {
        if (obstructed(ctx.db, current, gap))
          next.panes.push({ ...p, expiresMs: now + 1000 * rules.retrySeconds });
      } else {
        const station = stationStructureOf(ctx, current.shipId);
        const pane =
          station && stationGlassLookup(station).byId.get(p.targetId);
        if (
          pane &&
          characterNearSegment(
            ctx.db,
            current.shipId,
            current.deckId,
            pane.a,
            pane.b,
            0.25,
          )
        )
          next.panes.push({ ...p, expiresMs: now + 1000 * rules.retrySeconds });
      }
    }
    const gaps = current.gaps.filter((g) =>
      next.panes.some((p) => p.targetId === g.targetId),
    );
    const mendedScreen = current.panes.some(
      (p) =>
        !!screenIdFromPane(p.targetId) &&
        !next.panes.some((n) => n.targetId === p.targetId),
    );
    if (gaps.length !== current.gaps.length) changed.add(current.shipId);
    save(ctx.db, { ...current, ...next, gaps });
    if (mendedScreen) notifyScreensMended(ctx, current.shipId, current.deckId);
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

/** What is taken away takes its broken glass along. */
export function forgetPanes(
  db: Context["db"],
  shipId: string,
  deckId: string,
  prefix: string,
) {
  const keep = (p: { targetId: string }) => !p.targetId.startsWith(prefix);
  for (const row of [
    ...(db.surfaceDamage?.by_visible_frame.filter(frame(shipId, deckId)) ?? []),
  ])
    if (!row.panes.every(keep))
      save(db, { ...row, panes: row.panes.filter(keep) });
}

/** Which screen ids (page or camera screen ids) are broken right now on this deck.
 * Does no search and allocates nothing when there are no damaged rows or broken screens. */
export function brokenScreensAt(
  db: Pick<ReadContext["db"], "surfaceDamage">,
  shipId: string,
  deckId: string,
  byId?: ReadonlyMap<string, BreakableGlass>,
): ReadonlySet<string> {
  const table = db.surfaceDamage;
  if (!table || !shipId || !deckId) return EMPTY_BROKEN_SCREENS;
  const rows = table.by_visible_frame
    ? table.by_visible_frame.filter(frame(shipId, deckId))
    : [...(table.by_ship?.filter(shipId) ?? [])].filter(
        (r) => r.deckId === deckId,
      );
  return brokenScreenIds(rows, byId);
}

type ShownSurface = Pick<SurfaceRow, "id" | "shipId" | "side" | "marks"> &
  Partial<Pick<SurfaceRow, "deckId" | "roomId" | "panes">>;
export function visibleSurfaceDamage(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.owner.isEqual(ctx.sender)) return [];
  const visible: ShownSurface[] = [];
  const rows = (shipId: string, deckId: string) =>
    ctx.db.surfaceDamage.by_visible_frame
      ? ctx.db.surfaceDamage.by_visible_frame.filter(frame(shipId, deckId))
      : [...(ctx.db.surfaceDamage.by_ship?.filter(shipId) ?? [])].filter(
          (r) => r.deckId === deckId,
        );
  const place = stationPlace(ctx, actor);
  if (place) {
    const here = [...rows(place.stationId, place.deckId)];
    let extraDecks: Map<number, SurfaceRow[]> | undefined;
    if (!place.hangarId && place.station.decks.size > 1) {
      for (const d of place.station.decks.keys()) {
        if (d === place.deck) continue;
        const deckRows = [
          ...rows(place.stationId, stationDeckId(place.stationId, d)),
        ];
        if (deckRows.length) {
          extraDecks ??= new Map();
          extraDecks.set(d, deckRows);
        }
      }
    }
    if (here.length || extraDecks) {
      const sight = stationSight(ctx, place);
      const seenRooms = sight.rooms;
      for (const row of here) if (seenRooms.has(row.roomId)) visible.push(row);
      if (extraDecks) {
        // Lower decks visible down through voids, or both decks when standing on a stair.
        for (const deckRows of extraDecks.values()) {
          for (const row of deckRows)
            if (seenRooms.has(row.roomId)) visible.push(row);
        }
        // Upper-floor balcony/stair rails overlooking voids above rooms the player sees from below.
        const upperMap = upperVoidRailsOf(place.station);
        if (upperMap.size) {
          let seenEntries:
            | Map<string, { row: SurfaceRow; panes: SurfaceImpact[] }>
            | undefined;
          for (const roomId of seenRooms) {
            const entries = upperMap.get(roomId);
            if (!entries) continue;
            for (const entry of entries) {
              if (seenRooms.has(entry.room)) continue;
              const deckRows = extraDecks.get(entry.deck);
              if (!deckRows) continue;
              for (const row of deckRows) {
                if (row.roomId !== entry.room || !row.panes.length) continue;
                for (const p of row.panes) {
                  if (!entry.railIds.has(p.targetId)) continue;
                  seenEntries ??= new Map();
                  let acc = seenEntries.get(row.id);
                  if (!acc) {
                    acc = { row, panes: [] };
                    seenEntries.set(row.id, acc);
                  }
                  if (!acc.panes.includes(p)) acc.panes.push(p);
                }
              }
            }
          }
          if (seenEntries) {
            for (const { row, panes } of seenEntries.values()) {
              visible.push({ ...row, marks: [], panes });
            }
          }
        }
      }
    }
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
