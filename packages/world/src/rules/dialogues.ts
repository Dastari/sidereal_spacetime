import { captainPlace } from "../captain-places";
import { captainTalk } from "../captain-talk";
import { remember, masterOf } from "../captain-memory";
import { stationReach } from "../station-visit";
import { DESK_REACH_M } from "@sidereal/content/station-shop-layout";
/**
 * Talks with the people of a station (#879). The server picks the opening, shows one node and the
 * answers this player may see, and does what an answer does. The client only sends a number. Each
 * player has a talk of their own, so several can talk with the same person.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import { SenderError } from "spacetimedb/server";
import type world from "../index";
import { npcIn, npcProfile } from "@sidereal/content/npcs";
import { stationShop } from "@sidereal/content/station-shops";
import {
  explainNode,
  explainOpening,
  explanationLines,
  fillNames,
  offeredChoices,
  canTakeQuest,
  openingOf,
  opensShop,
  SHELVES,
  TALK_END,
  type Action,
  type Dialogue,
} from "@sidereal/scripting/rules";
import {
  TALK_START_M,
  TALK_LEAVE_M,
  canGoOnTalking,
  canStartTalk,
  npcPlaces,
} from "@sidereal/sim/npc-places";
import { stationEvacuated } from "../station-state";
import { shelvesTold } from "@sidereal/sim/station-economy";
import { activeCharacterFor } from "../active-character";
import { isDead } from "../combat-damage";
import { reachNow } from "../seat-reach";
import { deliveriesOf, stockedShelves } from "../station-economy";
import { stationPlaceOf } from "../station-visit";
import { watchCaseOf } from "../station-watch";
import { runAction } from "./actions";
import { knowsStation, workVisibility } from "./work-visibility";
import {
  dialogueOf,
  pinned,
  readableQuests,
  runningQuest,
  writeTrace,
} from "./definitions";
import { factsOf, type Context } from "./facts";
import { questEvent, questOfferOf } from "./quests";
import { refreshStationWork } from "./work";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type TalkRow = NonNullable<
  ReturnType<Context["db"]["activeDialogue"]["characterId"]["find"]>
>;
const SILENT = "They have nothing to say to you";

function ownBody(ctx: Context) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  if (!own) throw new SenderError("No active character");
  return own;
}
const act = (
  ctx: Context,
  row: Pick<TalkRow, "characterId" | "stationId" | "npcId">,
  actions: readonly Action[] = [],
) => {
  for (const action of actions)
    runAction(ctx, action, row.characterId, row.stationId, row.npcId);
};
const talkFacts = (
  ctx: Context,
  row: Pick<TalkRow, "characterId" | "stationId" | "npcId">,
) => factsOf(ctx, row.characterId, row.stationId, row.npcId);

/** Everybody has the name that the plan of their own station gives them. */
function nameOf(
  ctx: Context,
  { characterId, npcId }: Pick<TalkRow, "characterId" | "npcId">,
) {
  const plan = stationPlaceOf(ctx, characterId)?.station.plan;
  return (
    ((plan && npcIn(plan, npcId)) ?? npcProfile(npcId))?.name ?? "Somebody"
  );
}

/** What this counter is out of, and when the ship with more comes (#1438): the same numbers as in the
 * window of the shop. */
function withShelves(
  ctx: Context,
  { stationId, npcId }: Pick<TalkRow, "stationId" | "npcId">,
  text: string,
) {
  const token = `{${SHELVES}}`;
  if (!text.includes(token)) return text;
  const at = npcProfile(npcId)?.at,
    shop = at?.shopId && stationShop(at.shopId, at.planId);
  return text
    .replace(
      token,
      shop
        ? shelvesTold(
            shop,
            stockedShelves(ctx, stationId, shop.planId).filter(
              (shelf) => shelf.shop.id === shop.id,
            ),
            deliveriesOf(ctx, stationId),
            ctx.timestamp.microsSinceUnixEpoch,
          )
        : "",
    )
    .trim();
}
/** Recheck a pinned conversation as well as new answers. The client sends
 * the original choice number, so never renumber a filtered saved row. */
