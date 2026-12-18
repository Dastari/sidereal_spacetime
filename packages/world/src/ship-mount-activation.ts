import {
  Range,
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  prefabMountArcs,
  type PrefabMountArc,
} from "@sidereal/content/ship-prefab";
import {
  arcAllows,
  mountArc,
  mountTileAccepts,
} from "@sidereal/content/ship-mount-tiles";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import {
  mountReceiptKey,
  mountSlotKey,
  validateComponentForMountFrame,
} from "@sidereal/sim/ship-mounts";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import {
  canTraverseMount,
  mountTraceRange,
  traceMount,
  scanBearing,
  turnMount,
  impactedMount,
  type Contact,
} from "@sidereal/sim/ship-defense";
import type world from "./index";
import { damageComponent, isDead, isShipDestroyed } from "./combat-damage";
import {
  canConsumeConstructionPilot,
  canRecordConstructionPilot,
} from "./construction-pilot-authority";
import { visibleShipMotion, visibleBodyMotion } from "./shared-world-views";
import { currentShipPower } from "./ship-power";
import { shipSystemsAvailabilityOf } from "./ship-systems";
import { shipPrefabBinding } from "./ship-logic";
import { isShipLockedInTransit } from "./transit-gate";
import { shipsActivelyDocked } from "./eva-docking";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export const MOUNT_ACTIVATION_INTERVAL_MICROS = 400_000n;
const NEVER = 0xffffffffffffffffn;
const PERIOD = 200_000n;
const MAX_DUE = 24;
function readState(ctx: Context, shipId: string) {
  return (
    ctx.db.shipDefense.shipId.find(shipId) ?? {
      shipId,
      pilotId: "",
      connection: "",
      dueMicros: NEVER,
      attacker: "",
      untilMicros: 0n,
      updatedMicros: 0n,
      heading: 0,
      status: "Manual",
      lastDamage: 0,
      shotsLeft: -1,
    }
  );
}
type State = ReturnType<typeof readState>;
function save(ctx: Context, row: State) {
  const table = ctx.db.shipDefense;
  if (table.shipId.find(row.shipId)) table.shipId.update(row);
  else table.insert(row);
}
export function pilot(ctx: Context, shipId: string) {
  const actors = [...ctx.db.character.by_owner.filter(ctx.sender)];
  const actor = actors[0],
    seat = ctx.db.station.shipId.find(shipId);
  if (
    actors.length !== 1 ||
    !actor?.connected ||
    actor.shipId !== shipId ||
    !seat?.operational ||
    seat.occupantId !== actor.id ||
    ctx.db.evaBody.characterId.find(actor.id) ||
    ctx.db.stationVisitorAdmission.characterId.find(actor.id) ||
    !ctx.db.constructionFlightBinding.shipId.find(shipId) ||
    isShipLockedInTransit(ctx.db, shipId)
  )
    throw new SenderError("Active pilot required");
  if (!canRecordConstructionPilot(ctx, actor.id))
    throw new SenderError("Current pilot control required");
  return actor;
}

export function readShipArmament(ctx: Pick<ReadContext, "db">, shipId: string) {
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) return;
  const { doc, catalog } = binding;
  const definitions = shipComponentCatalogFor(catalog.revision);
  // One indexed read for the whole rig, including the magazine search.
  const slots = new Map(
    [...ctx.db.shipMountSlot.by_ship.filter(shipId)].map((s) => [s.mountId, s]),
  );
  const items = new Map(definitions.components.map((c) => [c.id, c]));
  const fittings = new Map(
    doc.mounts.map((m) => {
      const slot = slots.get(m.id);
      if (!slot) return [m.id, items.get(m.component)] as const;
      const fit =
        slot.socketedItemId &&
        validateComponentForMountFrame(
          slot.frameKind,
          slot.componentDefinitionId,
          definitions,
        );
      return [
        m.id,
        fit &&
        fit.ok &&
        fit.componentDefinitionId === slot.componentDefinitionId
          ? fit.component
          : undefined,
      ] as const;
    }),
  );
  const installed = (id: string) => fittings.get(id);
  // The tile supplies geometry. A replacement must fit that actual tile and
  // uses its own arc, slew rate and range, never the original weapon's.
  const arcs = prefabMountArcs(doc, catalog).map((arc) => {
    const slot = slots.get(arc.mount);
    if (!slot) return arc;
    const item = installed(arc.mount);
    const tile = doc.mountTiles?.find((t) => t.id === arc.tile);
    const spec = item && catalog.get(item.id);
    if (
      !item ||
      !tile ||
      !slot.frameKind.startsWith(`roof.${tile.kind}.`) ||
      !spec?.attach.includes("top") ||
      !mountTileAccepts(tile.kind, tile.size, arc.linked, item.sizeClass)
    )
      return { ...arc, rangeM: 0 };
    return {
      ...arc,
      ...mountArc(tile.kind, tile.size, tile.facing, spec),
      component: item.id,
      category: spec.category,
      rangeM: spec.rangeM ?? 0,
    };
  });
  return { shipId, doc, definitions, arcs, installed };
}

