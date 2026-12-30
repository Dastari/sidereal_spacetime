/** A changed hull may have less room. Move complete, identified roots, including nested containers. */
import { mostCrates } from "./player-shares";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { freeFloorSpot, STATION_CARGO } from "@sidereal/sim/station-cargo";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { storagePlaceDesign } from "@sidereal/sim/prefab-cargo-sockets";
import { MAX_CONTAINERS_PER_SHIP } from "./cargo-containers";
import { crateSealed } from "./cargo-in-beam";
import type world from "./index";
import { promotedCrateName, SMALL_CRATE_CLASS } from "./migrate-fixed-crates";
import { archiveRow } from "./ship-operator";
import { findPlace, type UpgradeDeck } from "./ship-upgrade-contents";
import { floorCrates, placeAtStation } from "./station-cargo";
import { stationStructureFor } from "./station-plans";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Crate = UpgradeDeck["crates"][number];
type Move = {
  crate: Crate;
  containers: string[];
  socket?: string;
  store?: { stationId: string; bayId: string; deck: number };
};

function storeSpace(
  ctx: Context,
  shipId: string,
  sizeClass: string,
  planned: Move[],
) {
  const { db } = ctx,
    motion = shipMotionOf(db, shipId)!,
    owner = db.ship.id.find(shipId)!.owner;
  if (!db.gameShipAccess.shipId.find(shipId)) return;
  const distance = (host: { x: number; y: number }) =>
    Math.hypot(host.x - motion.x, host.y - motion.y);
  const hosts = [...db.stationPlanHost.by_system.filter(motion.systemId)]
    .filter((h) => h.stage === "public")
    .sort(
      (a, b) =>
        distance(a) - distance(b) || a.stationId.localeCompare(b.stationId),
    );
  for (const host of hosts) {
    const { stationId } = host,
      plan = stationStructureFor(db, host)?.plan;
    if (!plan) continue;
    const prior = planned.filter((m) => m.store?.stationId === stationId);
    if (
      prior.length +
        [
          ...db.stationCrate.by_owner.filter(owner),
          ...db.stationCargoRelease.by_owner.filter(owner),
        ].filter((c) => c.stationId === stationId).length >=
      STATION_CARGO.storeLimit
    )
      continue;
    for (const bay of plan.cargoBays ?? []) {
      const deck = plan.rooms.find((r) => r.id === bay.store.room)?.deck;
      if (deck === undefined) continue;
      const rect = bay.store.rect;
      const slot = freeFloorSpot(
        rect,
        [
          ...floorCrates(ctx, stationId, plan, deck),
          ...prior.filter((m) => m.store?.deck === deck).map((m) => m.crate),
        ],
        sizeClass,
        STATION_CARGO.storeGapM,
        [(rect[0] + rect[2]) / 2, rect[3]],
      );
      if (slot) return { store: { stationId, bayId: bay.id, deck }, slot };
    }
  }
}

/** The rounds have first claim on the grid. Where a fixed locker no longer exists, its contents
 * and slot policy travel together in a crate. Never downgrade an item to anonymous freight. */