function visibleTalk(ctx: ReadContext, row: TalkRow, dialogue?: Dialogue) {
  if (!knowsStation(ctx, row.owner, row.stationId)) return;
  const access = workVisibility(ctx, row.owner);
  const offer = questOfferOf(ctx, row.offer);
  if ((row.offer && !offer) || !access.text(row.text)) return;
  let rules: ReturnType<typeof readableQuests> | undefined;
  const allowed = (id: string) => {
    const q = (rules ??= readableQuests(ctx)).find((q) => q.id === id);
    return !!q && access.quest(q.rule);
  };
  const node = dialogue?.nodes[row.node];
  const choices = row.choices.filter((c) => {
    if (![c.text, c.locked, c.hintText].every(access.text)) return false;
    const choice = node?.choices.find((o) => o.id === row.choiceIds[c.n - 1]);
    const next = choice && dialogue?.nodes[choice.go];
    if (
      next &&
      (!access.text(next.text) || (next.quest && !allowed(next.quest)))
    )
      return false;
    return !choice?.do?.some(
      (a) =>
        (a.do === "start-quest" || a.do === "finish-quest") &&
        !allowed(a.quest),
    );
  });
  return { choices, offer };
}

/** The row for a node as this player sees it now. */
function shown(
  ctx: Context,
  row: Pick<
    TalkRow,
    | "characterId"
    | "owner"
    | "stationId"
    | "npcId"
    | "ref"
    | "node"
    | "startedMicros"
  > & { serial?: bigint },
  dialogue: Dialogue,
  shop = false,
): TalkRow {
  const node = dialogue.nodes[row.node]!,
    offered = offeredChoices(node, talkFacts(ctx, row));
  return {
    ...row,
    serial: (row.serial ?? 0n) + 1n,
    text: fillNames(withShelves(ctx, row, node.text), {
      player: ctx.db.character.id.find(row.characterId)!.name,
      speaker: nameOf(ctx, row),
    }),
    mood: node.mood ?? "neutral",
    choices: offered.map(({ choice, locked }, i) => ({
      n: i + 1,
      kind: choice.kind,
      text: choice.text,
      locked: locked ?? "",
      hint: choice.hint ?? "",
      hintText: choice.hintText ?? "",
    })),
    choiceIds: offered.map(({ choice }) => choice.id),
    // Only where one of these answers would open it too.
    shop: shop && offered.some((o) => !o.locked && opensShop(o.choice)),
    offer: (node.quest && runningQuest(ctx, node.quest)?.ref) || "",
  };
}

export function startTalk(ctx: Context, { npcId }: { npcId: string }) {
  const own = ownBody(ctx),
    place = stationPlaceOf(ctx, own.id),
    npc = place && npcPlaces(place.station).get(npcId);
  const merchant = place && captainPlace(ctx, place, npcId);
  if (
    !place ||
    place.hangarId ||
    !knowsStation(ctx, own.owner, place.stationId) ||
    !(merchant
      ? merchant.room === place.room &&
        stationReach(ctx, place, merchant, TALK_START_M)
      : npc && canStartTalk(npc, place))
  )
    throw new SenderError("Stand closer to talk");
  const { stationId } = place;
  // As for everything at a counter: from a seat, but not lying down.
  if (reachNow(ctx, own.id, "talk", TALK_START_M) === undefined)
    throw new SenderError("Stand up first");
  if (isDead(ctx, own.id) || watchCaseOf(ctx, own.id, stationId)?.attacked)
    throw new SenderError("Nobody talks to you now");
  if (stationEvacuated(ctx, stationId))
    throw new SenderError("Everybody is on the way out. Talk to them later");
  const one = captainTalk(ctx, npcId, own.id) ?? dialogueOf(ctx, npcId);
  if (!one) throw new SenderError(SILENT);
  // First, so that a quest which only asked for this talk can be handed in within it.
  questEvent(ctx, own.id, { kind: "talk", person: npcId });
  const who = { characterId: own.id, owner: own.owner, stationId, npcId },
    facts = talkFacts(ctx, who),
    opening = openingOf(one.rule, facts);
  if (!opening) throw new SenderError(SILENT);
  const node = opening.go,
    why = explanationLines(explainOpening(one.rule, facts)).join("\n");
  act(ctx, who, one.rule.nodes[node]!.do);
  // Return visits put goods first only where the desk can serve the player.
  const deskReach =
    opening.quiet && npc?.shopId
      ? reachNow(ctx, own.id, "screen", DESK_REACH_M)
      : undefined;
  const old = ctx.db.activeDialogue.characterId.find(own.id),
    row = shown(
      ctx,
      {
        ...who,
        ref: one.ref,
        node,
        startedMicros: ctx.timestamp.microsSinceUnixEpoch,
        serial: old?.serial,
      },
      one.rule,
      deskReach !== undefined &&
        npc?.desks.some(
          ([x, y]) => Math.hypot(x - place.x, y - place.y) <= deskReach,
        ),
    );
  if (old) ctx.db.activeDialogue.characterId.update(row);
  else ctx.db.activeDialogue.insert(row);
  writeTrace(ctx, {
    kind: "fired",
    ref: one.ref,
    characterId: own.id,
    stationId,
    state: npcId,
    next: node,
    text: why,
  });
}

