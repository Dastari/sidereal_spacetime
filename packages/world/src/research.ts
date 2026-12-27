import {
  STATION_PATTERNS,
  stationPattern,
} from "@sidereal/content/station-patterns";
import { technologyLimit } from "@sidereal/content/technology";
/**
 * The research desk of a station (#465): a spare piece of an armour set, some material and time make
 * its blueprint, and the blueprint makes new pieces. Rules and bills: `@sidereal/content/research`.
 * Reach, level, material and time are checked here; what is ready waits at the desk. The same desk
 * teaches the plans for ship parts of a better technology (`@sidereal/content/part-plans`).
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Bill } from "@sidereal/content/industry-core";
import type { ItemStat } from "@sidereal/content/item-rolls";
import {
  PART_PLANS,
  partPlan,
  PLAN_STUDY,
  teachesPlan,
} from "@sidereal/content/part-plans";
import {
  blueprint,
  blueprintOf,
  canStudy,
  isOrder,
  madeLevel,
  makeMicros,
  orderBill,
  pieceBill,
  RESEARCH_LEVEL,
  STUDY_BILL,
  studyMicros,
  LAB,
} from "@sidereal/content/research";
import { TECHNOLOGY_LEVEL } from "@sidereal/content/technology";
import { researchDesk } from "@sidereal/sim/research-desk";
import { canReachStationFixture } from "@sidereal/sim/station-armoury";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { CUSTOM_ORDER, hasTalent } from "./ability-state";
import { activeCharacterFor } from "./active-character";
import { isTestCopy } from "./armoury";
import { creditHullPlanResearch } from "./hull-plans";
import type world from "./index";
import { transaction } from "./inventory";
import { characterLevel } from "./item-gear";
import { carriedItems } from "./law-case";
import { spendItemUnit } from "./medkit-use";
import { changePack } from "./pack-goods";
import { spareShipParts, useSparePart } from "./spare-ship-parts";
import { deliver } from "./station-shops";
import { stationFrame, stationPlaceOf } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Mutation = { expectedRevision: bigint; operationId: string };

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
  return { actor, stationId: place.stationId };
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

/** Takes the whole bill out of the bags, or says what is missing. */
const pay = (ctx: Context, a: Parameters<typeof changePack>[1], bill: Bill) =>
  changePack(
    ctx,
    a,
    Object.fromEntries(Object.entries(bill).map(([id, n]) => [id, -n])),
    "research",
  );
function begin(
  ctx: Context,
  characterId: string,
  job: {
    kind: "study" | "make";
    targetId: string;
    level: number;
    ordered: string;
  },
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
  const { actor } = atDesk(ctx);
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
    pay(ctx, a, STUDY_BILL);
    spendItemUnit(
      ctx,
      item,
      { causationId: a.causationId!, actorId: actor.id },
      "research",
    );
    begin(
      ctx,
      actor.id,
      { kind: "study", targetId: plan.id, level: 0, ordered: "" },
      studyMicros(),
    );
  });
}
/** Take a ship part apart to learn a plan. It lies in a docked ship of theirs, or waits at the station. */
export function startPlanStudy(
  ctx: Context,
  args: Mutation & { planId: string; partId: string },
) {
  const { actor, stationId } = atDesk(ctx),
    { planId, partId } = args;
  transaction(ctx, args, "research-study", [planId, partId], (a) => {
    free(ctx, actor.id);
    const pattern = stationPattern(planId);
    if (pattern) {
      if (ctx.db.characterBlueprint.id.find(knownId(actor.id, planId)))
        fail("You know this pattern already");
      const spare = spareShipParts(ctx, actor, stationId).find(
        (p) => p.id === partId && p.definitionId === pattern.sample,
      );
      if (!spare) fail("Bring the sample for this station pattern to the desk");
      pay(ctx, a, STUDY_BILL);
      useSparePart(ctx, actor, spare, a.causationId!);
      begin(
        ctx,
        actor.id,
        { kind: "study", targetId: planId, level: 0, ordered: "" },
        studyMicros(),
      );
      return;
    }
    const plan = partPlan(planId);
    if (!plan || plan.technology > technologyLimit())
      fail("Nobody teaches this plan yet");
    const { technology } = plan,
      { bill, micros } = PLAN_STUDY[technology];
    if (characterLevel(ctx, actor.id) < TECHNOLOGY_LEVEL[technology])
      fail(
        `Technology ${technology} needs level ${TECHNOLOGY_LEVEL[technology]}`,
      );
    if (ctx.db.characterBlueprint.id.find(knownId(actor.id, planId)))
      fail("You know this plan already");
    const part = spareShipParts(ctx, actor, stationId).find(
      (p) => p.id === partId && teachesPlan(plan, p.definitionId),
    );
    if (!part)
      fail("Bring a spare part of this kind in a docked ship of yours");
    pay(ctx, a, bill);
    useSparePart(ctx, actor, part, a.causationId!);
    begin(
      ctx,
      actor.id,
      { kind: "study", targetId: planId, level: 0, ordered: "" },
      micros,
    );
  });
}
/** One piece of a set whose blueprint they know. With Custom Order they also name its stats. */
export function startMaking(
  ctx: Context,
  args: Mutation & { definitionId: string; stats?: readonly string[] },
) {
  const { actor } = atDesk(ctx),
    { stats } = args,
    ordered = stats?.join() ?? "";
  if (stats) {
    if (!hasTalent(ctx.db, actor.id, CUSTOM_ORDER))
      fail("Learn Custom Order first");
    if (!isOrder(args.definitionId, stats))
      fail("Choose the stats of this piece first");
  }
  const request = [args.definitionId, ...(stats ? [ordered] : [])];
  transaction(ctx, args, "research-make", request, (a) => {
    free(ctx, actor.id);
    const plan = blueprintOf(args.definitionId),
      bill = pieceBill(args.definitionId);
    if (
      !plan ||
      !bill ||
      !ctx.db.characterBlueprint.id.find(knownId(actor.id, plan.id))
    )
      fail("You have no blueprint for this");
    pay(ctx, a, stats ? orderBill(bill) : bill);
    begin(
      ctx,
      actor.id,
      {
        kind: "make",
        targetId: args.definitionId,
        level: madeLevel(characterLevel(ctx, actor.id)),
        ordered,
      },
      makeMicros(),
    );
  });
}
export function collectResearch(ctx: Context, args: Mutation) {
  const { actor } = atDesk(ctx);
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
          ...(job.ordered && {
            ordered: job.ordered.split(",") as ItemStat[],
          }),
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
        creditHullPlanResearch(ctx, actor.id, LAB.data);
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
      .filter(
        (id) => !!blueprint(id) || !!partPlan(id) || !!stationPattern(id),
      ),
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
/** The spare parts that the desk could take apart, for somebody at a station. */
export function ownSpareShipParts(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlaceOf(ctx, actor.id);
  if (!place) return [];
  return spareShipParts(ctx, actor, place.stationId)
    .filter(
      (p) =>
        STATION_PATTERNS.some((pattern) => pattern.sample === p.definitionId) ||
        PART_PLANS.some((plan) => teachesPlan(plan, p.definitionId)),
    )
    .map(({ id, definitionId, place }) => ({ id, definitionId, place }));
}
