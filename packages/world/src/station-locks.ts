import { lockAdvice } from "./station-lock-advice";
import { deriveInterior } from "@sidereal/content/ship-prefab";
import { openGaps } from "./surface-damage-tables";
import { stationStaff } from "./station-staff";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { spendItemUnit } from "./medkit-use";
import {
  startWork,
  copyCard,
  tap,
  lockItems,
  terminalOptions,
  releaseTerminal,
} from "./station-lock-work";
import { computerAt, consolePanel, computerAction } from "./station-computers";
import { onScreensBroken, SCREEN_BROKEN_NOTICE } from "./broken-screens";
import { lockerAt, openLocker } from "./station-lockers";
import { isDead } from "./combat-damage";
import { activeCharacterFor, activeCharacterIdFor } from "./active-character";
import { stationPlace } from "./station-visit";
import { stationWaysOf, wingPlace } from "@sidereal/sim/station-ways-passages";
import { DOOR_BUTTON_REACH_M } from "@sidereal/sim/station-ways";
import { stationPower } from "./station-power";
import { lockDoor, stationLive } from "./station-ways";
import { access, transaction } from "./inventory";
import { changePack } from "./pack-goods";
import { isOwnStation } from "./own-station";
import { shipPrefabBinding } from "./ship-logic";
import { isTestCopy } from "./armoury";
import {
  savedCode,
  lockKey,
  areaRight,
  validPass,
  issuePass,
  ticket,
} from "./station-lock-rights";
import { lockRules } from "@sidereal/content/station-panels";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = NonNullable<ReturnType<Read["db"]["character"]["id"]["find"]>>;
export interface Lock {
  target: string;
  grade: number;
  label: string;
  room: string;
  property: boolean;
  powered: boolean;
  broken?: boolean;
  mode: string;
  kind: string;
  methods?: string;
  codeGroup?: string;
  privateRoom?: boolean;
  localId: string;
}
export const deny = (why: string): never => {
  throw new SenderError(why);
};

/** A tooltip names a candidate. Only an owner's own deck and controls qualify. */
function ownProperty(ctx: Read, actor: Actor, id: string): Lock | undefined {
  const ship = actor.shipId,
    visit = ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    !visit ||
    visit.instanceId !== ship ||
    !ctx.db.ship.id.find(ship)?.owner.isEqual(actor.owner)
  )
    return;
  let best: Lock | undefined,
    distance = DOOR_BUTTON_REACH_M;
  function offer(
    kind: string,
    id: string,
    label: string,
    x: number,
    y: number,
    room = "",
  ) {
    const d = Math.hypot(actor.localX - x, actor.localY - y);
    if (d > distance) return;
    distance = d;
    const target = lockKey(ship, kind, id),
      lock = ctx.db.propertyLock.id.find(target);
    best = {
      target,
      grade: lock?.grade ?? 1,
      mode: lock?.mode ?? "Open",
      property: true,
      powered: true,
      room,
      privateRoom:
        !!room && !!ctx.db.propertyLock.id.find(lockKey(ship, "private", room)),
      label,
      kind,
      localId: id,
    };
  }
  const row = ctx.db.inventoryContainerScope.containerId.find(id);
  if (
    row?.instanceId === ship &&
    row.deckId === visit.deckId &&
    row.rootKind === "instance" &&
    row.rootContainerId === row.containerId &&
    row.lifecycle === "active"
  ) {
    offer(
      "storage",
      row.containerId,
      ctx.db.inventoryContainer.id.find(row.containerId)?.name || "Storage",
      row.accessX,
      row.accessY,
    );
  }
  if (best) return best;
  const door = shipPrefabBinding(ctx.db, ship)?.logic?.doors.find(
    (d) => d.deviceId === id,
  );
  if (door)
    offer(
      "door",
      door.deviceId,
      door.exterior ? "Airlock" : "Door",
      ...door.center,
      isOwnStation(ctx.db, ship) ? door.innerRoom : undefined,
    );
  return best;
}