export function chooseDialogue(
  ctx: Context,
  { serial, choice: n }: { serial: bigint; choice: number },
) {
  const own = ownBody(ctx),
    row = ctx.db.activeDialogue.characterId.find(own.id);
  // The second press of a quick double click, or an answer that came late: nothing to say about it.
  if (!row || row.serial !== serial) return;
  const merchant = captainTalk(ctx, row.npcId, own.id);
  const dialogue =
      merchant?.ref === row.ref
        ? merchant.rule
        : pinned(ctx, "dialogue", row.ref),
    node = dialogue?.nodes[row.node];
  if (!dialogue || !node || stopReason(ctx, row)) return endOf(ctx, own.id);
  const id = row.choiceIds[n - 1],
    offered = offeredChoices(node, talkFacts(ctx, row)).find(
      ({ choice }) => choice.id === id,
    );
  if (!id) throw new SenderError("There is no such answer");
  if (!visibleTalk(ctx, row, dialogue)?.choices.some((c) => c.n === n))
    return endOf(ctx, own.id);

  if (!offered || offered.locked !== undefined) {
    // What it asked for has changed since it was shown, or it never was possible.
    writeTrace(ctx, {
      kind: "asked",
      ref: row.ref,
      characterId: own.id,
      stationId: row.stationId,
      state: row.node,
      next: "",
      text: explanationLines(
        explainNode(dialogue, row.node, talkFacts(ctx, row)),
      ).join("\n"),
    });
    ctx.db.activeDialogue.characterId.update(shown(ctx, row, dialogue));
    return;
  }
  const { choice } = offered;
  if (merchant && choice.id === "offer")
    remember(ctx, row.npcId, own.id, "offer");
  act(ctx, row, choice.do);
  // Taken or handed in: the mark over their head follows at once.
  if (choice.kind === "quest") refreshStationWork(ctx, own.id);
  if (opensShop(choice))
    return void ctx.db.activeDialogue.characterId.update(
      shown(ctx, row, dialogue, true),
    );
  if (choice.go === TALK_END) return endOf(ctx, own.id);
  act(ctx, row, dialogue.nodes[choice.go]!.do);
  ctx.db.activeDialogue.characterId.update(
    shown(ctx, { ...row, node: choice.go }, dialogue),
  );
}
/**
 * Work was taken, paid or given up beside the talk: on the board of the shop, or in the quest log. An
 * answer that asks for it again goes, and an offer that is no longer one ends in a new beginning.
 */
