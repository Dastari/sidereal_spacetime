/**
 * Ship logic authority (wiki `Systems/Ship Logic`): device state, presses, timers and the facts
 * the rules need (who stands in a doorway). The rules themselves are pure
 * (`packages/sim/src/ship-logic.ts`); the wiring comes from the ship's embedded prefab document.
 *
 * - `press_ship_button`: proximity E on a wall button. Aboard: the actor stands on the deck in reach
 *   of an interior panel. Outside: the actor's EVA body is in the ship's frame in reach of an
 *   exterior panel AND passes `evaEntryAllowed` (the same single gate that admits entry).
 * - Timers fire in the world tick (`stepShipLogic`, bounded per tick).
 * - Door states feed walking collision (a closed interior door is a wall), EVA doorways (an open
 *   exterior door is the only lane through the hull) and the renderer's door leaves.
 * Every consumption rechecks the actor (connected, authenticated, alive, in reach, access).
 */
import { loadInDoorway } from "./salvage-doorway";
import { questDeed } from "./rules/quests";
import { propertyAllows, lockKey } from "./station-lock-rights";
import { SenderError, t } from "spacetimedb/server";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import {
  sharedShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  LOGIC_BUDGET,
  evaluateLogic,
  initialLogicStates,
  logicTimerOf,
  readLogicState,
  type LogicDeviceState,
  type LogicEvent,
} from "@sidereal/sim/ship-logic";
import {
  LOGIC_PANEL_REACH_M,
  inChamber,
  inDoorway,
  reachablePanel,
  shipLogicModel,
  type ShipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import { prefabEvaModel, type EvaShipModel } from "@sidereal/sim/eva";
import { airlockFieldPowered, trackOpenHatch } from "./airlock-field";
import { isDead } from "./combat-damage";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { acceptedStationVisitorAccess } from "./construction-passenger-views";
import {
  isRoomNameVisible,
  resolveInteriorVisibility,
} from "./interior-visibility";
import { reachNow } from "./seat-reach";
import { hatchShipIds } from "./shared-world-views";
import { floatOutOfDoor, isAway, stepOutOfDoor } from "./clear-doorway";
import { stationWalkerInDoor } from "./station-berths";
import { clearBerthWay } from "./station-docking";
import { GATE_HOLD_TEXT, isShipLockedInTransit } from "./gate-hold";
import { shipMotionOf } from "./ship-motion";
import { wakeShipAir } from "./ship-rest";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type ReadDb = ReadContext["db"];

export interface ShipPrefabBinding {
  shipId: string;
  revision: bigint;
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
  logic: ShipLogicModel | null;
  eva: EvaShipModel;
  initialStates?: ReadonlyMap<string, LogicDeviceState>;
  exteriorDeviceIds?: ReadonlySet<string>;
  panelsByDeviceId?: ReadonlyMap<string, ShipLogicModel["panels"][number]>;
  doorsByDeviceId?: ReadonlyMap<string, ShipLogicModel["doors"][number]>;
  doorsByDoorId?: ReadonlyMap<string, ShipLogicModel["doors"][number]>;
  chambersByControllerId?: ReadonlyMap<
    string,
    ShipLogicModel["chambers"][number]
  >;
}

const bindings = new Map<string, ShipPrefabBinding | null>();
/** For a transaction that built a ship and then failed: the next one builds the same revision anew. */
export const forgetShipPrefabs = () => bindings.clear();
/** Parsed prefab binding for an already-loaded construction instance (cached per revision), or null. */
export function shipPrefabBindingOfInstance(
  instance:
    { id: string; revision: bigint; documentJson: string } | null | undefined,
): ShipPrefabBinding | null {
  if (!instance) return null;
  const key = instance.id + ":" + instance.revision;
  if (bindings.has(key)) return bindings.get(key)!;
  if (bindings.size >= 512) bindings.clear();
  let binding: ShipPrefabBinding | null = null;
  try {
    const raw = (
      JSON.parse(instance.documentJson) as {
        prefab?: {
          document?: unknown;
          catalog?: unknown;
          identities?: Record<string, string>;
        };
      }
    ).prefab;
    if (raw && typeof raw === "object" && typeof raw.catalog === "string") {
      const doc = sharedShipPrefab(raw.document, raw.catalog);
      const catalog = prefabComponentCatalogFor(raw.catalog);
      // Spawn remaps walking openings to instance UUIDs but leaves the logic
      // graph and device ids in prefab space. Resolve the join once per revision
      // without mutating the cached source model or changing stored state keys.
      const model = shipLogicModel(doc, catalog);
      const ids = raw.identities;
      const logic =
        model && ids
          ? {
              ...model,
              doors: model.doors.map((door) =>
                door.openingId
                  ? {
                      ...door,
                      openingId: ids[door.openingId] ?? door.openingId,
                    }
                  : door,
              ),
            }
          : model;
      binding = {
        shipId: instance.id,
        revision: instance.revision,
        doc,
        catalog,
        logic,
        eva: prefabEvaModel(doc, catalog),
        ...(logic
          ? {
              initialStates: initialLogicStates(logic.graph),
              exteriorDeviceIds: new Set([
                ...logic.panels
                  .filter((p) => p.side === "exterior")
                  .map((p) => p.deviceId),
                ...logic.doors.filter((d) => d.exterior).map((d) => d.deviceId),
              ]),
              panelsByDeviceId: new Map(
                logic.panels.map((p) => [p.deviceId, p]),
              ),
              doorsByDeviceId: new Map(logic.doors.map((d) => [d.deviceId, d])),
              doorsByDoorId: new Map(logic.doors.map((d) => [d.doorId, d])),
              chambersByControllerId: new Map(
                logic.chambers.map((c) => [c.controllerId, c]),
              ),
            }
          : {}),
      };
    }
  } catch {
    binding = null;
  }
  bindings.set(key, binding);
  return binding;
}
/** Parsed prefab binding of a construction instance (cached per instance revision), or null.
 *
 * The row of the instance holds the whole ship document, some 30 KB to decode. The short row of an
 * active flight binding names the revision too, and `refitInstance` ends the binding before it could
 * name an old one, so a revision that was parsed before is found without the document (#616). */
export function shipPrefabBinding(
  db: {
    constructionFlightBinding?: {
      shipId: {
        find(
          id: string,
        ): { instanceRevision: bigint; lifecycle: string } | null | undefined;
      };
    };
    constructionInstance: {
      id: {
        find(
          id: string,
        ):
          | { id: string; revision: bigint; documentJson: string }
          | null
          | undefined;
      };
    };
  },
  shipId: string,
): ShipPrefabBinding | null {
  const flight = db.constructionFlightBinding?.shipId.find(shipId),
    known =
      flight?.lifecycle === "active" &&
      bindings.get(shipId + ":" + flight.instanceRevision);
  return (
    known ||
    shipPrefabBindingOfInstance(db.constructionInstance.id.find(shipId))
  );
}

const stateKey = (shipId: string, deviceId: string) => `${shipId}/${deviceId}`;

/** Current state of a device: its stored row for this instance revision, else the initial state. */
export function logicDeviceState(
  db: Pick<ReadDb, "shipLogicState">,
  binding: ShipPrefabBinding,
  deviceId: string,
): LogicDeviceState | undefined {
  const node = binding.logic?.graph.devices.get(deviceId);
  if (!binding.logic || !node) return;
  const row = db.shipLogicState.key.find(stateKey(binding.shipId, deviceId));
  const stored =
    row && row.instanceRevision === binding.revision
      ? readLogicState(node.kind, row.stateJson)
      : undefined;
  return (
    stored ??
    (binding.initialStates ?? initialLogicStates(binding.logic.graph)).get(
      deviceId,
    )
  );
}

/** Whether the door `doorId` of the ship is open (logic-actuated doors only; others: undefined). */
export function logicDoorOpen(
  db: Pick<ReadDb, "shipLogicState">,
  binding: ShipPrefabBinding,
  doorId: string,
): boolean | undefined {
  const door =
    binding.doorsByDoorId?.get(doorId) ??
    binding.logic?.doors.find((d) => d.doorId === doorId);
  if (!door) return;
  const s = logicDeviceState(db, binding, door.deviceId);
  return s?.kind === "door" ? s.open : undefined;
}

export function logicChangedAt(
  db: Pick<ReadDb, "shipLogicState">,
  binding: ShipPrefabBinding,
  deviceId: string,
) {
  const row = db.shipLogicState.key.find(stateKey(binding.shipId, deviceId));
  return row?.instanceRevision === binding.revision ? row.updatedMicros : 0n;
}

/** Start of the current opening stroke, or zero for a door open from spawn. */
export function logicDoorOpenSince(
  db: Pick<ReadDb, "shipLogicState">,
  binding: ShipPrefabBinding,
  doorId: string,
) {
  const door =
    binding.doorsByDoorId?.get(doorId) ??
    binding.logic?.doors.find((d) => d.doorId === doorId);
  if (!door || !logicDoorOpen(db, binding, doorId)) return;
  return logicChangedAt(db, binding, door.deviceId);
}

/** Ids of the ship's exterior doors that are open now. */
export function openExteriorDoors(
  db: Pick<ReadDb, "shipLogicState">,
  binding: ShipPrefabBinding,
): Set<string> {
  const open = new Set<string>();
  for (const d of binding.logic?.doors ?? [])
    if (d.exterior && logicDoorOpen(db, binding, d.doorId)) open.add(d.doorId);
  return open;
}

/**
 * Walking-layout opening states of the ship's logic doors (interior doors only): a closed door is a
 * wall for walking, spawn and reach. Only openings present in `known` are reported.
 */
export function logicOpeningStates(
  db: Pick<ReadDb, "shipLogicState" | "constructionInstance">,
  shipId: string,
  known: ReadonlySet<string>,
): { openingId: string; passable: boolean }[] {
  const binding = shipPrefabBinding(db, shipId);
  const out: { openingId: string; passable: boolean }[] = [];
  for (const d of binding?.logic?.doors ?? [])
    if (d.openingId && known.has(d.openingId))
      out.push({
        openingId: d.openingId,
        passable: !!logicDoorOpen(db, binding!, d.doorId),
      });
  return out;
}

/** Bodies in the doorway of a door device: crew on the deck and spacewalkers in the ship's frame. Asked
 * when the door shuts: who is dead or has left the game steps out of it first (#2489). */
function doorObstructed(
  ctx: Context,
  binding: ShipPrefabBinding,
  deviceId: string,
): boolean {
  const { db } = ctx;
  const door = binding.logic?.doors.find((d) => d.deviceId === deviceId);
  if (!door) return false;
  if (loadInDoorway(ctx, binding, door)) return true;
  // Crowd size is not an obstruction. Inspect the complete indexed membership;
  // stop only when a body actually occupies this doorway.
  const aboard: string[] = [],
    outside: string[] = [];
  for (const l of db.constructionLocation.by_instance.filter(binding.shipId)) {
    const c = db.character.id.find(l.characterId);
    if (
      c &&
      c.shipId === binding.shipId &&
      inDoorway(door, [c.localX, c.localY])
    ) {
      if (!isAway(ctx, c)) return true;
      aboard.push(c.id);
    }
  }
  for (const b of db.evaBody.by_anchor.filter(binding.shipId)) {
    if (b.phase === "local" && inDoorway(door, [b.localX, b.localY])) {
      const c = db.character.id.find(b.characterId);
      if (!c || !isAway(ctx, c)) return true;
      outside.push(c.id);
    }
  }
  const entry = binding.eva.entries.find(({ id }) => id === door.doorId);
  if (
    entry &&
    stationWalkerInDoor(ctx, binding.shipId, entry) &&
    (!clearBerthWay(ctx, binding) ||
      stationWalkerInDoor(ctx, binding.shipId, entry))
  )
    return true;
  // Everybody is asked, also after one who found no room.
  return [
    ...aboard.map((id) => stepOutOfDoor(ctx, binding, door, id)),
    ...outside.map((id) => floatOutOfDoor(ctx, binding, door, id)),
  ].includes(false);
}

function writeStates(
  ctx: Context,
  binding: ShipPrefabBinding,
  states: Map<string, LogicDeviceState>,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const [deviceId, state] of [...states].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const key = stateKey(binding.shipId, deviceId);
    const json = JSON.stringify(state);
    if (json.length > LOGIC_BUDGET.stateBytes)
      throw new Error(`Logic state of ${deviceId} exceeds its budget`);
    const row = {
      key,
      shipId: binding.shipId,
      deviceId,
      kind: state.kind,
      instanceRevision: binding.revision,
      stateJson: json,
      updatedMicros: now,
    };
    const existing = ctx.db.shipLogicState.key.find(key);
    if (existing) {
      if (
        existing.stateJson !== json ||
        existing.instanceRevision !== binding.revision
      ) {
        ctx.db.shipLogicState.key.update(row);
        wakeShipAir(ctx.db, binding.shipId);
      }
    } else {
      ctx.db.shipLogicState.insert(row);
      wakeShipAir(ctx.db, binding.shipId);
    }
    if (state.kind === "door" && state.open)
      trackOpenHatch(ctx, binding, deviceId);
    const due = logicTimerOf(state);
    const timer = ctx.db.shipLogicTimer.key.find(key);
    if (!due) {
      if (timer) ctx.db.shipLogicTimer.key.delete(key);
      continue;
    }
    const next = {
      key,
      shipId: binding.shipId,
      deviceId,
      instanceRevision: binding.revision,
      dueMicros: BigInt(due),
    };
    if (!timer) ctx.db.shipLogicTimer.insert(next);
    else if (
      timer.dueMicros !== next.dueMicros ||
      timer.instanceRevision !== binding.revision
    )
      ctx.db.shipLogicTimer.key.update(next);
  }
}