export function nearbyLock(
  ctx: Read,
  actor: Actor,
  id = ctx.db.lockFocus.characterId.find(actor.id)?.localId,
): Lock | undefined {
  if (!id) return;
  const place = stationPlace(ctx, actor);
  if (!place) return ownProperty(ctx, actor, id);
  if (place.hangarId || place.visit.linkId) return;
  const { station, stationId } = place,
    at = wingPlace(station, place);
  if (!at) return;
  const ways = stationWaysOf(station),
    room = place.room;
  const way = ways.doorways.get(id);
  if (way) {
    const { door, inner, axis, a, b } = way;
    if (
      way.pad ||
      way.pair ||
      door.wing !== at.wing ||
      door.deck !== at.deck ||
      !(room === door.a || room === door.b) ||
      ways.rooms.get(door.a)?.secret ||
      ways.rooms.get(door.b)?.secret
    )
      return;
    const along = axis === 0 ? at.x : at.y,
      across = axis === 0 ? at.y : at.x;
    const d = Math.hypot(
      Math.max(a[axis] - along, 0, along - b[axis]),
      across - a[1 - axis],
    );
    if (d > DOOR_BUTTON_REACH_M) return;
    const zone = ways.rooms.get(inner)!;
    if (!zone.area || zone.area === "public") return;
    const shut =
      way.staffOnly || stationLive(ctx, stationId).door(way.id)?.locked;

    return {
      target: lockKey(stationId, "door", way.id),
      localId: way.id,
      kind: "door",
      methods: zone.entries?.[way.id]?.method,
      grade:
        zone.entries?.[way.id]?.grade ??
        zone.lockGrade ??
        (zone.area === "restricted" ? 3 : 1),
      label: zone.name,
      room: inner,
      property: false,
      powered: stationPower(ctx, stationId).door(way.id).level === "mains",
      mode: shut ? "Locked" : "Private · Open",
    };
  }
  return lockerAt(ctx, place, id) ?? computerAt(ctx, place, id);
}

const modes = ["Open", "Guests", "Crew", "Owner"];
function options(lock: Lock, staff: boolean) {
  if (lock.property)
    return [
      ...(lock.room ? [lock.privateRoom ? "Make public" : "Mark private"] : []),
      ...modes.filter((m) => m !== lock.mode),
      ...(lock.grade < 5 ? ["Fit lock"] : []),
    ];
  const method = lock.methods ?? "All";
  const allowTools = method === "All" || method === "Tools";
  const credentials = method === "All" || method === "Credentials";
  return [
    ...(lock.powered && credentials
      ? lock.kind === "vault"
        ? ["Use card"]
        : ["Use card", "Use code"]
      : []),
    ...(lock.powered && ["locker", "vault"].includes(lock.kind)
      ? ["Open storage"]
      : []),
    ...(lock.powered && allowTools && lock.mode !== "Private · Open"
      ? lock.kind === "computer"
        ? [...(credentials ? ["Hack Terminal"] : []), "Bypass Security"]
        : ["Bypass", "Automatic"]
      : []),
    ...(lock.powered && credentials ? ["Copy card"] : []),
    ...(allowTools &&
    lock.mode !== "Private · Open" &&
    lock.kind === "door" &&
    lock.grade <= lockRules.cutGrade
      ? ["Cut"]
      : []),
    ...(lock.kind === "computer" && lock.powered ? ["Sign in"] : []),
    ...(staff && lock.kind === "door" ? ["Repair"] : []),
    ...(staff
      ? [
          "Issue card",
          ...(lock.kind === "door"
            ? [lock.mode === "Locked" ? "Unlock" : "Lock"]
            : []),
        ]
      : []),
  ];
}
export function ownLockPanel(ctx: Read) {
  const id = activeCharacterIdFor(ctx.db, ctx.sender);
  if (!id) return [];
  const notice = ctx.db.areaWarning?.characterId.find(id);
  if (notice?.message)
    return [
      {
        target: "notice",
        label: "Station security",
        grade: 0,
        status: notice.message,
        actions: [],
        advice: [],
      },
    ];
  const focus = ctx.db.lockFocus.characterId.find(id);
  if (!focus) return [];
  const { target, label, grade, status, actions, advice } = focus;
  return [{ target, label, grade, status, actions, advice }];
}