export function refreshTalk(ctx: Context) {
  const own = activeCharacterFor(ctx.db, ctx.sender),
    row = own && ctx.db.activeDialogue.characterId.find(own.id),
    dialogue = row && pinned(ctx, "dialogue", row.ref),
    node = dialogue?.nodes[row!.node];
  if (!row || !dialogue || !node) return;
  if (stopReason(ctx, row)) return endOf(ctx, row.characterId);
  const facts = talkFacts(ctx, row),
    over = offeredChoices(node, facts).some(({ choice }) =>
      choice.do?.some(
        (action) =>
          (action.do === "start-quest" &&
            !canTakeQuest(facts.quest(action.quest))) ||
          (action.do === "finish-quest" &&
            facts.quest(action.quest) !== "ready"),
      ),
    ),
    opening = over ? openingOf(dialogue, facts) : undefined;
  if (over && !opening) return endOf(ctx, row.characterId);
  if (opening) act(ctx, row, dialogue.nodes[opening.go]!.do);
  const next = shown(
    ctx,
    { ...row, node: opening?.go ?? row.node },
    dialogue,
    row.shop,
  );
  if (opening || next.choiceIds.join() !== row.choiceIds.join())
    ctx.db.activeDialogue.characterId.update(next);
}
const endOf = (ctx: Context, characterId: string) =>
  void ctx.db.activeDialogue.characterId.delete(characterId);
export const endTalk = (ctx: Context) => endOf(ctx, ownBody(ctx).id);

/** Why this talk cannot go on. */
function stopReason(ctx: Context, row: TalkRow) {
  const body = ctx.db.character.id.find(row.characterId),
    place = body?.connected ? stationPlaceOf(ctx, row.characterId) : undefined;
  if (
    place?.stationId !== row.stationId ||
    place.hangarId ||
    isDead(ctx, row.characterId) ||
    stationEvacuated(ctx, row.stationId) ||
    !knowsStation(ctx, row.owner, row.stationId)
  )
    return "gone";
  if (masterOf(row.npcId)) {
    const spot = captainPlace(
      { db: ctx.db, sender: row.owner },
      place,
      row.npcId,
    );
    return spot &&
      spot.room === place.room &&
      stationReach(ctx, place, spot, TALK_LEAVE_M) &&
      (ctx.db.characterVitals.characterId.find(row.characterId)
        ?.lastDamageMicros ?? 0n) <= row.startedMicros
      ? undefined
      : "gone";
  }
  const npc = npcPlaces(place.station).get(row.npcId);
  if (!npc || !canGoOnTalking(npc, place)) return "too far";
  const hurt =
    ctx.db.characterVitals.characterId.find(row.characterId)
      ?.lastDamageMicros ?? 0n;
  return hurt > row.startedMicros ? "hurt" : undefined;
}
/** Once per world step for a station with people on it. */
export function stepTalks(ctx: Context, stationId: string) {
  // Older test databases have no such table.
  if (!ctx.db.activeDialogue) return;
  for (const row of [...ctx.db.activeDialogue.by_station.filter(stationId)])
    if (stopReason(ctx, row)) endOf(ctx, row.characterId);
}
export const leaveTalk = (ctx: Context, characterId: string) =>
  void ctx.db.activeDialogue?.characterId.delete(characterId);
export function leaveTalks(ctx: Context, owner: TalkRow["owner"]) {
  for (const row of [...(ctx.db.activeDialogue?.by_owner.filter(owner) ?? [])])
    endOf(ctx, row.characterId);
}

/** The node the caller is in. Names of nodes and answers, and what they do, stay on the server. */
export function ownDialogue(ctx: ReadContext) {
  const own = activeCharacterFor(ctx.db, ctx.sender),
    row = own && ctx.db.activeDialogue.characterId.find(own.id);
  // What the talk began with: it may have been replaced since then.
  const rule = row && pinned(ctx, "dialogue", row.ref);
  const visible = row && visibleTalk(ctx, row, rule ?? undefined);
  return row && visible
    ? [
        {
          npcId: row.npcId,
          startedMicros: row.startedMicros,
          serial: row.serial,
          text: row.text,
          mood: row.mood,
          choices: visible.choices,
          shop: row.shop,
          offer: visible.offer,
          music: rule?.music ?? "",
          cue: rule?.nodes[row.node]?.cue ?? "",
        },
      ]
    : [];
}