/** Evaluate one event on a ship's logic and persist the result. Returns the evaluation. */
export function fireShipLogic(ctx: Context, shipId: string, event: LogicEvent) {
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding?.logic) return;
  const result = evaluateLogic(
    binding.logic.graph,
    (id) => logicDeviceState(ctx.db, binding, id)!,
    event,
    {
      now: Number(ctx.timestamp.microsSinceUnixEpoch),
      obstructed: (id) => doorObstructed(ctx, binding, id),
    },
  );
  writeStates(ctx, binding, result.states);
  return { applied: true, evaluation: result } as const;
}

/** A signal from outside the ship's own wiring: a station works the airlock at its collar. */
export const signalShipLogic = (
  ctx: Context,
  shipId: string,
  device: string,
  port: string,
  value?: string,
) => fireShipLogic(ctx, shipId, { kind: "signal", device, port, value });

/** Work the ship's door at the collar. True once it stands as asked. */
export function commandDoor(
  ctx: Context,
  binding: ShipPrefabBinding,
  entryId: string,
  command: "open" | "close",
): boolean {
  const { logic, shipId } = binding;
  const door = logic?.doors.find(({ doorId }) => doorId === entryId);
  if (!logic || !door) return true;
  const isOpen = () => !!logicDoorOpen(ctx.db, binding, entryId);
  if (isOpen() === (command === "open")) return true;
  if (command === "open") {
    // An airlock that is out of air fills first; its inner door opens by itself.
    const entry = binding.eva.entries.find(({ id }) => id === entryId);
    for (const chamber of logic.chambers) {
      if (chamber.room !== entry?.room) continue;
      const lock = logicDeviceState(ctx.db, binding, chamber.controllerId);
      if (lock?.kind !== "airlock-controller" || lock.phase === "pressurised")
        continue;
      if (lock.phase === "vacuum")
        signalShipLogic(ctx, shipId, chamber.controllerId, "open_inner");
      return false;
    }
  }
  signalShipLogic(ctx, shipId, door.deviceId, "command", command);
  return isOpen() === (command === "open");
}

