/**
 * Front lights and spot lights on the server: who may switch and turn them, which of them shine and who is
 * told (wiki `Systems/Rendering/Ship lamps`). What their light does is in `packages/content/src/ship-lamps.ts`.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { shipLampSpec, type ShipLampKind } from "@sidereal/content/ship-lamps";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { prefabBindingOf } from "./combat-damage";
import { visibleShipIds } from "./shared-world-views";
import { pilot } from "./ship-mount-activation";
import { prefabPowerReady, solvedShipPower } from "./ship-power";
import { fittedDevices } from "./ship-running";
import { isRunningDark } from "./ship-running-dark";
import { wakeShipPower } from "./ship-rest";
import { isShipClamped } from "./station-berths";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** The table may be missing in the small databases of older tests. */
type LampDb = Partial<Pick<Context["db"], "shipLamps">>;
/** Enough to read it, for views as well. */
interface LampRead {
  readonly shipLamps?: {
    readonly shipId: { find(id: string): LampState | null | undefined };
  };
}
interface LampState {
  front: boolean;
  spot: boolean;
  out: string;
}
const NEW_SHIP: LampState = { front: true, spot: false, out: "" };
/** Smaller turns of the spot light are not worth a row. */
const LEAST_TURN_RAD = (2 * Math.PI) / 180;
/** World steps from one look at the wished directions to the next: 200 ms. */
const AIM_STEPS = 4;
/** With less than this share of its power a lamp is dark. */
const LEAST_SUPPLY = 0.5;

const stateOf = (db: LampRead, shipId: string): LampState =>
  db.shipLamps?.shipId.find(shipId) ?? NEW_SHIP;
/** Writes only what changed. */
function save(db: LampDb, shipId: string, next: Partial<LampState>) {
  const old = db.shipLamps?.shipId.find(shipId),
    from = old ?? NEW_SHIP;
  if (
    (Object.keys(next) as (keyof LampState)[]).every((k) => next[k] === from[k])
  )
    return false;
  const row = { ...from, ...next, shipId };
  if (old) db.shipLamps!.shipId.update(row);
  else db.shipLamps?.insert(row);
  return true;
}

/** Of an installed part, `ship-components-v1@4/front-light.sm@1`. */
export const lampKind = (definition?: string) =>
  definition === undefined
    ? undefined
    : shipLampSpec(definition.split("/").at(-1)!.split("@")[0]!)?.kind;
/** Switched off, the lamps of a kind take no power. */
export const lampsAreOn = (db: LampRead, shipId: string, kind: ShipLampKind) =>
  stateOf(db, shipId)[kind];
const known = new WeakMap<object, Record<ShipLampKind, string[]>>();
/** Mounts with a lamp of this kind. */
function lampsOf(
  db: Context["db"],
  shipId: string,
  kind: ShipLampKind,
): readonly string[] {
  const instance = db.constructionInstance.id.find(shipId),
    binding = instance && prefabBindingOf(instance);
  if (!binding) return [];
  let kinds = known.get(binding.doc);
  if (!kinds) {
    kinds = { front: [], spot: [] };
    for (const { id, component } of binding.doc.mounts) {
      const spec = shipLampSpec(component);
      if (spec) kinds[spec.kind].push(id);
    }
    known.set(binding.doc, kinds);
  }
  return kinds[kind];
}

/** Which of these small outside parts do nothing: broken, without power or switched off. Sorted. */
export function mountsOut(
  db: Context["db"],
  shipId: string,
  mounts: readonly string[],
): string[] {
  if (!mounts.length) return [];
  const solved = solvedShipPower({ db }, shipId);
  if (!solved?.corePowered) return [...mounts].sort();
  const supply: Record<string, number> = JSON.parse(solved.supplyJson),
    devices = new Map(fittedDevices(db, shipId).map((d) => [d.mountId, d.id])),
    broken = new Set(
      [...db.shipComponentDamage.by_ship.filter(shipId)].flatMap((r) =>
        r.performance <= 0 ? [r.objectId] : [],
      ),
    );
  return mounts
    .filter((id) => {
      const mount = `mount:${id}`,
        device = devices.get(mount);
      return (
        !device ||
        (supply[mount] ?? 0) < LEAST_SUPPLY ||
        broken.has(mount) ||
        db.shipDeviceSwitch.deviceId.find(device)?.enabled === false
      );
    })
    .sort();
}
/** After a power solve that changed: which lamps have what they need. Damage and switches wake the power
 * step, so it is always asked again. */
export function noteLampPower(db: Context["db"] & LampDb, shipId: string) {
  if (!db.shipLamps) return;
  const state = stateOf(db, shipId),
    mounts = (["front", "spot"] as const).flatMap((kind) =>
      state[kind] ? lampsOf(db, shipId, kind) : [],
    );
  save(db, shipId, { out: mountsOut(db, shipId, mounts).join() });
}

