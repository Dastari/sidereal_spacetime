import { mayAboard } from "./ship-crew-access";
import {
  flightFittings,
  shipPart,
  shipPlan,
  updatePart,
} from "./ship-parts-kept";
import { saveCharacter } from "./character-place";
import { activeCharacterFor } from "./active-character";
import { fleetSolve, prefabPowerReady, prefabPowerStatus } from "./ship-power";
import { compileShipFlight } from "./construction-flight-compilation";
import { readConstructionFlightInput } from "./construction-flight-input";
import { commitFlightCharacter } from "./construction-flight-dirty";
import { wakeShip } from "./ship-rest";
import {
  ownedGameShipAccessForInstance,
  GAME_OWNED_TEMPLATE_NAMESPACE,
} from "./game-ship-access-authority";
import {
  PilotGeometryError,
  prefabPilotPose,
} from "@sidereal/sim/construction-pilot";
import { PREFAB_FLIGHT_DEFINITION } from "@sidereal/sim/prefab-flight";
import { SenderError, type Infer } from "spacetimedb/server";
import type { constructionPilotSeat } from "./construction-pilot-tables";
import type { constructionFlightBinding } from "./construction-flight-tables";
import type { ConstructionFlightContext } from "./construction-flight-authority";
import { requireGame } from "./auth";
import { consumeInputControl } from "./input-control";
import { clearAim } from "./combat";
import { isHelmBroken } from "./helm-damage";
import { makeRoomForReceipt } from "./receipt-limits";
import { constructionCollision } from "./construction-doors";
import { createConstructionStandingSupport } from "./construction-standing-support";
import {
  keptFlightDefinition,
  resolveShipFlightDefinition,
} from "./construction-flight-resolver";
import {
  enterConstructionPilot,
  constructionPilotCanControl,
  recoverConstructionPilot,
  type PilotRepository,
  type PilotAction,
} from "./construction-pilot";
type SeatRow = Infer<typeof constructionPilotSeat.rowType>;
type BindingRow = Infer<typeof constructionFlightBinding.rowType>;
export type ConstructionPilotContext = Omit<ConstructionFlightContext, "db"> & {
  db: ConstructionFlightContext["db"] & {
    constructionPilotSeat: {
      characterId: {
        find(id: string): SeatRow | null | undefined;
        update(r: SeatRow): unknown;
        delete(id: string): unknown;
      };
      by_recovery: { filter(pending: boolean): Iterable<SeatRow> };
      by_owner: {
        filter(owner: import("spacetimedb").Identity): Iterable<SeatRow>;
      };
      insert(r: SeatRow): unknown;
    };
    constructionFlightBinding: { shipId: { update(row: BindingRow): unknown } };
  };
};
const support = createConstructionStandingSupport();
/** Of one helm. */
const HELM_RECEIPTS_KEPT = 16;
export interface PilotPrecomputed {
  shipId: string;
  instance?: ReturnType<
    ConstructionPilotContext["db"]["constructionInstance"]["id"]["find"]
  >;
  flight?: ReturnType<typeof resolveShipFlightDefinition>;
  inputLeaseVerified?: boolean;
  corePowered?: boolean;
  binding?: BindingRow | null;
  shipMotion?: { shipId: string; systemId: string } | null | undefined;
}
export function constructionPilotRepository(
  ctx: ConstructionPilotContext,
  characterId: string,
  compilePendingForCommand = false,
  precomputed?: PilotPrecomputed,
): PilotRepository {
  // Read-only `canConsumeConstructionPilot` callers pass `precomputed`; memoize
  // character and location lookups within that single read-only check.
  const readOnly = Boolean(precomputed);
  let cachedActor:
    | ReturnType<ConstructionPilotContext["db"]["character"]["id"]["find"]>
    | undefined;
  let hasActor = false;
  const actorRow = () => {
    if (readOnly) {
      if (!hasActor) {
        cachedActor = ctx.db.character.id.find(characterId);
        hasActor = true;
      }
      return cachedActor;
    }
    return ctx.db.character.id.find(characterId);
  };
  let cachedLoc:
    | ReturnType<
        ConstructionPilotContext["db"]["constructionLocation"]["characterId"]["find"]
      >
    | undefined;
  let hasLoc = false;
  const locationOf = (id: string) => {
    if (readOnly && id === characterId) {
      if (!hasLoc) {
        cachedLoc = ctx.db.constructionLocation.characterId.find(id);
        hasLoc = true;
      }
      return cachedLoc;
    }
    return ctx.db.constructionLocation.characterId.find(id);
  };
  const deckCache = readOnly
    ? new Map<
        string,
        ReturnType<
          ConstructionPilotContext["db"]["constructionDeck"]["id"]["find"]
        >
      >()
    : undefined;
  const deckOf = (id: string) => {
    if (!deckCache) return ctx.db.constructionDeck.id.find(id);
    if (!deckCache.has(id))
      deckCache.set(id, ctx.db.constructionDeck.id.find(id));
    return deckCache.get(id);
  };
  let cachedSeat: SeatRow | null | undefined;
  let hasSeat = false;
  const seatOf = (id: string) => {
    if (readOnly && id === characterId) {
      if (!hasSeat) {
        cachedSeat = ctx.db.constructionPilotSeat.characterId.find(id);
        hasSeat = true;
      }
      return cachedSeat;
    }
    return ctx.db.constructionPilotSeat.characterId.find(id);
  };
  const tableNonEmpty = (table: unknown) => {
    const t = table as { count?(): bigint } | undefined;
    return !t || typeof t.count !== "function" || t.count() > 0n;
  };
  const instanceOf = (id: string) =>
    precomputed &&
    precomputed.instance !== undefined &&
    precomputed.shipId === id
      ? precomputed.instance
      : ctx.db.constructionInstance.id.find(id);
  const owner = actorRow()?.owner;
  const principalId =
    ctx.sender.isEqual(ctx.databaseIdentity) && owner
      ? owner.toHexString()
      : ctx.sender.toHexString();
  const flight = (shipId: string) => {
    if (
      !compilePendingForCommand &&
      precomputed?.flight &&
      precomputed.shipId === shipId
    )
      return precomputed.flight;
    // Read-only control checks can reuse the same immutable ship parts as physics.
    // A dirty or unmarked ship still reads its current rows from the transaction.
    const resolve = readOnly
      ? keptFlightDefinition
      : resolveShipFlightDefinition;
    return resolve(
      {
        binding: (id) =>
          precomputed?.shipId === id && precomputed.binding !== undefined
            ? precomputed.binding
            : ctx.db.constructionFlightBinding.shipId.find(id),
        constructionInstanceExists: (id) => !!instanceOf(id),
        currentInstanceRevision: (id) => instanceOf(id)?.revision,
        fittings: (id) =>
          readOnly
            ? flightFittings(ctx.db, id)
            : ctx.db.constructionFlightFitting.by_ship.filter(id),
        compiled: (id) =>
          readOnly
            ? shipPart(ctx.db, "constructionFlightCompiled", id)
            : ctx.db.constructionFlightCompiled.shipId.find(id),
        dirty: (id) => !!ctx.db.constructionFlightDirty.shipId.find(id),
      },
      shipId,
    );
  };
  return {
    principalId,
    requireLiveGame: () => {
      requireGame(ctx);
    },
    actor: () => {
      const a = actorRow(),
        location = locationOf(characterId);
      const instance = location && instanceOf(location.instanceId),
        deck = location && deckOf(location.deckId);
      if (!a || !location || !instance || !deck) return;
      let height: number;
      try {
        height = support({ actor: a, location, instance, deck });
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !error.message.startsWith("Standing support:")
        )
          throw error;
        return;
      }
      return {
        id: a.id,
        ownerId: a.owner.toHexString(),
        connected: a.connected,
        shipId: a.shipId,
        deckId: location.deckId,
        x: a.localX,
        y: a.localY,
        height,
        standing:
          (!tableNonEmpty(ctx.db.couchSeat) ||
            !ctx.db.couchSeat.characterId.find(a.id)) &&
          !seatOf(a.id),
      };
    },
    station: (id) => {
      const station = ctx.db.station.id.find(id),
        mapping = ctx.db.constructionFlightStation.stationId.find(id),
        binding =
          station &&
          (precomputed &&
          "binding" in precomputed &&
          precomputed.shipId === station.shipId
            ? precomputed.binding
            : ctx.db.constructionFlightBinding.shipId.find(station.shipId));
      if (
        !station ||
        !mapping ||
        !binding ||
        binding.stationId !== station.id ||
        mapping.shipId !== station.shipId ||
        mapping.deckId !== binding.deckId
      )
        return;
      return {
        id: station.id,
        shipId: station.shipId,
        deckId: mapping.deckId,
        occupantId: station.occupantId,
        operational: station.operational,
        instanceRevision: binding.instanceRevision,
        revision: binding.revision,
        // Trusted prefab installs store the derived station on the station row.
        ...(binding.definitionId === PREFAB_FLIGHT_DEFINITION
          ? { pose: prefabPilotPose([station.localX, station.localY]) }
          : {}),
      };
    },
    seat: (id) => seatOf(id) ?? undefined,
    hasCurrentAccess: (a, s) => {
      const row = actorRow(),
        instance = instanceOf(s.shipId),
        location = locationOf(a.id),
        admission = ctx.db.worldAdmission.characterId.find(a.id);
      if (
        !row ||
        !instance ||
        !admission?.owner.isEqual(row.owner) ||
        admission.shipId !== s.shipId ||
        a.ownerId !== principalId ||
        location?.instanceId !== instance.id ||
        location.deckId !== s.deckId ||
        instance.revision !== s.instanceRevision
      )
        return false;
      if (!instance.owner.isEqual(row.owner))
        return (
          instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE &&
          mayAboard(
            { db: ctx.db, sender: row.owner },
            row.id,
            s.shipId,
            "fly",
            ctx.timestamp.microsSinceUnixEpoch,
          )
        );
      if (instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE)
        return ownedGameShipAccessForInstance(
          { ...ctx, sender: row.owner },
          instance.id,
          s.deckId,
          instance,
          ctx.timestamp.microsSinceUnixEpoch,
          readOnly
            ? {
                characterId: row.id,
                deck: deckOf(s.deckId),
                location,
                admission,
                sessionVerified: precomputed?.inputLeaseVerified,
                ...(precomputed &&
                "shipMotion" in precomputed &&
                precomputed.shipId === instance.id
                  ? { shipMotion: precomputed.shipMotion }
                  : {}),
              }
            : undefined,
        ).useObjects;
      return ["draft.read", "instance.spawn"].every((capability) => {
        const grant = ctx.db.constructionGrant.id.find(
          JSON.stringify([a.ownerId, instance.workspaceId, capability]),
        );
        return (
          !!grant &&
          !grant.revoked &&
          grant.expiresMicros > ctx.timestamp.microsSinceUnixEpoch
        );
      });
    },
    hasInputLease: (id) => {
      if (precomputed?.inputLeaseVerified && id === characterId) return true;
      if (!ctx.sender.isEqual(ctx.databaseIdentity)) {
        const connectionId = ctx.connectionId?.toHexString();
        if (
          !connectionId ||
          ctx.db.inputControl.characterId.find(id)?.connectionId !==
            connectionId
        )
          return false;
      }
      return consumeInputControl(ctx, id);
    },
    hasOperationalFlight: (id) => {
      if (isHelmBroken(ctx.db, id, instanceOf)) return false;
      if (
        precomputed &&
        precomputed.corePowered !== undefined &&
        precomputed.shipId === id
      ) {
        if (!precomputed.corePowered) return false;
      } else if (
        !prefabPowerReady(
          ctx,
          id,
          precomputed?.shipId === id ? precomputed.instance : undefined,
        )
      ) {
        return false;
      }
      // Entry/input recording already checked current actor/deck permission. Compile this one
      // pending ship before checking the exact same operational computer gate;
      // the final walking step must not cause a transient false power loss.
      // Tick/recovery repositories never opt in and retain the scheduled budget.
      // A ship refused by an older release is tried again, so that it flies after an update.
      if (
        compilePendingForCommand &&
        (ctx.db.constructionFlightDirty.shipId.find(id) ||
          ctx.db.constructionFlightCompiled.shipId.find(id)?.status ===
            "rejected")
      )
        compileShipFlight(ctx.db, id, (shipId) =>
          readConstructionFlightInput(ctx, shipId),
        );
      const d = flight(id);
      return (
        d.status === "ready" &&
        d.kind === "construction" &&
        d.computer.installed &&
        d.computer.powered
      );
    },
    operationalFlightFailure: (id) => {
      if (isHelmBroken(ctx.db, id, instanceOf)) return "broken-helm";
      const powerStatus = prefabPowerStatus(ctx, id);
      if (powerStatus === "stale-power") return "stale-power";
      if (powerStatus === "unpowered") return "unpowered";
      const d = flight(id);
      if (d.status !== "ready" || d.kind !== "construction")
        return "flight-not-ready";
      if (!d.computer.installed || !d.computer.powered) return "unpowered";
      return undefined;
    },
    geometry: (s) => {
      const a = actorRow(),
        location = ctx.db.constructionLocation.characterId.find(characterId),
        instance = ctx.db.constructionInstance.id.find(s.shipId),
        deck = ctx.db.constructionDeck.id.find(s.deckId),
        mapping = ctx.db.constructionFlightStation.stationId.find(s.id);
      if (!a || !location || !instance || !deck || !mapping || !s.pose)
        throw new PilotGeometryError("Current native pilot geometry required");
      return {
        instance,
        frame: constructionCollision(ctx, instance, s.deckId),
        seatPlacedObjectId: mapping.seatPlacedObjectId,
        pose: s.pose,
        supportHeightAt: (x, y) =>
          support({
            actor: { ...a, localX: x, localY: y },
            location,
            instance,
            deck,
          }),
      };
    },
    nearbyActors: (s) => {
      const rows = [];
      for (const location of ctx.db.constructionLocation.by_instance.filter(
        s.shipId,
      )) {
        if (location.deckId !== s.deckId) continue;
        const a = ctx.db.character.id.find(location.characterId);
        if (!a) continue;
        rows.push({ id: a.id, x: a.localX, y: a.localY });
        if (rows.length > 128) break;
      }
      return rows;
    },
    receipt: (id) => {
      const r = ctx.db.constructionFlightReceipt.id.find(id);
      return r
        ? {
            id: r.id,
            requestJson: r.requestJson,
            stationId: r.stationId,
            revision: r.revision,
          }
        : undefined;
    },
    storeReceipt: (r) => {
      const s = ctx.db.station.id.find(r.stationId);
      if (!owner || !s) throw Error("Pilot receipt owner required");
      const { constructionFlightReceipt: kept } = ctx.db;
      // Only who took this helm. The other records of the table say what was done to a ship for good.
      makeRoomForReceipt(
        [...(kept.by_station?.filter(r.stationId) ?? [])]
          .filter(({ requestJson }) => requestJson.includes('"pilot-enter"'))
          .map(({ id, revision }) => ({ id, createdMicros: revision })),
        ({ id }) => kept.id.delete(id),
        HELM_RECEIPTS_KEPT,
      );
      ctx.db.constructionFlightReceipt.insert({
        ...r,
        owner,
        instanceId: s.shipId,
        shipId: s.shipId,
      });
    },
    insertSeat: (r) => {
      if (!owner) throw Error("Pilot owner required");
      ctx.db.constructionPilotSeat.insert({ ...r, owner });
    },
    updateSeat: (r) => {
      const prior = ctx.db.constructionPilotSeat.characterId.find(
        r.characterId,
      );
      if (!prior) throw Error("Pilot reservation missing");
      ctx.db.constructionPilotSeat.characterId.update({ ...prior, ...r });
    },
    deleteSeat: (id) => {
      ctx.db.constructionPilotSeat.characterId.delete(id);
    },
    updateStation: (s) => {
      const prior = ctx.db.station.id.find(s.id),
        binding = ctx.db.constructionFlightBinding.shipId.find(s.shipId);
      if (!prior || !binding) throw Error("Pilot station missing");
      ctx.db.station.id.update({
        ...prior,
        occupantId: s.occupantId,
        operational: s.operational,
      });
      updatePart(ctx.db, "constructionFlightBinding", {
        ...binding,
        revision: s.revision,
      });
      // Occupancy switches the grid between parked and combat demand as
      // well as changing the flight binding (#1927).
      wakeShip(ctx.db, s.shipId);
    },
    setActorPose: (id, p) => {
      const a = ctx.db.character.id.find(id);
      if (!a) throw Error("Pilot actor missing");
      if (a.localX !== p.x || a.localY !== p.y || a.sprinting)
        commitFlightCharacter(
          ctx,
          {
            ...a,
            localX: p.x,
            localY: p.y,
            sprinting: false,
          },
          (row) => saveCharacter(ctx, row),
        );
    },
    clearInputAndAim: (id) => {
      const input = ctx.db.input.characterId.find(id);
      if (
        input &&
        (input.throttle ||
          input.turn ||
          input.dx ||
          input.dy ||
          input.sprint ||
          input.brake)
      )
        ctx.db.input.characterId.update({
          ...input,
          throttle: 0,
          turn: 0,
          dx: 0,
          dy: 0,
          sprint: false,
          brake: false,
        });
      clearAim(ctx, id);
    },
  };
}
export function enterConstructionPilotAuthority(
  ctx: ConstructionPilotContext,
  args: PilotAction,
) {
  const a = activeCharacterFor(ctx.db, ctx.sender);
  if (!a) throw new SenderError("Active character required");
  return enterConstructionPilot(
    constructionPilotRepository(ctx, a.id, true),
    args,
  );
}
/** Recording still uses every consumption validator. A current crew movement
 * may require one bounded physical refresh before that exact check; scheduled
 * consumption never compiles here and always uses its queue budget. */