function describeLock(ctx: Context, actor: Actor, lock: Lock, staff: boolean) {
  const work = ctx.db.lockWork?.characterId.find(actor.id);
  if (work && !lock.property && work.target === lock.target) {
    const pulse = work.action === "Bypass";
    return [
      {
        target: lock.target,
        label: lock.label,
        grade: lock.grade,
        status: pulse
          ? (work.phase === "signal" ? "NOW" : "Wait") +
            " · " +
            (work.step + 1) +
            " / " +
            work.steps
          : work.action + " in progress",
        actions: pulse ? ["Pulse", "Stop"] : ["Stop"],
      },
    ];
  }
  const screen = consolePanel(ctx, actor, lock);
  if (screen) return [screen];
  const { target, label, grade } = lock;
  const pass = !lock.property && validPass(ctx, actor.id, target);
  const broken =
    lock.kind === "door" &&
    !lock.property &&
    ctx.db.brokenLock?.id.find(target);
  const status = broken
    ? "Broken"
    : !lock.powered
      ? "No power"
      : pass
        ? lock.kind === "vault" && pass === "card"
          ? "Card accepted"
          : lock.kind === "computer"
            ? "Ready to sign in"
            : lock.kind === "door"
              ? "Released"
              : "Ready to open"
        : lock.mode;
  return [
    {
      target,
      label: lock.privateRoom ? "Private room" : label,
      grade,
      status,
      actions: options(lock, staff),
    },
  ];
}

// A reader never owns a second copy of the card. Recheck the exact carried item,
// its issuer and its lifetime while it is inserted. A card cannot grant another
// character access, even if the same monitor is in both characters' view.
function cardFor(ctx: Context, actor: Actor, target: string, itemId: string) {
  const row = ctx.db.accessCard?.itemId.find(itemId);
  return row &&
    row.target === target &&
    row.until > ctx.timestamp.microsSinceUnixEpoch &&
    lockItems(ctx, actor).some(
      (i) => i.id === itemId && i.definitionId === "key-card",
    )
    ? row
    : undefined;
}
function eject(ctx: Context, who: string, target: string) {
  const focus = ctx.db.lockFocus.characterId.find(who);
  if (!focus?.readerItemId || focus.target !== target) return;
  ctx.db.lockFocus.characterId.update({ ...focus, readerItemId: "" });
  if (validPass(ctx, who, target) === "card")
    ctx.db.accessPass.id.delete(ticket(who, target));
  ctx.db.lockSession?.characterId.delete(who);
}

export function closePanel(ctx: Context, id: string) {
  const focus = ctx.db.lockFocus.characterId.find(id);
  if (focus?.readerItemId) eject(ctx, id, focus.target);
  ctx.db.lockFocus.characterId.delete(id);
  ctx.db.lockWork?.characterId.delete(id);
  ctx.db.lockSession?.characterId.delete(id);
}

function showPanel(ctx: Context, actor: Actor, lock: Lock) {
  const characterId = actor.id,
    table = ctx.db.lockFocus;
  const focus = table.characterId.find(characterId);
  if (
    focus?.readerItemId &&
    (!lock.powered ||
      !validPass(ctx, actor.id, lock.target) ||
      !cardFor(ctx, actor, lock.target, focus.readerItemId))
  )
    eject(ctx, characterId, focus.target);
  const old = table.characterId.find(characterId);
  const readerItemId =
    old?.target === lock.target ? (old.readerItemId ?? "") : "";
  const staff = stationStaff(ctx.db, actor.owner);
  const [panel] = describeLock(ctx, actor, lock, staff);
  if (readerItemId && !panel.actions.includes("Stop")) {
    panel.actions = panel.actions
      .filter((a) => a !== "Use card")
      .concat("Remove card");
  }
  const advice = lockAdvice(ctx, actor, lock, panel.actions, staff);
  const row = {
    characterId,
    localId: lock.localId,
    ...panel,
    advice,
    readerItemId,
  };
  if (!old) table.insert(row);
  else if (
    old.target !== row.target ||
    old.label !== row.label ||
    old.status !== row.status ||
    old.grade !== row.grade ||
    old.actions.length !== row.actions.length ||
    old.actions.some((action, i) => action !== row.actions[i]) ||
    old.advice.length !== advice.length ||
    old.advice.some(
      (a, i) =>
        a.enabled !== advice[i].enabled ||
        a.detail !== advice[i].detail ||
        a.warning !== advice[i].warning ||
        a.requirement !== advice[i].requirement,
    )
  )
    table.characterId.update(row);
}

