/**
 * The research desk of a station (#465): a spare piece of an armour set, some material and time make
 * its blueprint, and the blueprint makes new pieces. Rules and bills: `@sidereal/content/research`.
 * Reach, level, material and time are checked here; what is ready waits at the desk.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Bill } from "@sidereal/content/industry-core";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  blueprint,
  blueprintOf,
  canStudy,
  madeLevel,
  MAKE_MICROS,
  pieceBill,
  RESEARCH_LEVEL,
  STUDY_BILL,
  STUDY_MICROS,
  STUDY_RESEARCH_DATA,
} from "@sidereal/content/research";
import { researchDesk } from "@sidereal/sim/research-desk";
import { canReachStationFixture } from "@sidereal/sim/station-armoury";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { activeCharacterFor } from "./active-character";
import { isTestCopy } from "./armoury";
import { creditHullPlanResearch } from "./hull-plans";
import type world from "./index";
import { transaction } from "./inventory";
import { characterLevel } from "./item-gear";
import { carriedItems } from "./law-case";
import { spendItemUnit } from "./medkit-use";
import { deliver } from "./station-shops";
import { stationFrame, stationPlaceOf } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Mutation = { expectedRevision: bigint; operationId: string };
type Cause = { causationId: string; actorId: string };

function fail(message: string): never {
  throw new SenderError(message);
}
const knownId = (characterId: string, blueprintId: string) =>
  `${characterId}|${blueprintId}`;

function atDesk(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  const place = stationPlaceOf(ctx, actor.id),
    desk = place && researchDesk(place.station);
  if (
    !place ||
    !desk ||
    !canReachStationFixture(
      stationFrame(ctx, place, place),
      place.stationId,
      place,
      desk,
    )
  )
    fail("Step up to the research desk");
  if (characterLevel(ctx, actor.id) < RESEARCH_LEVEL)
    fail(`Research needs level ${RESEARCH_LEVEL}`);
  return actor;
}
/** In the bags, not worn, and the character's own. */
const spare = (
  ctx: Context,
  characterId: string,
  wants: (definitionId: string) => boolean,
) =>
  carriedItems(ctx.db, characterId, wants).filter(
    (i) => !i.equipmentSlot && !isTestCopy(ctx, i.id),
  );

function pay(ctx: Context, characterId: string, bill: Bill, cause: Cause) {
  for (const [id, units] of Object.entries(bill)) {
    const stacks = spare(ctx, characterId, (d) => d === id);
    let left = units - stacks.reduce((n, i) => n + (i.quantity ?? 1), 0);
    if (left > 0) fail(`${left} more ${inventoryDefinition(id).name} needed`);
    left = units;
    for (const { id: itemId } of stacks)
      for (let row; left > 0 && (row = ctx.db.inventoryItem.id.find(itemId));) {
        spendItemUnit(ctx, row, cause, "research");
        left--;
      }
  }
}
function begin(
  ctx: Context,
  characterId: string,
  job: { kind: "study" | "make"; targetId: string; level: number },
  takesMicros: bigint,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  ctx.db.researchJob.insert({
    ...job,
    characterId,
    id: ctx.newUuidV4().toString(),
    startedMicros: now,
    readyMicros: now + takesMicros,
  });
}
const free = (ctx: Context, characterId: string) => {
  if (ctx.db.researchJob.characterId.find(characterId))
    fail("The desk still works for you. Collect that first");
};

/** Take one piece apart to learn its whole set. */
export function startStudy(ctx: Context, args: Mutation & { itemId: string }) {
  const actor = atDesk(ctx);
  transaction(ctx, args, "research-study", [args.itemId], (a) => {
    free(ctx, actor.id);
    const item = spare(ctx, actor.id, canStudy).find(
        (i) => i.id === args.itemId,
      ),
      plan = item && blueprintOf(item.definitionId);
    if (!item || !plan)
      fail("Bring a spare piece of the set, not one you wear");
    if (ctx.db.characterBlueprint.id.find(knownId(actor.id, plan.id)))
      fail("You know this blueprint already");
    const cause = { causationId: a.causationId!, actorId: actor.id };
    pay(ctx, actor.id, STUDY_BILL, cause);
    spendItemUnit(ctx, item, cause, "research");
    begin(
      ctx,
      actor.id,
      { kind: "study", targetId: plan.id, level: 0 },
      STUDY_MICROS,
    );
  });
}
/** One piece of a set whose blueprint they know. */
export function startMaking(
  ctx: Context,
  args: Mutation & { definitionId: string },
) {
  const actor = atDesk(ctx);
  transaction(ctx, args, "research-make", [args.definitionId], (a) => {
    free(ctx, actor.id);
    const plan = blueprintOf(args.definitionId),
      bill = pieceBill(args.definitionId);
    if (
      !plan ||
      !bill ||
      !ctx.db.characterBlueprint.id.find(knownId(actor.id, plan.id))
    )
      fail("You have no blueprint for this");
    pay(ctx, actor.id, bill, {
      causationId: a.causationId!,
      actorId: actor.id,
    });
    begin(
      ctx,
      actor.id,
      {
        kind: "make",
        targetId: args.definitionId,
        level: madeLevel(characterLevel(ctx, actor.id)),
      },
      MAKE_MICROS,
    );
  });
}
export function collectResearch(ctx: Context, args: Mutation) {
  const actor = atDesk(ctx);
  transaction(ctx, args, "research-collect", [], (a) => {
    const job = ctx.db.researchJob.characterId.find(actor.id);
    if (!job) fail("Nothing of yours is on the desk");
    if (ctx.timestamp.microsSinceUnixEpoch < job.readyMicros)
      fail("This is not ready yet");
    if (job.kind === "make")
      deliver(
        ctx,
        a,
        { definitionId: job.targetId, level: job.level },
        1,
        `research:${job.id}`,
        false,
        {
          itemSource: CRAFTED_ITEM_SOURCE,
          rollSource: "crafted",
          reason: "made",
          makerId: actor.id,
        },
      );
    else {
      const id = knownId(actor.id, job.targetId);
      if (!ctx.db.characterBlueprint.id.find(id)) {
        ctx.db.characterBlueprint.insert({
          id,
          characterId: actor.id,
          blueprintId: job.targetId,
          learnedMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
        creditHullPlanResearch(ctx, actor.id, STUDY_RESEARCH_DATA);
      }
    }
    ctx.db.researchJob.characterId.delete(actor.id);
  });
}

export function ownResearch(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const blueprints = [
      ...ctx.db.characterBlueprint.by_character.filter(actor.id),
    ]
      .map((b) => b.blueprintId)
      .filter((id) => !!blueprint(id)),
    job = ctx.db.researchJob.characterId.find(actor.id);
  if (!blueprints.length && !job) return [];
  return [
    {
      characterId: actor.id,
      blueprints,
      kind: job?.kind ?? "",
      targetId: job?.targetId ?? "",
      level: job?.level ?? 0,
      startedMicros: job?.startedMicros ?? 0n,
      readyMicros: job?.readyMicros ?? 0n,
    },
  ];
}