export function loadRig(ctx: Context, shipId: string) {
  const binding = readShipArmament(ctx, shipId);
  const power = currentShipPower(ctx, shipId);
  const availability = shipSystemsAvailabilityOf(ctx, shipId, "combat");
  if (!binding || !power?.corePowered || !availability) return;
  const supply = JSON.parse(power.supplyJson);
  function ready(id: string) {
    const key = "mount:" + id,
      a = availability![key];
    return supply[key] >= 1 && a?.power >= 1 && a.performance > 0 && a.fuel > 0;
  }
  return { ...binding, ready };
}
type Rig = NonNullable<ReturnType<typeof loadRig>>;
// Persist spent mass by magazine socket, shared by linked mounts. Toggling
// automation, changing seats and reconnecting cannot refill a magazine.
function reserve(ctx: Context, rig: Rig, id: string) {
  const weapon = rig.installed(id)?.weapon;
  if (!weapon) return;
  const ammo = rig.definitions.ammoTypes.find((a) => a.id === weapon.ammoType);
  // A missile-class salvo cannot use the energy-weapon path or a gun feed.
  if (
    weapon.class === "missile" &&
    ammo?.ammoClass !== "missile" &&
    ammo?.ammoClass !== "torpedo"
  )
    return;
  if (!weapon.ammoType) return { shotsLeft: -1, commit: () => {} };
  if (!ammo) return;
  const grams = BigInt(
    Math.ceil(1000 * ammo.massKgPerRound * weapon.roundsPerShot),
  );
  if (grams <= 0n) return;
  for (const m of rig.doc.mounts) {
    const mag = rig.installed(m.id)?.magazine;
    if (
      mag?.ammoClass !== ammo.ammoClass ||
      !mag.ammoTypes.includes(ammo.id) ||
      !rig.ready(m.id)
    )
      continue;
    const key = mountSlotKey(rig.shipId, m.id);
    // An operator grant attaches to this pilot and hull only. A test shot
    // still needs a working compatible magazine, and never resets spent mass.
    const test = ctx.db.shipAmmoTest.shipId.find(rig.shipId);
    if (
      test?.enabled &&
      test.characterId === ctx.db.station.shipId.find(rig.shipId)?.occupantId &&
      grams <= BigInt(Math.floor(1000 * mag.capacityKg))
    )
      return { shotsLeft: -1, commit: () => {} };
    const prev = ctx.db.shipReserve.key.find(key);
    const spentGrams = (prev?.spentGrams ?? 0n) + grams;
    const available = BigInt(Math.floor(1000 * mag.capacityKg)) - spentGrams;
    if (available < 0n) continue;
    return {
      shotsLeft: Number(available / grams),
      commit() {
        const next = { key, spentGrams };
        if (prev) ctx.db.shipReserve.key.update(next);
        else ctx.db.shipReserve.insert(next);
        const ledger = ctx.db.shipAmmoSpent;
        const typeKey = JSON.stringify([key, ammo.id]);
        const spent = ledger.key.find(typeKey);
        if (spent) ledger.key.update({ ...spent, grams: spent.grams + grams });
        else
          ledger.insert({ key: typeKey, slot: key, ammoType: ammo.id, grams });
      },
    };
  }
}
function contactsFor(ctx: Context, rig: Rig, actorId: string) {
  const actor = ctx.db.character.id.find(actorId);
  if (!actor) return;
  const observer = { db: ctx.db, sender: actor.owner };
  const ships = visibleShipMotion(observer);
  const source = ships.find((s) => s.shipId === rig.shipId);
  if (!source) return;
  const contacts: Contact[] = [];
  for (const s of ships) {
    if (s.shipId === rig.shipId || s.systemId !== source.systemId) continue;
    const other = shipPrefabBinding(ctx.db, s.shipId);
    if (other) contacts.push({ ...s, hull: other.eva });
  }
  const scenery = visibleBodyMotion(observer).flatMap((b) => {
    if (b.systemId !== source.systemId) return [];
    const body = ctx.db.systemBody.id.find(b.bodyId);
    return body ? [{ ...b, id: b.bodyId, radius: body.radius }] : [];
  });
  return { source, contacts, scenery };
}
type Field = ReturnType<typeof contactsFor>;