/** Switches of single lamps of this kind that stand on off. */
const switchedOff = (db: Context["db"], shipId: string, kind: ShipLampKind) =>
  fittedDevices(db, shipId).flatMap((d) => {
    const row =
      lampKind(d.definition) === kind &&
      db.shipDeviceSwitch.deviceId.find(d.id);
    return row && !row.enabled ? [row] : [];
  });

/** The key at the helm: all front lights, or all spot lights. */
export function setShipLamps(
  ctx: Context,
  { shipId, kind, on }: { shipId: string; kind: string; on: boolean },
) {
  pilot(ctx, shipId);
  if (kind !== "front" && kind !== "spot")
    throw new SenderError("There is no such lamp");
  const mounts = lampsOf(ctx.db, shipId, kind);
  if (!mounts.length)
    throw new SenderError(
      kind === "front"
        ? "This ship has no front lights"
        : "This ship has no spot light",
    );
  let changed = save(ctx.db, shipId, { [kind]: on });
  // The key always gives light: when each lamp was switched off by itself, all go on again.
  const off = on ? switchedOff(ctx.db, shipId, kind) : [];
  if (off.length === mounts.length)
    for (const row of off) {
      ctx.db.shipDeviceSwitch.deviceId.update({
        ...row,
        enabled: true,
        revision: row.revision + 1n,
      });
      changed = true;
    }
  if (!changed) return;
  noteLampPower(ctx.db, shipId);
  wakeShipPower(ctx.db, shipId);
}
/** Somebody switched one lamp by itself: with it on, its kind is on as well. */
export function lampSwitched(
  db: Context["db"],
  shipId: string,
  kind: ShipLampKind,
  enabled: boolean,
) {
  if (enabled) save(db, shipId, { [kind]: true });
  noteLampPower(db, shipId);
}

/** Where the pilot points the spot light. The page sends it a few times a second at most, and only while
 * somebody else can see it. It is only noted here: with every pilot writing it by itself, each turn ran the
 * views of everybody near. */
export function aimShipSpot(
  ctx: Context,
  { shipId, heading }: { shipId: string; heading: number },
) {
  const { db, sender } = ctx;
  if (!Number.isFinite(heading)) throw new SenderError("Not a direction");
  const actor = activeCharacterFor(db, sender);
  if (
    !actor?.connected ||
    db.station.shipId.find(shipId)?.occupantId !== actor.id
  )
    throw new SenderError("Active pilot required");
  if (!stateOf(db, shipId).spot || !prefabPowerReady(ctx, shipId)) return;
  const old = db.shipLampWish.shipId.find(shipId),
    wish = {
      ...{ shipId, characterId: actor.id },
      heading: Math.fround(Math.atan2(Math.sin(heading), Math.cos(heading))),
    };
  if (old) db.shipLampWish.shipId.update(wish);
  else db.shipLampWish.insert(wish);
}
/** All spot lights that were turned meanwhile, together. */
export function stepShipLampAims({ db }: Pick<Context, "db">, step: number) {
  if (step % AIM_STEPS || !db.shipLampWish?.count()) return;
  for (const { shipId, characterId, heading } of [...db.shipLampWish.iter()]) {
    db.shipLampWish.shipId.delete(shipId);
    // Left the seat, switched it off, lost computer power, or docked/darkened since.
    if (
      db.station.shipId.find(shipId)?.occupantId !== characterId ||
      !stateOf(db, shipId).spot ||
      !prefabPowerReady({ db }, shipId) ||
      isRunningDark(db, shipId) ||
      isShipClamped(db, shipId)
    )
      continue;
    const old = db.shipLampAim.shipId.find(shipId),
      turn = heading - (old?.heading ?? 0);
    if (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) < LEAST_TURN_RAD)
      continue;
    if (old) db.shipLampAim.shipId.update({ shipId, heading });
    else db.shipLampAim.insert({ shipId, heading });
  }
}

/** Of every ship in sight and of the own one, when it is not as every ship starts. */
export function visibleShipLamps(ctx: ReadContext) {
  return visibleShipIds(ctx).flatMap((shipId) => {
    // In a berth, while running dark, or without ship computer power a ship has all its lamps out.
    if (
      isRunningDark(ctx.db, shipId) ||
      isShipClamped(ctx.db, shipId) ||
      !prefabPowerReady(ctx, shipId)
    )
      return [{ shipId, front: false, spot: false, out: "" }];
    const row = ctx.db.shipLamps?.shipId.find(shipId);
    if (!row) return [];
    const { front, spot, out } = row;
    return [{ shipId, front, spot, out }];
  });
}
/** Where the spot lights in sight point. Nobody learns where one would point that is off. */
export function visibleShipLampAims(ctx: ReadContext) {
  return visibleShipIds(ctx).flatMap((shipId) => {
    const aim =
      stateOf(ctx.db, shipId).spot && ctx.db.shipLampAim?.shipId.find(shipId);
    return aim &&
      prefabPowerReady(ctx, shipId) &&
      !isRunningDark(ctx.db, shipId) &&
      !isShipClamped(ctx.db, shipId)
      ? [{ shipId, heading: aim.heading }]
      : [];
  });
}
