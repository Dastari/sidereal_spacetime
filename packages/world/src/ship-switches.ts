import { updatePart } from "./ship-parts-kept";
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { NORMAL_VECTOR } from "@sidereal/content/construction-grammar";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  prefabShipObjects,
  planRectToShip,
} from "@sidereal/sim/prefab-deck-objects";
import {
  canOccupyDeck,
  canReachOnDeck,
  withoutPenetratedObstacles,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import {
  componentSwitchable,
  switchedByHand,
  PART_SWITCH_REACH_M,
} from "@sidereal/sim/component-control";
import { poseReachM } from "@sidereal/sim/object-actions";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import { activeCharacterFor } from "./active-character";
import { prefabBindingOf } from "./combat-damage";
import { constructionCollision } from "./construction-doors";
import { NO_FUEL_ERROR, pilotHoldsHelm } from "./pilot-intent-guard";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { isShipCrew } from "./ship-crew-access";
import { bodyPose } from "./seat-reach";
import { placeOf } from "./standing";
import { REACTOR_HAND_START_MS } from "@sidereal/sim/ship-power";
import {
  noteShipCoreChange,
  prefabPowerReady,
  reactorCanRun,
} from "./ship-power";
import { fittedDevices, tanksOf } from "./ship-running";
import { lampKind, lampsAreOn, lampSwitched } from "./ship-lamps";
import { wakeShipPower } from "./ship-rest";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Binding = NonNullable<ReturnType<typeof prefabBindingOf>>;
type Point = [number, number];
type Switch = {
  shipId: string;
  mountId: string;
  deviceId: string;
  /** At the machine's own switch. */
  reachable: boolean;
  enabled: boolean;
  revision: bigint;
  /** At a console of the ship, which switches everything aboard. The helm is one. */
  atConsole: boolean;
};
export const switchProjection = t.row("ShipDeviceSwitchStatus", {
  shipId: t.string(),
  mountId: t.string(),
  deviceId: t.string().primaryKey(),
  reachable: t.bool(),
  enabled: t.bool(),
  revision: t.u64(),
  atConsole: t.bool(),
});
const layouts = new WeakMap<Binding, ReturnType<typeof layout>>();
/** Everything with power in it has a switch: at its casing where a hand gets there
 * from inside, and at every console. Drives expose the inside of their mounting
 * bulkhead, never the exhaust side. Other outside parts: only at a console. */
function layout({ doc, catalog }: Binding) {
  const mounts = new Map(doc.mounts.map((m) => [m.id, m])),
    powered = new Set(
      shipComponentCatalogFor(catalog)
        .components.filter(componentSwitchable)
        .map((c) => c.id),
    );
  return prefabShipObjects(doc, prefabComponentCatalogFor(catalog)).flatMap(
    (o) => {
      if (o.kind !== "component" || !o.componentId) return [];
      const desk = o.componentId.startsWith("console."),
        mount = mounts.get(o.sourceId);
      if (!mount && !desk) return [];
      const hand = switchedByHand(o.attach, o.componentId);
      const [min, , max] = planRectToShip(doc, [
        o.min[0],
        o.min[1],
        o.max[0],
        o.max[1],
      ]);
      if (hand && o.attach === "face" && mount?.normal) {
        const [a, b] = NORMAL_VECTOR[mount.normal],
          normal = [-b, a];
        // A service panel sits on the inner hull face, clear of the wall collider.
        for (const axis of [0, 1]) {
          if (normal[axis] === 0) continue;
          min[axis] = max[axis] =
            (normal[axis] > 0 ? min[axis] : max[axis]) - normal[axis] * 0.25;
        }
      }
      const switched = !!mount && powered.has(o.componentId);
      if (!desk && !switched) return [];
      return [
        {
          mountId: o.id,
          componentId: o.componentId,
          min,
          max,
          desk,
          hand,
          switched,
        },
      ];
    },
  );
}

function installedSwitches(ctx: Reader, now?: bigint): Switch[] {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  const { id, shipId } = actor;
  const visit = ctx.db.constructionLocation.characterId.find(id);
  if (
    !visit ||
    visit.instanceId !== shipId ||
    ctx.db.evaBody.characterId.find(id)
  )
    return [];
  const vitals = ctx.db.characterVitals.characterId.find(id);
  if (
    vitals &&
    (vitals.state !== "active" ||
      !(vitals.health > 0 && vitals.health <= vitals.maxHealth))
  )
    return [];
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (
    !instance ||
    visit.deckId !== instance.spawnDeckId ||
    (!ownedGameShipAccess(ctx, shipId, visit.deckId, now).useObjects &&
      !isShipCrew(ctx, actor, shipId, now))
  )
    return [];
  const binding = prefabBindingOf(instance);
  if (!binding) return [];
  let targets = layouts.get(binding);
  if (!targets) {
    targets = layout(binding);
    layouts.set(binding, targets);
  }
  const pose = bodyPose(ctx, id),
    reachM = poseReachM(pose, "switch", PART_SWITCH_REACH_M) ?? -1,
    screenM = poseReachM(pose, "screen", PART_SWITCH_REACH_M) ?? -1,
    frame = constructionCollision(ctx, instance, visit.deckId),
    around: Around = {
      targets,
      frame,
      from: { shipId, deckId: visit.deckId },
      sits: pose !== "standing",
      reachM,
      screenM,
    };
  const near = String(
    placeOf(ctx.db, actor, "switches")(
      "all",
      [targets, frame, visit.deckId, pose, reachM, screenM],
      (x, y) => controlsNear(around, [x, y]),
    ),
  );
  if (near === NOWHERE) return [];
  const [console, ...hands] = near.split("\n"),
    inHand = new Set(hands),
    consoleReach = pose === "helm" || console === AT_CONSOLE,
    atConsole = consoleReach && prefabPowerReady(ctx, shipId, instance);
  const installed = new Map(
    fittedDevices(ctx.db, shipId).map((d) => [d.mountId, d]),
  );
  const thrown = new Map(
    [...ctx.db.shipDeviceSwitch.by_ship.filter(shipId)].map((s) => [
      s.deviceId,
      s,
    ]),
  );
  const rows: Switch[] = [];
  // Installed controls remain visible to the owner and the crew.
  for (const { mountId, componentId, switched } of targets) {
    if (!switched) continue;
    const device = installed.get(mountId);
    if (
      !device ||
      device.definition.split("/").at(-1)?.split("@")[0] !== componentId
    )
      continue;
    const state = thrown.get(device.id);
    rows.push({
      shipId,
      mountId: mountId.slice(6),
      deviceId: device.id,
      reachable: inHand.has(mountId),
      enabled:
        (state?.enabled ?? true) &&
        (!lampKind(device.definition) ||
          lampsAreOn(ctx.db, shipId, lampKind(device.definition)!)),
      revision: state?.revision ?? 0n,
      atConsole,
    });
  }
  return rows;
}
interface Around {
  targets: ReturnType<typeof layout>;
  frame: DeckCollisionFrame;
  from: { shipId: string; deckId: string };
  sits: boolean;
  reachM: number;
  screenM: number;
}
const NOWHERE = "nowhere",
  AT_CONSOLE = "console";
/** Which switches somebody at `position` has in reach: a line that says whether a console is one of them,
 * and a line for each machine whose own switch is. */
function controlsNear(
  { targets, frame, from: deck, sits, reachM, screenM }: Around,
  position: Point,
) {
  if (!position.every(Number.isFinite)) return NOWHERE;
  const from = { ...deck, position },
    hands: string[] = [];
  let atConsole = false,
    clear: DeckCollisionFrame | undefined;
  for (const { mountId, min, max, hand, desk, switched } of targets) {
    const farthest = Math.max(
      hand && switched ? reachM : -1,
      desk ? screenM : -1,
    );
    const x = Math.max(min[0], Math.min(max[0], position[0])),
      y = Math.max(min[1], Math.min(max[1], position[1]));
    const dx = position[0] - x,
      dy = position[1] - y,
      distance = Math.hypot(dx, dy);
    // Only test collision and sight lines for casings close enough to operate.
    if (!(distance <= farthest)) continue;
    if (!clear) {
      // Whoever sits is inside a chair; that alone does not keep an arm back.
      if (sits) clear = withoutPenetratedObstacles(frame, position, 0.3);
      else if (canOccupyDeck(frame, from, 0.3)) clear = frame;
      else return NOWHERE;
    }
    const scale = distance > 0.005 ? 0.005 / distance : 1;
    if (
      !canReachOnDeck(
        clear,
        from,
        { ...from, position: [x + dx * scale, y + dy * scale] },
        farthest,
      )
    )
      continue;
    if (desk && distance <= screenM) atConsole = true;
    if (switched && hand && distance <= reachM) hands.push(mountId);
  }
  return [atConsole ? AT_CONSOLE : "", ...hands].join("\n");
}

export function ownShipSwitches(ctx: Reader) {
  return installedSwitches(ctx);
}
export function setShipDeviceEnabled(
  ctx: Context,
  args: Omit<Switch, "revision" | "reachable" | "atConsole"> & {
    expectedRevision: bigint;
  },
) {
  const target = installedSwitches(
    ctx,
    ctx.timestamp.microsSinceUnixEpoch,
  ).find(
    (s) =>
      s.shipId === args.shipId &&
      s.deviceId === args.deviceId &&
      s.mountId === args.mountId,
  );
  if (!target?.reachable && !target?.atConsole)
    throw new SenderError(
      target && !prefabPowerReady(ctx, args.shipId)
        ? "Ship computer is offline; use the machine's local switch"
        : "Stand within reach of an installed switch or at a console",
    );
  if (target.revision !== args.expectedRevision)
    throw new SenderError("Switch state changed");
  throwSwitch(ctx, args.shipId, args.deviceId, args.enabled);
}

type Handle = Pick<Switch, "shipId" | "mountId" | "deviceId">;
/** The starting handle of a reactor needs no power at all, so that a ship with empty batteries is
 * never lost (#1220). `step`: "begin", then "finish" after REACTOR_HAND_START_MS, or "cancel". */
export function startReactorByHand(
  ctx: Context,
  { shipId, mountId, deviceId, step }: Handle & { step: string },
) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    table = ctx.db.shipReactorStart,
    held = table.deviceId.find(deviceId),
    actor = activeCharacterFor(ctx.db, ctx.sender);
  if (step === "cancel") {
    if (held && held.characterId === actor?.id) table.deviceId.delete(deviceId);
    return;
  }
  const target = installedSwitches(ctx, now).find(
    (s) =>
      s.shipId === shipId && s.deviceId === deviceId && s.mountId === mountId,
  );
  const device = target && ctx.db.shipPowerDevice.id.find(deviceId);
  if (
    !actor ||
    !target?.reachable ||
    !device?.definition.split("/").at(-1)?.startsWith("reactor.")
  )
    throw new SenderError("Stand within reach of the reactor");
  if (device.running && target.enabled)
    throw new SenderError("This reactor is running");
  if (!reactorCanRun(ctx, shipId, device.mountId))
    throw new SenderError(
      ctx.db.shipComponentDamage.id.find(`${shipId}|${device.mountId}`)
        ?.state === "destroyed"
        ? "This reactor is destroyed. Repair or replace it"
        : ctx.db.shipDisruption?.key.find(
              `${shipId}|${device.mountId.replace(/^mount:/, "")}`,
            )?.untilMicros &&
            ctx.db.shipDisruption.key.find(
              `${shipId}|${device.mountId.replace(/^mount:/, "")}`,
            )!.untilMicros > now
          ? "This reactor is disrupted and cannot start yet"
          : tanksOf(ctx.db, shipId).every((t) => t.remainingL <= 0)
            ? NO_FUEL_ERROR
            : "No fuel reaches this reactor. Look at its pipes in the systems window",
    );
  if (step === "begin") {
    const row = { deviceId, shipId, characterId: actor.id, startedMicros: now };
    if (held) table.deviceId.update(row);
    else table.insert(row);
    return;
  }
  if (
    step !== "finish" ||
    held?.characterId !== actor.id ||
    now - held.startedMicros < BigInt(REACTOR_HAND_START_MS) * 1000n
  )
    throw new SenderError("Hold on until the reactor starts");
  table.deviceId.delete(deviceId);
  throwSwitch(ctx, shipId, deviceId, true);
  updatePart(ctx.db, "shipPowerDevice", { ...device, running: true });
  wakeShipPower(ctx.db, shipId);
}

