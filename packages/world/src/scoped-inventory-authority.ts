import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { EXTINGUISHER } from "@sidereal/sim/ship-fire";
import { fireLoan } from "./fire-loan";
import { checkBottleMove, emergencyHolders } from "./fire-holder-access";
import { mayAboard } from "./ship-crew-access";
import { needRoomFor, onShipsOf } from "./player-shares";
import { mayInspect, rememberTaking } from "./station-lockers";
import { propertyAllows } from "./station-lock-rights";
import { carryLimitOf } from "./ability-state";
import { activeCharacterFor } from "./active-character";
import {
  markShipFlightDirty,
  markCharacterFlightDirty,
} from "./construction-flight-dirty";
import {
  cargoOutOfReach,
  withCargoCarrierApproaches,
} from "./construction-cargo-access";
import { crateInStationBeam, crateSealed } from "./cargo-in-beam";
import { assertCargoStackMass } from "./construction-cargo-carriers";
import {
  ownedGameShipAccess,
  ownedGameShipAccessForInstance,
  GAME_OWNED_TEMPLATE_NAMESPACE,
} from "./game-ship-access-authority";
import {
  SenderError,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import { makeRoomNowAndThen } from "./receipt-limits";
import {
  planLegacyInventoryMetadata,
  type LegacyInventorySnapshot,
} from "./scoped-inventory-migration";
import {
  equipScopedCargo,
  transferScopedCargo,
  inspectScopedCargo,
  inspectScopedCargoContainers,
  inspectScopedCargoPolicyContainerIds,
  inspectSpatiallyVerifiedCargo,
  inspectSpatiallyVerifiedCargoContainers,
  inspectSpatiallyVerifiedCargoPolicyContainerIds,
  qualifyCargoAccessPoint,
  resolveCargoAccess,
  resolveCargoRight,
  type CargoInventoryReader,
  type CargoRepository,
} from "./scoped-inventory";
import {
  checkScopedInventoryRootAccess,
  SCOPED_INVENTORY_LIMITS,
  type InventoryActorAccess,
  type ScopedContainer,
  type ScopedEquipRequest,
  type ScopedEquipIntent,
  type SuitLockerRequest,
  type ScopedItem,
  type ScopedTransferRequest,
} from "@sidereal/sim/scoped-inventory";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { furnishingState } from "./ship-furnishings-tables";
import { shipPlan } from "./ship-parts-kept";
import { parseContainerSlotPolicy } from "@sidereal/sim/inventory-slot-policy";
import { isGuestShip, isSuitLocker, OWNER_ONLY } from "./owners-storage";
import { isRackContainer } from "@sidereal/sim/station-racks";
import {
  STATION_HOSTING_LIMITS,
  canAccessStationRoom,
  evaluateStationContainerTransfer,
  isStationActorRole,
  isStationAdmissionSource,
  isStationContainerTransferPolicy,
  isStationRoomAccessPolicy,
  selectBoundedStationRoots,
  type StationActorRole,
  type StationAdmissionSource,
  type StationContainerTransferPolicy,
  type StationRoomAccessPolicy,
} from "@sidereal/sim/station-hosting";
import { requireItemLevel, settleWornHealth } from "./item-gear";
import { bindPickedUp, bindWorn, requireBoundMove } from "./item-binding";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { constructionCollision } from "./construction-doors";
import { createConstructionStandingSupport } from "./construction-standing-support";
import { clearAim } from "./combat";
import { isAirUnsafe } from "./compartment-pressure";
import { recordItemMove } from "./lifecycle";
import { itemDefinitions } from "./item-definitions";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { requireGame } from "./auth";
import { isMachineBox } from "@sidereal/sim/machine-box";
import {
  afterCrateChange,
  atMachineBox,
  beforeCrateChange,
} from "./factory-lines";
import { besideSeat } from "./seat-reach";
import { fitLocker } from "./gun-lockers";
import { gunsOfStation, OUTSIDE_DECK } from "@sidereal/sim/ship-ammo-store";
import { settleAmmoStore, writeStackMove } from "./ship-ammo-stores";
import {
  OUTSIDE_POINT,
  outsideFrame,
  outsideReach,
} from "./ship-outside-reach";
import { rackContents, rackInReach, settleRacks } from "./station-racks";
import { stationCargo } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
const standingSupport = createConstructionStandingSupport();
function fail(message: string): never {
  throw new SenderError(message);
}
export function legacyInventorySnapshot(ctx: ReadContext, characterId: string) {
  return {
    items: [...ctx.db.inventoryItem.by_character.filter(characterId)].filter(
      (i) => {
        const m = ctx.db.inventoryItemMembership.itemId.find(i.id);
        return (
          !m ||
          !m.rootContainerId ||
          ctx.db.inventoryContainerScope.containerId.find(m.rootContainerId)
            ?.rootKind !== "instance"
        );
      },
    ),
    containers: [
      ...ctx.db.inventoryContainer.by_character.filter(characterId),
    ].filter(
      (c) =>
        ctx.db.inventoryContainerScope.containerId.find(c.id)?.rootKind !==
        "instance",
    ),
  };
}
/** Called at every legacy mutation boundary, after its validated payload writes,
 * before return. Error propagation rolls back the complete enclosing reducer. */
export function synchronizeLegacyInventory(
  ctx: Context,
  characterId: string,
  before: LegacyInventorySnapshot,
  /** A simultaneous transfer preserves these rows for the recipient to update. */
  transferred?: ReadonlySet<string>,
) {
  const after = legacyInventorySnapshot(ctx, characterId),
    plan = planLegacyInventoryMetadata(characterId, before, after);
  const changedContainers = new Set(plan.changedContainerIds),
    changedItems = new Set(plan.changedItemIds);
  for (const id of plan.removedContainerIds)
    if (!transferred?.has(id))
      ctx.db.inventoryContainerScope.containerId.delete(id);
  for (const id of plan.removedItemIds)
    if (!transferred?.has(id)) ctx.db.inventoryItemMembership.itemId.delete(id);
  for (const m of plan.containerMembership) {
    const old = ctx.db.inventoryContainerScope.containerId.find(m.containerId);
    if (old?.rootKind === "instance")
      fail("Legacy operation cannot mutate shared cargo");
    if (
      old &&
      !changedContainers.has(m.containerId) &&
      old.rootContainerId === m.rootContainerId &&
      old.rootKind === m.rootKind
    )
      continue;
    const row = {
      ...m,
      revision: old ? old.revision + 1n : 1n,
      instanceId: "",
      deckId: "",
      placedObjectId: "",
      instanceRevision: 0n,
      definitionRevision: "legacy-inventory-v1",
      accessX: 0,
      accessY: 0,
      accessZ: 0,
      lifecycle: "active",
    };
    if (old) ctx.db.inventoryContainerScope.containerId.update(row);
    else ctx.db.inventoryContainerScope.insert(row);
  }
  for (const m of plan.itemMembership) {
    const old = ctx.db.inventoryItemMembership.itemId.find(m.itemId);
    if (
      old &&
      !changedItems.has(m.itemId) &&
      old.rootContainerId === m.rootContainerId &&
      old.containerId === m.containerId
    )
      continue;
    const row = {
      itemId: m.itemId,
      containerId: m.containerId,
      rootContainerId: m.rootContainerId,
      rootCharacterId: characterId,
      revision: old ? old.revision + 1n : 1n,
    };
    if (old) ctx.db.inventoryItemMembership.itemId.update(row);
    else ctx.db.inventoryItemMembership.insert(row);
  }
  if (
    changedContainers.size ||
    changedItems.size ||
    plan.removedContainerIds.length ||
    plan.removedItemIds.length
  ) {
    settleWornHealth(ctx, characterId);
    markCharacterFlightDirty(ctx, characterId);
    for (const shipId of new Set(
      [...before.containers, ...after.containers]
        .filter((c) => !c.parentItemId && !c.carried)
        .map((c) => c.shipId),
    ))
      markShipFlightDirty(ctx, shipId);
  }
}
function actorFor(ctx: ReadContext) {
  return activeCharacterFor(ctx.db, ctx.sender);
}
type ConstructionInstanceRow = NonNullable<
  ReturnType<ReadContext["db"]["constructionInstance"]["id"]["find"]>
>;
const SLOT_POLICY_CACHE = new Map<
  string,
  ReturnType<typeof parseContainerSlotPolicy>
>();
const MAX_SLOT_POLICY_CACHE = 256;
function cachedSlotPolicy(
  policyJson: string,
  bounds: { readonly width: number; readonly height: number },
) {
  const key = `${bounds.width}x${bounds.height}|${policyJson}`;
  const hit = SLOT_POLICY_CACHE.get(key);
  if (hit) return hit;
  const parsed = parseContainerSlotPolicy(policyJson, bounds);
  if (SLOT_POLICY_CACHE.size >= MAX_SLOT_POLICY_CACHE)
    SLOT_POLICY_CACHE.clear();
  SLOT_POLICY_CACHE.set(key, parsed);
  return parsed;
}
/** The guns of a station are no ship that changes: `station-gun-stores.ts`. */
const STATION_GUNS_REVISION = 1n;
/** Storage reader for bounded mass calculations; no dynamic walking approach lookup. */
export function readCargoBase(
  ctx: ReadContext,
  nowMicros = 0n,
  options?: {
    allowFireHolders?: boolean;
    skipRackReach?: boolean;
    skipSlotPolicy?: boolean;
    actorOverride?: NonNullable<ReturnType<typeof actorFor>>;
    instanceOverride?: ConstructionInstanceRow | null;
  },
): CargoInventoryReader {
  const principal = ctx.sender.toHexString();
  const currentActor = () => options?.actorOverride ?? actorFor(ctx);
  const instanceRow = (id: string) =>
    options?.instanceOverride?.id === id
      ? options.instanceOverride
      : ctx.db.constructionInstance.id.find(id);
  // Looked up on first use: weighing a ship's cargo needs no actor.
  let found: { cargo: ReturnType<typeof stationCargo> } | undefined;
  const onStation = () =>
    (found ??= { cargo: stationCargo(ctx, currentActor()) }).cargo;
  /** The free floor beside the seat of somebody who sits on a station. From there
   * the rules for goods are the same; only racks are in reach of an arm. */
  let floor: { beside?: { x: number; y: number } } | undefined;
  const beside = () =>
    // The small databases of some tests have no people.
    (floor ??= {
      beside: ctx.db.character ? besideSeat(ctx, onStation()) : undefined,
    }).beside;
  let beyond: { reach: ReturnType<typeof outsideReach> } | undefined;
  /** What somebody on a spacewalk reaches. */
  const outside = () => {
    const a = beyond ? undefined : currentActor();
    return (beyond ??= { reach: a && outsideReach(ctx.db, a.id) }).reach;
  };
  const geometry = (instanceId: string, deckId: string) => {
    if (deckId === OUTSIDE_DECK) {
      const revision = gunsOfStation(instanceId)
        ? STATION_GUNS_REVISION
        : instanceRow(instanceId)?.revision;
      return revision !== undefined
        ? {
            instanceRevision: revision,
            frame: outsideFrame(instanceId),
            supportHeightAt: () => 0,
          }
        : undefined;
    }
    if (
      onStation()?.visit.instanceId === instanceId &&
      onStation()!.visit.deckId === deckId
    )
      return onStation()!.geometry;
    const a = currentActor(),
      visit = a && ctx.db.constructionLocation.characterId.find(a.id),
      instance = instanceRow(instanceId),
      deck = ctx.db.constructionDeck.id.find(deckId);
    if (!a || !visit || !instance || !deck) return;
    const frame = constructionCollision(ctx, instance, deckId);
    return {
      instanceRevision: instance.revision,
      frame,
      // Only where the character stands. Elsewhere the floor of the deck counts.
      supportHeightAt:
        a.shipId === instanceId &&
        visit.instanceId === instanceId &&
        visit.deckId === deckId
          ? (x: number, y: number) =>
              standingSupport({
                actor: { ...a, localX: x, localY: y },
                location: visit,
                instance,
                deck,
              })
          : undefined,
    };
  };
  let guest: boolean | undefined;
  let holders: Set<string> | undefined;
  /** The right to the cargo of a friend's ship leaves the suit lockers to its owner. */
  const clothesOfOwner = (shipId: string, containerId: string) =>
    holders
      ? !holders.has(containerId)
      : (guest ??= isGuestShip(ctx, shipId)) &&
        (isSuitLocker(ctx, containerId) ||
          !currentActor() ||
          !propertyAllows(
            ctx,
            shipId,
            "storage",
            containerId,
            currentActor()!,
          ));
  /** On a station, or at its guns on a spacewalk. */
  const atStation = () => onStation() ?? outside();
  const stationOf = (instanceId: string) =>
    atStation()?.visit.instanceId === instanceId && atStation()!.station
      ? atStation()!.station
      : ctx.db.stationInstance?.constructionInstanceId?.find(instanceId);
  /** A machine too is reached from any free side. */
  const besideMachine = (id: string, elevationM: number) => {
    const actor = currentActor();
    return actor && atMachineBox(ctx, actor, id)
      ? {
          ...(beside() ?? { x: actor.localX, y: actor.localY }),
          elevationM,
        }
      : undefined;
  };
  const container = (id: string): ScopedContainer | undefined => {
    const row = ctx.db.inventoryContainer.id.find(id),
      m = ctx.db.inventoryContainerScope.containerId.find(id);
    if (!row || !m || m.rootKind === "legacy-private") return;
    if (
      m.rootContainerId.startsWith("secure:") &&
      (!currentActor() ||
        !mayInspect(ctx, currentActor()!.id, m.rootContainerId))
    )
      return;
    // A rack is reached from any side that is free, so its point is where the
    // person stands who can reach it.
    const at =
      !options?.skipRackReach &&
      (id.startsWith("secure:")
        ? onStation()
        : isRackContainer(id) &&
          onStation() &&
          rackInReach(ctx, onStation()!.place, id))
        ? {
            ...(beside() ?? {
              x: onStation()!.place.x,
              y: onStation()!.place.y,
            }),
            elevationM: onStation()!.place.elevationM,
          }
        : !options?.skipRackReach && isMachineBox(id)
          ? besideMachine(id, m.accessZ)
          : undefined;
    const scope = row.parentItemId
      ? undefined
      : m.rootKind === "character"
        ? { kind: "character" as const, characterId: m.rootCharacterId }
        : {
            kind: "instance" as const,
            instanceId: m.instanceId,
            deckId: m.deckId,
            placedObjectId: m.placedObjectId,
            instanceRevision: m.instanceRevision,
            accessPointM: at
              ? ([at.x, at.y, at.elevationM] as const)
              : m.deckId === OUTSIDE_DECK
                ? OUTSIDE_POINT
                : ([m.accessX, m.accessY, m.accessZ] as const),
          };
    const policyRow = options?.skipSlotPolicy
      ? undefined
      : ctx.db.inventoryContainerSlotPolicy?.containerId.find(id);
    const slotPolicy = policyRow
      ? cachedSlotPolicy(policyRow.policyJson, row)
      : undefined;
    const cargo = ctx.db.shipCargoContainer?.id.find(id);
    return {
      ...row,
      dryCargo:
        scope?.kind === "instance" &&
        scope.placedObjectId === `cargo:${id}` &&
        !!cargo &&
        cargoContainerSpec(cargo.sizeClass)?.freightKind === "dry",
      revision:
        cargo && cargo.revision > m.revision ? cargo.revision : m.revision,
      lifecycle:
        m.lifecycle === "active" &&
        m.definitionRevision !== "cargo-container:ship-part-box" &&
        !crateInStationBeam(ctx.db, id) &&
        !crateSealed(ctx.db, id) &&
        (m.deckId !== OUTSIDE_DECK ||
          !!outside()?.containerIds.includes(m.rootContainerId)) &&
        (at || scope?.kind !== "instance" || !beside())
          ? "active"
          : "removed",
      scope,
      ...(slotPolicy ? { slotPolicy } : {}),
    };
  };
  return {
    principal,
    nowMicros,
    actor: () => {
      const a = currentActor();
      if (!a) return;
      const reach = outside();
      if (reach)
        return {
          id: a.id,
          principal: a.owner.toHexString(),
          admitted: true,
          connected: a.connected,
          shipId: reach.visit.instanceId,
          localX: OUTSIDE_POINT[0],
          localY: OUTSIDE_POINT[1],
          supportedHeightM: OUTSIDE_POINT[2],
          supportedStanding: true,
        };
      const visit =
        onStation()?.visit ??
        ctx.db.constructionLocation.characterId.find(a.id);
      return {
        id: a.id,
        principal: a.owner.toHexString(),
        admitted: true,
        connected: a.connected,
        shipId: a.shipId,
        // Read on use: a rule that needs no position must not run at every step.
        get localX() {
          return beside()?.x ?? a.localX;
        },
        get localY() {
          return beside()?.y ?? a.localY;
        },
        get supportedHeightM() {
          const g = visit && geometry(visit.instanceId, visit.deckId);
          return g?.supportHeightAt?.(a.localX, a.localY) ?? NaN;
        },
        supportedStanding:
          (!ctx.db.couchSeat.characterId.find(a.id) || !!beside()) &&
          ctx.db.station.shipId.find(a.shipId)?.occupantId !== a.id,
      };
    },
    visit: (id) =>
      (onStation()?.visit.characterId === id
        ? onStation()!.visit
        : undefined) ??
      (outside()?.visit.characterId === id ? outside()!.visit : undefined) ??
      ctx.db.constructionLocation.characterId.find(id) ??
      undefined,
    instance: (id) => {
      const revision =
        id === onStation()?.visit.instanceId
          ? onStation()!.geometry.instanceRevision
          : gunsOfStation(id) && STATION_GUNS_REVISION;
      if (revision)
        return {
          id,
          ownerPrincipal: "",
          workspaceId: "",
          gameOwned: true,
          revision,
        };
      const i = instanceRow(id);
      return i
        ? {
            id: i.id,
            ownerPrincipal: i.owner.toHexString(),
            workspaceId: i.workspaceId,
            gameOwned: i.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE,
            revision: i.revision,
          }
        : undefined;
    },
    ownedGameVisit: (visit) =>
      // `outsideReach` has asked for the owner.
      (visit.deckId === OUTSIDE_DECK && !gunsOfStation(visit.instanceId)) ||
      (options?.instanceOverride?.id === visit.instanceId
        ? ownedGameShipAccessForInstance(
            ctx,
            visit.instanceId,
            visit.deckId,
            options.instanceOverride,
            nowMicros || undefined,
          ).useObjects
        : ownedGameShipAccess(
            ctx,
            visit.instanceId,
            visit.deckId,
            nowMicros || undefined,
          ).useObjects),
    acceptedStationVisit: (visit) => {
      const a = actorFor(ctx);
      if (!a) return undefined;
      if (atStation()?.visit.visitId === visit.visitId)
        return atStation()!.admission;
      const admission = ctx.db.stationVisitorAdmission?.characterId?.find(a.id);
      if (
        !admission ||
        !admission.owner.isEqual(ctx.sender) ||
        admission.visitId !== visit.visitId ||
        admission.constructionInstanceId !== visit.instanceId
      )
        return undefined;
      const station = ctx.db.stationInstance?.stationId?.find(
        admission.stationId,
      );
      if (
        !station ||
        station.lifecycle !== "active" ||
        station.constructionInstanceId !== visit.instanceId
      )
        return undefined;
      // Hosted stations are strictly static non-flight instances; never admit a flight-bound ship.
      if (ctx.db.constructionFlightBinding?.shipId?.find(visit.instanceId))
        return undefined;
      if (
        !isStationActorRole(admission.role) ||
        !isStationAdmissionSource(admission.admittedVia)
      )
        return undefined;
      return {
        stationId: station.stationId,
        constructionInstanceId: station.constructionInstanceId,
        visitId: admission.visitId,
        characterId: admission.characterId,
        role: admission.role as StationActorRole,
        admittedVia: admission.admittedVia as StationAdmissionSource,
      };
    },
    stationContainerTransferCheck: ({
      containerId,
      intent,
      actorId,
      visit,
    }) => {
      if (containerId.startsWith("secure:"))
        return intent === "take" && mayInspect(ctx, actorId, containerId)
          ? { ok: true }
          : {
              ok: false,
              error: {
                code: "grant-denied",
                message: "Open the storage first",
              },
            };
      const station = stationOf(visit.instanceId);
      if (!station)
        return clothesOfOwner(visit.instanceId, containerId)
          ? {
              ok: false,
              error: {
                code: "grant-denied",
                message: OWNER_ONLY,
              },
            }
          : { ok: true };
      if (station.lifecycle !== "active") {
        return {
          ok: false,
          error: {
            code: "grant-denied",
            message: "Station is offline",
          },
        };
      }
      const admission =
        atStation()?.admission ??
        ctx.db.stationVisitorAdmission?.characterId?.find(actorId);
      if (
        !admission ||
        !admission.owner.isEqual(ctx.sender) ||
        admission.stationId !== station.stationId ||
        admission.visitId !== visit.visitId ||
        !isStationActorRole(admission.role) ||
        !isStationAdmissionSource(admission.admittedVia)
      ) {
        return {
          ok: false,
          error: {
            code: "not-admitted",
            message: "Active station visitor admission required",
          },
        };
      }
      if (gunsOfStation(visit.instanceId))
        return admission.role === "staff"
          ? { ok: true }
          : {
              ok: false,
              error: {
                code: "grant-denied",
                message: "Only station staff can load or unload this",
              },
            };
      const policy =
        ctx.db.stationContainerPolicy?.containerId?.find(containerId);
      // Fail closed: an unconfigured container on a hosted station defaults to read_only.
      // Racks and stands are for everybody.
      const transferPolicy: StationContainerTransferPolicy =
        policy &&
        policy.stationId === station.stationId &&
        isStationContainerTransferPolicy(policy.transferPolicy)
          ? policy.transferPolicy
          : isRackContainer(containerId) || isMachineBox(containerId)
            ? "free"
            : "read_only";
      const roomId = policy?.roomId ?? "";
      const roomRow = roomId
        ? ctx.db.stationRoomPolicy?.id?.find(`${station.stationId}:${roomId}`)
        : undefined;
      const roomAccessPolicy: StationRoomAccessPolicy =
        roomRow && isStationRoomAccessPolicy(roomRow.accessPolicy)
          ? roomRow.accessPolicy
          : "public";
      const decision = evaluateStationContainerTransfer({
        transferPolicy,
        roomAccessPolicy,
        roomLesseeCharacterId: roomRow?.lesseeCharacterId || undefined,
        containerLesseeCharacterId: policy?.lesseeCharacterId || undefined,
        actorCharacterId: actorId,
        actorRole: admission.role,
        admittedVia: admission.admittedVia,
        intent,
        unitPriceCredits: policy?.unitPriceCredits ?? 0n,
      });
      if (!decision.ok) {
        return {
          ok: false,
          error: {
            code: "grant-denied",
            message: `${decision.code}: ${decision.message}`,
          },
        };
      }
      return { ok: true };
    },
    stationContainerInspectCheck: ({ containerId, actorId, visit }) => {
      if (containerId.startsWith("secure:"))
        return mayInspect(ctx, actorId, containerId);
      const station = stationOf(visit.instanceId);
      if (!station) return !clothesOfOwner(visit.instanceId, containerId);
      if (station.lifecycle !== "active") return false;
      const admission =
        atStation()?.admission ??
        ctx.db.stationVisitorAdmission?.characterId?.find(actorId);
      if (
        !admission ||
        !admission.owner.isEqual(ctx.sender) ||
        admission.stationId !== station.stationId ||
        admission.visitId !== visit.visitId ||
        !isStationActorRole(admission.role) ||
        !isStationAdmissionSource(admission.admittedVia)
      )
        return false;
      const policy =
        ctx.db.stationContainerPolicy?.containerId?.find(containerId);
      if (!policy || policy.stationId !== station.stationId) return true;
      const roomRow = policy.roomId
        ? ctx.db.stationRoomPolicy?.id?.find(
            `${station.stationId}:${policy.roomId}`,
          )
        : undefined;
      const roomAccessPolicy: StationRoomAccessPolicy =
        roomRow && isStationRoomAccessPolicy(roomRow.accessPolicy)
          ? roomRow.accessPolicy
          : "public";
      const room = canAccessStationRoom(
        roomAccessPolicy,
        admission.role,
        roomRow?.lesseeCharacterId || undefined,
        actorId,
        admission.admittedVia,
      );
      if (!room.allowed) return false;
      if (policy.transferPolicy === "staff_only" && admission.role !== "staff")
        return false;
      if (
        policy.transferPolicy === "lessee_only" &&
        admission.role !== "staff"
      ) {
        const effectiveLessee =
          policy.lesseeCharacterId || roomRow?.lesseeCharacterId || "";
        if (!effectiveLessee || effectiveLessee !== actorId) return false;
      }
      return true;
    },
    grants: () => {
      const a = actorFor(ctx);
      const constructionGrants = [
        ...ctx.db.constructionGrant.by_principal.filter(ctx.sender),
      ]
        .filter((g) => g.capability === "instance.spawn")
        .map((g) => ({
          principal,
          resourceId: g.workspaceId,
          capability: "instance.spawn" as const,
          expiresMicros: g.expiresMicros,
          revoked: g.revoked,
        }));
      const inventoryGrants = a
        ? [...(ctx.db.shipInventoryGrant?.by_grantee.filter(ctx.sender) ?? [])]
            .filter(
              (g) =>
                g.granteeOwner.isEqual(ctx.sender) &&
                g.granteeId === a.id &&
                g.capability === "inventory.transfer" &&
                !g.revoked &&
                (nowMicros === 0n || g.expiresMicros > nowMicros),
            )
            .map((g) => ({
              principal,
              resourceId: g.shipId,
              capability: "inventory.transfer" as const,
              expiresMicros: g.expiresMicros,
              revoked: g.revoked,
            }))
        : [];
      const visit =
        a && ctx.db.constructionPassengerVisit?.characterId.find(a.id);
      const pass =
        visit && ctx.db.constructionPassengerGrant.id.find(visit.grantId);
      if (
        a &&
        pass &&
        !inventoryGrants.some((g) => g.resourceId === pass.shipId)
      ) {
        // Only the two scoped storage reducers and their views opt in. No ground,
        // liquid, trade or machine reader receives this limited permission.
        const cargo =
          pass.rights && mayAboard(ctx, a.id, pass.shipId, "cargo", nowMicros);
        if (!cargo && options?.allowFireHolders)
          holders = emergencyHolders(ctx, a.id, pass.shipId, nowMicros);
        if (cargo || holders?.size)
          inventoryGrants.push({
            principal,
            resourceId: pass.shipId,
            capability: "inventory.transfer",
            expiresMicros: pass.expiresMicros,
            revoked: false,
          });
      }
      return [...constructionGrants, ...inventoryGrants];
    },
    acceptedCrewVisit: (visitId) => {
      const a = actorFor(ctx);
      if (!a) return undefined;
      const visit = ctx.db.constructionPassengerVisit?.characterId.find(a.id);
      if (!visit || visit.visitId !== visitId) return undefined;
      const admission = acceptedPassengerAccess(
        ctx,
        a.id,
        nowMicros || undefined,
      );
      if (!admission.walkDeck) return undefined;
      const grant = ctx.db.constructionPassengerGrant?.id.find(visit.grantId);
      if (!grant) return undefined;
      return {
        visitId: visit.visitId,
        characterId: visit.characterId,
        instanceId: visit.shipId,
        expiresMicros: grant.expiresMicros,
        revoked: false,
      };
    },
    geometry,
    characterInventory: (id) => {
      const state = ctx.db.inventoryState.characterId.find(id),
        pockets = [...ctx.db.inventoryContainer.by_character.filter(id)].find(
          (c) => c.carried && !c.parentItemId && c.kind === "grid",
        );
      return state && pockets
        ? {
            characterId: id,
            revision: state.revision,
            pocketsId: pockets.id,
            carryLimitKg: carryLimitOf(ctx.db, id),
          }
        : undefined;
    },
    rootForContainer: (id) => {
      const m = ctx.db.inventoryContainerScope.containerId.find(id);
      if (
        holders &&
        m?.rootKind === "instance" &&
        !holders.has(m.rootContainerId)
      )
        return;
      return m?.lifecycle === "active" && m.rootKind !== "legacy-private"
        ? m.rootContainerId
        : undefined;
    },
    containersForRoot: function* (root) {
      for (const m of ctx.db.inventoryContainerScope.by_root.filter(root)) {
        const c = container(m.containerId);
        if (!c) fail("Incomplete cargo container membership");
        yield c;
      }
    },
    itemsForRoot: function* (root) {
      for (const m of ctx.db.inventoryItemMembership.by_root.filter(root)) {
        const item = ctx.db.inventoryItem.id.find(m.itemId);
        if (!item || item.containerId !== m.containerId)
          fail("Incomplete cargo item membership");
        yield {
          ...item,
          revision: m.revision,
          equippedByCharacterId: item.equipmentSlot
            ? m.rootCharacterId
            : undefined,
        };
      }
    },
    receipt: (actorId, operationId) =>
      ctx.db.scopedInventoryReceipt.id.find(
        JSON.stringify([actorId, operationId]),
      ) ?? undefined,
    definitions: itemDefinitions(ctx).grid,
    liquidDensity: LIQUID_DENSITY_KG_PER_LITRE,
  };
}
export function readCargo(
  ctx: ReadContext,
  nowMicros = 0n,
): CargoInventoryReader {
  return withCargoCarrierApproaches(ctx, readCargoBase(ctx, nowMicros));
}
function buildCargoRepo(
  ctx: Context,
  reader: CargoInventoryReader,
  mover: string | undefined,
  operationId: string,
): CargoRepository {
  return {
    ...reader,
    writeItem: (item: ScopedItem) => {
      const old = ctx.db.inventoryItem.id.find(item.id),
        m = ctx.db.inventoryItemMembership.itemId.find(item.id);
      if (!old || !m) fail("Inventory item changed");
      if (
        mover &&
        old.definitionId === EXTINGUISHER &&
        item.containerId !== old.containerId
      )
        checkBottleMove(
          ctx,
          mover,
          item.id,
          old.containerId,
          item.containerId,
          item.equippedByCharacterId,
        );
      const moved = {
        ...old,
        containerId: item.containerId,
        equipmentSlot: item.equipmentSlot,
        x: item.x,
        y: item.y,
        rotated: item.rotated,
        quantity: item.quantity ?? old.quantity,
      };
      ctx.db.inventoryItem.id.update(moved);
      // Membership is written after placement. Record the planned destination
      // now so deposits and withdrawals describe the correct holder.
      const destinationOwner =
        item.equippedByCharacterId ??
        ctx.db.inventoryContainerScope.containerId.find(item.containerId)
          ?.rootCharacterId;
      recordItemMove(
        ctx,
        old,
        { ...moved, characterId: destinationOwner ?? old.characterId },
        {
          causationId: `${mover ?? "cargo"}:${operationId}`,
          actorId: mover,
        },
      );
      ctx.db.inventoryItemMembership.itemId.update({
        ...m,
        revision: item.revision,
        containerId: item.containerId,
      });
    },
    newItemId: () => ctx.newUuidV4().toString(),
    writeStack: ({ fromId, inserted, mergedInto, removed }) =>
      writeStackMove(ctx, {
        fromId,
        inserted,
        mergedInto,
        removed,
        cause: {
          causationId: `${mover ?? "cargo"}:${operationId}`,
          actorId: mover,
        },
      }),
    writeContainer: (c) => {
      const old = ctx.db.inventoryContainerScope.containerId.find(c.id);
      if (!old) fail("Inventory container changed");
      const cargoRow = ctx.db.shipCargoContainer?.id.find(c.id);
      const currentMax =
        cargoRow && cargoRow.revision > old.revision
          ? cargoRow.revision
          : old.revision;
      const minNext = currentMax + 1n;
      const nextRevision = c.revision > minNext ? c.revision : minNext;
      ctx.db.inventoryContainerScope.containerId.update({
        ...old,
        revision: nextRevision,
      });
      if (cargoRow)
        ctx.db.shipCargoContainer.id.update({
          ...cargoRow,
          revision: nextRevision,
          updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
    },
    writeCharacter: (c) => {
      const old = ctx.db.inventoryState.characterId.find(c.characterId);
      if (!old) fail("Inventory changed");
      ctx.db.inventoryState.characterId.update({
        ...old,
        revision: c.revision,
      });
    },
    writeRootMembership: (itemIds, containerIds, rootContainerId, scope) => {
      const root =
        ctx.db.inventoryContainerScope.containerId.find(rootContainerId);
      if (!root) fail("Destination root changed");
      // Empty legacy character index only suppresses old lookups. Explicit sidecar scope is authority.
      const characterId = scope.kind === "character" ? scope.characterId : "";
      for (const id of itemIds) {
        const item = ctx.db.inventoryItem.id.find(id)!,
          m = ctx.db.inventoryItemMembership.itemId.find(id)!;
        ctx.db.inventoryItem.id.update({ ...item, characterId });
        ctx.db.inventoryItemMembership.itemId.update({
          ...m,
          rootContainerId,
          rootCharacterId: characterId,
        });
      }
      for (const id of containerIds) {
        const c = ctx.db.inventoryContainer.id.find(id)!,
          m = ctx.db.inventoryContainerScope.containerId.find(id)!;
        ctx.db.inventoryContainer.id.update({ ...c, characterId });
        ctx.db.inventoryContainerScope.containerId.update({
          ...root,
          containerId: id,
          revision: m.revision,
          rootContainerId,
        });
      }
    },
    clearHotbar: (actorId, ids) => {
      for (const h of ctx.db.inventoryHotbar.by_character.filter(actorId))
        if (ids.includes(h.itemId))
          ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
    },
    clearAim: (actorId) => clearAim(ctx, actorId),
    insertReceipt: (r) =>
      writeScopedReceipt(ctx, {
        ...r,
        id: JSON.stringify([r.actorId, r.operationId]),
      }),
  };
}
export function writeScopedReceipt(
  ctx: Context,
  row: Omit<
    Parameters<Context["db"]["scopedInventoryReceipt"]["insert"]>[0],
    "createdMicros"
  >,
) {
  const table = ctx.db.scopedInventoryReceipt;
  makeRoomNowAndThen(
    "scopedInventory:" + row.actorId,
    () => table.by_actor.filter(row.actorId),
    (r) => table.id.delete(r.id),
  );
  table.insert({
    ...row,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
export function moveScopedCargo(ctx: Context, request: ScopedTransferRequest) {
  const reader = withCargoCarrierApproaches(
    ctx,
    readCargoBase(ctx, ctx.timestamp.microsSinceUnixEpoch, {
      allowFireHolders: true,
    }),
  );
  const body = activeCharacterFor(ctx.db, ctx.sender),
    mover = body?.id;
  const definitionId = ctx.db.inventoryItem.id.find(
    request.itemId,
  )?.definitionId;
  const repo = buildCargoRepo(ctx, reader, mover, request.operationId);
  const affectedRoots = [
    reader.rootForContainer(request.sourceContainerId),
    reader.rootForContainer(request.destinationContainerId),
  ].filter((id): id is string => !!id);
  const aboard = (containerId: string) => {
    const scope = ctx.db.inventoryContainerScope.containerId.find(containerId);
    return scope?.rootKind === "instance" ? scope.instanceId : "";
  };
  // What a player hangs on a station's rack stays theirs.
  const shared = (containerId: string) =>
    isRackContainer(reader.rootForContainer(containerId) ?? "")
      ? ""
      : aboard(containerId);
  const loan =
    definitionId === EXTINGUISHER &&
    ctx.db.itemBinding.itemId.find(request.itemId);
  const returning =
    loan &&
    loan.characterId === mover &&
    fireLoan(loan.cause) === request.destinationContainerId;
  if (mover && !returning)
    requireBoundMove(
      ctx,
      mover,
      request.itemId,
      shared(request.destinationContainerId),
    );
  const pickedUp =
    !!aboard(request.sourceContainerId) &&
    !aboard(request.destinationContainerId);
  // A line that fills or empties these crates counts up to now first.
  const machines = beforeCrateChange(ctx, affectedRoots);
  for (const id of affectedRoots) settleAmmoStore(ctx, id);
  const racks = rackContents(ctx, affectedRoots);
  const result = transferScopedCargo(repo, request);
  if (!result.ok) {
    // The machine went on while the hand was on its way.
    if (
      result.error.code === "missing-item" &&
      isMachineBox(request.sourceContainerId)
    )
      fail("A belt or somebody else has already taken it");
    fail(result.error.code + ": " + result.error.message);
  }
  // Throws propagate through the enclosing transaction, including its receipt.
  if (!result.replay) {
    afterCrateChange(ctx, machines);
    assertCargoStackMass(ctx, affectedRoots);
    for (const id of affectedRoots) {
      const root = ctx.db.inventoryContainerScope.containerId.find(id);
      if (root?.rootKind === "instance")
        markShipFlightDirty(ctx, root.instanceId);
      if (root?.rootCharacterId)
        markCharacterFlightDirty(ctx, root.rootCharacterId);
    }
    for (const id of affectedRoots) settleAmmoStore(ctx, id);
    if (mover) {
      rememberTaking(ctx, mover, request.itemId, request.sourceContainerId);
      settleRacks(ctx, mover, racks);
      if (pickedUp) bindPickedUp(ctx, mover, request.itemId);
      settleWornHealth(ctx, mover);
    }
    for (const id of affectedRoots) fitLocker(ctx, id);
    if (body && definitionId)
      showHand(ctx, body, definitionId, {
        from:
          aboard(request.sourceContainerId) &&
          reader.rootForContainer(request.sourceContainerId),
        to:
          aboard(request.destinationContainerId) &&
          reader.rootForContainer(request.destinationContainerId),
      });
  }
}
/** Out of a storage or into it, with the hand on it. Nothing for what stays in the own bags. */
export function showHand(
  ctx: Context,
  body: Parameters<typeof showPassing>[1],
  definitionId: string,
  { from, to }: { from?: string; to?: string },
) {
  const storageId = to || from;
  if (storageId)
    showPassing(
      ctx,
      body,
      to ? "give" : "take",
      definitionId,
      placeAtStorage(ctx, body, storageId),
    );
}
/** Atomic direct equip/swap from a reachable ship cargo container into an equipment slot. */
export function equipScopedCargoItem(
  ctx: Context,
  request: ScopedEquipRequest,
) {
  executeScopedEquip(ctx, request);
}

export function exchangeSuitLocker(ctx: Context, request: SuitLockerRequest) {
  const actor = actorFor(ctx);
  // A ship's suit locker is there for a hull without air. A stand of a station
  // holds ordinary clothes, and one press would take the player's suit off.
  if (
    actor &&
    isRackContainer(request.sourceContainerId) &&
    isAirUnsafe(ctx, actor.id)
  )
    fail("There is no air here. Change clothes where you can breathe");
  executeScopedEquip(ctx, { ...request, exchangeSuit: true });
}

function executeScopedEquip(ctx: Context, request: ScopedEquipIntent) {
  if (request.sourceContainerId.startsWith("secure:"))
    fail("Move it into your pack first");
  const reader = withCargoCarrierApproaches(
    ctx,
    readCargoBase(ctx, ctx.timestamp.microsSinceUnixEpoch, {
      allowFireHolders: true,
    }),
  );
  const actor = actorFor(ctx);
  const repo = buildCargoRepo(ctx, reader, actor?.id, request.operationId);
  const pocketsId = actor
    ? reader.characterInventory(actor.id)?.pocketsId
    : undefined;
  const affectedRoots = [
    reader.rootForContainer(request.sourceContainerId),
    pocketsId ? reader.rootForContainer(pocketsId) : undefined,
  ].filter((id): id is string => !!id);
  const wornBefore = new Set(
    actor
      ? [...ctx.db.inventoryItem.by_character.filter(actor.id)].flatMap((i) =>
          i.equipmentSlot ? [i.id] : [],
        )
      : [],
  );
  const machines = beforeCrateChange(ctx, affectedRoots);
  const racks = rackContents(ctx, affectedRoots);
  const result = equipScopedCargo(repo, request);
  if (!result.ok) fail(result.error.code + ": " + result.error.message);
  if (!result.replay) {
    afterCrateChange(ctx, machines);
    assertCargoStackMass(ctx, affectedRoots);
    for (const id of affectedRoots) {
      const root = ctx.db.inventoryContainerScope.containerId.find(id);
      if (root?.rootKind === "instance")
        markShipFlightDirty(ctx, root.instanceId);
      if (root?.rootCharacterId)
        markCharacterFlightDirty(ctx, root.rootCharacterId);
    }
    if (actor) {
      settleRacks(ctx, actor.id, racks);
      for (const id of affectedRoots) fitLocker(ctx, id);
      const put =
        "itemId" in request && ctx.db.inventoryItem.id.find(request.itemId);
      if (put)
        showHand(ctx, actor, put.definitionId, {
          from: reader.rootForContainer(request.sourceContainerId),
        });
      for (const item of ctx.db.inventoryItem.by_character.filter(actor.id))
        if (item.equipmentSlot && !wornBefore.has(item.id)) {
          requireItemLevel(ctx, actor.id, item);
          requireBoundMove(ctx, actor.id, item.id, "");
          bindWorn(ctx, actor.id, item.id);
          bindPickedUp(ctx, actor.id, item.id);
        }
      // What it replaced may lie in the hold now.
      const from = ctx.db.inventoryContainerScope.containerId.find(
        request.sourceContainerId,
      );
      if (
        from?.rootKind === "instance" &&
        !isRackContainer(from.rootContainerId)
      )
        for (const id of wornBefore)
          if (ctx.db.inventoryItem.id.find(id)?.characterId === "")
            requireBoundMove(ctx, actor.id, id, from.instanceId);
      settleWornHealth(ctx, actor.id);
    }
  }
}
/** Bounded server-derived reachable roots, not client query authorization. */
/** The same reader, asking for the actor and each deck only once. For views, never for a reducer
 * that writes between two reads. */
function steady(reader: CargoInventoryReader): CargoInventoryReader {
  let actor: { row: ReturnType<CargoInventoryReader["actor"]> } | undefined;
  const decks = new Map<string, ReturnType<CargoInventoryReader["geometry"]>>();
  return {
    ...reader,
    actor: () => (actor ??= { row: reader.actor() }).row,
    geometry: (instanceId, deckId) => {
      const key = JSON.stringify([instanceId, deckId]);
      if (!decks.has(key)) decks.set(key, reader.geometry(instanceId, deckId));
      return decks.get(key);
    },
  };
}
function activeDeckRoots(
  db: ReadContext["db"],
  instanceId: string,
  deckId: string,
) {
  return [
    ...db.inventoryContainerScope.by_instance_deck.filter([instanceId, deckId]),
  ].filter(
    (m) => m.rootContainerId === m.containerId && m.lifecycle === "active",
  );
}

/** Non-position fingerprint of everything on the deck that can change spatial cargo reach (#758).
 * Must NEVER read `actor.localX` or `actor.localY`, so a view hit does not depend on `character`. */
function cargoReachStamp(
  db: ReadContext["db"],
  actor: { id: string; shipId: string },
  visit: { instanceId: string; deckId: string },
  onStation: ReturnType<typeof stationCargo>,
  roots: readonly ReturnType<typeof activeDeckRoots>[number][],
  preloadedInstance?: ConstructionInstanceRow | null,
): string | undefined {
  if (actor.shipId !== visit.instanceId) return undefined;
  if (
    db.couchSeat?.characterId.find(actor.id) ||
    db.station.shipId.find(actor.shipId)?.occupantId === actor.id
  )
    return undefined;
  const rootsKey = roots
    .map(
      (r) =>
        `${r.containerId}:${r.revision}:${r.instanceRevision}:${r.accessX}:${r.accessY}:${r.accessZ}:${r.placedObjectId}`,
    )
    .sort()
    .join(",");
  const factories = [
    ...(db.factoryLine?.by_instance?.filter(visit.instanceId) ?? []),
  ]
    .filter((f) => f.deckId === visit.deckId)
    .map((f) => `${f.id}:${f.x}:${f.y}:${f.layoutJson}`)
    .sort()
    .join(",");
  if (onStation) {
    const sid = onStation.place.stationId;
    const doors = [...(db.stationDoorState?.by_station?.filter(sid) ?? [])]
      .map((d) => `${d.wayId}:${d.open ? 1 : 0}:${d.locked ? 1 : 0}`)
      .sort()
      .join(",");
    const gates = [...(db.stationGateState?.by_station?.filter(sid) ?? [])]
      .map((g) => `${g.gateId}:${g.closed ? 1 : 0}`)
      .sort()
      .join(",");
    const lifts = [...(db.stationLiftState?.by_station?.filter(sid) ?? [])]
      .map((l) => `${l.liftId}:${l.phase}:${l.fromDeck}:${l.toDeck}`)
      .sort()
      .join(",");
    const berths = [...(db.stationBerthClaim?.by_station?.filter(sid) ?? [])]
      .map((b) => `${b.shipId}:${b.berthId}:${b.phase}:${b.collarOut ? 1 : 0}`)
      .sort()
      .join(",");
    const hatches = [...(db.stationHatch?.by_station?.filter(sid) ?? [])]
      .map((h) => `${h.berthId}:${h.phase}`)
      .sort()
      .join(",");
    return `S|${db.lockSession?.characterId.find(actor.id)?.target ?? ""}|${sid}|${onStation.place.deck}|${onStation.place.elevationM}|${doors}|${gates}|${lifts}|${berths}|${hatches}|${factories}|${rootsKey}`;
  }
  const station = db.stationInstance?.constructionInstanceId?.find(
    visit.instanceId,
  );
  if (!(station && station.lifecycle === "active") && roots.length > 96)
    return undefined;
  const instance =
    preloadedInstance !== undefined
      ? preloadedInstance
      : db.constructionInstance.id.find(visit.instanceId);
  if (!instance) return undefined;
  const furnishingRev = furnishingState(db, instance.id).revision;
  const doors = [...db.constructionDoor.by_deck.filter(visit.deckId)]
    .filter((d) => d.instanceId === instance.id)
    .map((d) => `${d.id}:${d.fraction}`)
    .sort()
    .join(",");
  const logic = [...(db.shipLogicState?.by_ship?.filter(instance.id) ?? [])]
    .filter((s) => s.instanceRevision === instance.revision)
    .map((s) => `${s.deviceId}:${s.stateJson}`)
    .sort()
    .join(",");
  const crates = [
    ...(db.shipCargoContainer?.by_ship?.filter(instance.id) ?? []),
  ]
    .map(
      (c) =>
        `${c.id}:${c.deckId}:${c.revision}:${c.x}:${c.y}:${c.quarterTurns}:${c.baseZM ?? ""}`,
    )
    .sort()
    .join(",");
  const placements = roots
    .flatMap((r) => {
      const p = db.constructionCargoPlacement.containerId.find(r.containerId);
      const a = db.constructionCargoAssembly.containerId.find(r.containerId);
      return p || a
        ? [
            `${r.containerId}:${p ? `${p.originX}:${p.originY}:${p.originZ}:${p.quarterTurns}` : ""}:${a ? a.instanceId : ""}`,
          ]
        : [];
    })
    .sort()
    .join(",");
  const stKey = station
    ? `${station.lifecycle}:${station.maxRootsPerQuery}`
    : "";
  return `C|${instance.revision}|${instance.blueprintSha256 ?? ""}|${furnishingRev}|${stKey}|${doors}|${logic}|${crates}|${placements}|${factories}|${rootsKey}`;
}

type ReachRow = NonNullable<
  ReturnType<ReadContext["db"]["characterCargoReach"]["id"]["find"]>
>;
type CharacterRow = NonNullable<
  ReturnType<ReadContext["db"]["character"]["id"]["find"]>
>;
const knownCargoReachSpot = new Map<string, string>();
const MAX_KNOWN_CARGO_REACH = 1024;
const cargoReachSpot = (row: CharacterRow) =>
  `${row.shipId}/${row.localX}/${row.localY}`;

function computeCargoReachRow(
  db: ReadContext["db"],
  row: CharacterRow,
): ReachRow | undefined {
  if (!Number.isFinite(row.localX) || !Number.isFinite(row.localY))
    return undefined;
  const ctx: ReadContext = { db, sender: row.owner };
  const onStation = stationCargo(ctx, row);
  const visit =
    onStation?.visit ?? db.constructionLocation.characterId.find(row.id);
  if (!visit) return undefined;
  const roots = activeDeckRoots(db, visit.instanceId, visit.deckId);
  // Decks without active roots short-circuit before reading character_cargo_reach in views (#758).
  if (!roots.length) return undefined;
  const preloadedInstance = onStation ? null : shipPlan(db, visit.instanceId);
  const stamp = cargoReachStamp(
    db,
    row,
    visit,
    onStation,
    roots,
    preloadedInstance,
  );
  if (!stamp) return undefined;
  const station = onStation
    ? { lifecycle: "active", maxRootsPerQuery: 32 }
    : db.stationInstance?.constructionInstanceId?.find(visit.instanceId);
  let candidateRoots = roots;
  if (station && station.lifecycle === "active") {
    candidateRoots = selectBoundedStationRoots(roots, {
      actorX: row.localX,
      actorY: row.localY,
      maxRadiusM: STATION_HOSTING_LIMITS.defaultQueryRadiusM,
      maxRoots: station.maxRootsPerQuery,
    });
  }
  const outOfReach = cargoOutOfReach(ctx, row, preloadedInstance);
  const nearRoots = candidateRoots.filter((r) => !outOfReach(r));
  if (!nearRoots.length)
    return {
      id: row.id,
      instanceId: visit.instanceId,
      deckId: visit.deckId,
      stamp,
      rootsJson: "[]",
    };
  const reader = withCargoCarrierApproaches(
    ctx,
    steady(
      readCargoBase(ctx, 0n, {
        actorOverride: row,
        skipSlotPolicy: true,
        instanceOverride: preloadedInstance,
      }),
    ),
    preloadedInstance,
  );
  const instance = reader.instance(visit.instanceId);
  const geometry = instance && reader.geometry(instance.id, visit.deckId);
  if (
    !instance ||
    !geometry ||
    geometry.instanceRevision !== instance.revision ||
    geometry.frame.shipId !== instance.id ||
    geometry.frame.deckId !== visit.deckId
  )
    return {
      id: row.id,
      instanceId: visit.instanceId,
      deckId: visit.deckId,
      stamp,
      rootsJson: "[]",
    };
  const supportZ =
    geometry.supportHeightAt?.(row.localX, row.localY) ??
    geometry.frame.elevationM;
  if (
    !Number.isFinite(supportZ) ||
    !canOccupyDeck(
      geometry.frame,
      {
        shipId: instance.id,
        deckId: visit.deckId,
        position: [row.localX, row.localY],
      },
      0.3,
    )
  )
    return {
      id: row.id,
      instanceId: visit.instanceId,
      deckId: visit.deckId,
      stamp,
      rootsJson: "[]",
    };
  const spatialAccess: InventoryActorAccess = {
    actorId: row.id,
    admitted: true,
    connected: true,
    supportedStanding: true,
    instanceId: instance.id,
    deckId: visit.deckId,
    instanceRevision: instance.revision,
    interactionPointM: [row.localX, row.localY, supportZ],
    nowMicros: 0n,
    ownedGameVisit: true,
    grants: [],
    geometry,
  };
  const reachable: string[] = [];
  for (const r of nearRoots) {
    let root: ScopedContainer | undefined;
    for (const c of reader.containersForRoot(r.containerId)) {
      if (c.id === r.containerId && !c.parentItemId) {
        root = c;
        break;
      }
    }
    if (
      root?.scope?.kind === "instance" &&
      root.lifecycle === "active" &&
      checkScopedInventoryRootAccess(root.scope, spatialAccess).ok &&
      qualifyCargoAccessPoint(root.scope, geometry)
    ) {
      reachable.push(r.containerId);
    }
  }
  reachable.sort();
  return {
    id: row.id,
    instanceId: visit.instanceId,
    deckId: visit.deckId,
    stamp,
    rootsJson: JSON.stringify(reachable),
  };
}

/** Keep `character_cargo_reach` current after a character position write (#758). */
export function syncCargoReach(db: Partial<Context["db"]>, row: CharacterRow) {
  const table = db.characterCargoReach;
  if (!table || !db.inventoryContainerScope || !db.constructionLocation) return;
  const old = table.id.find(row.id);
  const next = computeCargoReachRow(db as ReadContext["db"], row);
  if (!next) {
    // On a spacewalk `stepOutsideReach` keeps it.
    if (old && old.deckId !== OUTSIDE_DECK) table.id.delete(row.id);
  } else if (!old) {
    table.insert(next);
  } else if (
    old.instanceId !== next.instanceId ||
    old.deckId !== next.deckId ||
    old.stamp !== next.stamp ||
    old.rootsJson !== next.rootsJson
  ) {
    table.id.update(next);
  }
  if (knownCargoReachSpot.size >= MAX_KNOWN_CARGO_REACH)
    knownCargoReachSpot.clear();
  knownCargoReachSpot.set(row.id, cargoReachSpot(row));
}

/** World step fallback: covers freshly upgraded databases or direct position edits. */
export function checkCargoReach(db: Partial<Context["db"]>, row: CharacterRow) {
  if (knownCargoReachSpot.get(row.id) !== cargoReachSpot(row))
    syncCargoReach(db, row);
}

function rememberedReachableRoots(
  ctx: ReadContext,
  options?: {
    hasDeckInterest?: (
      roots: readonly ReturnType<typeof activeDeckRoots>[number][],
    ) => boolean;
  },
):
  | {
      hit: true;
      rootIds: string[];
      preloadedInstance?: ConstructionInstanceRow | null;
    }
  | {
      hit: false;
      candidateRoots: ReturnType<typeof activeDeckRoots>;
      preloadedInstance?: ConstructionInstanceRow | null;
    } {
  const actor = actorFor(ctx),
    onStation = stationCargo(ctx, actor),
    visit =
      onStation?.visit ??
      (actor && ctx.db.constructionLocation.characterId.find(actor.id));
  if (!actor) return { hit: true, rootIds: [] };
  // Only somebody on no deck can be on a spacewalk: aboard, the reach stays unread until needed.
  if (!visit)
    return {
      hit: true,
      rootIds: outsideReach(ctx.db, actor.id)?.containerIds ?? [],
    };
  const roots = activeDeckRoots(ctx.db, visit.instanceId, visit.deckId);
  // Nothing to reach on this deck: the position and reach cache stay unread.
  if (!roots.length) return { hit: true, rootIds: [] };
  if (options?.hasDeckInterest && !options.hasDeckInterest(roots)) {
    return { hit: true, rootIds: [] };
  }
  const preloadedInstance = onStation
    ? null
    : ctx.db.constructionInstance.id.find(visit.instanceId);
  const cached = ctx.db.characterCargoReach?.id.find(actor.id);
  if (
    cached &&
    cached.instanceId === visit.instanceId &&
    cached.deckId === visit.deckId
  ) {
    const stamp = cargoReachStamp(
      ctx.db,
      actor,
      visit,
      onStation,
      roots,
      preloadedInstance,
    );
    if (stamp && cached.stamp === stamp) {
      return {
        hit: true,
        rootIds: JSON.parse(cached.rootsJson) as string[],
        preloadedInstance,
      };
    }
  }
  const station = onStation
    ? { lifecycle: "active", maxRootsPerQuery: 32 }
    : ctx.db.stationInstance?.constructionInstanceId?.find(visit.instanceId);
  let candidateRoots = roots;
  if (station && station.lifecycle === "active") {
    candidateRoots = selectBoundedStationRoots(roots, {
      actorX: actor.localX,
      actorY: actor.localY,
      maxRadiusM: STATION_HOSTING_LIMITS.defaultQueryRadiusM,
      maxRoots: station.maxRootsPerQuery,
    });
  } else if (roots.length > 96) {
    return { hit: true, rootIds: [], preloadedInstance };
  }
  const outOfReach = cargoOutOfReach(ctx, actor, preloadedInstance);
  return {
    hit: false,
    candidateRoots: candidateRoots.filter((r) => !outOfReach(r)),
    preloadedInstance,
  };
}
function inspectRememberedRoots(
  ctx: ReadContext,
  rootIds: readonly string[],
  preloadedInstance?: ConstructionInstanceRow | null,
) {
  if (!rootIds.length) return { containers: [], items: [] };
  const reader = steady(
      readCargoBase(ctx, 0n, {
        allowFireHolders: true,
        skipRackReach: true,
        skipSlotPolicy: true,
        instanceOverride: preloadedInstance,
      }),
    ),
    right = resolveCargoRight(reader);
  if ("ok" in right || !right.actor.supportedStanding)
    return { containers: [], items: [] };
  const results = rootIds.map((id) =>
    inspectSpatiallyVerifiedCargo(reader, id, right),
  );
  return {
    containers: results.flatMap((r) => r.containers),
    items: results.flatMap((r) => r.items),
  };
}
function inspectCandidateRoots(
  ctx: ReadContext,
  candidateRoots: readonly { containerId: string }[],
  preloadedInstance?: ConstructionInstanceRow | null,
) {
  if (!candidateRoots.length) return { containers: [], items: [] };
  const reader = withCargoCarrierApproaches(
      ctx,
      steady(
        readCargoBase(ctx, 0n, {
          allowFireHolders: true,
          skipSlotPolicy: true,
          instanceOverride: preloadedInstance,
        }),
      ),
      preloadedInstance,
    ),
    access = resolveCargoAccess(reader),
    results = candidateRoots.map((r) =>
      inspectScopedCargo(reader, r.containerId, access),
    );
  return {
    containers: results.flatMap((r) => r.containers),
    items: results.flatMap((r) => r.items),
  };
}
function reachableCargo(ctx: ReadContext) {
  const reach = rememberedReachableRoots(ctx);
  return reach.hit
    ? inspectRememberedRoots(ctx, reach.rootIds, reach.preloadedInstance)
    : inspectCandidateRoots(ctx, reach.candidateRoots, reach.preloadedInstance);
}
export function reachableCargoContainers(ctx: ReadContext) {
  const reach = rememberedReachableRoots(ctx);
  if (reach.hit) {
    if (!reach.rootIds.length) return [];
    const reader = steady(
        readCargoBase(ctx, 0n, {
          allowFireHolders: true,
          skipRackReach: true,
          skipSlotPolicy: true,
          instanceOverride: reach.preloadedInstance,
        }),
      ),
      right = resolveCargoRight(reader);
    if ("ok" in right || !right.actor.supportedStanding) return [];
    return reach.rootIds.flatMap((id) =>
      inspectSpatiallyVerifiedCargoContainers(reader, id, right),
    );
  }
  if (!reach.candidateRoots.length) return [];
  const reader = withCargoCarrierApproaches(
      ctx,
      steady(
        readCargoBase(ctx, 0n, {
          allowFireHolders: true,
          skipSlotPolicy: true,
          instanceOverride: reach.preloadedInstance,
        }),
      ),
      reach.preloadedInstance,
    ),
    access = resolveCargoAccess(reader);
  return reach.candidateRoots.flatMap((r) =>
    inspectScopedCargoContainers(reader, r.containerId, access),
  );
}
export function reachableCargoItems(ctx: ReadContext) {
  return reachableCargo(ctx).items;
}
/** Server-derived read-only slot policies for currently reachable policy-backed containers. */
export function reachableCargoSlotPolicies(ctx: ReadContext) {
  const policyTable = ctx.db.inventoryContainerSlotPolicy;
  if (!policyTable) return [];
  const hasContainerPolicy = (containerId: string) =>
    Boolean(policyTable.containerId.find(containerId));
  const rootPolicyCache = new Map<string, boolean>();
  const hasPolicy = (rootId: string) => {
    const cached = rootPolicyCache.get(rootId);
    if (cached !== undefined) return cached;
    let found = false;
    for (const m of ctx.db.inventoryContainerScope.by_root.filter(rootId)) {
      if (hasContainerPolicy(m.containerId)) {
        found = true;
        break;
      }
    }
    rootPolicyCache.set(rootId, found);
    return found;
  };
  // Gate on whether this deck even holds a policy-backed container before reading
  // character_cargo_reach, cargoReachStamp or construction_instance (#758).
  const reach = rememberedReachableRoots(ctx, {
    hasDeckInterest: (roots) => roots.some((r) => hasPolicy(r.containerId)),
  });
  let containerIds: string[];
  if (reach.hit) {
    const policyRoots = reach.rootIds.filter(hasPolicy);
    if (!policyRoots.length) return [];
    const reader = steady(
        readCargoBase(ctx, 0n, {
          allowFireHolders: true,
          skipRackReach: true,
          skipSlotPolicy: true,
          instanceOverride: reach.preloadedInstance,
        }),
      ),
      right = resolveCargoRight(reader);
    if ("ok" in right || !right.actor.supportedStanding) return [];
    containerIds = policyRoots.flatMap((id) =>
      inspectSpatiallyVerifiedCargoPolicyContainerIds(
        reader,
        id,
        right,
        hasContainerPolicy,
      ),
    );
  } else {
    if (!reach.candidateRoots.length) return [];
    const policyRoots = reach.candidateRoots.filter((r) =>
      hasPolicy(r.containerId),
    );
    if (!policyRoots.length) return [];
    const reader = withCargoCarrierApproaches(
        ctx,
        steady(
          readCargoBase(ctx, 0n, {
            allowFireHolders: true,
            skipSlotPolicy: true,
            instanceOverride: reach.preloadedInstance,
          }),
        ),
        reach.preloadedInstance,
      ),
      access = resolveCargoAccess(reader);
    containerIds = policyRoots.flatMap((r) =>
      inspectScopedCargoPolicyContainerIds(
        reader,
        r.containerId,
        hasContainerPolicy,
        access,
      ),
    );
  }
  const policies: {
    containerId: string;
    fixtureKind: string;
    policyJson: string;
    revision: bigint;
  }[] = [];
  for (const id of containerIds) {
    const row = policyTable.containerId.find(id);
    if (!row) continue;
    policies.push({
      containerId: row.containerId,
      fixtureKind: row.fixtureKind,
      policyJson: row.policyJson,
      revision: row.revision,
    });
  }
  return policies;
}

/** CAS metadata for current carried inventory only; old private lab roots stay
 * under old revisions/access. Item IDs are existing UUIDs, not new inventory. */
export function carriedInventoryRevisions(ctx: ReadContext) {
  const actor = actorFor(ctx);
  if (!actor?.connected) return [];
  const containers = [
    ...ctx.db.inventoryContainerScope.by_character.filter(actor.id),
  ].filter((c) => c.rootKind === "character" && c.lifecycle === "active");
  if (containers.length > SCOPED_INVENTORY_LIMITS.containers) return [];
  const rootIds = new Set(containers.map((c) => c.rootContainerId));
  const items = [
    ...ctx.db.inventoryItemMembership.by_character.filter(actor.id),
  ].filter((i) => rootIds.has(i.rootContainerId));
  if (items.length > SCOPED_INVENTORY_LIMITS.items) return [];
  return [
    ...containers.map((c) => ({
      id: c.containerId,
      kind: "container",
      revision: c.revision,
    })),
    ...items.map((i) => ({ id: i.itemId, kind: "item", revision: i.revision })),
  ];
}

export interface SetShipInventoryGrantArgs {
  shipId: string;
  granteeId: string;
  allow: boolean;
  durationSeconds: number;
  expectedRevision: bigint;
  operationId: string;
}

/** Ship owner grants or revokes container/ground inventory transfer rights for a distinct grantee. */
export function setShipInventoryGrant(
  ctx: Context,
  args: SetShipInventoryGrantArgs,
) {
  requireGame(ctx);
  if (!/^[a-zA-Z0-9:_-]{1,80}$/.test(args.operationId))
    fail("Invalid ship inventory grant operation ID");
  const ship = ctx.db.ship.id.find(args.shipId);
  const instance = ctx.db.constructionInstance.id.find(args.shipId);
  const binding = ctx.db.constructionFlightBinding.shipId.find(args.shipId);
  const grantee = ctx.db.character.id.find(args.granteeId);
  if (
    !ship ||
    !instance ||
    !binding ||
    !grantee ||
    !ship.owner.isEqual(ctx.sender) ||
    !instance.owner.isEqual(ctx.sender) ||
    !binding.owner.isEqual(ctx.sender) ||
    grantee.owner.isEqual(ctx.sender)
  )
    fail("Owned ship and distinct grantee character required");
  if (
    binding.lifecycle !== "active" ||
    binding.instanceId !== instance.id ||
    binding.instanceRevision !== instance.revision ||
    binding.blueprintSha256 !== instance.blueprintSha256
  )
    fail("Current active ship flight binding required");
  const ownerActor = actorFor(ctx);
  const actorKey = ownerActor?.id ?? ctx.sender.toHexString();
  const receiptId = JSON.stringify([
    actorKey,
    "ship-inventory-grant",
    args.operationId,
  ]);
  const requestKey = JSON.stringify([
    "set-ship-inventory-grant-v1",
    args.shipId,
    args.granteeId,
    args.allow,
    args.durationSeconds,
    args.expectedRevision.toString(),
  ]);
  const prior = ctx.db.scopedInventoryReceipt.id.find(receiptId);
  if (prior) {
    if (prior.request !== requestKey)
      fail("Operation ID reused with a different request");
    return;
  }
  const grantId = `${args.shipId}:${grantee.id}:inventory.transfer`;
  const existing = ctx.db.shipInventoryGrant.id.find(grantId);
  const currentRevision = existing?.revision ?? 0n;
  if (currentRevision !== args.expectedRevision)
    fail("Ship inventory grant revision conflict");
  const nextRevision = currentRevision + 1n;
  if (args.allow) {
    if (
      !Number.isInteger(args.durationSeconds) ||
      args.durationSeconds < 1 ||
      args.durationSeconds > 3600
    )
      fail("Inventory grant duration must be 1-3600 seconds");
    if (!existing) {
      const given = (shipId: string) =>
          ctx.db.shipInventoryGrant.by_ship.filter(shipId),
        here = [...given(args.shipId)],
        over = here.find((row) => row.revoked);
      // What was taken back keeps its row until it runs out. It makes room for a new one.
      if (here.length >= 8) {
        if (!over) fail("Per-ship inventory grant capacity reached");
        ctx.db.shipInventoryGrant.id.delete(over.id);
      }
      needRoomFor("access", ctx.db.shipInventoryGrant.count(), () =>
        onShipsOf(ctx.db, ctx.sender, given),
      );
    }
    const row = {
      id: grantId,
      shipId: args.shipId,
      owner: ctx.sender,
      granteeId: grantee.id,
      granteeOwner: grantee.owner,
      capability: "inventory.transfer",
      expiresMicros:
        ctx.timestamp.microsSinceUnixEpoch +
        BigInt(args.durationSeconds) * 1_000_000n,
      revoked: false,
      revision: nextRevision,
    };
    if (existing) ctx.db.shipInventoryGrant.id.update(row);
    else ctx.db.shipInventoryGrant.insert(row);
  } else {
    if (!existing) fail("Ship inventory grant does not exist");
    ctx.db.shipInventoryGrant.id.update({
      ...existing,
      revoked: true,
      revision: nextRevision,
    });
  }
  writeScopedReceipt(ctx, {
    id: receiptId,
    actorId: actorKey,
    operationId: args.operationId,
    request: requestKey,
    itemId: grantId,
    sourceContainerId: args.shipId,
    destinationContainerId: grantee.id,
    resultingItemRevision: nextRevision,
  });
}

/** Ship owners see grants they issued; recipients see only grants naming their current character.
 * Raw account identities are redacted. */
export function ownShipInventoryGrants(ctx: ReadContext) {
  const a = actorFor(ctx);
  if (!a?.connected || !a.owner.isEqual(ctx.sender)) return [];
  const out = new Map<
    string,
    {
      id: string;
      shipId: string;
      granteeId: string;
      capability: string;
      expiresMicros: bigint;
      revoked: boolean;
      revision: bigint;
      issuedByYou: boolean;
    }
  >();
  let count = 0;
  for (const rows of [
    ctx.db.shipInventoryGrant.by_owner.filter(ctx.sender),
    ctx.db.shipInventoryGrant.by_grantee.filter(ctx.sender),
  ])
    for (const g of rows) {
      if (++count > 512) return [];
      const own = g.owner.isEqual(ctx.sender);
      const recipient =
        g.granteeOwner.isEqual(ctx.sender) && g.granteeId === a.id;
      if (!own && !recipient) continue;
      out.set(g.id, {
        id: g.id,
        shipId: g.shipId,
        granteeId: g.granteeId,
        capability: g.capability,
        expiresMicros: g.expiresMicros,
        revoked: g.revoked,
        revision: g.revision,
        issuedByYou: own,
      });
    }
  return [...out.values()];
}
import { placeAtStorage, showPassing } from "./crew-work";
