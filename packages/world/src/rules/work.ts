/**
 * Who on a station has work for a player (#879). The people show it themselves: a mark over the head, a
 * pin on the station map and a line in the quest log. What is not offered yet is not sent.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "../index";
import { canTakeQuest } from "@sidereal/scripting/rules";
import { caseAt } from "../law-case";
import { haulPeople, type HaulOffers } from "../station-hauls";
import { orderPeople } from "../station-orders";
import { stationPlaceOf } from "../station-visit";
import { activeCharacterIdFor } from "../active-character";
import { knowsStation, workVisibility } from "./work-visibility";
import { readableQuests, runningQuests } from "./definitions";
import { factsOf, type Context } from "./facts";
import { questStateOf } from "./quests";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

interface Entry {
  npcId: string;
  name: string;
  ready: boolean;
}
const same = (a: readonly Entry[], b: readonly Entry[]) =>
  a.length === b.length &&
  a.every(
    (one, i) =>
      one.npcId === b[i]!.npcId &&
      one.name === b[i]!.name &&
      one.ready === b[i]!.ready,
  );

/** Only the public offers and definitions are common during this one read
 * pass. Each visitor still has their own restrictions, quest state and cargo. */
interface Offers {
  quests?: ReturnType<typeof runningQuests>;
  orders: Map<string, Entry[]>;
  hauls: HaulOffers;
}

/** Looks again for one player. Writes only when something is different. */
export function refreshStationWork(
  ctx: Context,
  characterId: string,
  offers?: Offers,
) {
  if (!ctx.db.stationWork) return;
  const old = ctx.db.stationWork.characterId.find(characterId),
    place = stationPlaceOf(ctx, characterId),
    owner = ctx.db.character.id.find(characterId)?.owner;
  if (!place || !owner || !knowsStation(ctx, owner, place.stationId)) {
    if (old) ctx.db.stationWork.characterId.delete(characterId);
    return;
  }
  const { stationId } = place,
    visibility = workVisibility(ctx, owner),
    here = `${place.station.plan.id}.`,
    // Until they have answered the law nobody gives them work or takes it.
    wanted = !!caseAt(ctx.db, characterId, stationId),
    quests = offers
      ? (offers.quests ??= runningQuests(ctx))
      : runningQuests(ctx),
    people = quests.flatMap(({ id, rule }) => {
      if (wanted || !rule.giver.startsWith(here)) return [];
      const state = questStateOf(
          ctx,
          characterId,
          stationId,
          id,
          factsOf(
            ctx,
            characterId,
            stationId,
            rule.giver,
            offers?.quests,
            visibility,
          ),
          offers?.quests,
          visibility,
        ),
        ready = state === "ready";
      return ready || canTakeQuest(state)
        ? [{ npcId: rule.giver, name: rule.name, ready }]
        : [];
    }),
    orders = wanted
      ? []
      : [
          ...orderPeople(ctx, characterId, stationId, offers?.orders),
          ...haulPeople(ctx, characterId, stationId, offers?.hauls),
        ];
  if (
    old?.stationId === stationId &&
    same(old.people, people) &&
    same(old.orders ?? [], orders)
  )
    return;
  const row = { characterId, owner, stationId, people, orders };
  if (old) ctx.db.stationWork.characterId.update(row);
  else ctx.db.stationWork.insert(row);
}
/** What others may take too has changed: everybody on the station sees it at once. */
export function refreshWorkAt(ctx: Context, stationId: string) {
  for (const { characterId } of [
    ...ctx.db.stationVisit.by_station.filter(stationId),
  ])
    if (ctx.db.character.id.find(characterId)?.connected)
      refreshStationWork(ctx, characterId);
}
/** Once a second: work comes back after its time, and a pack fills up. What a player does themselves
 * shows at once. */
export function stepStationWork(ctx: Context) {
  const offers: Offers = { orders: new Map(), hauls: new Map() };
  for (const { characterId } of [...ctx.db.stationVisit.iter()])
    if (ctx.db.character.id.find(characterId)?.connected)
      refreshStationWork(ctx, characterId, offers);
}
export const leaveStationWork = (
  ctx: Pick<Context, "db">,
  characterId: string,
) => {
  if (ctx.db.stationWork?.characterId.find(characterId))
    ctx.db.stationWork.characterId.delete(characterId);
};
/** A grant or a rule can change before the next work tick. Check again
 * before exposing a cached title, including rows from an earlier publish. */
export function ownStationWork(ctx: ReadContext) {
  const id = activeCharacterIdFor(ctx.db, ctx.sender);
  const row = id && ctx.db.stationWork?.characterId.find(id);
  if (
    !row ||
    !row.owner.isEqual(ctx.sender) ||
    !knowsStation(ctx, ctx.sender, row.stationId)
  )
    return [];
  const access = workVisibility(ctx, ctx.sender);
  const quests = row.people.length ? readableQuests(ctx) : [];
  return [
    ...row.people
      .filter((one) =>
        quests.some(
          ({ rule }) =>
            rule.giver === one.npcId &&
            rule.name === one.name &&
            access.quest(rule),
        ),
      )
      .map((one, n) => ({
        id: `${n}|${one.npcId}`,
        ...one,
        order: false,
      })),
    ...row.orders
      .filter((one) => access.text(one.name))
      .map((one) => ({
        id: `order|${one.npcId}`,
        ...one,
        order: true,
      })),
  ];
}