function actorOf(ctx: Pick<Context, "db" | "sender">) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (isDead(ctx, actor.id)) throw new SenderError("You are dead");
  return actor;
}

/** E on a wall button: validated proximity and side, then a press event. */
export function pressShipButton(
  ctx: Context,
  args: { shipId: string; deviceId: string },
  /** The EVA entry gate (`evaEntryAllowed`), required to press an exterior panel. */
  exteriorAllowed: (actorId: string, shipId: string) => boolean,
) {
  const actor = actorOf(ctx);
  const binding = shipPrefabBinding(ctx.db, args.shipId);
  const panel = binding?.logic?.panels.find(
    (p) => p.deviceId === args.deviceId,
  );
  if (!binding?.logic || !panel) throw new SenderError("No button there");
  if (!shipMotionOf(ctx.db, args.shipId))
    throw new SenderError("The ship is not in open space");
  if (isShipLockedInTransit(ctx.db, args.shipId))
    throw new SenderError(GATE_HOLD_TEXT);
  const body = ctx.db.evaBody.characterId.find(actor.id);
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (!body && location) {
    if (location.instanceId !== args.shipId || actor.shipId !== args.shipId)
      throw new SenderError("Move closer to the button");
    if (panel.side !== "interior")
      throw new SenderError("That button is on the outside of the hull");
    const shut = (id: string) => {
      const door = logicDeviceState(ctx.db, binding, id);
      return door?.kind === "door" && !door.open;
    };
    // Every button is an arm's length away, so it is the same from a seat.
    if (
      reachNow(ctx, actor.id, "button", LOGIC_PANEL_REACH_M) === undefined ||
      reachablePanel(
        binding.logic,
        [actor.localX, actor.localY],
        "interior",
        shut,
      )?.deviceId !== panel.deviceId
    )
      throw new SenderError("Move closer to the button");
  } else if (body) {
    if (body.phase !== "local" || body.anchorShipId !== args.shipId)
      throw new SenderError("Move closer to the button");
    if (panel.side !== "exterior")
      throw new SenderError("That button is inside the ship");
    if (
      reachablePanel(binding.logic, [body.localX, body.localY], "exterior")
        ?.deviceId !== panel.deviceId
    )
      throw new SenderError("Move closer to the button");
    if (!exteriorAllowed(actor.id, args.shipId))
      throw new SenderError("The panel does not respond to you");
  } else throw new SenderError("Move closer to the button");
  // Walk the authored wiring, including controllers. Never block an interior airlock exit.
  // Cycling out closes the inner door. Do not require its entry credential
  // to seal it. The reverse cycle, from vacuum, still checks that lock.
  const { graph, chambers } = binding.logic;
  const pressed = graph.wires.get(panel.deviceId + ".pressed");
  const direct = pressed?.length === 1 && pressed[0];
  const chamber =
    direct &&
    panel.side === "interior" &&
    chambers.find(
      (c) => c.room === panel.room && c.controllerId === direct.device,
    );
  const state =
    chamber && logicDeviceState(ctx.db, binding, chamber.controllerId);
  const closing =
    direct &&
    chamber &&
    (direct.port === "open_outer" ||
      (direct.port === "cycle" &&
        state &&
        state.kind === "airlock-controller" &&
        state.phase === "pressurised"))
      ? chamber.controllerId + ".inner"
      : undefined;
  const connected = new Set([panel.deviceId]);
  for (const device of connected)
    for (const [port, links] of binding.logic.graph.wires) {
      if (port !== closing && port.startsWith(device + "."))
        for (const link of links) connected.add(link.device);
    }
  const at = [actor.localX, actor.localY] as const;
  for (const door of binding.logic.doors) {
    if (!connected.has(door.deviceId)) continue;
    if (
      panel.side === "interior" &&
      (door.exterior ||
        !door.entryRoom ||
        panel.room !== door.entryRoom ||
        // From the room behind it one always gets out.
        (chamber && !inChamber(chamber, at) && inDoorway(door, at)))
    )
      continue;
    if (
      !propertyAllows(
        ctx,
        args.shipId,
        "door",
        door.deviceId,
        actor,
        ctx.timestamp.microsSinceUnixEpoch,
      )
    )
      throw new SenderError(
        door.innerRoom &&
          ctx.db.propertyLock.id.find(
            lockKey(args.shipId, "private", door.innerRoom),
          )
          ? "Private room · Invitation only"
          : "The door is locked",
      );
  }
  // A manual request takes over an already open loading lock.
  // Its automatic close timer must not shut the door on the caller.
  for (const link of pressed ?? []) {
    if (link.port !== "open_outer" && link.port !== "cycle") continue;
    for (const row of [
      ...(ctx.db.salvageDoor?.by_ship.filter(args.shipId) ?? []),
    ])
      if (row.controllerId === link.device)
        ctx.db.salvageDoor.key.delete(row.key);
  }
  fireShipLogic(ctx, args.shipId, { kind: "press", device: panel.deviceId });
  questDeed(ctx, actor.id, body ? "press-outside" : "press-inside");
}

