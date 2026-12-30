/**
 * Authoritative ship-to-ship collar docking (issue #187).
 *
 * Enforces:
 * - Both ships exist in the same system and qualify for `"docking"` (registered prefab pins).
 * - Both collars are real exterior airlocks (`EvaEntry.airlock === true`).
 * - Physical alignment, proximity, opposing normals, relative speed and spin via `@sidereal/sim/eva-docking`.
 * - Mutual ship authority: requester must own or actively pilot `shipId`; partner ship owner/pilot must
 *   accept (unless requester holds authority on both ships, in which case docking couples immediately).
 * - Rigid-body collar coupling during `stepDockedShips` and gentle opposing separation on `undockShip`.
 * - Private-by-default tables with `own_ship_docking_links` and redacted `visible_ship_docking_links`.
 */
import { SenderError, t } from "spacetimedb/server";
import { saveShipMotion } from "./ship-place";
import { endShipAutopilot } from "./ship-autopilot-order";
import { wakeShip } from "./ship-rest";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { isOwnStation, requireOpenCollar } from "./own-station";
import { activeCharacterFor } from "./active-character";
import { freshUuid } from "./fresh-uuid";
import {
  computeDockedPoseB,
  evaluateDockingAlignment,
  undockSeparationDeltas,
  type DockingShipState,
} from "@sidereal/sim/eva-docking";
import { spatialCell, withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import { isDead } from "./combat-damage";
import {
  commandDoor,
  logicDoorOpen,
  openExteriorDoors,
  shipPrefabBinding,
} from "./ship-logic";
import { isShipClamped } from "./station-berths";
import { GATE_HOLD_TEXT, isShipLockedInTransit } from "./gate-hold";
import { shipFeatureQualified } from "./ship-feature-qualification";
import { spaceObserver, visibleShipIds } from "./shared-world-views";
import { recordLifecycleEvent } from "./lifecycle";
import { grantShipPassenger } from "./construction-passenger-authority";
import { flightComputerOnline } from "./flight-computer";
import { pilotHoldsHelm } from "./pilot-intent-guard";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type ReadDb = ReadContext["db"];
type DockingLinkRow = NonNullable<
  ReturnType<Db["shipDockingLink"]["id"]["find"]>
>;
type BoardingRequestRow = NonNullable<
  ReturnType<Db["shipDockingBoardingRequest"]["id"]["find"]>
>;

const OPERATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{3,127}$/;
const MAX_RECEIPTS_PER_ACTOR = 128;
const MAX_BOARDING_REQUESTS_PER_LINK = 32;
const BOARDING_REQUEST_TTL_MICROS = 300_000_000n;
/** So long the other ship has to answer. Then both collars are free again. */
const DOCK_REQUEST_TTL_MICROS = 120_000_000n;

export const shipDockingLinkProjection = t.row("ShipDockingLinkStatus", {
  id: t.string().primaryKey(),
  shipAId: t.string(),
  entryAId: t.string(),
  shipBId: t.string(),
  entryBId: t.string(),
  systemId: t.string(),
  state: t.string(),
  sealPressurized: t.bool(),
  revision: t.u64(),
  updatedMicros: t.u64(),
});

export const dockedBoardingRequestProjection = t.row(
  "DockedBoardingRequestStatus",
  {
    id: t.string().primaryKey(),
    linkId: t.string(),
    sourceShipId: t.string(),
    targetShipId: t.string(),
    requesterCharacterId: t.string(),
    requesterName: t.string(),
    isIncoming: t.bool(),
    revision: t.u64(),
    expiresMicros: t.u64(),
  },
);

function requireActor(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (isDead(ctx, actor.id)) throw new SenderError("You are dead");
  return actor;
}

function requireOpId(operationId: string) {
  if (!OPERATION_ID_RE.test(operationId)) {
    throw new SenderError("Invalid operationId");
  }
}

export function checkReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  requestJson: string,
): boolean {
  const key = `${actorId}:${operationId}`;
  const prior = ctx.db.shipDockingReceipt.key.find(key);
  if (!prior) return false;
  if (prior.requestJson !== requestJson) {
    throw new SenderError(
      "Operation ID already used for a different docking request",
    );
  }
  return true;
}