// Only open panels cost a reach check. Do not write a fresh row just because somebody moved.
export function stepLockPanels(ctx: Context) {
  for (const { characterId, localId, target } of [...ctx.db.lockFocus.iter()]) {
    const actor = ctx.db.character.id.find(characterId);
    const lock =
      actor?.connected &&
      !isDead(ctx, characterId) &&
      nearbyLock(ctx, actor, localId);
    if (!actor || !lock || lock.broken || lock.target !== target)
      closePanel(ctx, characterId);
    else showPanel(ctx, actor, lock);
  }
}
onScreensBroken((ctx, stationId) => {
  if (ctx.db.lockFocus) {
    for (const { characterId, localId } of [...ctx.db.lockFocus.iter()]) {
      const actor = ctx.db.character.id.find(characterId);
      if (!actor || actor.shipId !== stationId) continue;
      const lock = nearbyLock(ctx, actor, localId);
      if (lock?.broken) closePanel(ctx, characterId);
    }
  }
  if (ctx.db.lockSession) {
    for (const row of [...ctx.db.lockSession.by_station.filter(stationId)]) {
      const actor = ctx.db.character.id.find(row.characterId);
      const lock = actor?.connected && nearbyLock(ctx, actor);
      if (!lock || lock.broken || lock.target !== row.target)
        ctx.db.lockSession.characterId.delete(row.characterId);
    }
  }
});

/** The only fields accepted from the reader are the chosen inventory item or
 * the digits entered. Only explicitly entered digits can unlock a keypad. */
export function useLockReader(
  ctx: Context,
  args: { target: string; action: string; input: string },
) {
  if (args.action !== "Use card" && args.action !== "Use code")
    return deny("No such reader action");
  if (!args.input || args.input.length > 256)
    return deny("Invalid reader input");
  return operateLock(ctx, { ...args, expectedRevision: 0n, operationId: "" });
}

