/**
 * Safe, additive one-time migration converting fixed `cargo.standard.medium` furniture crates on
 * existing ships into real `cargo-crate-small` (`shipCargoContainer`) cargo containers.
 *
 * Invariants:
 * - Zero DB rows written when a ship has no active fixed crates or when placement is deferred.
 * - Preserves exact container UUID, every item UUID, stack quantity, nested container, slot
 *   policy, property lock, factory load link, item binding, and open inventory windows.
 * - Expands capacity up to `cargo-crate-small` without ever shrinking an existing container.
 * - Places on the nearest valid cargo grid spot (floor first, then stacked), else nearest free
 *   floor (then stacked), never blocking doors/passages (`crate-ways.ts`), people, beams, or
 *   access to other storage/panels.
 * - If no spot is currently free (e.g. hold jammed or people standing everywhere), leaves the
 *   fixed crate untouched and retries later. Never deletes player items or containers.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import type { Identity } from "spacetimedb";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  prefabCargoGrids,
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { isWayfarerGameplay } from "@sidereal/content/wayfarer-authored-gameplay";
import type {
  FurnishingOverride,
  FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
import {
  cargoContainerCollision,
  cargoContainerSpec,
  cargoFootprintForRotation,
  hasClearCargoApproachToFootprint,
  projectCargoFootprintToShipLocal,
  validateCargoGridPlacement,
  verticallyDisjointCargoObstacleIds,
} from "@sidereal/sim/cargo-containers";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import {
  prefabCargoSockets,
  type PrefabCargoSocket,
} from "@sidereal/sim/prefab-cargo-sockets";
import { PREFAB_DECK_ID } from "@sidereal/sim/prefab-construction";
import {
  MAX_CONTAINERS_PER_SHIP,
  deckCargoGridBounds,
  deckClearHeightM,
  resolveShipLocalCargoPlacement,
} from "./cargo-containers";
import {
  crateSealed,
  floorGoodsBlockedByPolygons,
  placeKeptForBeam,
} from "./cargo-in-beam";
import { constructionCollision } from "./construction-doors";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { waysAround } from "./crate-ways";
import { mostCrates } from "./player-shares";
import { furnishingState } from "./ship-furnishings-tables";
import { shipPrefabBinding } from "./ship-logic";

type Context = ReducerCtx<InferSchema<typeof world>>;
type InstanceRow = NonNullable<
  ReturnType<Context["db"]["constructionInstance"]["id"]["find"]>
>;
type CargoRow = NonNullable<
  ReturnType<Context["db"]["shipCargoContainer"]["id"]["find"]>
>;

export const SMALL_CRATE_CLASS = "cargo-crate-small" as const;
const DEFAULT_CRATE_NAME = "Small crate";
const LEGACY_CRATE_NAMES = new Set([
  "",
  "Storage",
  "Storage crate",
  "Cargo crate",
]);
const CREW_RADIUS_M = 0.3;
const RETRY_BACKOFF_MICROS = 30_000_000n;
const MAX_CACHED_SHIPS = 4096;

/** Per-ship revision stamp for ships known to have zero active fixed crates. */
const settledShips = new Map<string, string>();
/** Deferred ships (no free spot right now) wait until this timestamp or a ship/instance change. */
const deferredShips = new Map<string, { stamp: string; untilMicros: bigint }>();

export function forgetMigratedCrateShips(): void {
  settledShips.clear();
  deferredShips.clear();
}

