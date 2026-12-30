import { pileMassKg } from "./salvage";
import { isMachineBox } from "@sidereal/sim/machine-box";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import {
  LINE_CRATE_TARE_KG,
  lineMass,
} from "@sidereal/sim/factory-line-designs";
import { layoutOf } from "./factory-floor-space";
import {
  furnishingState,
  emptyFurnishingStorage,
} from "./ship-furnishings-tables";
import {
  isWayfarerGameplay,
  assertWayfarerPrefabContract,
  WAYFARER_STORAGE_OBJECTS,
} from "@sidereal/content/wayfarer-authored-gameplay";
import type { FurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { ConstructionDocument } from "@sidereal/content/construction";
import {
  PHYSICAL_CATALOG,
  CREW_BODY_DEFINITION,
} from "@sidereal/content/physical-definitions";
import type { GridDefinition } from "@sidereal/sim/inventory";
import { itemDefinitions } from "./item-definitions";
import { inventoryMass, type InventorySnapshot } from "@sidereal/sim/inventory";
import {
  reuseFlightStatic,
  transformFlightVector,
  type FlightPlacedPart,
  type FlightCargoMass,
  type FlightCrewMass,
} from "@sidereal/sim/flight-definition";
import { legacyInventorySnapshot } from "./scoped-inventory-authority";
import {
  sharedShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { currentShipPower } from "./ship-power";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import {
  PREFAB_DECK_ID,
  isPrefabConstruction,
} from "@sidereal/sim/prefab-construction";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { ammoStoreMount } from "@sidereal/sim/ship-ammo-store";
import {
  PREFAB_FLIGHT_DEFINITION,
  prefabFlightInput,
  sharedPrefabFlightModel,
  prefabPlacedObjectId,
  type PrefabFlightModel,
} from "@sidereal/sim/prefab-flight";

type Context = ReducerCtx<InferSchema<typeof world>>;

/**
 * Immutable data derived from one installed ship source. Every field is a pure function of the
 * two source texts, so an aborted transaction cannot leave a wrong value behind. Live rows
 * (fittings, power, damage, cargo, furnishings, crew) are never stored here.
 */
class FlightSource {
  readonly document: ConstructionDocument;
  /** Parts, catalogue and hull with this ship's placed-object ids, frozen for compiler reuse. */
  private model?: PrefabFlightModel & { placed: FlightPlacedPart[] };
  private prefab?: ShipPrefabDocumentV1;
  private sockets?: {
    overridesJson: string;
    centres: ReadonlyMap<string, [number, number]>;
  };
  constructor(
    readonly shipId: string,
    readonly revision: bigint,
    readonly documentJson: string,
    readonly idMapJson: string,
  ) {
    this.document = JSON.parse(documentJson) as ConstructionDocument;
    JSON.parse(idMapJson); // A malformed identity map still rejects the ship.
  }
  prefabDocument(): ShipPrefabDocumentV1 {
    if (!isPrefabConstruction(this.document))
      throw Error("prefab-flight-source");
    return (this.prefab ??= sharedShipPrefab(
      this.document.prefab.document,
      this.document.prefab.catalog,
    ));
  }
  /** Storage socket centres (ship-local m) by socket key for the current furnishing layout. */
  socketCentres(overridesJson: string, overrides: FurnishingOverrides) {
    if (this.sockets?.overridesJson !== overridesJson) {
      const document = this.document;
      if (!isPrefabConstruction(document)) throw Error("prefab-flight-source");
      this.sockets = {
        overridesJson,
        centres: new Map(
          prefabCargoSockets(
            this.prefabDocument(),
            0,
            prefabComponentCatalogFor(document.prefab.catalog),
            overrides,
          ).map((s) => [s.key, s.centreM] as const),
        ),
      };
    }
    return this.sockets.centres;
  }
  flightModel() {
    if (!this.model) {
      const model = sharedPrefabFlightModel(this.documentJson);
      const placed = model.parts.map(({ sourceId, ...part }) => ({
        ...part,
        id: prefabPlacedObjectId(this.shipId, sourceId),
      }));
      reuseFlightStatic(placed, model.catalog, model.hull);
      this.model = { ...model, placed };
    }
    return this.model;
  }
}
/** Bounded and optional: a miss only repeats the parse. Least recently used ships leave first. */
const FLIGHT_SOURCES = new Map<string, FlightSource>();
export const FLIGHT_SOURCE_LIMIT = 32;
export const clearFlightSources = () => FLIGHT_SOURCES.clear();
export const flightSourceCount = () => FLIGHT_SOURCES.size;
function flightSourceOf(instance: {
  id: string;
  revision: bigint;
  documentJson: string;
  idMapJson: string;
}): FlightSource {
  const { id, revision, documentJson, idMapJson } = instance;
  let source = FLIGHT_SOURCES.get(id);
  // The full texts are compared. A hash or revision alone could match after a rolled-back refit.
  if (
    !source ||
    source.revision !== revision ||
    source.documentJson !== documentJson ||
    source.idMapJson !== idMapJson
  )
    source = new FlightSource(id, revision, documentJson, idMapJson);
  FLIGHT_SOURCES.delete(id);
  FLIGHT_SOURCES.set(id, source);
  if (FLIGHT_SOURCES.size > FLIGHT_SOURCE_LIMIT)
    FLIGHT_SOURCES.delete(FLIGHT_SOURCES.keys().next().value!);
  return source;
}

function bounded<T>(rows: Iterable<T>, limit: number): T[] {
  const out: T[] = [];
  for (const row of rows) {
    if (out.length === limit) throw Error("flight-input-read-budget");
    out.push(row);
  }
  return out;
}
/**
 * Mass (kg) a character carries and wears: carried containers with their contents and every
 * equipped item. The crew-mass rule of flight; EVA adds it to the suited body.
 */
export function characterCarriedMassKg(
  ctx: Parameters<typeof legacyInventorySnapshot>[0],
  characterId: string,
): number {
  const snapshot = legacyInventorySnapshot(ctx, characterId),
    masses = payloadMass(ctx, snapshot);
  let carried = 0;
  for (const root of snapshot.containers.filter(
    (c) => c.carried && !c.parentItemId,
  ))
    carried += masses.containerMass(root.id);
  for (const item of snapshot.items.filter((i) => i.equipmentSlot))
    carried += masses.itemMass(item.id);
  return carried;
}
/** The physical catalogue is frozen content; these replace a linear search per item. */
const PHYSICAL_BY_ID = new Map(
  PHYSICAL_CATALOG.definitions.map((d) => [d.id, d]),
);
const PAYLOAD_V1 = new Map(
  PHYSICAL_CATALOG.definitions
    .filter(
      (d) =>
        d.revision === 1 && (d.kind === "inventory" || d.kind === "liquid"),
    )
    .map((d) => [d.kind + ":" + d.id, d]),
);
/**
 * Payload mass from each item's pinned definition (X-2). Revision 1 keeps the explicit v1 physical
 * snapshot (equal to the seed); a later revision, or an item the snapshot does not list, uses its
 * pinned definition's mass. A published edit never retunes items already aboard.
 */
function payloadMass(
  ctx: Parameters<typeof itemDefinitions>[0],
  snapshot: InventorySnapshot,
) {
  const defs = itemDefinitions(ctx);
  const definitions = new Map<string, GridDefinition>();
  const densities: Record<string, number> = {};
  for (const item of snapshot.items) {
    const pin = defs.pin(item),
      inventory = defs.find(item);
    const physical =
      pin.itemRevision === 1n
        ? PAYLOAD_V1.get("inventory:inventory:" + item.definitionId)
        : undefined;
    if (!inventory)
      throw Error("missing-inventory-physical-definition:" + item.definitionId);
    definitions.set(item.id, {
      ...inventory,
      massKg: physical?.massKg ?? inventory.massKg,
    });
  }
  for (const c of snapshot.containers)
    if (c.kind === "liquid") {
      const physical = PAYLOAD_V1.get("liquid:liquid:" + c.liquidType);
      if (!physical)
        throw Error("missing-liquid-physical-definition:" + c.liquidType);
      densities[c.liquidType] = physical.massKg;
    }
  for (const c of snapshot.containers) {
    if (c.kind !== "grid" && c.kind !== "liquid")
      throw Error("invalid-flight-container-kind");
    if (
      c.kind === "liquid" &&
      (!Number.isFinite(c.amountLitres) ||
        !Number.isFinite(c.capacityLitres) ||
        c.amountLitres < 0 ||
        c.amountLitres > c.capacityLitres ||
        !(c.liquidType in densities))
    )
      throw Error("invalid-flight-liquid-mass");
  }
  return inventoryMass(snapshot, (i) => definitions.get(i.id), densities);
}
/** Both fitted storage and free-standing cargo own scoped inventory trees. */
function scopedPayloadKg(ctx: Context, shipId: string, rootId: string) {
  // No limit here: cargo must never keep a ship from flying. The cells of a crate are the limit.
  const containers = [
    ...ctx.db.inventoryContainerScope.by_root.filter(rootId),
  ].map((m) => {
    const c = ctx.db.inventoryContainer.id.find(m.containerId);
    if (!c || m.lifecycle !== "active" || m.instanceId !== shipId)
      throw Error("invalid-flight-cargo-membership");
    return c;
  });
  const items = [...ctx.db.inventoryItemMembership.by_root.filter(rootId)].map(
    (m) => {
      const item = ctx.db.inventoryItem.id.find(m.itemId);
      if (!item || item.containerId !== m.containerId || item.equipmentSlot)
        throw Error("invalid-flight-payload-membership");
      return item;
    },
  );
  return payloadMass(ctx, { containers, items }).containerMass(rootId);
}
/** Read current authoritative placement and inventory joins only. No reducer
 * supplies this input, no fixture fills missing mass, and no permission follows
 * from successful physical compilation. Source admission remains separate. */
export function readConstructionFlightInput(ctx: Context, shipId: string) {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (!instance) throw Error("missing-authored-flight-instance");
  if (
    instance.documentJson.length > 1_048_576 ||
    instance.idMapJson.length > 1_048_576
  )
    throw Error("flight-document-budget");
  // Prefab ships compile from their grammar data and component stats; the binding's
  // definition pin selects the path (written only by trusted installation code).
  const prefab =
    ctx.db.constructionFlightBinding.shipId.find(shipId)?.definitionId ===
    PREFAB_FLIGHT_DEFINITION;
  // Only trusted prefab installations compile flight (the Wayfarer variants were
  // retired on 2026-09-29).
  if (!prefab) throw Error("unqualified-flight-structure");
  const source = flightSourceOf(instance);
  const document = source.document;
  const furnishing = furnishingState(ctx.db, shipId);
  const fittingRows = bounded(
    ctx.db.constructionFlightFitting.by_ship.filter(shipId),
    256,
  );
  const fittings = fittingRows.map(
    ({
      id,
      placedObjectId,
      definitionId,
      definitionRevision,
      installed,
      powered,
      availability,
    }) => ({
      id,
      placedObjectId,
      definitionId,
      definitionRevision,
      installed,
      powered,
      availability,
    }),
  );
  if (fittingRows.some((f) => f.shipId !== shipId))
    throw Error("flight-fitting-ship-mismatch");
  const replacements: { placedObjectId: string; part: FlightPlacedPart }[] = [];
  const cargo: FlightCargoMass[] = [];
  const crew: FlightCrewMass[] = [];
  const roots = new Set<string>();
  const shellPoint = (part: FlightPlacedPart): readonly [number, number] => {
    const definition = PHYSICAL_BY_ID.get(part.definitionId);
    if (!definition || definition.revision !== part.revision)
      throw Error("missing-cargo-shell-definition");
    const local = transformFlightVector(
      definition.centroid,
      part.rotation,
      part.flipped,
    );
    return [part.position[0] + local[0], part.position[1] + local[1]];
  };
  for (const binding of ctx.db.instanceInventoryBinding.by_instance.filter(
    shipId,
  )) {
    // The mass of a gun or a magazine is that of the part with its rounds.
    if (ammoStoreMount(binding.placedObjectId)) {
      roots.add(binding.containerId);
      continue;
    }
    const root = ctx.db.inventoryContainer.id.find(binding.containerId);
    const scope = ctx.db.inventoryContainerScope.containerId.find(
      binding.containerId,
    );
    const prefix = `${shipId}:${binding.deckId}:`;
    const sourceObject = binding.placedObjectId.startsWith(prefix)
      ? binding.placedObjectId.slice(prefix.length)
      : "";
    // Only a preserved, empty, exact authored-source deletion can leave a retired root.
    if (
      root &&
      scope &&
      scope.lifecycle === "retired" &&
      scope.rootContainerId === root.id &&
      scope.instanceId === shipId &&
      scope.deckId === binding.deckId &&
      root.shipId === shipId &&
      scope.placedObjectId === binding.placedObjectId &&
      scope.rootKind === "instance" &&
      scope.instanceRevision === instance.revision &&
      !roots.has(root.id) &&
      furnishing.overrides[sourceObject]?.deleted &&
      WAYFARER_STORAGE_OBJECTS.some((id) => id === sourceObject) &&
      isPrefabConstruction(document) &&
      isWayfarerGameplay(source.prefabDocument()) &&
      emptyFurnishingStorage(ctx.db, root.id)
    ) {
      assertWayfarerPrefabContract(source.prefabDocument());
      roots.add(root.id);
      continue;
    }
    if (
      !root ||
      root.parentItemId ||
      !scope ||
      scope.rootContainerId !== root.id ||
      scope.instanceId !== shipId ||
      scope.placedObjectId !== binding.placedObjectId ||
      scope.lifecycle !== "active" ||
      scope.rootKind !== "instance" ||
      roots.has(root.id)
    )
      throw Error("invalid-flight-cargo-root-binding");
    roots.add(root.id);
    const assembly = ctx.db.constructionCargoAssembly.containerId.find(root.id);
    let shell: FlightPlacedPart | undefined;
    let position: readonly [number, number] | undefined;
    if (assembly) {
      const p = ctx.db.constructionCargoPlacement.containerId.find(root.id);
      if (
        !p ||
        assembly.instanceId !== shipId ||
        p.instanceId !== shipId ||
        assembly.placedObjectId !== binding.placedObjectId ||
        assembly.lifecycle !== "active" ||
        !["oneMetre", "twoMetre"].includes(assembly.carrierSize)
      )
        throw Error("invalid-flight-carrier-placement");
      shell = {
        id: binding.placedObjectId,
        definitionId:
          assembly.carrierSize === "oneMetre" ? "carrier-1m" : "carrier-2m",
        revision: 1,
        position: [p.originX / 32, p.originY / 32, p.originZ / 32],
        rotation: (p.quarterTurns * Math.PI) / 2,
        flipped: false,
      };
      replacements.push({
        placedObjectId: binding.placedObjectId,
        part: shell,
      });
    } else {
      const part = document.layout.assembly?.parts.find(
        (p) => p.id === binding.placedObjectId,
      );
      if (part)
        shell = {
          id: part.id,
          definitionId: "physical:" + part.assetId,
          revision: 1,
          position: part.position,
          rotation: part.rotation,
          flipped: part.flipped,
        };
      else {
        // Prefab storage socket (operator-bound crate or locker): furniture carries no flight
        // shell of its own, so the payload mass sits at the socket centre on the prefab deck.
        const deck = ctx.db.constructionDeck.id.find(binding.deckId);
        const prefix = `${shipId}:${binding.deckId}:`;
        const centre =
          deck?.instanceId === shipId &&
          deck.sourceDeckId === PREFAB_DECK_ID &&
          binding.placedObjectId.startsWith(prefix)
            ? source
                .socketCentres(furnishing.overridesJson, furnishing.overrides)
                .get(binding.placedObjectId.slice(prefix.length))
            : undefined;
        if (!centre) throw Error("missing-flight-cargo-shell");
        position = centre;
      }
    }
    cargo.push({
      containerId: root.id,
      massKg: scopedPayloadKg(ctx, shipId, root.id),
      position: position ?? shellPoint(shell!),
    });
  }
  // Deck cargo is placed by the server, without an authored prefab socket.
  // Each tier contributes its own empty frame and contents at its XY centre.
  // The flight model is planar. Access points are for walking, never mass.
  for (const placement of ctx.db.shipCargoContainer.by_ship.filter(shipId)) {
    const { id, deckId, sizeClass } = placement;
    const spec = cargoContainerSpec(sizeClass);
    const root = ctx.db.inventoryContainer.id.find(id);
    const scope = ctx.db.inventoryContainerScope.containerId.find(id);
    if (
      !spec ||
      placement.shipId !== shipId ||
      roots.has(id) ||
      !root ||
      root.shipId !== shipId ||
      root.parentItemId ||
      root.carried ||
      root.kind !== (spec.reservoir ? "liquid" : "grid") ||
      !scope ||
      scope.lifecycle !== "active" ||
      scope.rootKind !== "instance" ||
      scope.rootContainerId !== id ||
      scope.instanceId !== shipId ||
      scope.deckId !== deckId ||
      scope.placedObjectId !== `cargo:${id}` ||
      scope.definitionRevision !== `cargo-container:${sizeClass}` ||
      ctx.db.constructionDeck.id.find(deckId)?.instanceId !== shipId
    )
      throw Error("invalid-flight-deck-cargo");
    roots.add(id);
    cargo.push({
      containerId: id,
      massKg: spec.tareMassKg + scopedPayloadKg(ctx, shipId, id),
      position: [root.localX, root.localY],
    });
  }
  // Production lines (#565): the machines and belts of each as one weight at
  // their middle, then its crates. Small databases of older tests lack the tables.
  for (const line of ctx.db.factoryLine?.by_instance.filter(shipId) ?? []) {
    const { layout } = layoutOf(line.layoutJson),
      run = layout.tanks?.length && ctx.db.factoryRun.lineId.find(line.id);
    const mass = lineMass(layout, run ? JSON.parse(run.stateJson).tanks : {});
    if (mass)
      cargo.push({
        containerId: `factory:${line.id}`,
        massKg: mass.massKg,
        position: [line.x + mass.x, line.y + mass.y],
      });
    for (const { containerId } of ctx.db.factoryStore.by_line.filter(line.id)) {
      const root = ctx.db.inventoryContainer.id.find(containerId);
      if (root?.shipId !== shipId || roots.has(containerId))
        throw Error("invalid-flight-line-crate");
      roots.add(containerId);
      cargo.push({
        containerId,
        massKg: LINE_CRATE_TARE_KG + scopedPayloadKg(ctx, shipId, containerId),
        position: [root.localX, root.localY],
      });
    }
  }
  const body = PHYSICAL_BY_ID.get(CREW_BODY_DEFINITION);
  if (!body) throw Error("missing-crew-body-definition");
  for (const actor of bounded(ctx.db.character.by_ship.filter(shipId), 256)) {
    // EVA: a character outside the hull (free or maglocked) is not ship mass.
    if (ctx.db.evaBody.characterId.find(actor.id)) continue;
    const carried = characterCarriedMassKg(ctx, actor.id);
    crew.push({
      characterId: actor.id,
      massKg: body.massKg + carried,
      inertiaKgM2: body.inertiaKgM2,
      position: [actor.localX, actor.localY],
    });
  }
  // A parcel on the hold floor has an unowned inventory root. Read only
  // this root, never the legacy inventory of every unowned item in space.
  for (const pile of ctx.db.salvageContainer?.by_ship?.filter(shipId) ?? []) {
    if (!pile.id.startsWith("floor:")) continue;
    roots.add(pile.containerId);
    cargo.push({
      containerId: pile.containerId,
      massKg: pileMassKg(ctx, pile),
      position: [pile.x, pile.y],
    });
  }
  // Legacy ground inventory remains physical after its previous owner leaves.
  // Its historical owner key is not a reason to omit it from ship mass.
  for (const root of ctx.db.inventoryContainer.by_ship.filter(shipId)) {
    if (root.parentItemId || root.carried || roots.has(root.id)) continue;
    // Goods in a machine count with its line.
    if (isMachineBox(root.id)) continue;
    const scope = ctx.db.inventoryContainerScope.containerId.find(root.id);
    if (scope?.rootKind === "instance")
      throw Error("unbound-flight-cargo-root");
    const snapshot = legacyInventorySnapshot(ctx, root.characterId);
    cargo.push({
      containerId: root.id,
      massKg: payloadMass(ctx, snapshot).containerMass(root.id),
      position: [root.localX, root.localY],
    });
    roots.add(root.id);
  }
  if (replacements.length) throw Error("prefab-flight-refit-unsupported");
  const model = source.flightModel();
  // Runtime supply is transient. Physical mount damage remains in fitting availability;
  // fractional power multiplies it exactly once in the flight compiler.
  const power = currentShipPower(ctx, shipId);
  const runtimeSupply: Record<string, number> = power
    ? JSON.parse(power.supplyJson)
    : {};
  const prefabSupply = Object.fromEntries(
    fittingRows
      .filter((f) => f.kind === "actuator")
      .map((f) => [
        f.id,
        runtimeSupply[`mount:${prefabSourceMountId(f.sourceDeviceId) ?? ""}`] ??
          0,
      ]),
  );
  for (let i = 0; i < fittingRows.length; i++) {
    const row = fittingRows[i];
    if (row.kind !== "computer") continue;
    const primary = prefabSourceMountId(row.sourceDeviceId);
    // Prefabs have one logical flight fitting identified by their first core.
    // Keep that UUID and its damage record. A supplied backup can operate the
    // same interface while the primary is offline, even on existing ships.
    const backup =
      power?.corePowered &&
      source
        .prefabDocument()
        .mounts.some(
          (m) =>
            m.id !== primary &&
            m.component.startsWith("computer-core.") &&
            (runtimeSupply["mount:" + m.id] ?? 0) >= 1,
        );
    if (backup) fittings[i].availability = 1;
    else
      fittings[i].powered =
        row.powered && (runtimeSupply["mount:" + primary] ?? 0) >= 1;
  }
  // The placed parts are reused, not rebuilt, so the compiler recognises them.
  return {
    ...prefabFlightInput(
      { ...model, parts: [] },
      (sourceId) => prefabPlacedObjectId(shipId, sourceId),
      { fittings, cargo, crew, supply: prefabSupply },
    ),
    parts: model.placed,
  };
}