export function planReplacementStorage(
  ctx: Context,
  deck: UpgradeDeck,
  taken: Crate[],
  displaced: Map<string, string | undefined>,
) {
  const { db } = ctx,
    moves: Move[] = [];
  for (const [id, socket] of displaced) {
    const box = db.inventoryContainer.id.find(id),
      old = db.shipCargoContainer.id.find(id),
      scope = db.inventoryContainerScope.containerId.find(id);
    if (
      !box ||
      box.shipId !== deck.shipId ||
      !scope ||
      scope.rootContainerId !== id ||
      scope.instanceId !== deck.shipId ||
      scope.lifecycle !== "active" ||
      scope.deckId !== deck.deckId ||
      scope.placedObjectId !== (socket ?? `cargo:${id}`) ||
      (socket ? !!old : !old) ||
      crateSealed(db, id) ||
      db.stationCargoRelease.containerId.find(id)
    )
      throw new SenderError("Cannot move unqualified or reserved cargo " + id);
    const isFixedCrate =
      !old &&
      !!socket &&
      storagePlaceDesign(socket) === "cargo.standard.medium";
    const sizeClass =
      old?.sizeClass ??
      (isFixedCrate ? SMALL_CRATE_CLASS : "cargo-crate-large");
    if (!cargoContainerSpec(sizeClass))
      throw new SenderError("Unknown freight size " + sizeClass);
    const place =
      taken.length < MAX_CONTAINERS_PER_SHIP &&
      findPlace(deck, sizeClass, taken);
    const remote = place
      ? undefined
      : storeSpace(ctx, deck.shipId, sizeClass, moves);
    if (!place && !remote)
      throw new SenderError(
        "No room aboard or at a nearby station for " + box.name,
      );
    const crate: Crate = {
      id,
      label:
        old?.label ?? (isFixedCrate ? promotedCrateName(box.name) : box.name),
      sizeClass,
      shipId: deck.shipId,
      deckId: deck.deckId,
      baseZM: 0,
      x: place ? place.x : remote!.slot.x,
      y: place ? place.y : remote!.slot.y,
      quarterTurns: place ? place.quarterTurns : remote!.slot.quarterTurns,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      revision: (old?.revision ?? 0n) + 1n,
    };
    const containers = [...db.inventoryContainerScope.by_root.filter(id)].map(
      (s) => s.containerId,
    );
    if (place) taken.push(crate);
    moves.push({ crate, containers, socket, store: remote?.store });
  }
  if (
    db.shipCargoContainer.count() +
      BigInt(
        moves.filter((m) => m.socket).length +
          taken.filter((c) => c.id.startsWith("new-")).length,
      ) >
    mostCrates()
  )
    throw new SenderError("Too many crates");
  return moves;
}

export function moveReplacementStorage(
  ctx: Context,
  moves: Move[],
  owner: Context["sender"],
  op: string,
  sequence: { next: number },
) {
  const { db } = ctx;
  for (const { crate, socket, store, containers } of moves) {
    const { id } = crate;
    if (socket) {
      const binding = db.instanceInventoryBinding.placedObjectId.find(socket)!;
      archiveRow(
        db,
        op,
        sequence,
        "instanceInventoryBinding",
        "deleted",
        binding,
      );
      db.instanceInventoryBinding.placedObjectId.delete(socket);
      db.shipCargoContainer.insert(crate);
      const spec = cargoContainerSpec(crate.sizeClass);
      const box = db.inventoryContainer.id.find(id);
      if (
        box &&
        spec &&
        storagePlaceDesign(socket) === "cargo.standard.medium"
      ) {
        const nextBox = {
          ...box,
          name: crate.label,
          width: Math.max(box.width, spec.gridWidth),
          height: Math.max(box.height, spec.gridHeight),
          maxMassKg: Math.max(box.maxMassKg, spec.maxMassKg),
        };
        if (
          nextBox.name !== box.name ||
          nextBox.width !== box.width ||
          nextBox.height !== box.height ||
          nextBox.maxMassKg !== box.maxMassKg
        ) {
          archiveRow(db, op, sequence, "inventoryContainer", "updated", box);
          db.inventoryContainer.id.update(nextBox);
        }
      }
      for (const cid of containers) {
        const scope = db.inventoryContainerScope.containerId.find(cid)!;
        archiveRow(
          db,
          op,
          sequence,
          "inventoryContainerScope",
          "updated",
          scope,
        );
        db.inventoryContainerScope.containerId.update({
          ...scope,
          placedObjectId: `cargo:${id}`,
          definitionRevision: `cargo-container:${crate.sizeClass}`,
        });
      }
    } else {
      archiveRow(
        db,
        op,
        sequence,
        "shipCargoContainer",
        "updated",
        db.shipCargoContainer.id.find(id)!,
      );
      db.shipCargoContainer.id.update(crate);
    }
    if (!store) continue;
    const { stationId, bayId, deck } = store;
    placeAtStation(ctx, stationId, crate, deck, crate);
    db.stationCrate.insert({
      containerId: id,
      stationId,
      bayId,
      owner,
      place: "store",
      liftId: "",
      down: true,
      readyMicros: ctx.timestamp.microsSinceUnixEpoch,
      revision: 1n,
    });
    const stored = db.shipCargoContainer.id.find(id);
    if (
      stored?.shipId !== stationId ||
      stored.deckId !== stationDeckId(stationId, deck)
    )
      throw new SenderError("Station cargo transfer failed");
  }
}