export function writeReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  requestJson: string,
  linkId: string,
  revision: bigint,
) {
  const key = `${actorId}:${operationId}`;
  ctx.db.shipDockingReceipt.insert({
    key,
    actorId,
    requestJson,
    linkId,
    revision,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  const own = [...ctx.db.shipDockingReceipt.by_actor.filter(actorId)].sort(
    (a, b) =>
      a.createdMicros < b.createdMicros
        ? -1
        : a.createdMicros > b.createdMicros
          ? 1
          : a.key.localeCompare(b.key),
  );
  for (let i = 0; i < own.length - MAX_RECEIPTS_PER_ACTOR; i++) {
    ctx.db.shipDockingReceipt.key.delete(own[i].key);
  }
}

function hasShipDockAuthority(
  ctx: Context,
  actor: { id: string; owner: Context["sender"]; shipId: string },
  shipId: string,
): boolean {
  const ship = ctx.db.ship.id.find(shipId);
  if (!ship) return false;
  if (ship.owner.toHexString() === actor.owner.toHexString()) return true;
  return pilotHoldsHelm(ctx, actor.id, shipId);
}

function loadDockableShip(db: Db, shipId: string, entryId: string) {
  const ship = db.ship.id.find(shipId);
  const instance = db.constructionInstance.id.find(shipId);
  const motion = shipMotionOf(db, shipId);
  if (!ship || !instance || !motion) {
    throw new SenderError(`Ship ${shipId} is not available for docking`);
  }
  if (isShipLockedInTransit(db, shipId)) throw new SenderError(GATE_HOLD_TEXT);
  if (isShipClamped(db, shipId)) {
    throw new SenderError("A ship at a station berth cannot dock with a ship");
  }
  if (!shipFeatureQualified("docking", instance, db)) {
    throw new SenderError(`Ship ${shipId} is not qualified for collar docking`);
  }
  const binding = shipPrefabBinding(db, shipId);
  if (!binding) {
    throw new SenderError(`Ship ${shipId} has no prefab docking collars`);
  }
  const entry = binding.eva.entries.find((e) => e.id === entryId);
  if (!entry) {
    throw new SenderError(`Collar ${entryId} not found on ship ${shipId}`);
  }
  const state: DockingShipState = {
    shipId,
    systemId: motion.systemId,
    x: motion.x,
    y: motion.y,
    vx: motion.vx,
    vy: motion.vy,
    heading: motion.heading,
    omega: motion.omega,
  };
  return { ship, instance, motion, binding, entry, state };
}

export function updateShipWorldPose(
  ctx: Context,
  motion: ShipMotionRow,
  pose: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    heading: number;
    omega: number;
  },
) {
  const cell = spatialCell({ x: pose.x, y: pose.y });
  saveShipMotion(ctx.db, {
    ...motion,
    cellX: BigInt(cell.cellX),
    cellY: BigInt(cell.cellY),
    x: pose.x,
    y: pose.y,
    vx: pose.vx,
    vy: pose.vy,
    heading: pose.heading,
    omega: pose.omega,
    serverTick: ctx.timestamp.microsSinceUnixEpoch / 50_000n,
  });
}

/** Something else moves or holds the ship now: the helm and the autopilot let go of it. */
export function zeroShipPilotInputs(
  ctx: Context,
  shipId: string,
  reason = "Docked",
) {
  endShipAutopilot(ctx.db, shipId, reason);
  releaseSticks(ctx, shipId);
}
/** What people aboard still held down does nothing. */
export function releaseSticks(ctx: Context, shipId: string) {
  const pilot = ctx.db.station?.shipId.find(shipId)?.occupantId;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const actor of ctx.db.character.iter()) {
    if (actor.shipId !== shipId) continue;
    const input = ctx.db.input.characterId.find(actor.id);
    if (!input) continue;
    if (
      input.throttle !== 0 ||
      input.turn !== 0 ||
      input.brake ||
      (pilot === actor.id && (input.dx || input.sprint))
    ) {
      ctx.db.input.characterId.update({
        ...input,
        ...(pilot === actor.id && { dx: 0, sprint: false }),
        throttle: 0,
        turn: 0,
        brake: false,
        updatedMicros: now,
      });
    }
  }
}

/**
 * Find an active `"docked"` partner ship & collar paired with `(shipId, entryId)`, if any.
 * Used by `eva.ts` for direct collar walk-through without entering vacuum.
 */
export function activeDockedCollarPartner(
  db: Pick<Db, "shipDockingLink">,
  shipId: string,
  entryId: string,
): {
  readonly linkId: string;
  readonly partnerShipId: string;
  readonly partnerEntryId: string;
  readonly sealPressurized: boolean;
} | null {
  const key = `${shipId}/${entryId}`;
  const asA = db.shipDockingLink?.collarAKey.find(key);
  if (asA && asA.state === "docked") {
    return {
      linkId: asA.id,
      partnerShipId: asA.shipBId,
      partnerEntryId: asA.entryBId,
      sealPressurized: asA.sealPressurized,
    };
  }
  const asB = db.shipDockingLink?.collarBKey.find(key);
  if (asB && asB.state === "docked") {
    return {
      linkId: asB.id,
      partnerShipId: asB.shipAId,
      partnerEntryId: asB.entryAId,
      sealPressurized: asB.sealPressurized,
    };
  }
  return null;
}

