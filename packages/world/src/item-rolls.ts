/**
 * The one place that makes item rolls, and what follows from wearing them. The client never sends a
 * quality, a stat or a seed. Rules: `@sidereal/sim/item-rolls`.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { carryLimitOf } from "./ability-state";
import type world from "./index";
import { liveOdds, QUALITY_ODDS } from "@sidereal/content/economy-private";
import { isDroneItemId } from "@sidereal/content/drone-rules";
import {
  ITEM_ROLL_REVISION,
  ITEM_QUALITIES,
  type ItemQuality,
  type ItemStat,
  type RollSource,
} from "@sidereal/content/item-rolls";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { firstInventoryPlacement } from "@sidereal/sim/inventory";
import {
  chainStep,
  isItemQuality,
  rollItem,
  rollModel,
  uniqueItem,
  uniqueModel,
} from "@sidereal/sim/item-rolls";
import { rollGunLook } from "@sidereal/sim/gun-looks";
import { ITEM_EFFECT_REVISION } from "@sidereal/content/item-effects";
import { rollEffects } from "@sidereal/sim/item-effects";
import { hasSilencer } from "./gun-looks";
import { bindPickedUp } from "./item-binding";
import { itemDefinitions, commitPin } from "./item-definitions";
import { visibleItemIds } from "./item-definition-views";
import { recordLifecycleEvent } from "./lifecycle";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const fail = (message: string): never => {
  throw new SenderError(message);
};

export interface RollRequest {
  itemId: string;
  definitionId: string;
  /** The level of the place, the enemy or the maker. */
  level: number;
  source: RollSource;
  /** What made the item, with the number of the item within it. The same event never makes two. */
  event: string;
  /** Who got it, for the receipt. */
  characterId?: string;
  /** Who made it. Their name stays on the item. */
  makerId?: string;
  /** Only for an operator and a shop, which sells a named quality. */
  quality?: ItemQuality;
  /** Custom Order: the stats its maker asked for, most wanted first. */
  ordered?: readonly ItemStat[];
  /** The source of a Unique gives it to `characterId`. */
  unique?: boolean;
}
/**
 * Roll a new item. Call it for everything that is made or found: a model that cannot roll, such as
 * a stack, is left as it is. A machine calls it when the job starts, not when somebody
 * takes the item out, so that cancelling cannot change the result.
 */
