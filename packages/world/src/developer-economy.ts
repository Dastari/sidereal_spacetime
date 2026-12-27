import { frameOption } from "./crew-frames";
import { SHOP_TERMS } from "@sidereal/content/shop-economy";
/**
 * The factors of the economy on the server (#876). Every reducer, and every view that says a price,
 * calls `readEconomy` first: it compares one short key and reads the table only when somebody changed
 * something. The page of developer mode reads and changes them here; `developer-live.ts` tries a change
 * out, writes down who made it and takes it back.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { movePlaces, noteStepTime } from "./player-line";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import {
  privateSettings,
  playerCapacity,
  lateSeconds,
  slowStepMs,
} from "@sidereal/content/economy-private";
import type world from "./index";
import {
  ECONOMY_FIELD_IDS,
  economyFactors,
  economySettings,
  PUBLISHED_ECONOMY,
  setEconomyFactors,
  type EconomyFactors,
  type GoodsFactors,
} from "@sidereal/content/economy-factors";
import { isJobQuest, type Quest } from "@sidereal/scripting/rules";
import {
  applyEconomyEdits,
  questTerms,
  economyGoods,
  economyFaults,
  economyLines,
  economyMoves,
  type EconomyAnswer,
  type EconomyEdit,
  type EconomyMoves,
} from "@sidereal/sim/economy-edit";
import { shelfNow, tradedShelves } from "@sidereal/sim/station-economy";
import { requireDeveloper } from "./developer";
import { readMachineNumbers } from "./machine-numbers";
import { readableQuests, runningQuests } from "./rules/definitions";
import { shelfRow, shopPurse, tradingStations } from "./station-economy";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Partial<
  Pick<
    ViewCtx<InferSchema<typeof world>>["db"],
    | "playerLimit"
    | "economyState"
    | "economyFactor"
    | "contentDefinitionHead"
    | "contentDefinition"
  >
>;

/** The state that this copy of the program works with; "" is the one of the files. */
let loaded: string | undefined;
const keyOf = (db: Db) => db.economyState?.id.find(0)?.key ?? "";
export function readEconomy(db: Db) {
  readMachineNumbers(db);
  const key = keyOf(db);
  if (key === loaded) return;
  const factors: EconomyFactors = key
    ? Object.fromEntries(
        [...db.economyFactor!.iter()].map(({ definitionId, ...row }) => [
          definitionId,
          Object.fromEntries(
            ECONOMY_FIELD_IDS.flatMap((field) =>
              row[field] === 1 ? [] : [[field, row[field]]],
            ),
          ) as GoodsFactors,
        ]),
      )
    : // A fresh module already has its starting factors. Only reset them when
      // returning from an explicit revision to the original settings.
      loaded === undefined
      ? economyFactors()
      : PUBLISHED_ECONOMY;
  // The first edit carries the pre-upgrade operator value into the common journal.
  const legacy = db.playerLimit?.id.find("players");
  setEconomyFactors(
    legacy
      ? {
          ...factors,
          [playerCapacity.id]: { price: playerCapacity.factor(legacy.places) },
        }
      : factors,
  );
  // Register generated recipes before a cold module projects its first override.
  if (key) economyGoods();
  loaded = key;
}
/** For a view that says prices: it runs again when somebody changes them. */
export const priced =
  <C extends { db: Db }, R>(view: (ctx: C) => R[]) =>
  (ctx: C): R[] => {
    readEconomy(ctx.db);
    return view(ctx);
  };
/** What the browser needs to work out the same prices. */
export const visibleEconomy = () =>
  Object.entries(economyFactors()).flatMap(
    ([definitionId, { price = 1, stock = 1, swing = 1 }]) =>
      (definitionId.startsWith("setting:") &&
        !economySettings.get(definitionId)?.visible) ||
      (price === 1 && stock === 1 && swing === 1)
        ? []
        : [{ definitionId, price, stock, swing }],
  );