function resolve(
  ctx: Context,
  rig: Rig,
  state: State,
  arc: PrefabMountArc,
  getField: () => Field,
  heading: number,
  request: string,
  target?: string,
) {
  const { shipId } = rig,
    mountId = arc.mount;
  const weapon = rig.installed(mountId)?.weapon;
  if (!weapon || arc.category !== "weapon" || !(arc.rangeM > 0))
    return "Incompatible mount";
  if (!Number.isFinite(heading) || !arcAllows(arc, heading))
    return "Outside firing arc";
  if (!rig.ready(mountId)) return "Mount unavailable";
  const key = mountSlotKey(shipId, mountId);
  const events = ctx.db.shipMountActivation;
  const prior = events.key.find(key);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const interval = BigInt(
    Math.ceil(60000000 / Math.max(1, weapon.shotsPerMinute)),
  );
  if (
    prior &&
    (now - prior.activatedMicros < MOUNT_ACTIVATION_INTERVAL_MICROS ||
      now - prior.activatedMicros < interval)
  )
    return "Mount cooling down";
  const previous = ctx.db.shipMountTrace.key.find(key);
  if (
    previous &&
    !canTraverseMount(
      arc,
      previous.localHeading,
      heading,
      Number(now - previous.activatedMicros) / 1e6,
    )
  )
    return "Mount still traversing";
  const ammo = reserve(ctx, rig, mountId);
  if (!ammo) return "Magazine unavailable";
  const field = getField();
  const trace = field
    ? traceMount(
        field.source,
        rig.doc,
        arc,
        heading,
        field.contacts,
        field.scenery,
      )
    : undefined;
  const hit = trace?.hit;
  if (target && hit?.shipId !== target) return "Blocked";
  const sequence = (prior?.sequence ?? 0n) + 1n;
  let damage = 0;
  if (hit) {
    const other = shipPrefabBinding(ctx.db, hit.shipId);
    if (
      !other ||
      shipsActivelyDocked(ctx.db, shipId, hit.shipId) ||
      isShipLockedInTransit(ctx.db, hit.shipId)
    )
      return "Blocked";
    const destroyed = new Set(
      [...ctx.db.shipComponentDamage.by_ship.filter(hit.shipId)]
        .filter((d) => d.hp <= 0)
        .map((d) => d.objectId),
    );
    const objectId = impactedMount(
      other.doc,
      prefabShipObjects(other.doc, other.catalog),
      hit.local,
      destroyed,
    );
    if (!objectId || isShipDestroyed(ctx, hit.shipId))
      return "Disabled contact";
    damage = damageComponent(
      ctx,
      hit.shipId,
      objectId,
      weapon.damagePerShot * weapon.projectilesPerShot,
      false,
      { causationId: "helm:" + key + ":" + sequence },
    ).damage;
    if (damage > 0) {
      const victim = readState(ctx, hit.shipId);
      victim.attacker = shipId;
      victim.untilMicros = now + 30000000n;
      save(ctx, victim);
    }
  }
  ammo.commit();
  state.shotsLeft = ammo.shotsLeft;
  state.lastDamage = Math.round(damage);
  const event = { key, shipId, mountId, sequence, activatedMicros: now };
  const row = {
    ...event,
    recentRequests: request
      ? [...(prior?.recentRequests ?? []).slice(-15), request]
      : (prior?.recentRequests ?? []),
  };
  if (prior) events.key.update(row);
  else events.insert(row);
  const visible = {
    ...event,
    localHeading: heading,
    distanceM: trace?.distanceM ?? mountTraceRange(arc),
    hit: !!hit || !!trace?.blocked,
  };
  const traces = ctx.db.shipMountTrace;
  if (previous) traces.key.update(visible);
  else traces.insert(visible);
}
type MountCommand = { shipId: string; mountId: string; operationId: string };

