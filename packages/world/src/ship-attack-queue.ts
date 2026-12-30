/**
 * Server-authoritative onboard ship computer attack queue and gun assignment (#3182).
 *
 * Authority model:
 * - The onboard ship computer owns the ordered, deduplicated attack queue and assigns
 *   eligible computer-capable guns/mounts on each tick.
 * - Clients send target/action intent only (`enqueueShipAttackTargets`,
 *   `skipShipAttackTarget`, `clearShipAttackQueue`).
 * - Every queued contact is revalidated on enqueue and on every engagement tick for
 *   observer visibility, scanner sight, faction/hostility/protection rules, docking,
 *   transit, and wreck/destruction state.
 * - Every shot passes through `resolve()` in `ship-mount-activation.ts`, enforcing real
 *   arcs, traverse, line of fire, heat, cooldown, energy, ammo, and pilot authority.
 * - Charged hold-release weapons (railguns and lasers) and manual-only weapons remain
 *   strictly manual and are never auto-fired by the computer.
 */
import {
  Range,
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { isBackdrop } from "@sidereal/content/shared-system";
import type { PrefabMountArc } from "@sidereal/content/ship-prefab";
import {
  ATTACK_QUEUE_STEP_MICROS,
  MAX_ATTACK_QUEUE_TARGETS,
  appendAttackTargets,
  computerAttackWeaponEligibility,
  orderComputerAttackMounts,
  pruneAttackTargets,
  removeAttackTarget,
  skipCurrentAttackTarget,
} from "@sidereal/sim/attack-queue";
import { shipToWorld, type ShipPose } from "@sidereal/sim/eva";
import {
  mountDamageFactor,
  mountOrigin,
  mountTraceRange,
  scanBearing,
  traceMount as traceToScenery,
  turnMount,
  weaponCycle,
  type Contact,
  type MissileVariant,
} from "@sidereal/sim/ship-defense";
import { mountReceiptKey, mountSlotKey } from "@sidereal/sim/ship-mounts";
import { attackerState } from "@sidereal/sim/station-defence";
import { activeCharacterFor, activeCharacterListFor } from "./active-character";
import { overcharged } from "./ability-state";
import { fieldRocksForShot } from "./asteroid-fields";
import { isDead, isShipDestroyed } from "./combat-damage";
import { canConsumeConstructionPilot } from "./construction-pilot-authority";
import { shipsActivelyDocked } from "./eva-docking";
import { scannerDisposition, stationDisposition } from "./faction-relations";
import { consumeInputControl } from "./input-control";
import { isOwnStation } from "./own-station";
import { visibleBodyMotion, visibleShipMotion } from "./shared-world-views";
import { atShipConsole, mayAboard } from "./ship-crew-access";
import { shipPrefabBinding } from "./ship-logic";
import { isShipLost } from "./ship-lost";
import { loadRig, pilot, resolve } from "./ship-mount-activation";
import { prefabPowerReady } from "./ship-power";
import { isRunningDark, weaponsAreCold } from "./ship-running-dark";
import { devicesOf } from "./ship-running";
import { mountDisabled } from "./ship-shields";
import { keepLastShot, lastShotOf } from "./ship-strike";
import { isShipClamped } from "./station-berths";
import { isStationContact, stationContacts } from "./station-defence";
import { isShipLockedInTransit } from "./transit-gate";
import type world from "./index";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type QueueRow = NonNullable<
  ReturnType<Context["db"]["shipAttackQueue"]["shipId"]["find"]>
>;
type Rig = NonNullable<ReturnType<typeof loadRig>>;

const NEVER = 0xffffffffffffffffn;
const MAX_DUE = 24;
const STATION_PREFIX = "station:";

function consoleReady(ctx: Context, id: string, shipId: string) {
  const actor = ctx.db.character.id.find(id);
  return (
    !!actor?.connected &&
    actor.shipId === shipId &&
    atShipConsole(
      { db: ctx.db, sender: actor.owner },
      id,
      shipId,
      "guns",
      ctx.timestamp.microsSinceUnixEpoch,
    ) &&
    !isDead(ctx, id) &&
    prefabPowerReady(ctx, shipId) &&
    (ctx.sender.isEqual(ctx.databaseIdentity) ||
      (!!ctx.connectionId &&
        ctx.db.inputControl.characterId.find(id)?.connectionId ===
          ctx.connectionId.toHexString())) &&
    consumeInputControl(ctx, id)
  );
}

function stillAtGuns(ctx: Context, shipId: string, id: string) {
  const actor = ctx.db.character.id.find(id);
  if (!actor?.connected || actor.shipId !== shipId) return false;
  return ctx.db.station.shipId.find(shipId)?.occupantId === id
    ? mayAboard(
        { db: ctx.db, sender: actor.owner },
        id,
        shipId,
        "guns",
        ctx.timestamp.microsSinceUnixEpoch,
      ) && canConsumeConstructionPilot(ctx, id)
    : consoleReady(ctx, id, shipId);
}

function isMountSwitchedOff(
  db: Context["db"],
  shipId: string,
  mountId: string,
): boolean {
  if (!db.shipDeviceSwitch) return false;
  const targetObject = "mount:" + mountId;
  for (const device of devicesOf(db, shipId)) {
    if (device.id === targetObject || device.id.endsWith("|" + targetObject)) {
      if (db.shipDeviceSwitch.deviceId.find(device.id)?.enabled === false) {
        return true;
      }
    }
  }
  return (
    db.shipDeviceSwitch.deviceId.find(shipId + "|" + targetObject)?.enabled ===
      false ||
    db.shipDeviceSwitch.deviceId.find(targetObject)?.enabled === false
  );
}

function mountOnline(ctx: Context, rig: Rig, mountId: string) {
  return (
    rig.ready(mountId) &&
    !mountDisabled(ctx, rig.shipId, mountId) &&
    !isMountSwitchedOff(ctx.db, rig.shipId, mountId)
  );
}

function hasOnlineComputerCore(ctx: Context, rig: Rig) {
  return rig.doc.mounts.some(
    (m) =>
      rig.installed(m.id)?.kind === "computer-core" &&
      mountOnline(ctx, rig, m.id),
  );
}

function onlineSensors(ctx: Context, rig: Rig) {
  return rig.arcs.filter(
    (a) =>
      a.rangeM > 0 &&
      !!rig.installed(a.mount)?.sensor &&
      mountOnline(ctx, rig, a.mount),
  );
}

function contactsFor(ctx: Context, shipId: string, actorId: string) {
  const actor = ctx.db.character.id.find(actorId);
  if (!actor) return undefined;
  const observer = { db: ctx.db, sender: actor.owner };
  const ships = visibleShipMotion(observer);
  const source = ships.find((s) => s.shipId === shipId);
  if (!source) return undefined;
  const contacts: Contact[] = [];
  for (const s of ships) {
    if (s.shipId === shipId || s.systemId !== source.systemId) continue;
    const other = shipPrefabBinding(ctx.db, s.shipId);
    if (other) contacts.push({ ...s, hull: other.eva });
  }
  contacts.push(...stationContacts(ctx, source.systemId, actor.owner, source));
  const scenery = visibleBodyMotion(observer).flatMap((b) => {
    if (b.systemId !== source.systemId) return [];
    const body = ctx.db.systemBody.id.find(b.bodyId);
    return body && !isBackdrop(body.kind)
      ? [{ ...b, id: b.bodyId, radius: body.radius }]
      : [];
  });
  return { source, contacts, scenery };
}

type Field = NonNullable<ReturnType<typeof contactsFor>>;

function traceMount(
  ctx: Context,
  source: ShipPose & { systemId: string },
  doc: Rig["doc"],
  arc: PrefabMountArc,
  heading: number,
  field: Field,
  variant?: MissileVariant,
) {
  const [x, y] = shipToWorld(source, mountOrigin(doc, arc));
  const range = mountTraceRange(arc, variant);
  const angle = source.heading + heading;
  const rocks = fieldRocksForShot(
    ctx.db,
    source.systemId,
    { x, y },
    { x: x - Math.sin(angle) * range, y: y + Math.cos(angle) * range },
  );
  return traceToScenery(
    source,
    doc,
    arc,
    heading,
    field.contacts,
    rocks.length ? [...field.scenery, ...rocks] : field.scenery,
    variant,
  );
}

/**
 * Authoritatively validate whether `targetId` is genuinely visible, scanned, alive,
 * unprotected, and legally hostile/attackable for this actor and ship right now.
 * Returns `undefined` when eligible, or a concise refusal/prune reason otherwise.
 */
function targetInvalidReason(
  ctx: Context,
  shipId: string,
  actor: NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>,
  rig: Rig,
  field: Field,
  scanners: readonly PrefabMountArc[],
  targetId: string,
  now: bigint,
): string | undefined {
  if (!targetId || targetId === shipId) return "Invalid target";
  const contact = field.contacts.find((c) => c.shipId === targetId);
  if (!contact) return "Contact lost";
  if (
    !scanners.some(
      (s) => scanBearing(field.source, rig.doc, s, contact) !== undefined,
    )
  ) {
    return "Out of scanner sight";
  }

  if (isStationContact(targetId)) {
    const stationId = targetId.slice(STATION_PREFIX.length);
    const host = ctx.db.stationPlanHost?.stationId.find(stationId);
    if (!host || host.stage === "off") return "Contact lost";
    const disp = stationDisposition(
      { db: ctx.db, sender: actor.owner },
      actor.id,
      host.factionId,
    );
    const attacker = ctx.db.stationAttacker?.id.find(`${stationId}/${shipId}`);
    const stationHostile =
      disp.hostile ||
      disp.atWar ||
      (!!attacker && attackerState(attacker, now) === "hostile");
    if (!stationHostile) return "Protected station";
    return undefined;
  }

  if (isShipLockedInTransit(ctx.db, targetId)) return "Target in transit";
  if (shipsActivelyDocked(ctx.db, shipId, targetId)) return "Target docked";
  if (isShipClamped(ctx.db, targetId)) return "Protected berth";
  if (isShipLost(ctx, targetId) || isShipDestroyed(ctx, targetId)) {
    return "Target destroyed";
  }
  const targetShip = ctx.db.ship?.id.find(targetId);
  if (targetShip?.owner.isEqual(actor.owner)) return "Own vessel protected";

  const defense = ctx.db.shipDefense?.shipId.find(shipId);
  const attacked = defense?.attacker === targetId && defense.untilMicros > now;
  // Never disclose a running-dark contact's hidden faction unless it is actively attacking us.
  if (!attacked && isRunningDark(ctx.db, targetId)) {
    return "Unidentified contact";
  }

  if (isOwnStation(ctx.db, targetId)) {
    const attacker = ctx.db.stationAttacker?.id.find(`${targetId}/${shipId}`);
    const hostileStation =
      attacked || (!!attacker && attackerState(attacker, now) === "hostile");
    if (!hostileStation) return "Protected station";
    return undefined;
  }

  const disposition = scannerDisposition(
    { db: ctx.db, sender: actor.owner },
    actor.id,
    targetId,
    attacked,
  );
  if (!disposition.hostile && !disposition.atWar) {
    return "Protected contact";
  }
  return undefined;
}

function emptyRow(
  shipId: string,
  now: bigint,
  recentRequests: string[] = [],
  lastNote = "",
): QueueRow {
  return {
    shipId,
    activeTargetId: "",
    targetIds: [],
    assignedMounts: [],
    status: "Idle",
    lastNote,
    updatedMicros: now,
    pilotId: "",
    connection: "",
    headingsJson: "{}",
    dueMicros: NEVER,
    recentRequests,
  };
}

function saveQueue(ctx: Context, row: QueueRow) {
  const table = ctx.db.shipAttackQueue;
  if (table.shipId.find(row.shipId)) table.shipId.update(row);
  else table.insert(row);
}

function parseHeadings(json: string): Record<string, number> {
  try {
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function coolantRatio(db: ReadContext["db"], shipId: string) {
  const system = db.shipSystemsState?.shipId.find(shipId);
  return system && system.coolantDemandLps > 0
    ? system.coolantSupplyLps / system.coolantDemandLps
    : 1;
}

export function enqueueShipAttackTargets(
  ctx: Context,
  command: {
    shipId: string;
    operationId: string;
    targetIds: readonly string[];
  },
) {
  const { shipId, operationId } = command;
  const actor = pilot(ctx, shipId, "guns");
  const connection = ctx.connectionId?.toHexString();
  if (!connection) throw new SenderError("Pilot connection required");

  let request: string;
  try {
    request = mountReceiptKey(actor.id, operationId);
  } catch {
    throw new SenderError("Invalid operation ID");
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const prior = ctx.db.shipAttackQueue.shipId.find(shipId);
  if (prior?.recentRequests.includes(request)) return;
  const recentRequests = [...(prior?.recentRequests ?? []).slice(-15), request];

  if (
    ctx.db.shipTransit?.shipId.find(shipId)?.reason === "" ||
    ctx.db.input.characterId.find(actor.id)?.sprint
  ) {
    throw new SenderError("Leave cruise before targeting");
  }

  const rig = loadRig(ctx, shipId);
  if (!rig) throw new SenderError("Targeting computer offline");
  if (!hasOnlineComputerCore(ctx, rig)) {
    throw new SenderError("Targeting computer offline");
  }
  const scanners = onlineSensors(ctx, rig);
  if (!scanners.length) {
    throw new SenderError("Targeting computer needs a scanner with power");
  }

  const field = contactsFor(ctx, shipId, actor.id);
  if (!field) throw new SenderError("No contacts in sight");

  const incoming = command.targetIds.slice(0, MAX_ATTACK_QUEUE_TARGETS * 2);
  if (!incoming.length) {
    throw new SenderError("Select at least one hostile contact");
  }

  const validIncoming: string[] = [];
  let firstRefusal: string | undefined;
  let rejectedCount = 0;
  for (const raw of incoming) {
    const id = raw.trim();
    if (!id) continue;
    const reason = targetInvalidReason(
      ctx,
      shipId,
      actor,
      rig,
      field,
      scanners,
      id,
      now,
    );
    if (reason) {
      rejectedCount++;
      firstRefusal ??= reason;
    } else {
      validIncoming.push(id);
    }
  }

  if (!validIncoming.length) {
    throw new SenderError(firstRefusal ?? "No eligible hostile targets");
  }

  const existing =
    prior && prior.pilotId === actor.id && prior.connection === connection
      ? pruneAttackTargets(prior.targetIds, (id) =>
          targetInvalidReason(
            ctx,
            shipId,
            actor,
            rig,
            field,
            scanners,
            id,
            now,
          ),
        ).targets
      : [];

  const merged = appendAttackTargets(
    existing,
    validIncoming,
    MAX_ATTACK_QUEUE_TARGETS,
  );

  const noteParts: string[] = [];
  if (merged.added.length) {
    noteParts.push(
      merged.added.length === 1
        ? "Added 1 target"
        : `Added ${merged.added.length} targets`,
    );
  } else if (merged.duplicates > 0) {
    noteParts.push("Already queued");
  }
  if (rejectedCount > 0) {
    noteParts.push(`${rejectedCount} skipped`);
  }
  if (merged.truncated > 0) {
    noteParts.push(`Queue full (${MAX_ATTACK_QUEUE_TARGETS})`);
  }

  saveQueue(ctx, {
    shipId,
    activeTargetId: merged.targets[0] ?? "",
    targetIds: merged.targets,
    assignedMounts: prior?.assignedMounts ?? [],
    status: merged.targets.length ? "Tracking" : "Idle",
    lastNote: noteParts.join(" · "),
    updatedMicros: now,
    pilotId: actor.id,
    connection,
    headingsJson:
      prior && prior.pilotId === actor.id ? prior.headingsJson : "{}",
    dueMicros: merged.targets.length ? now : NEVER,
    recentRequests,
  });
}

export function skipShipAttackTarget(
  ctx: Context,
  command: { shipId: string; operationId: string },
) {
  const { shipId, operationId } = command;
  const actor = pilot(ctx, shipId, "guns");
  let request: string;
  try {
    request = mountReceiptKey(actor.id, operationId);
  } catch {
    throw new SenderError("Invalid operation ID");
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const prior = ctx.db.shipAttackQueue.shipId.find(shipId);
  if (!prior || prior.recentRequests.includes(request)) return;
  const recentRequests = [...prior.recentRequests.slice(-15), request];
  const { skipped, targets } = skipCurrentAttackTarget(prior.targetIds);
  if (!targets.length) {
    saveQueue(
      ctx,
      emptyRow(
        shipId,
        now,
        recentRequests,
        skipped ? "Skipped last target" : "",
      ),
    );
    return;
  }
  saveQueue(ctx, {
    ...prior,
    activeTargetId: targets[0]!,
    targetIds: targets,
    assignedMounts: [],
    status: "Tracking",
    lastNote: "Skipped target",
    updatedMicros: now,
    dueMicros: now,
    recentRequests,
  });
}

export function clearShipAttackQueue(
  ctx: Context,
  command: { shipId: string; operationId: string },
) {
  const { shipId, operationId } = command;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const prior = ctx.db.shipAttackQueue.shipId.find(shipId);
  // Allow the active queue owner to cancel even during a power dip; otherwise enforce full gun authority.
  const canDirectCancel =
    !!actor?.connected &&
    actor.shipId === shipId &&
    !!prior &&
    prior.pilotId === actor.id;
  const resolvedActor = canDirectCancel ? actor! : pilot(ctx, shipId, "guns");

  let request: string;
  try {
    request = mountReceiptKey(resolvedActor.id, operationId);
  } catch {
    throw new SenderError("Invalid operation ID");
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!prior || prior.recentRequests.includes(request)) return;
  const recentRequests = [...prior.recentRequests.slice(-15), request];
  saveQueue(ctx, emptyRow(shipId, now, recentRequests, "Queue cleared"));
}

function stepQueueRow(ctx: Context, row: QueueRow, now: bigint): QueueRow {
  const { db } = ctx;
  const { shipId, pilotId } = row;
  if (!row.targetIds.length || !pilotId) {
    return emptyRow(shipId, now, row.recentRequests);
  }

  const actor = db.character.id.find(pilotId);
  const seat = db.station.shipId.find(shipId);
  if (
    !actor?.connected ||
    actor.shipId !== shipId ||
    !seat?.operational ||
    db.inputControl.characterId.find(pilotId)?.connectionId !==
      row.connection ||
    isDead(ctx, pilotId) ||
    isShipLockedInTransit(db, shipId) ||
    isShipDestroyed(ctx, shipId) ||
    !stillAtGuns(ctx, shipId, pilotId)
  ) {
    return emptyRow(shipId, now, row.recentRequests, "Authority lost");
  }

  const input = db.input.characterId.find(pilotId);
  if (
    !input ||
    now - input.updatedMicros > 300_000n ||
    input.sprint ||
    db.shipTransit?.shipId.find(shipId)?.reason === ""
  ) {
    return {
      ...row,
      assignedMounts: [],
      status: "Standby",
      updatedMicros: now,
      dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
    };
  }

  if (isRunningDark(db, shipId) || weaponsAreCold(db, shipId, now)) {
    return {
      ...row,
      assignedMounts: [],
      status: "Weapons cold",
      updatedMicros: now,
      dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
    };
  }

  if (overcharged(db, shipId) === "locked") {
    return {
      ...row,
      assignedMounts: [],
      status: "Guns locked",
      updatedMicros: now,
      dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
    };
  }

  const rig = loadRig(ctx, shipId);
  if (!rig) {
    return {
      ...row,
      assignedMounts: [],
      status: "Power offline",
      updatedMicros: now,
      dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
    };
  }
  if (!hasOnlineComputerCore(ctx, rig)) {
    return {
      ...row,
      assignedMounts: [],
      status: "Computer offline",
      updatedMicros: now,
      dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
    };
  }
  const scanners = onlineSensors(ctx, rig);
  if (!scanners.length) {
    return {
      ...row,
      assignedMounts: [],
      status: "Scanners offline",
      updatedMicros: now,
      dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
    };
  }

  const field = contactsFor(ctx, shipId, pilotId);
  if (!field) {
    return emptyRow(shipId, now, row.recentRequests, "Contacts unavailable");
  }

  const pruned = pruneAttackTargets(row.targetIds, (id) =>
    targetInvalidReason(ctx, shipId, actor, rig, field, scanners, id, now),
  );
  let lastNote = pruned.removed.length
    ? pruned.removed[pruned.removed.length - 1]!.reason
    : row.lastNote;

  if (!pruned.targets.length) {
    return emptyRow(
      shipId,
      now,
      row.recentRequests,
      lastNote || "Targets cleared",
    );
  }

  const activeTargetId = pruned.targets[0]!;
  const contact = field.contacts.find((c) => c.shipId === activeTargetId)!;

  // Check if a live, ready server missile lock already exists for this exact active target.
  const lock = db.shipMissileLock?.shipId.find(shipId);
  const liveLockVariant: MissileVariant | undefined =
    lock &&
    lock.targetShipId === activeTargetId &&
    lock.pilotId === pilotId &&
    lock.connection === row.connection &&
    lock.ready &&
    now >= lock.readyMicros &&
    now < lock.expiresMicros &&
    (lock.variant === "seeker" || lock.variant === "breaker")
      ? lock.variant
      : undefined;

  const coolant = coolantRatio(db, shipId);
  let hasAnyComputerMount = false;
  let hasAnyWeaponMount = false;

  const bearingMounts: {
    arc: PrefabMountArc;
    mountId: string;
    bearing: number;
    dpsScore: number;
    turret: boolean;
    requiresLock: boolean;
    variant: MissileVariant;
  }[] = [];

  for (const arc of rig.arcs) {
    if (arc.category !== "weapon" || !(arc.rangeM > 0)) continue;
    const component = rig.installed(arc.mount);
    if (!component?.weapon) continue;
    hasAnyWeaponMount = true;

    const cycleRow = db.shipWeaponCycle.key.find(
      mountSlotKey(shipId, arc.mount),
    );
    const cycle = weaponCycle(
      component,
      cycleRow?.mode,
      cycleRow?.nextBarrel,
      coolant,
    );
    const eligibility = computerAttackWeaponEligibility(
      component,
      cycle.chargeMs,
    );
    if (!eligibility.eligible) continue;

    // Never interfere with a mount currently holding a manual charge.
    const railBank = db.shipRailCharge?.key.find(
      mountSlotKey(shipId, arc.mount),
    );
    if (railBank?.active) continue;

    if (!mountOnline(ctx, rig, arc.mount)) continue;

    if (eligibility.requiresLock) {
      if (!liveLockVariant) continue;
    }

    hasAnyComputerMount = true;
    const variant: MissileVariant = eligibility.requiresLock
      ? liveLockVariant!
      : "standard";
    const bearing = scanBearing(
      field.source,
      rig.doc,
      { ...arc, rangeM: mountTraceRange(arc, variant) },
      contact,
    );
    if (bearing === undefined) continue;

    const [mx, my] = shipToWorld(field.source, mountOrigin(rig.doc, arc));
    const distanceM = Math.hypot(contact.x - mx, contact.y - my);
    const dpsScore =
      (cycle.damagePerShot * mountDamageFactor(arc, distanceM, variant)) /
      Math.max(1, cycle.cooldownMs);

    bearingMounts.push({
      arc,
      mountId: arc.mount,
      bearing,
      dpsScore,
      turret: arc.kind === "turret",
      requiresLock: eligibility.requiresLock,
      variant,
    });
  }

  if (!hasAnyComputerMount) {
    return {
      ...row,
      activeTargetId,
      targetIds: pruned.targets,
      assignedMounts: [],
      status: hasAnyWeaponMount ? "Manual weapons only" : "No weapons online",
      lastNote,
      updatedMicros: now,
      dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
    };
  }

  if (!bearingMounts.length) {
    return {
      ...row,
      activeTargetId,
      targetIds: pruned.targets,
      assignedMounts: [],
      status: "Outside arc",
      lastNote,
      updatedMicros: now,
      dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
    };
  }

  const ordered = orderComputerAttackMounts(bearingMounts);
  const headings = parseHeadings(row.headingsJson);
  const dtSec = Math.max(0, Number(now - row.updatedMicros) / 1e6);
  const shot = { ...lastShotOf(db, shipId) };

  const assignedMounts: string[] = [];
  let fired = false;
  let cooling = false;
  let tracking = false;
  let blocked = false;
  let firstError: string | undefined;

  for (const candidate of ordered) {
    // If an earlier mount on this tick already defeated the target, stop firing immediately.
    if (
      !isStationContact(activeTargetId) &&
      (isShipLost(ctx, activeTargetId) || isShipDestroyed(ctx, activeTargetId))
    ) {
      break;
    }

    const { arc, mountId, bearing, requiresLock, variant } = candidate;
    if (arc.kind === "turret") {
      const prevTrace = db.shipMountTrace.key.find(
        mountSlotKey(shipId, mountId),
      );
      const prevHeading =
        headings[mountId] ?? prevTrace?.localHeading ?? arc.boresightRad;
      const nextHeading = turnMount(arc, prevHeading, bearing, dtSec);
      headings[mountId] = nextHeading;
      if (nextHeading !== bearing) {
        tracking = true;
        assignedMounts.push(mountId);
        continue;
      }
    }

    const trace = traceMount(
      ctx,
      field.source,
      rig.doc,
      arc,
      bearing,
      field,
      variant,
    );
    if (trace.ownHull || trace.hit?.shipId !== activeTargetId) {
      blocked = true;
      continue;
    }

    const error = resolve(
      ctx,
      rig,
      shot,
      arc,
      () => field,
      bearing,
      "",
      activeTargetId,
      variant,
      requiresLock ? "he" : undefined,
      undefined,
      pilotId,
    );

    if (!error) {
      fired = true;
      assignedMounts.push(mountId);
    } else if (error === "Mount cooling down") {
      cooling = true;
      assignedMounts.push(mountId);
    } else if (error === "Mount still traversing") {
      tracking = true;
      assignedMounts.push(mountId);
    } else if (error === "Blocked" || error === "Own hull in the way") {
      blocked = true;
    } else {
      firstError ??= error;
    }
  }

  if (fired) {
    keepLastShot(ctx, shipId, shot);
  }

  // Advance immediately if this tick destroyed/defeated the active ship target.
  let remainingTargets = pruned.targets;
  if (
    !isStationContact(activeTargetId) &&
    (isShipLost(ctx, activeTargetId) || isShipDestroyed(ctx, activeTargetId))
  ) {
    remainingTargets = removeAttackTarget(pruned.targets, activeTargetId);
    lastNote = "Target destroyed";
    if (!remainingTargets.length) {
      return emptyRow(shipId, now, row.recentRequests, lastNote);
    }
  }

  const nextActive = remainingTargets[0]!;
  const status =
    fired || cooling
      ? "Engaging"
      : tracking
        ? "Tracking"
        : blocked
          ? "Blocked"
          : (firstError ?? "Tracking");

  return {
    ...row,
    activeTargetId: nextActive,
    targetIds: remainingTargets,
    assignedMounts,
    status,
    lastNote,
    headingsJson: JSON.stringify(headings),
    updatedMicros: now,
    dueMicros: now + ATTACK_QUEUE_STEP_MICROS,
  };
}

/** 5 Hz bounded world-tick driver for ships with an active computer attack queue. */
export function stepShipAttackQueue(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const table = ctx.db.shipAttackQueue;
  const due: QueueRow[] = [];
  for (const row of table.by_due.filter(
    new Range(null, { tag: "included", value: now }),
  )) {
    due.push(row);
    if (due.length >= MAX_DUE) break;
  }
  for (const row of due) {
    const next = stepQueueRow(ctx, row, now);
    table.shipId.update(next);
  }
}

/** Private filtered view exposing a ship's attack queue only to its authorized helm/gun crew. */
export function ownShipAttackQueue(ctx: ReadContext) {
  const out: {
    shipId: string;
    activeTargetId: string;
    targetIds: string[];
    assignedMounts: string[];
    status: string;
    lastNote: string;
    updatedMicros: bigint;
  }[] = [];
  const seen = new Set<string>();
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender)) {
    if (!actor.connected || !actor.shipId || seen.has(actor.shipId)) continue;
    const atHelm =
      ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id;
    const atGuns = atShipConsole(ctx, actor.id, actor.shipId, "guns");
    if (!atHelm && !atGuns) continue;
    const row = ctx.db.shipAttackQueue.shipId.find(actor.shipId);
    if (!row) continue;
    if (!row.targetIds.length && row.status === "Idle" && !row.lastNote) {
      continue;
    }
    seen.add(actor.shipId);
    out.push({
      shipId: row.shipId,
      activeTargetId: row.activeTargetId,
      targetIds: [...row.targetIds],
      assignedMounts: [...row.assignedMounts],
      status: row.status,
      lastNote: row.lastNote,
      updatedMicros: row.updatedMicros,
    });
  }
  return out;
}