function write(ctx: Context, next: EconomyFactors, key: string) {
  const before = economyFactors();
  const { economyFactor, economyState } = ctx.db;
  const old = new Map(
    [...economyFactor.iter()].map((r) => [r.definitionId, r]),
  );
  for (const [definitionId, factors] of Object.entries(next)) {
    const row = {
        definitionId,
        ...{ price: 1, stock: 1, swing: 1, comes: 1, goes: 1 },
        ...factors,
      },
      was = old.get(definitionId);
    old.delete(definitionId);
    if (!was) economyFactor.insert(row);
    else if (ECONOMY_FIELD_IDS.some((field) => was[field] !== row[field]))
      economyFactor.definitionId.update(row);
  }
  for (const id of old.keys()) economyFactor.definitionId.delete(id);
  const state = {
    id: 0,
    key,
    changedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (economyState.id.find(0)) economyState.id.update(state);
  else economyState.insert(state);
  ctx.db.playerLimit.id.delete("players");
  readEconomy(ctx.db);
  if ([lateSeconds, slowStepMs].some((s) => s.read(before) !== s.read(next)))
    noteStepTime(ctx, 0, 0);
  if (playerCapacity.read(before) !== playerCapacity.read(next))
    movePlaces(ctx);
}

/** The operator and the developer editor change the same private setting. */
export function operatorSetPlayerLimit(
  ctx: Context,
  { operationId, places }: { operationId: string; places: number },
) {
  requireShipOperator(ctx);
  if (places > playerCapacity.max)
    throw new SenderError("Use a number of places between 0 and 10,000");
  const kind = "player-limit",
    request = JSON.stringify({ places });
  if (priorOperation(ctx.db, ctx.sender, operationId, kind, request)) return;
  const before = playerCapacity.read(economyFactors());
  if (before !== places)
    write(
      ctx,
      applyEconomyEdits(economyFactors(), [
        {
          of: { good: playerCapacity.id },
          field: "price",
          to: playerCapacity.factor(places),
        },
      ]),
      "player-limit:" + operationId,
    );
  ctx.db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ before, places }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
interface Notes {
  readonly trial: boolean;
  readonly ctx: Context;
  readonly operationId: string;
  readonly lines: string[];
  readonly warnings: string[];
  readonly basis: unknown[];
}
export interface EconomyEffect {
  readonly did: "economy";
  readonly id: "";
  readonly moves: EconomyMoves;
}
function change(w: Notes, next: EconomyFactors): EconomyEffect {
  const { ctx } = w,
    before = economyFactors(),
    moves = economyMoves(before, next);
  if (!Object.keys(moves).length)
    throw new SenderError("These are the numbers already");
  const quests = runningQuests(ctx).flatMap(({ rule }) =>
    isJobQuest(rule) ? [] : [rule satisfies Quest],
  );
  const { refused, warnings } = economyFaults(before, next, quests);
  if (refused.length) throw new SenderError(refused.join(" "));
  w.lines.push(...economyLines(before, next));
  w.warnings.push(...warnings);
  w.basis.push(keyOf(ctx.db));
  if (!w.trial) write(ctx, next, w.operationId);
  return { did: "economy", id: "", moves };
}
export const changeEconomy = (w: Notes, edits: readonly EconomyEdit[]) =>
  change(w, applyEconomyEdits(economyFactors(), edits));
export function takeEconomyBack(w: Notes, moves: EconomyMoves) {
  const now = economyFactors(),
    edits: EconomyEdit[] = [];
  for (const [good, fields] of Object.entries(moves))
    for (const field of ECONOMY_FIELD_IDS) {
      const move = fields[field];
      if (!move) continue;
      if ((now[good]?.[field] ?? 1) !== move[1])
        throw new SenderError(
          "Some of these numbers were changed again since. Take that back first",
        );
      edits.push({ of: { good }, field, to: move[0] });
    }
  return change(w, applyEconomyEdits(now, edits));
}

const HOUR = 3_600_000_000n;
const RECORD_HOURS = 24;
/** What developer mode shows: the factors, the shelves, and what came and went in the last day. */
export function developerEconomy(ctx: Context): string {
  requireDeveloper(ctx, "developer.edit");
  readEconomy(ctx.db);
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch,
    since = now - BigInt(RECORD_HOURS) * HOUR;
  const stations = [...tradingStations(ctx)].flatMap(
    ({ stationId, planId }) => {
      const economy = db.stationEconomy.stationId.find(stationId);
      if (!economy) return [];
      const flow: Record<string, [number, number]> = {};
      let oldest = now;
      // The newest first, by their number, so that nobody reads the record of a year.
      for (let n = economy.movements; n > 0n; n--) {
        const row = db.stationStockChange.id.find(
          JSON.stringify([stationId, n.toString()]),
        );
        if (!row || row.createdMicros < since) break;
        oldest = row.createdMicros;
        // The first filling and what a developer put there is no supply.
        if (["opening", "new-goods", "developer"].includes(row.kind)) continue;
        for (const [, id, , count, left] of JSON.parse(row.goods) as [
          string,
          string,
          string,
          number,
          number | null,
        ][]) {
          if (left === null) continue;
          const of = (flow[id] ??= [0, 0]);
          of[count > 0 ? 0 : 1] += Math.abs(count);
        }
      }
      const hours = Math.max(1, Number((now - oldest) / (HOUR / 60n)) / 60);
      return [
        {
          id: stationId,
          purse: Number(shopPurse(ctx, stationId, now)),
          name: db.stationPlanHost.stationId.find(stationId)?.name ?? "",
          planId,
          shelves: tradedShelves(planId)
            .filter(
              ({ shop, offer }) => !shop.faction && offer.quality === "common",
            )
            .map(
              (shelf) =>
                [
                  shelf.shop.id,
                  shelf.offer.definitionId,
                  shelfNow(
                    shelfRow(ctx, stationId, shelf.shop.id, shelf.offer),
                    shelf,
                    now,
                    SHOP_TERMS,
                  ).quantity,
                ] as const,
            ),
          flow: Object.fromEntries(
            Object.entries(flow).map(([id, [came, went]]) => [
              id,
              [came / hours, went / hours].map((n) => Number(n.toFixed(2))) as [
                number,
                number,
              ],
            ]),
          ),
          hours: Math.round(hours),
        },
      ];
    },
  );
  return JSON.stringify({
    privateSettings: [...privateSettings, frameOption],
    quests: questTerms(readableQuests(ctx)),
    hauls: [...db.stationHaul.by_state.filter("open")].map(
      ({ definitionId, quantity, credits, deposit }) => ({
        definitionId,
        quantity,
        credits: Number(credits),
        deposit: Number(deposit),
      }),
    ),
    ...{ key: keyOf(db), factors: economyFactors(), stations },
  } satisfies EconomyAnswer);
}