export function activateShipMount(ctx: Context, command: MountCommand) {
  manualFire(ctx, command);
}

export function fireShipMountAt(
  ctx: Context,
  command: MountCommand & { localHeading: number },
) {
  if (!Number.isFinite(command.localHeading))
    throw new SenderError("Invalid local heading");
  manualFire(
    ctx,
    command,
    Math.atan2(Math.sin(command.localHeading), Math.cos(command.localHeading)),
  );
}

function manualFire(
  ctx: Context,
  { shipId, mountId, operationId }: MountCommand,
  localHeading?: number,
) {
  const actor = pilot(ctx, shipId);
  let key: string, request: string;
  try {
    key = mountSlotKey(shipId, mountId);
    request = mountReceiptKey(actor.id, operationId);
  } catch {
    throw new SenderError("Invalid mount or operation ID");
  }
  if (
    ctx.db.shipMountActivation.key.find(key)?.recentRequests.includes(request)
  )
    return;
  if (ctx.db.input.characterId.find(actor.id)?.sprint)
    throw new SenderError("Leave cruise before firing");
  const rig = loadRig(ctx, shipId);
  if (!rig) throw new SenderError("Mount unavailable");
  const arc = rig.arcs.find((a) => a.mount === mountId);
  if (!arc) throw new SenderError("Unknown roof mount");
  const state = readState(ctx, shipId);
  const heading =
    localHeading ??
    (state.pilotId && turret(rig)?.mount === mountId
      ? state.heading
      : arc.boresightRad);
  const error = resolve(
    ctx,
    rig,
    state,
    arc,
    () => contactsFor(ctx, rig, actor.id),
    heading,
    request,
  );
  if (error) throw new SenderError(error);
  if (localHeading !== undefined) disarm(state);
  save(ctx, state);
}