export function createRoll(ctx: Context, request: RollRequest) {
  const { itemId, definitionId, source, quality } = request;
  const unique = !!uniqueModel(definitionId);
  if (
    !ctx.db.itemRoll ||
    !(unique || rollModel(definitionId) || isDroneItemId(definitionId))
  )
    return;
  // Loot and machines never make a Unique. It comes from its source, by name.
  if (unique && source !== "test" && !request.unique) return;
  if (ctx.db.itemRoll.itemId.find(itemId)) fail("This item already has a roll");
  // A test copy disappears again, so it leaves no receipt.
  if (source !== "test") {
    if (unique) {
      const id = `${request.characterId}|${definitionId}`;
      if (!request.characterId) fail("A Unique needs somebody to get it");
      if (ctx.db.uniqueGrant.id.find(id))
        fail("This character already had this Unique");
      ctx.db.uniqueGrant.insert({
        id,
        itemId,
        grantedMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
    }
    if (ctx.db.itemOrigin.eventKey.find(request.event))
      fail("This event already made its item");
    ctx.db.itemOrigin.insert({
      eventKey: request.event,
      itemId,
      source,
      characterId: request.characterId ?? "",
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }
  const chain = ctx.db.itemRollChain.id.find(0),
    { seed, link } = chainStep(
      chain?.link ?? "",
      itemId,
      ctx.timestamp.microsSinceUnixEpoch,
    );
  if (chain) ctx.db.itemRollChain.id.update({ id: 0, link });
  else ctx.db.itemRollChain.insert({ id: 0, link });
  const roll = unique
    ? uniqueItem(definitionId, request.level, source)!
    : rollItem(
        seed,
        definitionId,
        request.level,
        source,
        quality ?? liveOdds[source],
        request.ordered,
      )!;
  const effects = rollEffects(
    seed,
    definitionId,
    roll.quality,
    roll.itemLevel,
    source,
  );
  if (effects.length)
    ctx.db.itemEffect?.insert({
      itemId,
      effectsJson: JSON.stringify(effects),
      ruleRevision: ITEM_EFFECT_REVISION,
    });
  return ctx.db.itemRoll.insert({
    itemId,
    definitionId,
    quality: roll.quality,
    itemLevel: roll.itemLevel,
    statsJson: JSON.stringify(roll.points),
    makerId: request.makerId ?? "",
    makerName: request.makerId
      ? (ctx.db.character.id.find(request.makerId)?.name ?? "")
      : "",
    source,
    // The original odds can replay ordinary rolls forever. Pin the selected
    // quality for custom odds, just like a shop choice, while replaying all stats.
    qualityChosen:
      !unique &&
      (!!quality ||
        ITEM_QUALITIES.some(
          (q) => liveOdds[source][q] !== QUALITY_ODDS[source][q],
        )),
    ruleRevision: ITEM_ROLL_REVISION,
    seed,
    rolledMicros: ctx.timestamp.microsSinceUnixEpoch,
    ...rollGunLook(seed, definitionId, source),
    silencerId: "",
    silencerSource: "",
    ordered: request.ordered?.join() ?? "",
  });
}
/** The item is gone for good, with its roll and its owner. Its receipt stays. */
export function forgetRoll(ctx: Pick<Context, "db">, itemId: string) {
  ctx.db.itemRoll?.itemId.delete(itemId);
  ctx.db.itemBinding?.itemId.delete(itemId);
  ctx.db.itemEffect?.itemId.delete(itemId);
}

export const itemRollProjection = t.row("VisibleItemRoll", {
  itemId: t.string().primaryKey(),
  definitionId: t.string(),
  quality: t.string(),
  itemLevel: t.u32(),
  statsJson: t.string(),
  makerName: t.string(),
  mark: t.u8(),
  skin: t.string(),
  silenced: t.bool(),
});
/** Rolls of the items the viewer can see. This view must not run at every step. Never the seed, the event or the maker's id. */
export function ownItemRolls(ctx: ReadContext) {
  return [...visibleItemIds(ctx)].flatMap((itemId) => {
    const r = ctx.db.itemRoll.itemId.find(itemId);
    return r
      ? [
          {
            itemId,
            definitionId: r.definitionId,
            quality: r.quality,
            itemLevel: r.itemLevel,
            statsJson: r.statsJson,
            makerName: r.makerName,
            mark: r.mark,
            skin: r.skin,
            silenced: hasSilencer(ctx.db, { id: itemId, ...r }),
          },
        ]
      : [];
  });
}

export const itemEffectProjection = t.row("VisibleItemEffect", {
  itemId: t.string().primaryKey(),
  effectsJson: t.string(),
});
/** Effects of the same items that `own_item_rolls` shows. */
export function ownItemEffects(ctx: ReadContext) {
  return [...visibleItemIds(ctx)].flatMap((itemId) => {
    const row = ctx.db.itemEffect.itemId.find(itemId);
    return row ? [{ itemId, effectsJson: row.effectsJson }] : [];
  });
}

/** Operator only: put one new rolled item in a character's bags. An empty quality is drawn. */
export function issueRolledItem(
  ctx: Context,
  args: {
    operationId: string;
    dryRun: boolean;
    characterId: string;
    definitionId: string;
    itemLevel: number;
    quality: string;
  },
) {
  requireShipOperator(ctx);
  const kind = args.dryRun ? "item-roll-issue-dry-run" : "item-roll-issue",
    request = JSON.stringify([
      args.characterId,
      args.definitionId,
      args.itemLevel,
      args.quality,
    ]);
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  if (args.quality && !isItemQuality(args.quality)) fail("Unknown quality");
  const unique = !!uniqueModel(args.definitionId);
  if (
    !unique &&
    !rollModel(args.definitionId) &&
    !isDroneItemId(args.definitionId)
  )
    fail("This model cannot have a roll");
  if (unique && args.quality) fail("The quality of a Unique is fixed");
  const actor = ctx.db.character.id.find(args.characterId),
    state = ctx.db.inventoryState.characterId.find(args.characterId);
  if (!actor || !state?.kitGranted)
    throw new SenderError("Character with an inventory required");
  const before = legacyInventorySnapshot(ctx, actor.id),
    defs = itemDefinitions(ctx),
    id = ctx.newUuidV4().toString(),
    definition = defs.stage(id, args.definitionId);
  const pockets = before.containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  const carried = (id: string, depth = 0): boolean => {
    const c = before.containers.find((c) => c.id === id);
    if (!c || depth > 6) return false;
    if (!c.parentItemId) return c.carried;
    const parent = before.items.find((i) => i.id === c.parentItemId);
    return (
      !!parent &&
      (!!parent.equipmentSlot || carried(parent.containerId, depth + 1))
    );
  };
  const item = {
    id,
    characterId: actor.id,
    definitionId: args.definitionId,
    containerId: "",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  };
  const spot =
    pockets &&
    before.containers
      .filter((c) => c.kind === "grid" && carried(c.id))
      .map((c) =>
        firstInventoryPlacement(
          { containers: before.containers, items: [...before.items, item] },
          defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          pockets.id,
          carryLimitOf(ctx.db, actor.id),
          id,
          c.id,
        ),
      )
      .find(Boolean);
  if (!spot) throw new SenderError("No room in the character's bags");
  let made: ReturnType<typeof createRoll>;
  if (!args.dryRun) {
    ctx.db.inventoryItem.insert({ grade: 1, ...item, ...spot });
    commitPin(ctx, defs, id);
    if (definition.storage)
      ctx.db.inventoryContainer.insert({
        id: ctx.newUuidV4().toString(),
        characterId: actor.id,
        parentItemId: id,
        kind: "grid",
        name: definition.name,
        width: definition.storage.width,
        height: definition.storage.height,
        maxMassKg: definition.storage.maxMassKg,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        shipId: actor.shipId,
        localX: 0,
        localY: 0,
        carried: false,
      });
    made = createRoll(ctx, {
      itemId: id,
      definitionId: args.definitionId,
      level: args.itemLevel,
      source: "found",
      event: `operator:${args.operationId}:0`,
      characterId: actor.id,
      quality: isItemQuality(args.quality) ? args.quality : undefined,
      unique,
    });
    bindPickedUp(ctx, actor.id, id);
    ctx.db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
    synchronizeLegacyInventory(ctx, actor.id, before);
    recordLifecycleEvent(
      ctx,
      {
        objectId: id,
        objectKind: "item",
        definitionRef: args.definitionId,
        frameId: spot.containerId,
      },
      "object.created",
      { causationId: args.operationId, actorId: actor.id },
      { reason: "item-roll-issue", quality: made!.quality },
    );
  }
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      dryRun: args.dryRun,
      definitionId: args.definitionId,
      ...(made
        ? {
            itemId: id,
            quality: made.quality,
            itemLevel: made.itemLevel,
            stats: made.statsJson,
          }
        : {}),
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** Operator only: roll every item again from its seed, and refuse with the ids that differ. */
export function checkItemRolls(ctx: Context) {
  requireShipOperator(ctx);
  const wrong: string[] = [];
  for (const row of ctx.db.itemRoll.iter()) {
    if (row.ruleRevision !== ITEM_ROLL_REVISION) continue;
    const again = uniqueModel(row.definitionId)
      ? uniqueItem(row.definitionId, row.itemLevel, row.source as RollSource)
      : rollItem(
          row.seed,
          row.definitionId,
          row.itemLevel,
          row.source as RollSource,
          row.qualityChosen && isItemQuality(row.quality)
            ? row.quality
            : QUALITY_ODDS[row.source as RollSource],
          (row.ordered || undefined)?.split(",") as ItemStat[] | undefined,
        );
    const effects = ctx.db.itemEffect.itemId.find(row.itemId);
    if (
      (effects &&
        effects.ruleRevision === ITEM_EFFECT_REVISION &&
        effects.effectsJson !==
          JSON.stringify(
            rollEffects(
              row.seed,
              row.definitionId,
              row.quality as ItemQuality,
              row.itemLevel,
              row.source as RollSource,
            ),
          )) ||
      again?.quality !== row.quality ||
      again.itemLevel !== row.itemLevel ||
      JSON.stringify(again.points) !== row.statsJson
    )
      wrong.push(row.itemId);
  }
  if (wrong.length)
    fail(
      `${wrong.length} item(s) do not match their seed: ${wrong.slice(0, 20).join(", ")}`,
    );
}