/** Fire due timers (bounded); drop timers of retired revisions or missing ships. */
export function stepShipLogic(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const due: { key: string; shipId: string; deviceId: string; rev: bigint }[] =
    [];
  let seen = 0;
  for (const timer of ctx.db.shipLogicTimer.iter()) {
    if (++seen > LOGIC_BUDGET.timersPerTick * 4) break;
    if (timer.dueMicros <= now)
      due.push({
        key: timer.key,
        shipId: timer.shipId,
        deviceId: timer.deviceId,
        rev: timer.instanceRevision,
      });
  }
  due.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const t of due.slice(0, LOGIC_BUDGET.timersPerTick)) {
    const binding = shipPrefabBinding(ctx.db, t.shipId);
    if (
      !binding?.logic ||
      binding.revision !== t.rev ||
      !binding.logic.graph.devices.has(t.deviceId)
    ) {
      ctx.db.shipLogicTimer.key.delete(t.key);
      continue;
    }
    fireShipLogic(ctx, t.shipId, { kind: "timer", device: t.deviceId });
    // Defensive: a timer the device did not move forward never spins.
    const after = ctx.db.shipLogicTimer.key.find(t.key);
    if (after && after.dueMicros <= now)
      ctx.db.shipLogicTimer.key.delete(t.key);
  }
}