function disarm(state: State) {
  state.pilotId = "";
  state.connection = "";
  state.dueMicros = NEVER;
  state.status = "Manual";
  state.heading = 0;
}
export function setShipDefense(
  ctx: Context,
  { shipId, enabled }: { shipId: string; enabled: boolean },
) {
  const actor = pilot(ctx, shipId);
  const state = readState(ctx, shipId);
  if (enabled) {
    const rig = loadRig(ctx, shipId);
    const mount = rig && turret(rig);
    if (!rig || !mount || !ctx.connectionId)
      throw new SenderError("Powered turret required");
    if (!sensors(rig).length) throw new SenderError("Powered scanner required");
    if (!reserve(ctx, rig, mount.mount))
      throw new SenderError("Magazine unavailable");
    if (
      state.pilotId === actor.id &&
      state.connection === ctx.connectionId.toHexString()
    )
      return;
    state.pilotId = actor.id;
    state.connection = ctx.connectionId.toHexString();
    const previous = ctx.db.shipMountTrace.key.find(
      mountSlotKey(shipId, mount.mount),
    );
    state.heading =
      previous && arcAllows(mount, previous.localHeading)
        ? previous.localHeading
        : mount.boresightRad;
    state.updatedMicros = state.dueMicros = ctx.timestamp.microsSinceUnixEpoch;
    state.status = "Scanning";
  } else disarm(state);
  save(ctx, state);
}
function turret(rig: Rig) {
  return rig.arcs.find(
    (a) =>
      a.kind === "turret" &&
      a.rangeM > 0 &&
      rig.installed(a.mount)?.weapon &&
      rig.ready(a.mount),
  );
}
function sensors(rig: Rig) {
  return rig.arcs.filter(
    (a) => a.rangeM > 0 && rig.installed(a.mount)?.sensor && rig.ready(a.mount),
  );
}
function track(ctx: Context, state: State, now: bigint) {
  const { db } = ctx,
    { pilotId, shipId } = state;
  const actor = db.character.id.find(pilotId);
  if (
    !actor?.connected ||
    actor.shipId !== shipId ||
    db.station.shipId.find(shipId)?.occupantId !== pilotId ||
    db.inputControl.characterId.find(pilotId)?.connectionId !==
      state.connection ||
    isDead(ctx, pilotId) ||
    isShipLockedInTransit(db, shipId) ||
    !canConsumeConstructionPilot(ctx, pilotId)
  ) {
    disarm(state);
    return "Manual";
  }
  const input = db.input.characterId.find(pilotId);
  if (!input || now - input.updatedMicros > 300000n || input.sprint)
    return "Standby";
  const rig = loadRig(ctx, shipId);
  if (!rig) return "Power offline";
  const arc = turret(rig),
    scan = sensors(rig);
  if (!arc || !scan.length) return "Systems offline";
  if (!state.attacker || now >= state.untilMicros) return "Scanning";
  const field = contactsFor(ctx, rig, pilotId);
  const contact = field?.contacts.find((c) => c.shipId === state.attacker);
  if (
    !field ||
    !contact ||
    shipsActivelyDocked(db, shipId, state.attacker) ||
    !scan.some(
      (s) => scanBearing(field.source, rig.doc, s, contact) !== undefined,
    )
  )
    return "Scanning";
  const bearing = scanBearing(field.source, rig.doc, arc, contact);
  if (bearing === undefined) return "Outside arc";
  state.heading = turnMount(
    arc,
    state.heading,
    bearing,
    Number(now - state.updatedMicros) / 1e6,
  );
  if (state.heading !== bearing) return "Tracking";
  const result = resolve(
    ctx,
    rig,
    state,
    arc,
    () => field,
    bearing,
    "",
    contact.shipId,
  );
  return result === "Mount cooling down"
    ? "Tracking"
    : (result ?? "Returning fire");
}
// One indexed queue for opted-in helms. An idle fleet does no contact work.
export function stepShipDefense(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const due: State[] = [];
  for (const row of ctx.db.shipDefense.by_due.filter(
    new Range(null, { tag: "included", value: now }),
  )) {
    due.push(row);
    if (due.length >= MAX_DUE) break;
  }
  for (const row of due) {
    const state = readState(ctx, row.shipId);
    state.dueMicros = now + PERIOD;
    state.status = track(ctx, state, now);
    state.updatedMicros = now;
    save(ctx, state);
  }
}
export function ownShipDefense(ctx: ReadContext) {
  const out = [];
  for (const actor of ctx.db.character.by_owner.filter(ctx.sender)) {
    if (
      !actor.connected ||
      ctx.db.station.shipId.find(actor.shipId)?.occupantId !== actor.id
    )
      continue;
    const row = ctx.db.shipDefense.shipId.find(actor.shipId);
    if (row)
      out.push({
        shipId: actor.shipId,
        enabled: row.pilotId === actor.id,
        status: row.status,
        lastDamage: row.lastDamage,
        shotsLeft: row.shotsLeft,
      });
  }
  return out;
}
function visibleIds(ctx: ReadContext) {
  const ids = new Set(visibleShipMotion(ctx).map((m) => m.shipId));
  for (const actor of ctx.db.character.by_owner.filter(ctx.sender))
    if (
      actor.connected &&
      ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id
    )
      ids.add(actor.shipId);
  return [...ids];
}
export function visibleShipMountActivations(ctx: ReadContext) {
  return visibleIds(ctx).flatMap((id) =>
    [...ctx.db.shipMountActivation.by_ship.filter(id)].map(
      ({ key, shipId, mountId, sequence, activatedMicros }) => ({
        key,
        shipId,
        mountId,
        sequence,
        activatedMicros,
      }),
    ),
  );
}
export function visibleShipMountTraces(ctx: ReadContext) {
  return visibleIds(ctx).flatMap((id) => [
    ...ctx.db.shipMountTrace.by_ship.filter(id),
  ]);
}
