/**
 * Field Bench (#1465): somebody kneels down and makes a small thing out of their bag. The world step
 * ends the work when they move, are hit or go away; the goods change hands only at the end, in one
 * inventory transaction, so work that stopped costs nothing.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { fieldRecipe } from "@sidereal/content/field-bench";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { waitSeconds } from "@sidereal/sim/medkit-use";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { FIELD_BENCH, abilityKey, hasTalent, showCue } from "./ability-state";
import { activeCharacterFor } from "./active-character";
import { isDead } from "./combat-damage";
import { access, transaction } from "./inventory";
import { changePack, checkPack } from "./pack-goods";
import { payBatches } from "./progression";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Mutation = { expectedRevision: bigint; operationId: string };
type Work = NonNullable<
  ReturnType<Context["db"]["fieldWork"]["characterId"]["find"]>
>;
/** The client asks for the end; it has this long after the work is done. */
const COLLECT_MICROS = 10_000_000n;

function fail(message: string): never {
  throw new SenderError(message);
}
const hitsOf = ({ db }: Context, id: string) =>
  db.characterVitals.characterId.find(id)?.hitSequence ?? 0n;
function end({ db }: Context, id: string) {
  db.fieldWork.characterId.delete(id);
  db.abilityCue.key.delete(abilityKey(id, FIELD_BENCH));
}
/** On their feet and with nothing else to do. */
function handsFree({ db }: Context, id: string) {
  return !(
    db.evaBody.characterId.find(id) ||
    db.couchSeat.characterId.find(id) ||
    db.constructionPilotSeat.characterId.find(id) ||
    db.constructionTraversal.characterId.find(id) ||
    db.constructionStairWalk.characterId.find(id) ||
    db.medkitUse.characterId.find(id) ||
    db.handRepair.characterId.find(id)
  );
}
function stillAtIt(ctx: Context, work: Work) {
  const actor = ctx.db.character.id.find(work.characterId);
  return (
    !!actor?.connected &&
    !isDead(ctx, actor.id) &&
    actor.shipId === work.shipId &&
    Math.hypot(actor.localX - work.x, actor.localY - work.y) <=
      ABILITY_RULES.fieldSlackM &&
    hitsOf(ctx, actor.id) === work.hits &&
    handsFree(ctx, actor.id)
  );
}

/** `step`: "begin", then "finish" when the time is over, or "cancel". */
export function workAtFieldBench(
  ctx: Context,
  args: Mutation & { productId: string; step: string },
) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor?.connected) fail("Connected character required");
  if (args.step === "cancel") return end(ctx, actor.id);
  if (!hasTalent(db, actor.id, FIELD_BENCH)) fail("Learn Field Bench first");
  const recipe = fieldRecipe(args.productId);
  if (!recipe) fail("This needs a bench");
  const change = {
    ...Object.fromEntries(
      Object.entries(recipe.inputs).map(([id, n]) => [id, -n]),
    ),
    [recipe.id]: recipe.output,
  };
  const work = db.fieldWork.characterId.find(actor.id);
  if (args.step === "begin") {
    if (work) fail("Finish this work first");
    if (!handsFree(ctx, actor.id)) fail("Stand on your feet to work");
    const bag = access(ctx);
    if (!bag) fail("Your bag is not here");
    checkPack(ctx, bag, change);
    db.fieldWork.insert({
      ...{ characterId: actor.id, productId: recipe.id },
      ...{ shipId: actor.shipId, x: actor.localX, y: actor.localY },
      hits: hitsOf(ctx, actor.id),
      finishMicros: now + BigInt(recipe.ms) * 1000n,
    });
    showCue(ctx, actor.id, FIELD_BENCH, recipe.ms + 1000, recipe.id);
    return;
  }
  if (args.step !== "finish") fail("Unknown step");
  if (!work || work.productId !== recipe.id || !stillAtIt(ctx, work)) {
    end(ctx, actor.id);
    fail("Your work stopped. Stand still, and do not get hit");
  }
  if (now < work.finishMicros)
    fail(`Ready in ${waitSeconds(work.finishMicros, now)} s`);
  transaction(ctx, args, FIELD_BENCH, [recipe.id], (a) =>
    changePack(ctx, a, change, FIELD_BENCH, (id) =>
      id === recipe.id ? CRAFTED_ITEM_SOURCE : undefined,
    ),
  );
  end(ctx, actor.id);
  payBatches(
    ctx,
    actor.id,
    recipe.id,
    inventoryDefinition(recipe.id).name.toLowerCase(),
    [{ atMicros: now, count: 1 }],
    now,
  );
}

/** World step: whoever moved, was hit or left stops. */
export function stepFieldWork(ctx: Context) {
  if (!ctx.db.fieldWork.count()) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const work of [...ctx.db.fieldWork.iter()])
    if (now > work.finishMicros + COLLECT_MICROS || !stillAtIt(ctx, work))
      end(ctx, work.characterId);
}
