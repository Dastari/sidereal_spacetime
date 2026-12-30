/** Chat is delivered once, at send time. A mailbox never re-evaluates old
 * radio traffic or speech against a new position, crew or login. */
import {
  Range,
  SenderError,
  t,
  table,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  chatMailboxLines,
  radioRange,
} from "@sidereal/content/economy-private";
import { economyFactors } from "@sidereal/content/economy-factors";
import {
  MAX_CHAT_LINKS,
  type ChatReceiptLink,
} from "@sidereal/content/chat-links";
import { TALENTS } from "@sidereal/content/progression";
import { readEffects } from "@sidereal/sim/item-effects";
import { access } from "./inventory";
import { implicitPin } from "@sidereal/sim/pinned-definitions";
import { rollOf } from "./item-gear";
import type world from "./index";
import { activeCharacterFor, activeCharacterIdFor } from "./active-character";
import { clean, hears, key, online, unavailable } from "./player-contact";
import { tryRequestTrade } from "./player-trade";
import { visibleInteriorBodies } from "./construction-passenger-views";
import { clearThrow, peopleNear } from "./people-near";
import { shipMotionOf, shipMotionsIn, shipsBelow } from "./ship-motion";
import { shipPrefabBinding } from "./ship-logic";
import { prefabPowerReady } from "./ship-power";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;
const lifetime = 600_000_000n;
export const chatLine = table(
  {
    name: "chat_line",
    indexes: [
      { accessor: "by_reader", algorithm: "btree", columns: ["reader"] },
      { accessor: "by_expiry", algorithm: "btree", columns: ["expires"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    reader: t.string(),
    peer: t.string(),
    expires: t.u64(),
    channel: t.string(),
    name: t.string(),
    own: t.bool(),
    body: t.string(),
    speaker: t.string(),
    linksJson: t.string().default(""),
  },
);
export const chatWriter = table(
  { name: "chat_writer" },
  {
    characterId: t.string().primaryKey(),
    next: t.u64(),
    ignored: t.array(t.string()),
  },
);
export const chatRow = t.row("ChatRow", {
  id: t.string().primaryKey(),
  channel: t.string(),
  name: t.string(),
  own: t.bool(),
  body: t.string(),
  speaker: t.string(),
  sentMicros: t.u64(),
});
export const chatLinksRow = t.row("ChatLinksRow", {
  id: t.string().primaryKey(),
  linksJson: t.string(),
});
function receipts(ctx: ViewCtx<InferSchema<typeof world>>) {
  const id = activeCharacterIdFor(ctx.db, ctx.sender);
  if (!id) return [];
  // Cap the replicated window even in a busy room.
  return [...ctx.db.chatLine.by_reader.filter(id)]
    .sort((a, b) => Number(a.expires - b.expires))
    .slice(-chatMailboxLines.read(economyFactors()));
}
// Keep the original view wire-compatible. Only the same active reader can read the snapshot.
export function ownChatLinks(ctx: ViewCtx<InferSchema<typeof world>>) {
  return receipts(ctx).flatMap(({ id, linksJson }) =>
    linksJson ? [{ id, linksJson }] : [],
  );
}
export function ownChat(ctx: ViewCtx<InferSchema<typeof world>>) {
  return receipts(ctx).map(
    ({ id, channel, name, own, body, speaker, expires }) => ({
      id,
      channel,
      name,
      own,
      body,
      speaker,
      sentMicros: expires - lifetime,
    }),
  );
}
export function expireChat(ctx: Context) {
  const lines = ctx.db.chatLine;
  if (!lines?.count()) return;
  const due = new Range(null, {
    tag: "included",
    value: ctx.timestamp.microsSinceUnixEpoch,
  });
  for (const row of lines.by_expiry.filter(due)) lines.id.delete(row.id);
}

/** Only these two requests can become links. Never consult a story or a station.
 * Consume a whole braced group even if it is malformed, without recursion. */
function linkedMessage(ctx: Context, actor: Actor, source: string) {
  const links: ChatReceiptLink[] = [];
  let body = "",
    at = 0,
    depth = 0,
    start = 0;
  let bag: ReturnType<typeof access>;
  for (let i = 0; i < source.length && links.length <= MAX_CHAT_LINKS; i++) {
    if (source[i] === "{") {
      if (depth++ === 0) start = i;
      continue;
    }
    if (source[i] !== "}" || !depth || --depth) continue;
    const match = /^(skill|item):([a-zA-Z0-9][a-zA-Z0-9._:/-]{0,95})$/.exec(
      source.slice(start + 1, i),
    );
    if (!match) continue;
    const id = match[2]!;
    body += source.slice(at, start);
    at = start;
    if (match[1] === "skill") {
      const skill = TALENTS.find((n) => n.id === id && !n.masters);
      if (!skill) continue;
      links.push({
        kind: "skill",
        id,
        start: body.length,
        end: body.length + skill.name.length,
      });
      body += skill.name;
    } else {
      bag ??= access(ctx, ctx.timestamp.microsSinceUnixEpoch);
      const item = bag?.data.items.find((it) => it.id === id);
      if (
        !bag ||
        !item ||
        item.characterId !== actor.id ||
        item.equipmentSlot ||
        !bag.carriedContainer(item.containerId)
      )
        continue;
      const definition = bag.defs.find(item);
      if (!definition) continue;
      const name = clean(definition.name);
      const pin = bag.defs.pin(item),
        seed = implicitPin(item.definitionId),
        roll = rollOf(ctx.db, item),
        row = ctx.db.itemRoll.itemId.find(id);
      links.push({
        kind: "item",
        start: body.length,
        end: body.length + name.length,
        definitionId: item.definitionId,
        pin:
          pin.itemRevision === seed.itemRevision &&
          pin.weaponRevision === seed.weaponRevision
            ? undefined
            : [String(pin.itemRevision), String(pin.weaponRevision)],
        quantity: item.quantity,
        grade: item.grade,
        roll:
          roll && row
            ? {
                ...roll,
                makerName: row.makerName,
                mark: row.mark,
                skin: row.skin,
                silenced: !!row.silencerId,
                effects: readEffects(
                  ctx.db.itemEffect.itemId.find(id)?.effectsJson ?? "[]",
                ),
              }
            : undefined,
      });
      body += name;
    }
    at = i + 1;
  }
  if (links.length > MAX_CHAT_LINKS) return;
  return {
    body: body + source.slice(at),
    linksJson: links.length ? JSON.stringify(links) : "",
  };
}

/** Exterior ship radio requires an online onboard computer. */
function shipRadioOnline(ctx: Context, shipId: string) {
  const { db } = ctx;
  const binding = shipPrefabBinding(db, shipId);
  if (!binding) return true;
  if (db.shipPowerClock?.id.find(0)) return prefabPowerReady({ db }, shipId);
  // Before the first world tick has solved ship power (e.g. direct reducer tests),
  // require an intact, enabled, undisrupted computer core on the prefab.
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const devices = db.shipPowerDevice
    ? [...db.shipPowerDevice.by_ship.filter(shipId)]
    : [];
  return binding.doc.mounts.some((m) => {
    if (!m.component.startsWith("computer-core.")) return false;
    const objectId = `mount:${m.id}`;
    const damage = db.shipComponentDamage?.id.find(`${shipId}|${objectId}`);
    if (damage && damage.performance <= 0) return false;
    const device = devices.find((d) => d.mountId === objectId);
    if (
      device &&
      db.shipDeviceSwitch?.deviceId.find(device.id)?.enabled === false
    )
      return false;
    const disrupted = db.shipDisruption?.key.find(`${shipId}|${m.id}`);
    if (disrupted && disrupted.untilMicros > now) return false;
    return true;
  });
}

export function sendChat(
  ctx: Context,
  args: { channel: string; body: string; target: string; replyTo: string },
) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Enter the game to chat.");
  const old = db.chatWriter.characterId.find(actor.id);
  if (old && now < old.next)
    throw new SenderError("Wait a moment before sending again.");
  if (
    args.body.length > 1024 ||
    args.target.length > 80 ||
    args.replyTo.length > 40
  )
    throw new SenderError("Message too long.");
  const writer = {
    characterId: actor.id,
    next: now + 500_000n,
    ignored: old?.ignored ?? [],
  };
  const { channel } = args,
    source = clean(args.body),
    target = key(args.target);
  let linksJson = "";
  const limit = chatMailboxLines.read(economyFactors());
  function deliver(
    reader: Actor,
    peer: Actor,
    kind: string,
    text: string,
    speaker = "",
  ) {
    // Bring older, uncapped mailboxes under the limit on their next delivery.
    const previous = [...db.chatLine.by_reader.filter(reader.id)];
    if (previous.length >= limit) {
      previous.sort((a, b) => Number(a.expires - b.expires));
      for (const row of previous.slice(0, previous.length - limit + 1))
        db.chatLine.id.delete(row.id);
    }
    db.chatLine.insert({
      id: ctx.newUuidV4().toString(),
      reader: reader.id,
      peer: peer.id,
      expires: now + lifetime,
      channel: kind,
      name: kind === "system" ? "" : clean(peer.name),
      own: reader.id === actor!.id,
      body: text,
      linksJson: kind === "system" ? "" : linksJson,
      speaker,
    });
  }
  const note = (text: string) => deliver(actor, actor, "system", text);
  // Even a failed lookup consumes the cooldown. No lookup for ignores, so
  // ignoring a name cannot reveal whether a character exists or is online.
  if (old) db.chatWriter.characterId.update(writer);
  else db.chatWriter.insert(writer);
  if (channel === "ignore" || channel === "unignore") {
    if (!target || target.length > 80)
      return note("Choose another player's name.");
    const names = new Set(writer.ignored);
    if (channel === "ignore") names.add(target);
    else names.delete(target);
    if (names.size > 100) return note("Your ignore list is full.");
    db.chatWriter.characterId.update({ ...writer, ignored: [...names] });
    return note(
      (channel === "ignore" ? "Ignoring " : "Listening to ") +
        clean(args.target).toUpperCase() +
        ".",
    );
  }
  const message =
    channel !== "trade" && source.includes("{")
      ? linkedMessage(ctx, actor, source)
      : { body: source, linksJson: "" };
  if (!message) return note(`Send up to ${MAX_CHAT_LINKS} links at a time.`);
  const body = message.body;
  linksJson = message.linksJson;
  if (channel !== "trade" && (!body || [...body].length > 240))
    return note("Write between 1 and 240 characters.");
  if (channel === "trade" || channel === "whisper") {
    if (channel === "trade" && args.replyTo) return note(unavailable);
    // Names are unique only within an account. A clicked line or reply
    // addresses its exact peer without revealing the private character key.
    const prior = args.replyTo ? db.chatLine.id.find(args.replyTo) : undefined;
    const matches = args.replyTo
      ? []
      : [...db.authSession.iter()].flatMap((s) => {
          if (!s.game) return [];
          const p = activeCharacterFor(db, s.owner);
          return p && key(p.name) === target && online(ctx, p) ? [p.id] : [];
        });
    const id = args.replyTo
      ? prior?.reader === actor.id && prior.expires > now
        ? prior.peer
        : undefined
      : new Set(matches).size === 1
        ? matches[0]
        : undefined;
    const peer = id && db.character.id.find(id);
    if (!peer || peer.id === actor.id) return note(unavailable);
    if (channel === "trade") {
      if (!tryRequestTrade(ctx, actor, peer)) note(unavailable);
      return;
    }
    if (!hears(ctx, peer, actor)) return note(unavailable);
    deliver(peer, actor, channel, body);
    return deliver(actor, peer, channel, body);
  }
  const aboard = (p: Actor) =>
    !db.evaBody.characterId.find(p.id) &&
    db.constructionLocation.characterId.find(p.id)?.instanceId === p.shipId;
  if (channel === "say") {
    if (db.evaBody.characterId.find(actor.id) || !actor.shipId)
      return note("Speak aboard a ship or station.");
    deliver(actor, actor, channel, body, actor.id);
    for (const p of peopleNear(ctx, actor, 20)) {
      if (!hears(ctx, p, actor) || !clearThrow(ctx, actor, p, 20)) continue;
      const visible = visibleInteriorBodies({
        db,
        sender: p.owner,
      })?.bodies.some(({ body }) => body.id === actor.id);
      if (visible) deliver(p, actor, channel, body, actor.id);
    }
    return;
  }
  if (channel !== "radio" && channel !== "ship")
    throw new SenderError("Unknown chat channel.");
  const origin = aboard(actor) && shipMotionOf(db, actor.shipId);
  if (!origin) return note("Use this channel aboard a ship.");
  const ships = new Set([actor.shipId]);
  if (channel === "radio") {
    if (shipsBelow(db).has(actor.shipId))
      return note("Leave the hangar to use the radio.");
    if (!shipRadioOnline(ctx, actor.shipId))
      return note("Ship radio offline without a powered computer.");
    const range = radioRange.read(economyFactors());
    for (const s of shipMotionsIn(db, origin.systemId)) {
      if (
        s.shipId !== actor.shipId &&
        Math.hypot(s.x - origin.x, s.y - origin.y) <= range &&
        shipRadioOnline(ctx, s.shipId)
      )
        ships.add(s.shipId);
    }
  }
  deliver(actor, actor, channel, body);
  // Ship crew are accepted passengers aboard. The assigned character
  // also receives ship traffic while away from their ship.
  const captain =
    channel === "ship"
      ? db.gameShipAccess.shipId.find(actor.shipId)?.characterId
      : undefined;
  for (const shipId of ships)
    for (const p of db.character.by_ship.filter(shipId)) {
      if (p.id !== actor.id && aboard(p) && hears(ctx, p, actor))
        deliver(p, actor, channel, body);
    }
  const away = captain && db.character.id.find(captain);
  if (
    away &&
    away.id !== actor.id &&
    (away.shipId !== actor.shipId || !aboard(away)) &&
    hears(ctx, away, actor)
  )
    deliver(away, actor, channel, body);
}