export function operateLock(
  ctx: Context,
  args: {
    target: string;
    action: string;
    input?: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return deny("Enter the world first");
  const focus = ctx.db.lockFocus.characterId.find(actor.id);
  if (args.action === "Dismiss") {
    if (focus?.target === args.target) closePanel(ctx, actor.id);
    return;
  }
  if (args.action === "Inspect") {
    const selected = nearbyLock(ctx, actor, args.target);
    if (!selected) return deny("No lock in reach");
    if (selected.broken) return deny(SCREEN_BROKEN_NOTICE);
    if (focus && focus.target !== selected.target) closePanel(ctx, actor.id);
    return showPanel(ctx, actor, selected);
  }
  const lock =
    focus?.target === args.target && nearbyLock(ctx, actor, focus.localId);
  if (!lock || lock.target !== args.target) return deny("No such control here");
  if (lock.broken) {
    closePanel(ctx, actor.id);
    return deny(SCREEN_BROKEN_NOTICE);
  }
  if (args.action === "Remove card") {
    if (!focus?.readerItemId || !focus.actions.includes("Remove card"))
      return deny("No card in the reader");
    eject(ctx, actor.id, lock.target);
  } else {
    if (
      focus?.readerItemId &&
      !cardFor(ctx, actor, lock.target, focus.readerItemId)
    )
      return deny("Remove the invalid card");
    useControl(ctx, actor, lock, args);
  }
  const after = nearbyLock(ctx, actor, lock.localId);
  if (after) showPanel(ctx, actor, after);
  else closePanel(ctx, actor.id);
}

// Closing a gap as a side effect of locking would skip the repair bill and
// obstruction check. Match the boundaries protected by paneFor on future hits.
function requireIntactWindows(
  ctx: Context,
  shipId: string,
  lock: Lock,
  action: string,
) {
  const gaps = openGaps(ctx.db, shipId);
  if (!gaps.length) return;
  const broken = (room: string | null) =>
    gaps.some((g) => g.roomA === room || g.roomB === room);
  if (action === "Mark private") {
    if (!broken(lock.room)) return;
  } else {
    const binding = shipPrefabBinding(ctx.db, shipId);
    const door = binding?.logic?.doors.find((d) => d.deviceId === lock.localId);
    if (!binding || !door) return deny("No such control here");
    const edge = deriveInterior(binding.doc, 0, binding.catalog).doors.find(
      (d) => d.id === door.doorId,
    );
    if (!edge) return deny("No such control here");
    if (!edge.rooms.some(broken)) return;
  }
  return deny("Repair the broken glass before restricting access");
}

function useControl(
  ctx: Context,
  actor: Actor,
  lock: Lock,
  args: Parameters<typeof operateLock>[1],
) {
  if (!lock.property) {
    if (
      lock.kind === "computer" &&
      lock.powered &&
      args.action === "Sign in" &&
      !validPass(ctx, actor.id, lock.target) &&
      !consolePanel(ctx, actor, lock)
    ) {
      const { card } = terminalOptions(ctx, actor, lock);
      if (card)
        useControl(ctx, actor, lock, {
          ...args,
          action: "Use card",
          input: card.id,
        });
    }
    if (
      lock.kind === "computer" &&
      lock.powered &&
      (args.action === "Sign in" || consolePanel(ctx, actor, lock))
    )
      return computerAction(ctx, actor, lock, args.action);
    const work = ctx.db.lockWork?.characterId.find(actor.id);
    if (work && work.target === lock.target) {
      if (args.action === "Stop") {
        ctx.db.lockWork.characterId.delete(actor.id);
        return;
      }
      if (args.action === "Pulse" && lock.powered) return tap(ctx, actor, lock);
      return deny("Stop first");
    }
  }
  if (!options(lock, stationStaff(ctx.db, actor.owner)).includes(args.action))
    return deny("No such control here");
  const { target, room } = lock,
    { action } = args,
    station = actor.shipId;
  if (lock.property) {
    if (
      lock.kind === "door" &&
      (action === "Mark private" ||
        (modes.includes(action) && action !== "Open"))
    )
      requireIntactWindows(ctx, station, lock, action);
    const old = ctx.db.propertyLock.id.find(target);
    const set = (mode: string, grade: number) => {
      const row = { id: target, mode, grade };
      if (old) ctx.db.propertyLock.id.update(row);
      else ctx.db.propertyLock.insert(row);
    };
    if (lock.room && ["Mark private", "Make public"].includes(action)) {
      const id = lockKey(station, "private", lock.room);
      if (action === "Make public") ctx.db.propertyLock.id.delete(id);
      else if (!ctx.db.propertyLock.id.find(id))
        ctx.db.propertyLock.insert({ id, grade: 1, mode: "Private" });
      return;
    }
    if (action === "Fit lock")
      transaction(ctx, args, "fit-lock", [target, lock.grade], (a) => {
        changePack(ctx, a, { "lock-module": -1 }, "fit-lock");
        set(lock.mode, lock.grade + 1);
      });
    else if (modes.includes(action)) set(action, lock.grade);
    return;
  }
  if (action === "Hack Terminal" || action === "Bypass Security") {
    if (validPass(ctx, actor.id, target))
      return deny("Terminal already unlocked");
    if (savedCode(ctx, actor.id, station, lock))
      return deny("Code already saved");
    const { trained, tool } = terminalOptions(ctx, actor, lock);
    if (action === "Hack Terminal") {
      if (!trained) return deny("Requires Hacking 4");
      return releaseTerminal(ctx, actor, lock, true);
    }
    if (!tool) return deny("Requires a bypass tool");
    return transaction(ctx, args, "terminal-bypass", [target], (a) => {
      spendItemUnit(
        ctx,
        tool,
        { actorId: actor.id, causationId: a.causationId! },
        "terminal-bypass",
      );
      if (!ctx.db.inventoryItem.id.find(tool.id))
        ctx.db.lockWear?.itemId.delete(tool.id);
      releaseTerminal(ctx, actor, lock);
    });
  }
  if (action === "Open storage") return openLocker(ctx, actor, lock.target);
  if (action === "Cut" && ctx.db.brokenLock.id.find(target))
    return deny("Already broken");
  if (action === "Copy card") return copyCard(ctx, actor);
  if (["Cut", "Automatic", "Bypass"].includes(action))
    return startWork(ctx, actor, lock, action);
  if (action === "Repair") {
    transaction(ctx, args, "repair-lock", [target], (a) => {
      if (!ctx.db.brokenLock.id.find(target))
        return deny("This lock needs no repairs");
      changePack(ctx, a, { "lock-module": -1 }, "repair-lock");
      ctx.db.brokenLock.id.delete(target);
    });
    return;
  }
  if (action === "Lock" || action === "Unlock")
    return lockDoor(ctx, { doorId: lock.localId, locked: action === "Lock" });
  const zone = stationPlace(ctx, actor)!.station.plan.rooms.find(
    (r) => r.id === room,
  )!;
  const staff = stationStaff(ctx.db, actor.owner);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (action === "Use code") {
    const saved = savedCode(ctx, actor.id, station, lock);
    if (!saved) return deny("You have not learned this code today");
    if (
      args.input === undefined ||
      !/^[0-9]{6}$/.test(args.input) ||
      saved !== args.input
    )
      return deny("Code not accepted");
    issuePass(ctx, actor.id, target, "code");
    return;
  }
  if (action === "Use card" && args.input !== undefined) {
    const focus = ctx.db.lockFocus.characterId.find(actor.id);
    if (!focus || focus.readerItemId)
      return deny("Remove the current card first");
    const inserted = cardFor(ctx, actor, target, args.input);
    if (!inserted) return deny("This card does not open this lock");
    ctx.db.lockFocus.characterId.update({
      ...focus,
      readerItemId: inserted.itemId,
    });
    if (lock.kind === "door")
      issuePass(
        ctx,
        actor.id,
        lockKey(station, "room", room),
        "card",
        inserted.until,
      );
    const limit =
      now +
      BigInt(
        lock.kind === "vault" ? lockRules.copySeconds : lockRules.release,
      ) *
        1000000n;
    issuePass(
      ctx,
      actor.id,
      target,
      "card",
      inserted.until < limit ? inserted.until : limit,
    );
    return;
  }
  const a = access(ctx, now);
  const card = a?.data.items.find(
    (item) =>
      item.definitionId === "key-card" &&
      item.equipmentSlot === "hand" &&
      !isTestCopy(ctx, item.id),
  );
  if (!card) return deny("Hold a key card");
  const old = ctx.db.accessCard.itemId.find(card.id);
  if (action === "Issue card") {
    if (!staff && !areaRight(ctx, station, zone, actor.id))
      return deny("You cannot issue a card here");
    if (old && old.until > now) return deny("This card is already in use");
    const row = {
      itemId: card.id,
      target,
      until: now + BigInt(lockRules.cardHours) * 3600000000n,
    };
    if (old) ctx.db.accessCard.itemId.update(row);
    else ctx.db.accessCard.insert(row);
    return;
  }
  if (!old || old.until <= now || old.target !== target)
    return deny("The card does not open this lock");
  if (lock.kind === "door")
    issuePass(ctx, actor.id, lockKey(station, "room", room), "card", old.until);
  issuePass(
    ctx,
    actor.id,
    target,
    "card",
    old.until <
      now +
        BigInt(
          lock.kind === "vault" ? lockRules.copySeconds : lockRules.release,
        ) *
          1000000n
      ? old.until
      : now +
          BigInt(
            lock.kind === "vault" ? lockRules.copySeconds : lockRules.release,
          ) *
            1000000n,
  );
}
