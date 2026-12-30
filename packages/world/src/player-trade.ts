import {
  Range,
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { uniqueModel } from "@sidereal/sim/item-rolls";
import { isLent, QUEST_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { hears, unavailable } from "./player-contact";
import { tradeDeclineSeconds } from "@sidereal/content/economy-private";
import { economyFactors } from "@sidereal/content/economy-factors";
import { CREDITS } from "@sidereal/content/currencies";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import {
  automaticStorage,
  firstInventoryPlacement,
} from "@sidereal/sim/inventory";
import type world from "./index";
import type { playerTrade } from "./player-trade-tables";
import { activeCharacterFor, activeCharacterIdFor } from "./active-character";
import { freshUuid } from "./fresh-uuid";
import { visibleInteriorBodies } from "./construction-passenger-views";
import { stationPlace, stationSight, stationReach } from "./station-visit";
import { access } from "./inventory";
import { requireUnbound, holdsBoundItem } from "./item-binding";
import { commitPin } from "./item-definitions";
import { changeMoney, moneyOf } from "./wallet";
import { holdGoods } from "./law-case";
import { synchronizeLegacyInventory } from "./scoped-inventory-authority";
import { recordItemMove, recordLifecycleEvent } from "./lifecycle";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Trade = Infer<typeof playerTrade.rowType>;
type Side = Trade["left"];
type Bag = NonNullable<ReturnType<typeof access>>;
type Body = Bag["actor"];
const SECOND = 1_000_000n;
const empty = (name = ""): Side => ({
  name,
  items: [],
  credits: 0n,
  accepted: false,
});
function fail(reason: string): never {
  throw new SenderError(reason);
}
const active = (db: Read["db"], id: string) =>
  db.playerTrade.requester.find(id) ?? db.playerTrade.recipient.find(id);
export function ownTrade(ctx: Read) {
  const actor = activeCharacterIdFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const trade = active(ctx.db, actor);
  if (trade) {
    const { id, revision, expires, unlock, change, left, right } = trade,
      incoming = trade.recipient === actor;
    return [
      {
        id,
        revision,
        expires,
        unlock,
        change,
        incoming,
        mine: incoming ? right : left,
        theirs: incoming ? left : right,
        message: "",
      },
    ];
  }
  const notice = ctx.db.tradeNotice.characterId.find(actor);
  return notice
    ? [
        {
          id: notice.id,
          revision: 0n,
          expires: 0n,
          unlock: 0n,
          change: "",
          incoming: false,
          mine: empty(),
          theirs: empty(),
          message: notice.message,
        },
      ]
    : [];
}
function close(ctx: Context, t: Trade, left: string, right = left) {
  ctx.db.playerTrade.id.delete(t.id);
  for (const characterId of [t.requester, t.recipient]) {
    const notices = ctx.db.tradeNotice;
    notices.characterId.delete(characterId);
    notices.insert({
      characterId,
      id: t.id,
      message: characterId === t.requester ? left : right,
    });
  }
}
export function leaveTrade(ctx: Context) {
  for (const actor of ctx.db.character.by_owner.filter(ctx.sender)) {
    const t = active(ctx.db, actor.id);
    if (t) close(ctx, t, "Trade ended. A player disconnected.");
  }
}
function standing(db: Read["db"], body: Body) {
  const state = db.characterVitals.characterId.find(body.id)?.state;
  return (
    body.connected &&
    state !== "dead" &&
    state !== "downed" &&
    !db.constructionPilotSeat.characterId.find(body.id) &&
    db.station.shipId.find(body.shipId)?.occupantId !== body.id
  );
}
// Never use the drawing projection, which also includes people behind station glass.
function together(db: Read["db"], a: Body, b: Body) {
  if (
    a.id === b.id ||
    a.shipId !== b.shipId ||
    !standing(db, a) ||
    !standing(db, b) ||
    !(Math.hypot(a.localX - b.localX, a.localY - b.localY) <= 4)
  )
    return;
  // Test just these two station visits. A busy room can hold many other people.
  const first = { db, sender: a.owner },
    second = { db, sender: b.owner };
  const here = stationPlace(first, a),
    there = stationPlace(second, b);
  if (here || there) {
    if (
      !here ||
      !there ||
      here.deckId !== there.deckId ||
      here.hangarId !== there.hangarId ||
      activeCharacterIdFor(db, a.owner) !== a.id ||
      activeCharacterIdFor(db, b.owner) !== b.id ||
      !stationSight(first, here).seesPerson(there) ||
      !stationSight(second, there).seesPerson(here) ||
      !stationReach(first, here, there, 4) ||
      !stationReach(second, there, here, 4)
    )
      return;
    return here.deckId;
  }
  const seen = (who: Body, other: Body) => {
    const visible = visibleInteriorBodies({ db, sender: who.owner });
    if (visible?.actor.id !== who.id) return;
    const me = visible.bodies.find((p) => p.body.id === who.id),
      them = visible.bodies.find((p) => p.body.id === other.id);
    if (
      me &&
      them &&
      me.location.deckId === them.location.deckId &&
      Math.abs(me.standingElevationM - them.standingElevationM) < 2
    )
      return me.location.deckId;
  };
  const deck = seen(a, b);
  return deck && seen(b, a) === deck ? deck : undefined;
}
export function requestTrade(
  ctx: Context,
  { characterId }: { characterId: string },
) {
  const { db } = ctx,
    a = activeCharacterFor(db, ctx.sender),
    b = db.character.id.find(characterId);
  if (!a || !b || !tryRequestTrade(ctx, a, b)) fail(unavailable);
}
const pairKey = (from: string, to: string) => from + ":" + to;
export function tryRequestTrade(ctx: Context, a: Body, b: Body) {
  const { db } = ctx;
  if (!hears(ctx, b, a) || active(db, a.id) || active(db, b.id)) return false;
  const declined = db.tradeDecline.pair.find(pairKey(a.id, b.id));
  if (declined && declined.expires > ctx.timestamp.microsSinceUnixEpoch)
    return false;
  const deckId = together(db, a, b);
  if (!deckId) return false;
  const id = freshUuid(
    ctx,
    (candidate) =>
      !!db.playerTrade.id.find(candidate) ||
      !!db.tradeRecord?.id.find(candidate),
    () => db.playerTrade.count() + (db.tradeRecord?.count() ?? 0n),
    "Could not start trade. Try again.",
  );
  db.tradeNotice.characterId.delete(a.id);
  db.tradeNotice.characterId.delete(b.id);
  db.playerTrade.insert({
    id,
    requester: a.id,
    recipient: b.id,
    shipId: a.shipId,
    deckId,
    revision: 1n,
    expires: ctx.timestamp.microsSinceUnixEpoch + 30n * SECOND,
    unlock: 0n,
    change: "",
    left: empty(a.name),
    right: empty(b.name),
    stamps: [],
  });
  return true;
}

const balance = (ctx: Context, id: string) =>
  moneyOf(ctx.db, id, CREDITS).balance;
function bagOf(ctx: Context, body: Body) {
  const bag = access(
    { db: ctx.db, sender: body.owner },
    ctx.timestamp.microsSinceUnixEpoch,
  );
  if (!bag?.pockets || bag.actor.id !== body.id) fail("Bags unavailable.");
  return bag;
}
// An empty pack can travel with its empty container. Never include unlisted contents.
function eligible(ctx: Context, bag: Bag, id: string, quantity: number) {
  const { db } = ctx,
    item = bag.data.items.find((i) => i.id === id);
  if (
    !item ||
    item.characterId !== bag.actor.id ||
    item.equipmentSlot ||
    !bag.carriedContainer(item.containerId) ||
    quantity < 1 ||
    quantity > item.quantity
  )
    return;
  const source = db.inventoryItemPin.itemId.find(id)?.source,
    roll = db.itemRoll.itemId.find(id);
  if (
    isLent(source) ||
    source === QUEST_ITEM_SOURCE ||
    uniqueModel(item.definitionId) ||
    roll?.quality === "unique" ||
    db.armouryCopy.itemId.find(id) ||
    holdsBoundItem(ctx, id) ||
    roll?.silencerId ||
    bag.data.containers.some(
      (c) =>
        c.parentItemId === id &&
        (c.amountLitres || bag.data.items.some((i) => i.containerId === c.id)),
    )
  )
    return;
  if (
    quantity < item.quantity &&
    (roll ||
      db.itemEffect.itemId.find(id) ||
      db.weaponEnergy.itemId.find(id) ||
      bag.data.containers.some((c) => c.parentItemId === id) ||
      (bag.defs.item(item).maxStack ?? 1) < item.quantity)
  )
    return;
  return item;
}
function offer(ctx: Context, bag: Bag, itemId: string, quantity: number) {
  const item = eligible(ctx, bag, itemId, quantity);
  if (!item)
    fail(
      "Choose an unbound, loose item in your bags. Empty containers and remove fittings first.",
    );
  requireUnbound(ctx, itemId);
  const r = ctx.db.itemRoll.itemId.find(itemId);
  return {
    itemId,
    definitionId: item.definitionId,
    grade: item.grade,
    quantity,
    ...bag.defs.pin(item),
    quality: r?.quality ?? "",
    itemLevel: r?.itemLevel ?? 0,
    statsJson: r?.statsJson ?? "{}",
    makerName: r?.makerName ?? "",
    mark: r?.mark ?? 0,
    skin: r?.skin ?? "",
    silenced: false,
    effectsJson: ctx.db.itemEffect.itemId.find(itemId)?.effectsJson ?? "[]",
  };
}
// Membership revision catches moving away and back between steps. Include rolled figures,
// bindings, fittings and the containment path so that an edit cannot keep an old acceptance.
function stamp(ctx: Context, id: string) {
  const { db } = ctx,
    item = db.inventoryItem.id.find(id);
  if (!item) return "";
  const path = [];
  let row: typeof item | null = item;
  for (let n = 0; row && n < 7; n++) {
    path.push(row, db.inventoryItemMembership.itemId.find(row.id)?.revision);
    const parent: string | undefined = db.inventoryContainer.id.find(
      row.containerId,
    )?.parentItemId;
    row = parent ? db.inventoryItem.id.find(parent) : null;
  }
  return JSON.stringify(
    [
      path,
      db.itemRoll.itemId.find(id),
      db.itemBinding.itemId.find(id),
      db.inventoryItemPin.itemId.find(id),
      db.itemEffect.itemId.find(id),
      db.weaponEnergy.itemId.find(id),
      db.armouryCopy.itemId.find(id),
      ...[...db.inventoryContainer.by_parent_item.filter(id)].map((c) => [
        c,
        db.inventoryContainerScope.containerId.find(c.id)?.revision,
      ]),
    ],
    (_, v) => (typeof v === "bigint" ? String(v) : v),
  );
}
const lines = (t: Trade) => [...t.left.items, ...t.right.items];
function changed(ctx: Context, t: Trade, change: string) {
  t.change = change;
  t.revision++;
  t.left.accepted = t.right.accepted = false;
  t.unlock = ctx.timestamp.microsSinceUnixEpoch + 2n * SECOND;
  t.stamps = lines(t).map((i) => stamp(ctx, i.itemId));
  ctx.db.playerTrade.id.update(t);
}
function refresh(ctx: Context, t: Trade) {
  const a = ctx.db.character.id.find(t.requester),
    b = ctx.db.character.id.find(t.recipient);
  if (t.expires && ctx.timestamp.microsSinceUnixEpoch >= t.expires)
    return close(ctx, t, "Trade request expired.");
  if (!a || !b || a.shipId !== t.shipId || together(ctx.db, a, b) !== t.deckId)
    return close(
      ctx,
      t,
      "Trade ended. Both players must be alive, nearby and on foot.",
    );
  let n = 0,
    removed = false;
  for (const side of [t.left, t.right]) {
    side.items = side.items.filter((i) => {
      const ok = t.stamps[n++] === stamp(ctx, i.itemId);
      if (!ok) removed = true;
      return ok;
    });
  }
  if (removed)
    return changed(ctx, t, "Item moved or changed. Removed from offer.");
  if (
    t.left.credits > balance(ctx, a.id) ||
    t.right.credits > balance(ctx, b.id)
  )
    return close(ctx, t, "Trade ended. Not enough credits.");
  return { a, b };
}
export function stepTrades(ctx: Context) {
  const declined = ctx.db.tradeDecline;
  if (declined.count()) {
    const due = new Range(null, {
      tag: "included",
      value: ctx.timestamp.microsSinceUnixEpoch,
    });
    for (const row of declined.by_expiry.filter(due))
      declined.pair.delete(row.pair);
  }
  for (const t of [...ctx.db.playerTrade.iter()]) refresh(ctx, t);
}

type Command = {
  id: string;
  revision: bigint;
  action: string;
  itemId: string;
  amount: bigint;
};
export function updateTrade(
  ctx: Context,
  { id, revision, action, itemId, amount }: Command,
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) fail("Choose a character first.");
  if (action === "dismiss") {
    const notices = ctx.db.tradeNotice.characterId;
    if (notices.find(actor.id)?.id === id) notices.delete(actor.id);
    return;
  }
  const t = active(ctx.db, actor.id);
  if (!t || t.id !== id) fail("Trade ended.");
  if (action === "cancel") {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    if (t.expires && now >= t.expires)
      return close(ctx, t, "Trade request expired.");
    if (t.expires && actor.id === t.recipient) {
      const pair = pairKey(t.requester, t.recipient);
      const expires =
        now + BigInt(tradeDeclineSeconds.read(economyFactors())) * SECOND;
      ctx.db.tradeDecline.pair.delete(pair);
      ctx.db.tradeDecline.insert({ pair, expires });
      return close(ctx, t, "Trade declined.");
    }
    return close(ctx, t, "Trade cancelled.");
  }
  const pair = refresh(ctx, t);
  if (!pair) return;
  if (revision !== t.revision) fail("Offer changed. Check both sides again.");
  if (t.expires) {
    if (action !== "join" || actor.id !== t.recipient)
      fail("Waiting for a reply.");
    t.expires = 0n;
    return changed(ctx, t, "Choose items or credits to offer.");
  }
  const mine = actor.id === t.requester ? t.left : t.right;
  if (action === "credits") {
    if (amount > balance(ctx, actor.id)) fail("Not enough credits.");
    if (mine.credits === amount) return;
    mine.credits = amount;
    return changed(ctx, t, mine.name + " set credits to " + amount + ".");
  }
  if (action === "item") {
    const bag = bagOf(ctx, actor);
    const remaining = mine.items.filter((i) => i.itemId !== itemId);
    if (amount) {
      if (remaining.length >= 6) fail("Offer up to six stacks.");
      remaining.push(offer(ctx, bag, itemId, Number(amount)));
    } else if (remaining.length === mine.items.length) return;
    const name = bag.defs.item(
      bag.data.items.find((i) => i.id === itemId)!,
    ).name;
    mine.items = remaining;
    return changed(
      ctx,
      t,
      mine.name +
        (amount ? " offered " + amount + " × " : " removed ") +
        name +
        ".",
    );
  }
  if (action !== "accept" || ctx.timestamp.microsSinceUnixEpoch < t.unlock)
    fail("Check both offers before accepting.");
  if (!lines(t).length && !t.left.credits && !t.right.credits)
    fail("Offer something first.");
  mine.accepted = true;
  if (!t.left.accepted || !t.right.accepted) {
    ctx.db.playerTrade.id.update(t);
    return;
  }
  settle(ctx, t, bagOf(ctx, pair.a), bagOf(ctx, pair.b));
}

function freshSplitItemId(ctx: Context, reserved: Set<string>) {
  const { db } = ctx;
  const id = freshUuid(
    ctx,
    (candidate) =>
      reserved.has(candidate) ||
      !!db.inventoryItem.id.find(candidate) ||
      !!db.inventoryItemPin?.itemId.find(candidate) ||
      !!db.inventoryItemMembership?.itemId.find(candidate) ||
      !!db.inventoryContainer?.id.find(candidate),
    () =>
      BigInt(reserved.size) +
      db.inventoryItem.count() +
      (db.inventoryItemPin?.count() ?? 0n) +
      (db.inventoryItemMembership?.count() ?? 0n) +
      (db.inventoryContainer?.count() ?? 0n),
    "Could not split offered stack. Try again.",
  );
  reserved.add(id);
  return id;
}

// Plan both withdrawals before either deposit. Nothing has been written at this point.
function withdraw(ctx: Context, bag: Bag, side: Side, reserved: Set<string>) {
  const items = [...bag.data.items],
    containers = [...bag.data.containers];
  const outgoing = side.items.map(({ itemId, quantity }) => {
    const before = eligible(ctx, bag, itemId, quantity);
    if (!before) fail("Offered item is unavailable.");
    requireUnbound(ctx, itemId);
    const partial = before.quantity > quantity;
    if (partial)
      items[items.indexOf(before)] = {
        ...before,
        quantity: before.quantity - quantity,
      };
    else items.splice(items.indexOf(before), 1);
    const boxes = containers.filter((c) => c.parentItemId === itemId);
    for (const box of boxes) containers.splice(containers.indexOf(box), 1);
    return {
      before,
      boxes,
      partial,
      id: partial ? freshSplitItemId(ctx, reserved) : itemId,
      quantity,
    };
  });
  return {
    bag,
    side,
    items,
    containers,
    outgoing,
    check: holdGoods(ctx.db, bag.actor.id),
  };
}
type Plan = ReturnType<typeof withdraw>;
function deposit(from: Plan, to: Plan) {
  const { bag, items, containers } = to,
    characterId = bag.actor.id,
    pockets = bag.pockets!.id;
  const moves = [];
  for (const line of from.outgoing) {
    const { id, before, quantity, partial } = line;
    const loose = { ...before, id, quantity, characterId, containerId: "" };
    if (partial)
      bag.defs.override(id, before.definitionId, from.bag.defs.pin(before));
    const boxes = line.boxes.map((c) => ({ ...c, characterId }));
    containers.push(...boxes);
    const snapshot = { items: [...items, loose], containers };
    const spot = automaticStorage(snapshot, pockets)
      .map((containerId) =>
        firstInventoryPlacement(
          snapshot,
          bag.defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          pockets,
          bag.carryLimitKg,
          id,
          containerId,
        ),
      )
      .find(Boolean);
    if (!spot) return;
    const after = { ...loose, ...spot };
    items.push(after);
    moves.push({ ...line, boxes, after });
  }
  return moves;
}
function settle(ctx: Context, t: Trade, a: Bag, b: Bag) {
  const reserved = new Set<string>();
  const left = withdraw(ctx, a, t.left, reserved),
    right = withdraw(ctx, b, t.right, reserved);
  const give = deposit(left, right),
    take = deposit(right, left);
  if (!give || !take)
    return close(ctx, t, "Trade ended. Not enough room in the bags.");
  const { db } = ctx,
    operationId = "trade:" + t.id;
  for (const { partial, before, boxes, after } of [...give, ...take]) {
    const cause = { causationId: operationId, actorId: before.characterId };
    if (partial) {
      const quantity = before.quantity - after.quantity;
      db.inventoryItem.id.update({ ...before, quantity });
      db.inventoryItem.insert(after);
      commitPin(
        ctx,
        after.characterId === a.actor.id ? a.defs : b.defs,
        after.id,
        db.inventoryItemPin.itemId.find(before.id)?.source,
      );
      for (const row of [before, after])
        recordLifecycleEvent(
          ctx,
          {
            objectId: row.id,
            objectKind: "item",
            definitionRef: row.definitionId,
            frameId: row.containerId,
          },
          row === before ? "object.updated" : "object.created",
          cause,
          {
            quantity: row === before ? quantity : after.quantity,
            splitFrom: before.id,
          },
        );
    } else {
      db.inventoryItem.id.update(after);
      for (const box of boxes) db.inventoryContainer.id.update(box);
      for (const h of [
        ...db.inventoryHotbar.by_character.filter(before.characterId),
      ])
        if (h.itemId === before.id)
          db.inventoryHotbar.id.update({ ...h, itemId: "" });
      recordItemMove(ctx, before, after, cause);
    }
  }
  for (const plan of [left, right]) {
    plan.check();
    const { bag, side } = plan,
      other = plan === left ? right : left;
    const state = db.inventoryState.characterId.find(bag.actor.id);
    if (!state) fail("Inventory unavailable.");
    // Both recipients update their incoming memberships. Never delete a row
    // that the other side may already have installed in this transaction.
    const moved = new Set(
      plan.outgoing.flatMap((i) =>
        i.partial ? [] : [i.id, ...i.boxes.map((b) => b.id)],
      ),
    );
    synchronizeLegacyInventory(ctx, bag.actor.id, bag.data, moved);
    db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
    const delta = other.side.credits - side.credits;
    if (delta)
      changeMoney(ctx, bag.actor, {
        currency: CREDITS,
        delta,
        reason: "player-trade",
        operationId,
        ref: t.id,
      });
  }
  db.tradeRecord.insert({
    id: t.id,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    requester: t.requester,
    recipient: t.recipient,
    revision: t.revision,
    left: t.left,
    right: t.right,
    receivedIds: [...give, ...take].map((i) => i.id),
  });
  const receipt = (from: Plan) =>
    "Trade complete. Received " +
    ([
      ...from.outgoing.map(
        (i) => i.quantity + " × " + from.bag.defs.item(i.before).name,
      ),
      ...(from.side.credits
        ? [
            from.side.credits === 1n
              ? "1 credit"
              : from.side.credits + " credits",
          ]
        : []),
    ].join(", ") || "nothing") +
    ".";
  close(ctx, t, receipt(right), receipt(left));
}