/** One switch per installed device: the panel at the engine and the ship systems
 * window turn the same one. The power step cuts supply, demand and flight from it. */
function throwSwitch(
  ctx: Context,
  shipId: string,
  deviceId: string,
  enabled: boolean,
) {
  const old = ctx.db.shipDeviceSwitch.deviceId.find(deviceId),
    device = ctx.db.shipPowerDevice.id.find(deviceId),
    definition = device?.definition,
    lamp = lampKind(definition),
    isCore = !!definition?.split("/").at(-1)?.startsWith("computer-core.");
  if ((old?.enabled ?? true) === enabled) {
    // The switch of a lamp stands on, but the pilot turned all of them off.
    if (lamp && enabled) {
      lampSwitched(ctx.db, shipId, lamp, true);
      wakeShipPower(ctx.db, shipId);
    }
    return;
  }
  const row = {
    shipId,
    deviceId,
    enabled,
    revision: (old?.revision ?? 0n) + 1n,
  };
  if (old) ctx.db.shipDeviceSwitch.deviceId.update(row);
  else ctx.db.shipDeviceSwitch.insert(row);
  if (lamp) lampSwitched(ctx.db, shipId, lamp, enabled);
  if (isCore) noteShipCoreChange(ctx, shipId);
  else wakeShipPower(ctx.db, shipId);
}