export function canRecordConstructionPilot(
  ctx: ConstructionPilotContext,
  characterId: string,
) {
  const shipId =
    ctx.db.constructionPilotSeat.characterId.find(characterId)?.shipId;
  // Nothing to refresh: the check only reads, and reads the long rows of the ship once. Every pilot
  // asks it for every change of the controls (#616).
  if (shipId && !ctx.db.constructionFlightDirty.shipId.find(shipId))
    return canConsumeConstructionPilot(ctx, characterId, {
      shipId,
      instance: shipPlan(ctx.db, shipId),
      binding: shipPart(ctx.db, "constructionFlightBinding", shipId),
    });
  return constructionPilotCanControl(
    constructionPilotRepository(ctx, characterId, true),
    characterId,
  );
}
/** A heartbeat can renew an unchanged, unexpired manual command for the same
 * occupied seat. The entire admitted fleet gets a power solve, but only a
 * subset gets a physics turn (#2075). Use the fleet stamp for the existing
 * 200 ms repeat window. A heartbeat must never start a manoeuvre, displace
 * an autopilot or grant control. Consumption still checks the full authority
 * and the 100 ms power window before moving the ship. */
export function canRepeatSteering(
  ctx: ConstructionPilotContext,
  characterId: string,
  shipId: string,
  updatedMicros: bigint,
) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch,
    age = now - updatedMicros;
  if (age < 0n || age >= 300_000n) return false;
  const solved = fleetSolve(db);
  if (!solved || now < solved.micros || now - solved.micros > 200_000n)
    return false;
  const seat = db.constructionPilotSeat.characterId.find(characterId),
    power = db.shipPowerState.shipId.find(shipId);
  return !!(
    seat?.shipId === shipId &&
    !seat.recoveryRequested &&
    seat.owner.isEqual(ctx.sender) &&
    power?.corePowered &&
    power.instanceRevision === seat.instanceRevision &&
    power.tick <= solved.tick &&
    db.shipPowerClock.id.find(0)?.admissionValid &&
    !db.shipSystemsDirty.shipId.find(shipId) &&
    !db.constructionFlightDirty.shipId.find(shipId) &&
    !db.shipAutopilot.shipId.find(shipId)?.active
  );
}
export function canConsumeConstructionPilot(
  ctx: ConstructionPilotContext,
  characterId: string,
  precomputed?: PilotPrecomputed,
) {
  return constructionPilotCanControl(
    constructionPilotRepository(ctx, characterId, false, precomputed),
    characterId,
  );
}
export function recoverConstructionPilotAuthority(
  ctx: ConstructionPilotContext,
  characterId: string,
  reason: string,
) {
  return recoverConstructionPilot(
    constructionPilotRepository(ctx, characterId),
    characterId,
    reason,
  );
}

/** Grant callbacks call this only for draft.read/instance.spawn changes. Queries
 * touch the affected owner's occupied seats, never all world actors/locations. */
export function recoverConstructionPilotsForGrant(
  ctx: ConstructionPilotContext,
  owner: import("spacetimedb").Identity,
  workspaceId: string,
) {
  const affected = [];
  for (const seat of ctx.db.constructionPilotSeat.by_owner.filter(owner)) {
    if (affected.length >= 64)
      throw Error("Pilot owner recovery budget exceeded");
    if (
      ctx.db.constructionInstance.id.find(seat.shipId)?.workspaceId ===
      workspaceId
    )
      affected.push(seat);
  }
  for (const seat of affected)
    recoverConstructionPilotAuthority(ctx, seat.characterId, "grant-loss");
}
export function recoverPendingConstructionPilots(
  ctx: ConstructionPilotContext,
) {
  const pending = [];
  for (const seat of ctx.db.constructionPilotSeat.by_recovery.filter(true)) {
    if (pending.length >= 64) throw Error("Pilot recovery budget exceeded");
    pending.push(seat);
  }
  for (const seat of pending)
    recoverConstructionPilotAuthority(
      ctx,
      seat.characterId,
      seat.recoveryReason,
    );
}