/** True when `shipAId` and `shipBId` currently share an active `"docked"` collar link. */
export function shipsActivelyDocked(
  db: Pick<Db, "shipDockingLink">,
  shipAId: string,
  shipBId: string,
): boolean {
  if (!db.shipDockingLink || shipAId === shipBId) return false;
  for (const link of db.shipDockingLink.by_ship_a.filter(shipAId)) {
    if (link.state === "docked" && link.shipBId === shipBId) return true;
  }
  for (const link of db.shipDockingLink.by_ship_b.filter(shipAId)) {
    if (link.state === "docked" && link.shipAId === shipBId) return true;
  }
  return false;
}

/** The ship is coupled to any other ship. */
export function shipsDockedTo(
  db: {
    shipDockingLink?: Record<
      "by_ship_a" | "by_ship_b",
      { filter(shipId: string): Iterable<{ state: string }> }
    >;
  },
  shipId: string,
): boolean {
  if (!db.shipDockingLink) return false;
  for (const link of db.shipDockingLink.by_ship_a.filter(shipId))
    if (link.state === "docked") return true;
  for (const link of db.shipDockingLink.by_ship_b.filter(shipId))
    if (link.state === "docked") return true;
  return false;
}

/**
 * Request (or immediately engage, if caller has authority on both ships) a collar docking link.
 */