/** Ship systems: turn one engine or thruster, with all its nozzles, on or off from
 * anywhere aboard. For the ship's owner and for whoever holds a valid control right. */
export function setShipEngineEnabled(
  ctx: Context,
  {
    shipId,
    mountId,
    enabled,
  }: { shipId: string; mountId: string; enabled: boolean },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const visit = actor && ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    !actor?.connected ||
    actor.shipId !== shipId ||
    visit?.instanceId !== shipId
  )
    throw new SenderError("You are not aboard this ship");
  if (
    !ownedGameShipAccess(
      ctx,
      shipId,
      visit.deckId,
      ctx.timestamp.microsSinceUnixEpoch,
    ).useObjects &&
    !pilotHoldsHelm(ctx, actor.id, shipId)
  )
    throw new SenderError("Only the owner or the pilot can switch engines");
  const engine = [
    ...ctx.db.constructionFlightFitting.by_ship.filter(shipId),
  ].some(
    (f) =>
      f.kind === "actuator" &&
      f.installed &&
      prefabSourceMountId(f.sourceDeviceId) === mountId,
  );
  const device =
    engine &&
    [...ctx.db.shipPowerDevice.by_ship.filter(shipId)].find(
      (d) => d.mountId === "mount:" + mountId,
    );
  if (!device) throw new SenderError("That engine is not on this ship");
  if (!prefabPowerReady(ctx, shipId))
    throw new SenderError(
      "Ship computer is offline; use the drive's local switch",
    );
  throwSwitch(ctx, shipId, device.id, enabled);
}