/** Remove a ship's logic rows (ship wipe / removal). */
export function deleteShipLogic(ctx: Pick<Context, "db">, shipId: string) {
  wakeShipAir(ctx.db, shipId);
  for (const row of [...ctx.db.shipLogicState.by_ship.filter(shipId)])
    ctx.db.shipLogicState.key.delete(row.key);
  for (const row of [...ctx.db.shipLogicTimer.by_ship.filter(shipId)])
    ctx.db.shipLogicTimer.key.delete(row.key);
}

// ------------------------------------------------------------------ view

export const visibleShipLogicProjection = t.row("ShipLogicDeviceStatus", {
  key: t.string().primaryKey(),
  shipId: t.string(),
  deviceId: t.string(),
  kind: t.string(),
  /** door: open/closed/locked; airlock-controller: its phase; button: its light. */
  state: t.string(),
  /** Status light (buttons and controllers). */
  light: t.string(),
  /** Doors: open now. */
  open: t.bool(),
  /** Controllers: end of the running stage (µs, 0 = none or waiting for the doors to seal). */
  endsMicros: t.u64(),
  /** Buttons: last accepted press (µs). */
  pressedMicros: t.u64(),
});

/**
 * Device states of the occupied ship and nearby perceived hulls. Door and light values only; never who
 * pressed or any other character data. A ship the viewer is only floating beside (EVA frame of
 * another ship, no interior presence) shows its exterior devices only: hull-face buttons and
 * exterior doors, never interior doors, interior buttons or controllers (wiki `Architecture/
 * Visibility and Interest Management`, hard rule 6).
 */