function deterministicMigratedCrateId(
  shipId: string,
  socketKey: string,
): string {
  const bytes = sha256(
    new TextEncoder().encode(
      `sidereal:migrated-crate:v1:${shipId}:${socketKey}`,
    ),
  );
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes.slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function isFixedCrateSocket(
  doc: Pick<ShipPrefabDocumentV1, "id" | "authoredGameplay">,
  socket: Pick<PrefabCargoSocket, "designId" | "key">,
): boolean {
  if (socket.designId !== "cargo.standard.medium") return false;
  if (isWayfarerGameplay(doc)) return socket.key.startsWith("Cargo_crate_");
  return true;
}

export function fixedCrateOverrideKey(
  socket: Pick<PrefabCargoSocket, "sourceId" | "key">,
): string {
  return socket.sourceId ?? socket.key;
}

/** Normalized display name when promoting a fixed crate (keeps custom player names). */
export function promotedCrateName(existingName?: string): string {
  const trimmed = existingName?.trim() ?? "";
  return LEGACY_CRATE_NAMES.has(trimmed) ? DEFAULT_CRATE_NAME : trimmed;
}

/** True when `overrides` contains ONLY `{ deleted: true }` tombstones for fixed crates. */
export function isMigratedCrateTombstonesOnly(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  overrides: FurnishingOverrides,
): boolean {
  const entries = Object.entries(overrides);
  if (!entries.length) return true;
  const fixedKeys = new Set(
    prefabCargoSockets(doc, 0, catalog)
      .filter((s) => isFixedCrateSocket(doc, s))
      .map((s) => fixedCrateOverrideKey(s)),
  );
  return entries.every(([key, pose]) => pose.deleted && fixedKeys.has(key));
}

function shipStamp(
  instanceRevision: bigint,
  furnishingRevision: bigint,
): string {
  return `${instanceRevision}:${furnishingRevision}`;
}

function rememberSettled(shipId: string, stamp: string): void {
  if (settledShips.size >= MAX_CACHED_SHIPS) settledShips.clear();
  settledShips.set(shipId, stamp);
  deferredShips.delete(shipId);
}

function steps(from: number, to: number): number[] {
  const out: number[] = [];
  const start = Math.ceil(from * 2 - 1e-9) / 2;
  for (let v = start; v <= to + 1e-9; v += 0.5) out.push(Math.round(v * 2) / 2);
  return out;
}

function planCentreOf(
  doc: ShipPrefabDocumentV1,
  shipLocalCentreM: readonly [number, number],
): readonly [number, number] {
  const [ox, oy] = prefabOrigin(doc);
  return [ox + shipLocalCentreM[1], oy - shipLocalCentreM[0]];
}

interface CandidateSpot {
  readonly x: number;
  readonly y: number;
  readonly priority: number;
  readonly dist2: number;
}

function collectCandidates(
  doc: ShipPrefabDocumentV1,
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  targetPlan: readonly [number, number],
  preferredRoom: string,
  width: number,
  height: number,
): { onGrid: CandidateSpot[]; offGrid: CandidateSpot[] } {
  const grids = prefabCargoGrids(doc, 0);
  const gridSeen = new Set<string>();
  const onGrid: CandidateSpot[] = [];
  const offGrid: CandidateSpot[] = [];

  for (const grid of grids) {
    const [gx0, gy0, gx1, gy1] = grid.rect;
    const sameRoom = grid.room === preferredRoom ? 0 : 1;
    for (const x of steps(gx0, gx1 - width)) {
      for (const y of steps(gy0, gy1 - height)) {
        const key = `${x},${y}`;
        if (gridSeen.has(key)) continue;
        gridSeen.add(key);
        const cx = x + width / 2;
        const cy = y + height / 2;
        const dx = cx - targetPlan[0];
        const dy = cy - targetPlan[1];
        onGrid.push({ x, y, priority: sameRoom, dist2: dx * dx + dy * dy });
      }
    }
  }

  for (const x of steps(bounds.minX, bounds.maxX - width)) {
    for (const y of steps(bounds.minY, bounds.maxY - height)) {
      const key = `${x},${y}`;
      if (gridSeen.has(key)) continue;
      const cx = x + width / 2;
      const cy = y + height / 2;
      const dx = cx - targetPlan[0];
      const dy = cy - targetPlan[1];
      offGrid.push({ x, y, priority: 2, dist2: dx * dx + dy * dy });
    }
  }

  const byNearest = (a: CandidateSpot, b: CandidateSpot) =>
    a.priority - b.priority || a.dist2 - b.dist2 || a.x - b.x || a.y - b.y;
  onGrid.sort(byNearest);
  offGrid.sort(byNearest);
  return { onGrid, offGrid };
}

function usableOnFrame(
  ctx: Context,
  instance: InstanceRow,
  deckId: string,
  frame: DeckCollisionFrame,
  cratesOnDeck: readonly CargoRow[],
  skipStorageId?: string,
): Set<string> {
  const binding = shipPrefabBinding(ctx.db, instance.id);
  const origin = binding ? prefabOrigin(binding.doc) : undefined;
  const stands = (position: readonly number[]) =>
    canOccupyDeck(
      frame,
      { shipId: instance.id, deckId, position: [position[0]!, position[1]!] },
      CREW_RADIUS_M,
    );
  const usable = new Set<string>();
  for (const row of cratesOnDeck) {
    const spec = cargoContainerSpec(row.sizeClass);
    const size = spec && cargoFootprintForRotation(spec, row.quarterTurns);
    if (!spec || !size) continue;
    const shape = projectCargoFootprintToShipLocal({
      x: row.x,
      y: row.y,
      width: size.width,
      height: size.height,
      quarterTurns: row.quarterTurns,
      prefabOriginM: origin,
    });
    const ignored = verticallyDisjointCargoObstacleIds({
      containerId: row.id,
      deckId,
      baseZM: row.baseZM ?? 0,
      heightM: spec.heightM,
      existing: cratesOnDeck,
    });
    if (
      shape.approachesM.some(
        (p) =>
          stands(p) &&
          hasClearCargoApproachToFootprint(
            frame,
            [p[0], p[1]],
            shape.centreM,
            ignored,
          ),
      )
    )
      usable.add(`cargo:${row.id}`);
  }
  for (const bound of ctx.db.instanceInventoryBinding.by_instance.filter(
    instance.id,
  )) {
    if (bound.containerId === skipStorageId) continue;
    const scope = ctx.db.inventoryContainerScope.containerId.find(
      bound.containerId,
    );
    if (scope?.deckId === deckId && stands([scope.accessX, scope.accessY]))
      usable.add(`storage:${bound.containerId}`);
  }
  for (const panel of binding?.logic?.panels ?? [])
    if (stands(panel.front)) usable.add(`panel:${panel.deviceId}`);
  return usable;
}

interface PlacedCandidate {
  readonly x: number;
  readonly y: number;
  readonly baseZM: number;
  readonly quarterTurns: number;
  readonly centreM: readonly [number, number];
  readonly accessPointM: readonly [number, number, number];
  readonly instanceRevision: bigint;
}

function findMigrationPlacement(
  ctx: Context,
  instance: InstanceRow,
  deckId: string,
  doc: ShipPrefabDocumentV1,
  socket: PrefabCargoSocket,
  overrideKey: string,
  boundContainerId: string | undefined,
): PlacedCandidate | undefined {
  const spec = cargoContainerSpec(SMALL_CRATE_CLASS)!;
  const size = cargoFootprintForRotation(spec, 0)!;
  const existing = [...ctx.db.shipCargoContainer.by_ship.filter(instance.id)];
  const existingOnDeck = existing.filter((c) => c.deckId === deckId);
  const bounds = deckCargoGridBounds(ctx, instance.id, deckId);
  const clearHeightM = deckClearHeightM(ctx, deckId);
  const targetPlan = planCentreOf(doc, socket.centreM);
  const { onGrid, offGrid } = collectCandidates(
    doc,
    bounds,
    targetPlan,
    socket.room,
    size.width,
    size.height,
  );

  const ignoreId = `socket:${overrideKey}`;
  const rawFrame = constructionCollision(ctx, instance, deckId);
  const baseFrame: DeckCollisionFrame = {
    ...rawFrame,
    obstacles: rawFrame.obstacles.filter((o) => o.id !== ignoreId),
  };
  const open = waysAround(ctx, instance, deckId, "", [ignoreId]);
  const origin = prefabOrigin(doc);
  let beforeUsable: Set<string> | undefined;

  const tryList = (
    list: readonly CandidateSpot[],
    allowStack: boolean,
  ): PlacedCandidate | undefined => {
    for (const { x, y } of list) {
      if (
        placeKeptForBeam(ctx.db, instance.id, deckId, {
          x,
          y,
          width: size.width,
          height: size.height,
        })
      )
        continue;
      const check = validateCargoGridPlacement({
        deckId,
        sizeClass: SMALL_CRATE_CLASS,
        x,
        y,
        quarterTurns: 0,
        bounds,
        existing,
        deckClearHeightM: clearHeightM,
      });
      if (!check.ok) continue;
      if (!allowStack && check.baseZM !== 0) continue;
      if (allowStack && check.baseZM === 0) continue;

      const projected = projectCargoFootprintToShipLocal({
        x,
        y,
        width: size.width,
        height: size.height,
        quarterTurns: 0,
        prefabOriginM: origin,
      });
      if (
        floorGoodsBlockedByPolygons(ctx.db, instance.id, deckId, [
          projected.polygonM,
        ])
      )
        continue;

      let resolved: ReturnType<typeof resolveShipLocalCargoPlacement>;
      try {
        resolved = resolveShipLocalCargoPlacement(ctx, {
          shipId: instance.id,
          deckId,
          x,
          y,
          width: size.width,
          height: size.height,
          baseZM: check.baseZM,
          heightM: spec.heightM,
          quarterTurns: 0,
          existingOnDeck,
          extraIgnoreObstacleIds: [ignoreId],
        });
      } catch (error) {
        if (!(error instanceof SenderError)) throw error;
        continue;
      }

      if (check.baseZM === 0 && !open(projected.polygonM)) continue;

      beforeUsable ??= usableOnFrame(
        ctx,
        instance,
        deckId,
        baseFrame,
        existingOnDeck,
        boundContainerId,
      );
      const probe: CargoRow = {
        id: boundContainerId ?? "__migrate_probe__",
        shipId: instance.id,
        deckId,
        sizeClass: SMALL_CRATE_CLASS,
        x,
        y,
        baseZM: check.baseZM,
        quarterTurns: 0,
        label: DEFAULT_CRATE_NAME,
        revision: 1n,
        updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      };
      const withProbeFrame =
        check.baseZM === 0
          ? cargoContainerCollision(baseFrame, [probe], origin)
          : baseFrame;
      const afterUsable = usableOnFrame(
        ctx,
        instance,
        deckId,
        withProbeFrame,
        [...existingOnDeck, probe],
        boundContainerId,
      );
      let blockedOther = false;
      for (const id of beforeUsable) {
        if (!afterUsable.has(id)) {
          blockedOther = true;
          break;
        }
      }
      if (blockedOther || !afterUsable.has(`cargo:${probe.id}`)) continue;

      return {
        x,
        y,
        baseZM: check.baseZM,
        quarterTurns: 0,
        centreM: resolved.centreM,
        accessPointM: resolved.accessPointM,
        instanceRevision: resolved.instanceRevision,
      };
    }
    return undefined;
  };

  return (
    tryList(onGrid, false) ??
    tryList(onGrid, true) ??
    tryList(offGrid, false) ??
    tryList(offGrid, true)
  );
}

/**
 * Migrate all active fixed `cargo.standard.medium` crates on one ship into real
 * `cargo-crate-small` containers.
 *
 * Writes zero rows when nothing changed. Safe to call repeatedly.
 */
export function migrateFixedCratesOnShip(
  ctx: Context,
  shipId: string,
): { converted: number; deferred: number } {
  const { db } = ctx;
  const ship = db.ship.id.find(shipId);
  const instance = ship && db.constructionInstance.id.find(shipId);
  const binding = instance && shipPrefabBinding(db, shipId);
  if (!ship || !instance || !binding) return { converted: 0, deferred: 0 };

  const furnishingRow = db.shipFurnishingState?.shipId.find(shipId);
  const furnishingRev = furnishingRow?.revision ?? 0n;
  const stamp = shipStamp(instance.revision, furnishingRev);
  if (settledShips.get(shipId) === stamp) return { converted: 0, deferred: 0 };

  const deck = [...db.constructionDeck.by_instance.filter(shipId)].find(
    (d) => d.sourceDeckId === PREFAB_DECK_ID,
  );
  if (!deck) return { converted: 0, deferred: 0 };

  const currentFurnishing = furnishingState(db, shipId);
  const sockets = prefabCargoSockets(
    binding.doc,
    0,
    binding.catalog,
    currentFurnishing.overrides,
  ).filter((s) => isFixedCrateSocket(binding.doc, s));

  if (!sockets.length) {
    rememberSettled(shipId, stamp);
    return { converted: 0, deferred: 0 };
  }

  const spec = cargoContainerSpec(SMALL_CRATE_CLASS)!;
  const nextOverrides: Record<string, FurnishingOverride> = {
    ...currentFurnishing.overrides,
  };
  let converted = 0;
  let deferred = 0;
  const convertedIds: string[] = [];
  const now = ctx.timestamp.microsSinceUnixEpoch;

  for (const socket of sockets) {
    const overrideKey = fixedCrateOverrideKey(socket);
    const placedObjectId = `${shipId}:${deck.id}:${socket.key}`;
    const existingBinding =
      db.instanceInventoryBinding.placedObjectId.find(placedObjectId);

    if (existingBinding) {
      const box = db.inventoryContainer.id.find(existingBinding.containerId);
      const scope = db.inventoryContainerScope.containerId.find(
        existingBinding.containerId,
      );
      if (
        !box ||
        !scope ||
        scope.rootContainerId !== box.id ||
        scope.instanceId !== shipId ||
        scope.deckId !== deck.id ||
        scope.lifecycle !== "active" ||
        db.shipCargoContainer.id.find(box.id) ||
        crateSealed(db, box.id) ||
        db.stationCargoRelease?.containerId.find(box.id)
      ) {
        deferred++;
        continue;
      }
    }

    if (
      [...db.shipCargoContainer.by_ship.filter(shipId)].length >=
        MAX_CONTAINERS_PER_SHIP ||
      db.shipCargoContainer.count() >= mostCrates()
    ) {
      deferred++;
      continue;
    }

    const spot = findMigrationPlacement(
      ctx,
      instance,
      deck.id,
      binding.doc,
      socket,
      overrideKey,
      existingBinding?.containerId,
    );
    if (!spot) {
      deferred++;
      continue;
    }

    if (existingBinding) {
      const containerId = existingBinding.containerId;
      const box = db.inventoryContainer.id.find(containerId)!;
      const label = promotedCrateName(box.name);
      const width = Math.max(box.width, spec.gridWidth);
      const height = Math.max(box.height, spec.gridHeight);
      const maxMassKg = Math.max(box.maxMassKg, spec.maxMassKg);

      db.instanceInventoryBinding.placedObjectId.delete(placedObjectId);
      db.shipCargoContainer.insert({
        id: containerId,
        shipId,
        deckId: deck.id,
        sizeClass: SMALL_CRATE_CLASS,
        x: spot.x,
        y: spot.y,
        baseZM: spot.baseZM,
        quarterTurns: spot.quarterTurns,
        label,
        revision: 1n,
        updatedMicros: now,
      });
      db.inventoryContainer.id.update({
        ...box,
        name: label,
        width,
        height,
        maxMassKg,
        localX: spot.centreM[0],
        localY: spot.centreM[1],
      });
      for (const scope of [
        ...db.inventoryContainerScope.by_root.filter(containerId),
      ]) {
        db.inventoryContainerScope.containerId.update({
          ...scope,
          placedObjectId: `cargo:${containerId}`,
          definitionRevision:
            scope.containerId === containerId
              ? `cargo-container:${SMALL_CRATE_CLASS}`
              : scope.definitionRevision,
          instanceRevision: spot.instanceRevision,
          accessX: spot.accessPointM[0],
          accessY: spot.accessPointM[1],
          accessZ: spot.accessPointM[2],
          revision: scope.revision + 1n,
        });
      }
      convertedIds.push(containerId);
    } else {
      const containerId = deterministicMigratedCrateId(shipId, socket.key);
      if (
        db.shipCargoContainer.id.find(containerId) ||
        db.inventoryContainer.id.find(containerId)
      ) {
        deferred++;
        continue;
      }
      db.shipCargoContainer.insert({
        id: containerId,
        shipId,
        deckId: deck.id,
        sizeClass: SMALL_CRATE_CLASS,
        x: spot.x,
        y: spot.y,
        baseZM: spot.baseZM,
        quarterTurns: spot.quarterTurns,
        label: DEFAULT_CRATE_NAME,
        revision: 1n,
        updatedMicros: now,
      });
      db.inventoryContainer.insert({
        id: containerId,
        characterId: "",
        parentItemId: "",
        kind: "grid",
        name: DEFAULT_CRATE_NAME,
        width: spec.gridWidth,
        height: spec.gridHeight,
        maxMassKg: spec.maxMassKg,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        shipId,
        localX: spot.centreM[0],
        localY: spot.centreM[1],
        carried: false,
      });
      db.inventoryContainerScope.insert({
        containerId,
        rootContainerId: containerId,
        rootKind: "instance",
        rootCharacterId: "",
        instanceId: shipId,
        deckId: deck.id,
        placedObjectId: `cargo:${containerId}`,
        instanceRevision: spot.instanceRevision,
        definitionRevision: `cargo-container:${SMALL_CRATE_CLASS}`,
        accessX: spot.accessPointM[0],
        accessY: spot.accessPointM[1],
        accessZ: spot.accessPointM[2],
        lifecycle: "active",
        revision: 1n,
      });
      convertedIds.push(containerId);
    }

    nextOverrides[overrideKey] = {
      dx: 0,
      dy: 0,
      yaw: 0,
      snap: true,
      deleted: true,
    };
    converted++;
  }

  if (converted > 0) {
    const nextFurnishingRev = furnishingRev + 1n;
    const nextRow = {
      shipId,
      revision: nextFurnishingRev,
      overridesJson: JSON.stringify(nextOverrides),
      updatedMicros: now,
    };
    if (furnishingRow) db.shipFurnishingState.shipId.update(nextRow);
    else db.shipFurnishingState.insert(nextRow);
    // Re-qualify access points against the final deck layout (a later migrated crate may have
    // occupied an earlier crate's first approach while leaving another approach clear).
    const finalOnDeck = [
      ...db.shipCargoContainer.by_ship.filter(shipId),
    ].filter((c) => c.deckId === deck.id);
    for (const cid of convertedIds) {
      const row = db.shipCargoContainer.id.find(cid);
      if (!row) continue;
      const size = cargoFootprintForRotation(spec, row.quarterTurns);
      if (!size) continue;
      try {
        const finalPos = resolveShipLocalCargoPlacement(ctx, {
          containerId: cid,
          shipId,
          deckId: deck.id,
          x: row.x,
          y: row.y,
          width: size.width,
          height: size.height,
          baseZM: row.baseZM,
          heightM: spec.heightM,
          quarterTurns: row.quarterTurns,
          existingOnDeck: finalOnDeck,
        });
        for (const s of [...db.inventoryContainerScope.by_root.filter(cid)]) {
          if (
            Math.abs(s.accessX - finalPos.accessPointM[0]) > 1e-6 ||
            Math.abs(s.accessY - finalPos.accessPointM[1]) > 1e-6 ||
            Math.abs(s.accessZ - finalPos.accessPointM[2]) > 1e-6
          ) {
            db.inventoryContainerScope.containerId.update({
              ...s,
              accessX: finalPos.accessPointM[0],
              accessY: finalPos.accessPointM[1],
              accessZ: finalPos.accessPointM[2],
            });
          }
        }
      } catch {
        // Keep the previously qualified access point if crew moved mid-step.
      }
    }
    const freshShip = db.ship.id.find(shipId);
    if (freshShip)
      db.ship.id.update({ ...freshShip, revision: freshShip.revision + 1n });
    markShipFlightDirty(ctx, shipId);
    const newStamp = shipStamp(instance.revision, nextFurnishingRev);
    if (deferred === 0) rememberSettled(shipId, newStamp);
    else
      deferredShips.set(shipId, {
        stamp: newStamp,
        untilMicros: now + RETRY_BACKOFF_MICROS,
      });
  } else if (deferred > 0) {
    deferredShips.set(shipId, {
      stamp,
      untilMicros: now + RETRY_BACKOFF_MICROS,
    });
  }

  return { converted, deferred };
}

/** Migrate all ships of an entering player (same hook point as `fitLockersOf`). */
export function migrateFixedCratesOfOwner(ctx: Context, owner: Identity): void {
  for (const { shipId } of [...ctx.db.gameShipAccess.by_owner.filter(owner)]) {
    migrateFixedCratesOnShip(ctx, shipId);
  }
}

/** Test helper: reset in-memory migration caches between isolated test worlds. */
export function forgetFixedCrateMigration(): void {
  settledShips.clear();
  deferredShips.clear();
}

/**
 * Throttled world-tick step: checks at most one unsettled ship per tick.
 * Settled ships are skipped in O(1) with zero DB writes; deferred ships retry after 30 s.
 */
export function stepFixedCrateMigration(ctx: Context): void {
  const { db } = ctx;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const instance of db.constructionInstance.iter()) {
    const shipId = instance.id;
    const furnishingRev =
      db.shipFurnishingState?.shipId.find(shipId)?.revision ?? 0n;
    const stamp = shipStamp(instance.revision, furnishingRev);
    if (settledShips.get(shipId) === stamp) continue;
    const deferred = deferredShips.get(shipId);
    if (deferred && deferred.stamp === stamp && now < deferred.untilMicros)
      continue;
    migrateFixedCratesOnShip(ctx, shipId);
    return;
  }
}