export function requestShipDock(
  ctx: Context,
  args: {
    shipId: string;
    entryId: string;
    targetShipId: string;
    targetEntryId: string;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "request_dock",
    shipId: args.shipId,
    entryId: args.entryId,
    targetShipId: args.targetShipId,
    targetEntryId: args.targetEntryId,
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;

  if (!hasShipDockAuthority(ctx, actor, args.shipId)) {
    throw new SenderError("Ship ownership or active pilot control required");
  }
  if (!flightComputerOnline(ctx, args.shipId))
    throw new SenderError("Docking requires a working ship computer");
  // Nothing is said of a ship that is not in sight, not even that it is there (#1786).
  if (!visibleShipIds(ctx).includes(args.targetShipId))
    throw new SenderError(
      `Ship ${args.targetShipId} is not available for docking`,
    );
  // A request would wait for ever, and hold up a supply ship (#1441).
  const { freighter, pirateShip } = ctx.db;
  if (
    freighter?.shipId.find(args.targetShipId) ||
    pirateShip?.shipId.find(args.targetShipId)
  )
    throw new SenderError("Nobody aboard that ship answers");
  const mine = loadDockableShip(ctx.db, args.shipId, args.entryId);
  const theirs = loadDockableShip(
    ctx.db,
    args.targetShipId,
    args.targetEntryId,
  );
  // The second ship of a link is moved to the first one, so a station is always the first.
  const [a, b] = isOwnStation(ctx.db, args.targetShipId)
      ? [theirs, mine]
      : [mine, theirs],
    toStation = a !== mine;
  // Nobody sits there to accept: the list of the owner decides at once.
  if (toStation) requireOpenCollar(ctx.db, a.ship.id, actor);

  const collarAKey = `${a.ship.id}/${a.entry.id}`;
  const collarBKey = `${b.ship.id}/${b.entry.id}`;
  if (
    ctx.db.shipDockingLink.collarAKey.find(collarAKey) ||
    ctx.db.shipDockingLink.collarBKey.find(collarAKey)
  ) {
    if (toStation)
      throw new SenderError(
        "The station airlock is in use. Wait for it to clear",
      );
    throw new SenderError(`Collar ${collarAKey} already has a docking link`);
  }
  if (
    ctx.db.shipDockingLink.collarAKey.find(collarBKey) ||
    ctx.db.shipDockingLink.collarBKey.find(collarBKey)
  ) {
    if (toStation)
      throw new SenderError("Your airlock is in use. Undock first");
    throw new SenderError(`Collar ${collarBKey} already has a docking link`);
  }

  const check = evaluateDockingAlignment(a.state, a.entry, b.state, b.entry);
  if (!check.ok) {
    throw new SenderError(check.reason);
  }

  const immediate =
    toStation || hasShipDockAuthority(ctx, actor, args.targetShipId);
  if (!toStation && !flightComputerOnline(ctx, args.targetShipId))
    throw new SenderError("Docking requires working computers on both ships");
  const linkId = couple(ctx, actor, a, b, immediate, check.coupledB);
  writeReceipt(ctx, actor.id, args.operationId, requestJson, linkId, 1n);
}
type Dockable = ReturnType<typeof loadDockableShip>;
/** The link between two collars that fit: closed at once, or as a question to the other ship. */
function couple(
  ctx: Context,
  actor: { id: string; owner: Context["sender"] },
  a: Dockable,
  b: Dockable,
  immediate: boolean,
  coupledB: Parameters<typeof updateShipWorldPose>[2],
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const linkId = freshUuid(
    ctx,
    (candidate) => !!ctx.db.shipDockingLink.id.find(candidate),
    () => ctx.db.shipDockingLink.count(),
    "Could not create docking link. Try again.",
  );
  const state = immediate ? "docked" : "requested";

  ctx.db.shipDockingLink.insert({
    id: linkId,
    collarAKey: `${a.ship.id}/${a.entry.id}`,
    collarBKey: `${b.ship.id}/${b.entry.id}`,
    shipAId: a.ship.id,
    entryAId: a.entry.id,
    shipBId: b.ship.id,
    entryBId: b.entry.id,
    systemId: a.motion.systemId,
    state,
    requestedBy: actor.owner,
    requestedByCharacterId: actor.id,
    // At a station the seal holds once both hatches stand open (`openLock`).
    sealPressurized: immediate && !isOwnStation(ctx.db, a.ship.id),
    revision: 1n,
    createdMicros: now,
    updatedMicros: now,
  });
  wakeShip(ctx.db, a.ship.id);
  wakeShip(ctx.db, b.ship.id);

  if (immediate) {
    updateShipWorldPose(ctx, b.motion, coupledB);
    zeroShipPilotInputs(ctx, b.ship.id);
    recordLifecycleEvent(
      ctx,
      { objectId: a.ship.id, objectKind: "ship" },
      "object.updated",
      { causationId: `dock:${linkId}`, actorId: actor.id },
      {
        action: "ship.docked",
        linkId,
        shipAId: a.ship.id,
        entryAId: a.entry.id,
        shipBId: b.ship.id,
        entryBId: b.entry.id,
      },
    );
  }
  return linkId;
}
/** The autopilot has brought a ship to the lock of a station that a player owns (`own-station-docking.ts`),
 * where its pilot is let in. */
export function coupleAtStation(
  ctx: Context,
  pilot: { id: string; owner: Context["sender"] },
  at: {
    stationId: string;
    stationEntryId: string;
    shipId: string;
    entryId: string;
  },
) {
  const a = loadDockableShip(ctx.db, at.stationId, at.stationEntryId),
    b = loadDockableShip(ctx.db, at.shipId, at.entryId),
    check = evaluateDockingAlignment(a.state, a.entry, b.state, b.entry);
  if (check.ok) couple(ctx, pilot, a, b, true, check.coupledB);
}

/** Accept a pending `"requested"` docking link as the partner ship's owner or active pilot. */
export function acceptShipDock(
  ctx: Context,
  args: {
    linkId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "accept_dock",
    linkId: args.linkId,
    expectedRevision: args.expectedRevision.toString(),
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;

  const link = ctx.db.shipDockingLink.id.find(args.linkId);
  if (!link) throw new SenderError("Docking link not found");
  if (link.revision !== args.expectedRevision) {
    throw new SenderError("Docking link revision mismatch");
  }
  if (link.state !== "requested") {
    throw new SenderError("Docking link is already coupled");
  }
  if (!hasShipDockAuthority(ctx, actor, link.shipBId)) {
    throw new SenderError(
      "Target ship ownership or active pilot control required to accept docking",
    );
  }

  if (
    !flightComputerOnline(ctx, link.shipAId) ||
    !flightComputerOnline(ctx, link.shipBId)
  )
    throw new SenderError("Docking requires working computers on both ships");
  const a = loadDockableShip(ctx.db, link.shipAId, link.entryAId);
  const b = loadDockableShip(ctx.db, link.shipBId, link.entryBId);
  const check = evaluateDockingAlignment(a.state, a.entry, b.state, b.entry);
  if (!check.ok) {
    throw new SenderError(check.reason);
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const nextRevision = link.revision + 1n;
  ctx.db.shipDockingLink.id.update({
    ...link,
    state: "docked",
    sealPressurized: true,
    revision: nextRevision,
    updatedMicros: now,
  });
  wakeShip(ctx.db, link.shipAId);
  wakeShip(ctx.db, link.shipBId);
  updateShipWorldPose(ctx, b.motion, check.coupledB);
  zeroShipPilotInputs(ctx, link.shipBId);

  recordLifecycleEvent(
    ctx,
    { objectId: link.shipAId, objectKind: "ship" },
    "object.updated",
    { causationId: `dock:${link.id}`, actorId: actor.id },
    {
      action: "ship.docked",
      linkId: link.id,
      shipAId: link.shipAId,
      entryAId: link.entryAId,
      shipBId: link.shipBId,
      entryBId: link.entryBId,
    },
  );
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
    link.id,
    nextRevision,
  );
}

/** Cancel a pending docking request or release an active collar coupling with gentle separation. */
export function undockShip(
  ctx: Context,
  args: {
    linkId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "undock",
    linkId: args.linkId,
    expectedRevision: args.expectedRevision.toString(),
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;

  const link = ctx.db.shipDockingLink.id.find(args.linkId);
  if (!link) throw new SenderError("Docking link not found");
  if (link.revision !== args.expectedRevision) {
    throw new SenderError("Docking link revision mismatch");
  }
  if (
    !hasShipDockAuthority(ctx, actor, link.shipAId) &&
    !hasShipDockAuthority(ctx, actor, link.shipBId)
  ) {
    throw new SenderError("Ship authority required to undock");
  }

  const wasDocked = link.state === "docked";
  if (wasDocked && isOwnStation(ctx.db, link.shipAId) && !shutLock(ctx, link))
    throw new SenderError("Somebody stands in the hatch");
  ctx.db.shipDockingLink.id.delete(link.id);
  wakeShip(ctx.db, link.shipAId);
  wakeShip(ctx.db, link.shipBId);
  clearDockedBoardingRequestsForLink(ctx, link.id);

  if (wasDocked) {
    const motionA = shipMotionOf(ctx.db, link.shipAId);
    const motionB = shipMotionOf(ctx.db, link.shipBId);
    const bindingA = shipPrefabBinding(ctx.db, link.shipAId);
    const entryA = bindingA?.eva.entries.find((e) => e.id === link.entryAId);
    if (motionA && motionB && entryA) {
      const { deltaA, deltaB } = undockSeparationDeltas(
        {
          x: motionA.x,
          y: motionA.y,
          vx: motionA.vx,
          vy: motionA.vy,
          heading: motionA.heading,
          omega: motionA.omega,
        },
        entryA,
      );
      // A station lets go without a push. It is always the first of a link.
      if (!isOwnStation(ctx.db, link.shipAId))
        updateShipWorldPose(ctx, motionA, {
          x: motionA.x,
          y: motionA.y,
          vx: motionA.vx + deltaA[0],
          vy: motionA.vy + deltaA[1],
          heading: motionA.heading,
          omega: motionA.omega,
        });
      updateShipWorldPose(ctx, motionB, {
        x: motionB.x,
        y: motionB.y,
        vx: motionB.vx + deltaB[0],
        vy: motionB.vy + deltaB[1],
        heading: motionB.heading,
        omega: motionB.omega,
      });
    }
    recordLifecycleEvent(
      ctx,
      { objectId: link.shipAId, objectKind: "ship" },
      "object.updated",
      { causationId: `undock:${link.id}`, actorId: actor.id },
      {
        action: "ship.undocked",
        linkId: link.id,
        shipAId: link.shipAId,
        shipBId: link.shipBId,
      },
    );
  }
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
    link.id,
    link.revision + 1n,
  );
}

/** At the lock of a station that a player owns there is nobody to open it from within: both hatches open
 * as soon as the collars are closed, and after that each one follows the other. */
function openLock(ctx: Context, link: DockingLinkRow) {
  // Twice a second is enough for a door.
  if ((ctx.timestamp.microsSinceUnixEpoch / 50_000n) % 10n) return;
  const sides = lockSides(ctx, link),
    open = sides.filter(({ binding, entryId }) =>
      logicDoorOpen(ctx.db, binding, entryId),
    ).length;
  if (link.sealPressurized && (open === 0 || open === sides.length)) return;
  const done = sides.map(({ binding, entryId }) =>
    commandDoor(ctx, binding, entryId, "open"),
  );
  if (!link.sealPressurized && done.every(Boolean))
    ctx.db.shipDockingLink.id.update({
      ...link,
      sealPressurized: true,
      revision: link.revision + 1n,
    });
}
/** Before they part: open space is behind these hatches then. False while somebody stands in one. */
const shutLock = (ctx: Context, link: DockingLinkRow) =>
  lockSides(ctx, link)
    .map(({ binding, entryId }) => commandDoor(ctx, binding, entryId, "close"))
    .every(Boolean);
const lockSides = ({ db }: Context, link: DockingLinkRow) =>
  (
    [
      [link.shipAId, link.entryAId],
      [link.shipBId, link.entryBId],
    ] as const
  ).flatMap(([shipId, entryId]) => {
    const binding = shipPrefabBinding(db, shipId);
    return binding ? [{ binding, entryId }] : [];
  });

const MOTION_KEYS = ["x", "y", "vx", "vy", "heading", "omega"] as const;
/**
 * Scheduled 20 Hz coupling step (runs right after `stepSharedWorld`):
 * keeps rigidly docked partner ships locked collar-to-collar and cleans up orphaned links.
 */
export function stepDockedShips(ctx: Context) {
  if (!ctx.db.shipDockingLink) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const links = [...ctx.db.shipDockingLink.iter()];
  links.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const link of links) {
    const motionA = shipMotionOf(ctx.db, link.shipAId);
    const motionB = shipMotionOf(ctx.db, link.shipBId);
    if (!motionA || !motionB || motionA.systemId !== motionB.systemId) {
      if (link.state === "docked" && isOwnStation(ctx.db, link.shipAId))
        shutLock(ctx, link);
      ctx.db.shipDockingLink.id.delete(link.id);
      clearDockedBoardingRequestsForLink(ctx, link.id);
      continue;
    }
    if (link.state !== "docked") {
      if (
        now - link.createdMicros >= DOCK_REQUEST_TTL_MICROS ||
        !flightComputerOnline(ctx, link.shipAId)
      ) {
        ctx.db.shipDockingLink.id.delete(link.id);
        wakeShip(ctx.db, link.shipAId);
        wakeShip(ctx.db, link.shipBId);
      }
      continue;
    }
    const bindingA = shipPrefabBinding(ctx.db, link.shipAId);
    const bindingB = shipPrefabBinding(ctx.db, link.shipBId);
    const entryA = bindingA?.eva.entries.find((e) => e.id === link.entryAId);
    const entryB = bindingB?.eva.entries.find((e) => e.id === link.entryBId);
    if (!entryA || !entryB) {
      ctx.db.shipDockingLink.id.delete(link.id);
      clearDockedBoardingRequestsForLink(ctx, link.id);
      continue;
    }
    const coupledB = computeDockedPoseB(
      {
        x: motionA.x,
        y: motionA.y,
        vx: motionA.vx,
        vy: motionA.vy,
        heading: motionA.heading,
        omega: motionA.omega,
      },
      entryA,
      entryB,
    );
    // At rest beside a station nothing changes, and then nothing is written.
    if (!MOTION_KEYS.every((key) => motionB[key] === coupledB[key]))
      updateShipWorldPose(ctx, motionB, coupledB);
    zeroShipPilotInputs(ctx, link.shipBId);
    if (isOwnStation(ctx.db, link.shipAId)) openLock(ctx, link);
  }
  pruneDockedBoardingRequests(ctx);
}

function clearDockedBoardingRequestsForLink(ctx: Context, linkId: string) {
  if (!ctx.db.shipDockingBoardingRequest) return;
  const rows = [...ctx.db.shipDockingBoardingRequest.by_link.filter(linkId)];
  for (const row of rows) {
    ctx.db.shipDockingBoardingRequest.id.delete(row.id);
  }
}

function isBoardingRequestActive(
  db: Db | ReadDb,
  row: BoardingRequestRow,
  nowMicros?: bigint,
): boolean {
  if (nowMicros !== undefined && row.expiresMicros <= nowMicros) return false;
  const link = db.shipDockingLink?.id.find(row.linkId);
  if (!link || link.state !== "docked") return false;
  const validPair =
    (link.shipAId === row.sourceShipId && link.shipBId === row.targetShipId) ||
    (link.shipBId === row.sourceShipId && link.shipAId === row.targetShipId);
  if (!validPair) return false;
  const targetShip = db.ship.id.find(row.targetShipId);
  if (!targetShip || !targetShip.owner.isEqual(row.targetOwner)) return false;
  const requester = db.character.id.find(row.requesterCharacterId);
  if (
    !requester ||
    !requester.connected ||
    !requester.owner.isEqual(row.requesterOwner) ||
    requester.shipId !== row.sourceShipId
  ) {
    return false;
  }
  if (db.evaBody?.characterId.find(requester.id)) return false;
  const loc = db.constructionLocation?.characterId.find(requester.id);
  if (!loc || loc.instanceId !== row.sourceShipId) return false;
  return true;
}

function pruneDockedBoardingRequests(ctx: Context) {
  if (!ctx.db.shipDockingBoardingRequest) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const staleIds: string[] = [];
  let examined = 0;
  for (const row of ctx.db.shipDockingBoardingRequest.iter()) {
    if (++examined > 64) break;
    if (
      !isBoardingRequestActive(ctx.db, row, now) ||
      isDead(ctx, row.requesterCharacterId)
    ) {
      staleIds.push(row.id);
    }
  }
  for (const id of staleIds) {
    if (ctx.db.shipDockingBoardingRequest.id.find(id)) {
      ctx.db.shipDockingBoardingRequest.id.delete(id);
    }
  }
}

/**
 * Explicit opt-in consent from a willing character aboard an actively docked ship requesting a
 * passenger boarding pass onto the docked partner ship (#270). Surfaces the requester's character
 * ID and name strictly to the target ship's owner via `own_docked_boarding_requests`.
 */
export function requestDockedBoarding(
  ctx: Context,
  args: {
    linkId: string;
    targetShipId: string;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "request_docked_boarding",
    linkId: args.linkId,
    targetShipId: args.targetShipId,
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;

  const link = ctx.db.shipDockingLink.id.find(args.linkId);
  if (!link || link.state !== "docked") {
    throw new SenderError("Active docked collar link required");
  }
  let sourceShipId: string;
  if (args.targetShipId === link.shipAId) {
    sourceShipId = link.shipBId;
  } else if (args.targetShipId === link.shipBId) {
    sourceShipId = link.shipAId;
  } else {
    throw new SenderError("Target ship is not part of this docking link");
  }
  if (ctx.db.evaBody?.characterId.find(actor.id)) {
    throw new SenderError(
      "Docked boarding request is only for crew currently aboard the docked partner ship",
    );
  }
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    actor.shipId !== sourceShipId ||
    !location ||
    location.instanceId !== sourceShipId
  ) {
    throw new SenderError(
      "Must be aboard the actively docked partner ship to request boarding",
    );
  }
  const admission = ctx.db.worldAdmission.characterId.find(actor.id);
  if (!admission || admission.systemId !== link.systemId) {
    throw new SenderError("Character is not admitted in this docking system");
  }
  const targetShip = ctx.db.ship.id.find(args.targetShipId);
  if (!targetShip) throw new SenderError("Target ship not found");
  if (targetShip.owner.isEqual(actor.owner)) {
    throw new SenderError("Cannot request a passenger pass for your own ship");
  }

  let existing: BoardingRequestRow | undefined;
  let linkCount = 0;
  for (const candidate of ctx.db.shipDockingBoardingRequest.by_link.filter(
    link.id,
  )) {
    if (candidate.requesterCharacterId === actor.id) {
      existing = candidate;
      break;
    }
    linkCount++;
  }
  if (!existing && linkCount >= MAX_BOARDING_REQUESTS_PER_LINK) {
    throw new SenderError(
      "Too many pending boarding requests on this docking link",
    );
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const requestId = existing
    ? existing.id
    : freshUuid(
        ctx,
        (candidate) => !!ctx.db.shipDockingBoardingRequest.id.find(candidate),
        () => ctx.db.shipDockingBoardingRequest.count(),
        "Could not create boarding request. Try again.",
      );
  const nextRevision = (existing?.revision ?? 0n) + 1n;
  const row = {
    id: requestId,
    linkId: link.id,
    sourceShipId,
    targetShipId: targetShip.id,
    targetOwner: targetShip.owner,
    requesterCharacterId: actor.id,
    requesterOwner: actor.owner,
    requesterName: actor.name,
    revision: nextRevision,
    createdMicros: existing?.createdMicros ?? now,
    updatedMicros: now,
    expiresMicros: now + BOARDING_REQUEST_TTL_MICROS,
  };
  if (existing) ctx.db.shipDockingBoardingRequest.id.update(row);
  else ctx.db.shipDockingBoardingRequest.insert(row);

  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
    requestId,
    nextRevision,
  );
}

/**
 * Withdraw or dismiss a docked boarding request (#270). Permitted only for the willing requester
 * or the target ship's owner, with CAS revision validation.
 */
export function cancelDockedBoardingRequest(
  ctx: Context,
  args: {
    requestId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "cancel_docked_boarding_request",
    requestId: args.requestId,
    expectedRevision: args.expectedRevision.toString(),
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;

  const row = ctx.db.shipDockingBoardingRequest.id.find(args.requestId);
  if (!row) throw new SenderError("Docked boarding request not found");
  if (row.revision !== args.expectedRevision) {
    throw new SenderError("Docked boarding request revision mismatch");
  }
  const isRequester =
    row.requesterOwner.isEqual(ctx.sender) &&
    row.requesterCharacterId === actor.id;
  const targetShip = ctx.db.ship.id.find(row.targetShipId);
  const isTargetOwner = !!targetShip && targetShip.owner.isEqual(ctx.sender);
  if (!isRequester && !isTargetOwner) {
    throw new SenderError(
      "Only the requester or target ship owner may cancel this boarding request",
    );
  }
  ctx.db.shipDockingBoardingRequest.id.delete(row.id);
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
    row.id,
    row.revision + 1n,
  );
}

/**
 * Atomically accept an active docked boarding request (#270): re-verifies that the docking link
 * and requester consent are still active (eliminating cancel/undock races), issues a validated
 * `constructionPassengerGrant` via `grantShipPassenger`, and consumes the request in one transaction.
 */
export function acceptDockedBoardingRequest(
  ctx: Context,
  args: {
    requestId: string;
    expectedRevision: bigint;
    expectedInstanceRevision: bigint;
    expectedFlightRevision: bigint;
    durationSeconds: number;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "accept_docked_boarding_request",
    requestId: args.requestId,
    expectedRevision: args.expectedRevision.toString(),
    expectedInstanceRevision: args.expectedInstanceRevision.toString(),
    expectedFlightRevision: args.expectedFlightRevision.toString(),
    durationSeconds: args.durationSeconds,
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;

  const row = ctx.db.shipDockingBoardingRequest.id.find(args.requestId);
  if (!row) throw new SenderError("Docked boarding request not found");
  if (row.revision !== args.expectedRevision) {
    throw new SenderError("Docked boarding request revision mismatch");
  }
  const targetShip = ctx.db.ship.id.find(row.targetShipId);
  if (!targetShip || !targetShip.owner.isEqual(ctx.sender)) {
    throw new SenderError(
      "Target ship ownership required to accept this boarding request",
    );
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    !isBoardingRequestActive(ctx.db, row, now) ||
    isDead(ctx, row.requesterCharacterId)
  ) {
    throw new SenderError("Docked boarding request is no longer active");
  }

  grantShipPassenger(ctx, {
    shipId: row.targetShipId,
    granteeId: row.requesterCharacterId,
    expectedInstanceRevision: args.expectedInstanceRevision,
    expectedFlightRevision: args.expectedFlightRevision,
    durationSeconds: args.durationSeconds,
    operationId: args.operationId,
  });

  if (ctx.db.shipDockingBoardingRequest.id.find(row.id)) {
    ctx.db.shipDockingBoardingRequest.id.delete(row.id);
  }
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
    row.id,
    row.revision + 1n,
  );
}

/** True when both paired exterior collar doors are physically open for direct walk-through. */
export function pairedCollarDoorsOpen(
  db: Db,
  shipAId: string,
  entryAId: string,
  shipBId: string,
  entryBId: string,
): boolean {
  const bA = shipPrefabBinding(db, shipAId);
  const bB = shipPrefabBinding(db, shipBId);
  if (!bA || !bB) return false;
  return (
    openExteriorDoors(db, bA).has(entryAId) &&
    openExteriorDoors(db, bB).has(entryBId)
  );
}

// ------------------------------------------------------------------ views

function projectLink(row: DockingLinkRow) {
  return {
    id: row.id,
    shipAId: row.shipAId,
    entryAId: row.entryAId,
    shipBId: row.shipBId,
    entryBId: row.entryBId,
    systemId: row.systemId,
    state: row.state,
    sealPressurized: row.sealPressurized,
    revision: row.revision,
    updatedMicros: row.updatedMicros,
  };
}

/** Docking links involving any ship owned by the authenticated caller. */
export function ownShipDockingLinks(ctx: ReadContext) {
  if (!ctx.db.shipDockingLink) return [];
  const ownShips = new Set<string>();
  let count = 0;
  for (const s of ctx.db.ship.by_owner.filter(ctx.sender)) {
    if (++count > 64) break;
    ownShips.add(s.id);
  }
  const seen = new Set<string>();
  const out = [];
  for (const shipId of ownShips) {
    for (const row of ctx.db.shipDockingLink.by_ship_a.filter(shipId)) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      out.push(projectLink(row));
    }
    for (const row of ctx.db.shipDockingLink.by_ship_b.filter(shipId)) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      out.push(projectLink(row));
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Private consent-based docked boarding requests visible ONLY to the willing requester (outgoing)
 * and the actively docked target ship's owner (incoming) (#270). Never leaks private IDs to third
 * parties or inactive/undocked ships.
 */
export function ownDockedBoardingRequests(ctx: ReadContext) {
  if (!ctx.db.shipDockingBoardingRequest) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  const out = new Map<
    string,
    {
      id: string;
      linkId: string;
      sourceShipId: string;
      targetShipId: string;
      requesterCharacterId: string;
      requesterName: string;
      isIncoming: boolean;
      revision: bigint;
      expiresMicros: bigint;
    }
  >();
  let examined = 0;
  for (const row of ctx.db.shipDockingBoardingRequest.by_requester.filter(
    ctx.sender,
  )) {
    if (++examined > 64) break;
    if (row.requesterCharacterId !== actor.id) continue;
    if (!isBoardingRequestActive(ctx.db, row)) continue;
    if (isDead(ctx as unknown as Context, row.requesterCharacterId)) continue;
    out.set(row.id, {
      id: row.id,
      linkId: row.linkId,
      sourceShipId: row.sourceShipId,
      targetShipId: row.targetShipId,
      requesterCharacterId: row.requesterCharacterId,
      requesterName: row.requesterName,
      isIncoming: false,
      revision: row.revision,
      expiresMicros: row.expiresMicros,
    });
  }
  for (const row of ctx.db.shipDockingBoardingRequest.by_target_owner.filter(
    ctx.sender,
  )) {
    if (++examined > 128) break;
    if (out.has(row.id)) continue;
    if (!isBoardingRequestActive(ctx.db, row)) continue;
    if (isDead(ctx as unknown as Context, row.requesterCharacterId)) continue;
    out.set(row.id, {
      id: row.id,
      linkId: row.linkId,
      sourceShipId: row.sourceShipId,
      targetShipId: row.targetShipId,
      requesterCharacterId: row.requesterCharacterId,
      requesterName: row.requesterName,
      isIncoming: true,
      revision: row.revision,
      expiresMicros: row.expiresMicros,
    });
  }
  return [...out.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

/** Active `"docked"` links in the observer's admitted system within space discovery distance. */
export function visibleShipDockingLinks(ctx: ReadContext) {
  if (!ctx.db.shipDockingLink) return [];
  const origin = spaceObserver(ctx);
  if (!origin) return [];
  const { admitted } = origin;
  const out = [];
  for (const row of ctx.db.shipDockingLink.by_system.filter(
    admitted.systemId,
  )) {
    if (row.state !== "docked") continue;
    const center = origin.point;
    const motionA = shipMotionOf(ctx.db, row.shipAId);
    const motionB = shipMotionOf(ctx.db, row.shipBId);
    if (
      [motionA, motionB].some(
        (motion) =>
          motion &&
          withinSpaceDiscovery(center, motion) &&
          origin.seesShip(motion),
      )
    ) {
      out.push(projectLink(row));
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