export function visibleShipLogic(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  // Retained physical location after blocked recovery is not interior read access.
  const inside = new Set<string>();
  const ships = new Set<string>();
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    location &&
    (ownedGameShipAccess(ctx, location.instanceId, location.deckId)
      .readInterior ||
      acceptedPassengerAccess(ctx, actor.id).readInterior ||
      acceptedStationVisitorAccess(ctx, actor.id).readInterior)
  )
    inside.add(location.instanceId);
  const body = ctx.db.evaBody.characterId.find(actor.id);
  for (const id of inside) ships.add(id);
  // Detailed public hatch state has a separate bounded range from coarse discovery.
  // This never turns ownership or an exterior contact into an interior read grant.
  for (const id of hatchShipIds(ctx)) ships.add(id);
  if (body?.anchorShipId) ships.add(body.anchorShipId);
  const admission = ctx.db.worldAdmission.characterId.find(actor.id);
  if (
    body?.exitShipId &&
    admission?.shipId === body.exitShipId &&
    admission.owner.isEqual(ctx.sender)
  )
    ships.add(body.exitShipId);
  const out = [];
  for (const shipId of [...ships].sort()) {
    const binding = shipPrefabBinding(ctx.db, shipId);
    if (!binding?.logic) continue;
    const exteriorSet =
      binding.exteriorDeviceIds ??
      new Set([
        ...binding.logic.panels
          .filter((p) => p.side === "exterior")
          .map((p) => p.deviceId),
        ...binding.logic.doors.filter((d) => d.exterior).map((d) => d.deviceId),
      ]);
    const isInside = inside.has(shipId);
    const instance = isInside
      ? ctx.db.constructionInstance?.id?.find(shipId)
      : undefined;
    const isOwner = Boolean(instance?.owner.isEqual(ctx.sender));
    const deck =
      isInside && !isOwner && location && location.instanceId === shipId
        ? ctx.db.constructionDeck?.id?.find(location.deckId)
        : undefined;
    const visitorVisibility =
      isInside &&
      !isOwner &&
      instance &&
      deck &&
      deck.instanceId === instance.id
        ? resolveInteriorVisibility(ctx, actor, instance, deck)
        : undefined;
    const exterior = isInside ? undefined : exteriorSet;
    for (const node of binding.logic.graph.devices.values()) {
      if (exterior && !exterior.has(node.id)) continue;
      if (isInside && !isOwner && !exteriorSet.has(node.id)) {
        if (!visitorVisibility || !instance || !deck) continue;
        let visible = false;
        if (node.kind === "button") {
          const panel =
            binding.panelsByDeviceId?.get(node.id) ??
            binding.logic.panels.find((p) => p.deviceId === node.id);
          visible =
            panel !== undefined &&
            (panel.room !== null
              ? isRoomNameVisible(visitorVisibility, instance, deck, panel.room)
              : visitorVisibility.isPointVisible(
                  panel.front[0],
                  panel.front[1],
                ));
        } else if (node.kind === "door") {
          const door =
            binding.doorsByDeviceId?.get(node.id) ??
            binding.logic.doors.find((d) => d.deviceId === node.id);
          visible =
            door !== undefined &&
            ((door.openingId !== null &&
              visitorVisibility.isPortalVisible(door.openingId)) ||
              visitorVisibility.isPortalVisible(door.doorId));
        } else if (node.kind === "airlock-controller") {
          const chamber =
            binding.chambersByControllerId?.get(node.id) ??
            binding.logic.chambers.find((c) => c.controllerId === node.id);
          visible =
            chamber !== undefined &&
            isRoomNameVisible(visitorVisibility, instance, deck, chamber.room);
        }
        if (!visible) continue;
      }
      const s = logicDeviceState(ctx.db, binding, node.id);
      if (!s) continue;
      const doorInfo =
        s.kind === "door" && s.open
          ? (binding.doorsByDeviceId?.get(node.id) ??
            binding.logic.doors.find((d) => d.deviceId === node.id))
          : undefined;
      const openHatch = doorInfo?.exterior ? doorInfo : undefined;
      out.push({
        key: stateKey(shipId, node.id),
        shipId,
        deviceId: node.id,
        kind: node.kind,
        state:
          s.kind === "door"
            ? s.open
              ? "open"
              : s.locked
                ? "locked"
                : "closed"
            : s.kind === "airlock-controller"
              ? s.phase
              : s.light,
        light:
          s.kind === "button"
            ? s.light
            : s.kind === "airlock-controller"
              ? s.phase === "pressurised"
                ? "green"
                : s.phase === "vacuum"
                  ? "red"
                  : "amber"
              : openHatch && airlockFieldPowered(ctx, binding, openHatch.doorId)
                ? "field"
                : "off",
        open: s.kind === "door" ? s.open : false,
        endsMicros: BigInt(s.kind === "airlock-controller" ? s.endsMicros : 0),
        pressedMicros: BigInt(
          !exterior && s.kind === "button" ? s.pressedMicros : 0,
        ),
      });
    }
  }
  return out;
}
