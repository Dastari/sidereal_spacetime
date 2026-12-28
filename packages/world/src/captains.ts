/** Independent traders. The clock changes a captain only on a decision, a
 * handover or a real encounter. The cargo remains on this row until settlement. */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type { Infer } from "spacetimedb";
import type world from "./index";
import type { merchantCaptain } from "./captain-tables";
import { ENCOUNTERS as convoy } from "@sidereal/content/economy-private";
import { MASTERS } from "@sidereal/content/npcs";
import {
  CAPTAIN_RULES as rules,
  SHOP_TERMS,
} from "@sidereal/content/shop-economy";
import { CREDITS } from "@sidereal/content/currencies";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import { STATION_TRADE } from "@sidereal/content/station-trade";
import {
  bestLoad,
  bid,
  allowance,
  type Market,
  type Temper,
} from "@sidereal/sim/captain-trade";
import { routeDanger } from "@sidereal/sim/route-danger";
import {
  shelfNow,
  tradedShelves,
  type Cargo,
} from "@sidereal/sim/station-economy";
import { DAY, factionAccount, totals } from "./captain-accounts";
import {
  deliveriesOf,
  moveStock,
  shelfRow,
  shopPurse,
} from "./station-economy";
import { shutReason } from "./station-shops";
import { stationStructureFor } from "./station-plans";
import { periodStarts } from "./world-clock";
import { changeMoney } from "./wallet";
import { remember } from "./captain-memory";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
export type Captain = Infer<typeof merchantCaptain.rowType>;
type Host = NonNullable<
  ReturnType<Context["db"]["stationPlanHost"]["stationId"]["find"]>
>;
const minute = 60_000_000n;
const duration = (m: number) => BigInt(Math.round(m * 60e6));
const nowOf = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
const clear = {
  called: false,
  escort: "",
  fee: 0n,
  alongside: 0n,
  covered: false,
};
const empty = { item: "", quantity: 0, damage: "", ...clear };
const temperament: Temper[] = [
  "careful",
  "greedy",
  "brave",
  "careful",
  "greedy",
  "brave",
];

const goods = new Set([
  SHIP_FUEL_ID,
  ...Object.values(STATION_TRADE).flatMap((t) => Object.keys(t.lacks)),
]);
type Shelves = ReturnType<typeof tradedShelves>;
const lines = new WeakMap<Shelves, Shelves>();
function bulkShelves(planId: string) {
  const all = tradedShelves(planId);
  const kept = lines.get(all);
  if (kept) return kept;
  const shelves = all.filter((s) => goods.has(s.offer.definitionId));
  lines.set(all, shelves);
  return shelves;
}
/** Only the bulk lines and the pump, never a scan of the shop stock table. */
function market(ctx: Context, port: Host): Market {
  const { stationId, planId } = port,
    now = nowOf(ctx);
  const ledger = ctx.db.stationEconomy.stationId.find(stationId);
  const structure = stationStructureFor(ctx.db, port);
  const stock = bulkShelves(planId).flatMap((s) => {
    if (s.kind !== "fuel" && s.kind !== "metal" && s.kind !== "works")
      return [];
    if (
      s.kind !== "fuel" &&
      (!structure ||
        s.shop.faction ||
        shutReason(
          ctx,
          { stationId, plan: structure.plan, furnish: structure.furnish },
          s.shop,
        ))
    )
      return [];
    const row = shelfRow(ctx, stationId, s.shop.id, s.offer);
    return row
      ? [{ ...s, quantity: shelfNow(row, s, now, SHOP_TERMS).quantity }]
      : [];
  });
  return {
    stock,
    planId,
    purse: shopPurse(ctx, stationId, now),
    used: totals(ledger?.captainTotals, now).used,
  };
}
function leave(
  ctx: Context,
  row: Captain,
  from: Host,
  to: Host,
  temper: Temper,
) {
  const now = nowOf(ctx);
  const danger = deliveriesOf(ctx, to.stationId).some(
    (d) => routeDanger(d, now) === "Dangerous",
  );
  const best = bestLoad(
    market(ctx, from),
    market(ctx, to),
    row.credits,
    row.small,
    temper,
    danger,
  );
  if (!best) return;
  const { item, quantity, cost, shelf, fuel, litres } = best;
  moveStock(ctx, from.stationId, {
    kind: "captain-buy",
    ref: row.id,
    spent: cost,
    moves: [
      { ...shelf, ware: shelf.offer, change: -quantity },
      { ...fuel, ware: fuel.offer, change: -litres },
    ],
  });
  const credits = row.credits - cost,
    fee = BigInt(rules.guard);
  // Ships that have already bought loads for the same gate can wait
  // for each other. Never pull stock forward, hold a live ship, or change
  // an agreed escort. Offset their arrivals so both have room to fly.
  const due = now + duration(rules.journey);
  const table = ctx.db.merchantCaptain;
  const leader = [...table.iter()].find(
    (m) =>
      m.stage === "flight" &&
      m.stationId === to.stationId &&
      m.from === from.stationId &&
      m.due === m.since + duration(rules.journey) &&
      m.due > now &&
      m.due < due &&
      due - m.due <= duration(convoy.wait) &&
      !m.escort &&
      !m.called &&
      !m.damage &&
      ![...ctx.db.freighter.by_delivery.filter(m.id)].length,
  );
  if (leader) table.id.update({ ...leader, due });
  table.id.update({
    ...row,
    ...clear,
    from: from.stationId,
    stationId: to.stationId,
    stage: "flight",
    since: now,
    due: leader ? due + BigInt(convoy.spacing) * 1_000_000n : due,
    credits,
    item,
    quantity,
    fee: credits >= fee ? fee : 0n,
  });
}

/** The current shop, purse, room and day's allowance decide again. Unsold
 * goods stay aboard. No debit on a missed or delayed arrival. */
function arrive(ctx: Context, row: Captain, port: Host) {
  const now = nowOf(ctx),
    { stationId, item, quantity } = row;
  let credits = row.credits;
  if (row.covered && row.escort && row.fee) {
    const who = ctx.db.character.id.find(row.escort);
    if (who) {
      changeMoney(ctx, who, {
        currency: CREDITS,
        delta: row.fee,
        reason: "escort",
        ref: row.id,
        operationId: "escort:" + row.id + ":" + row.since,
      });
      remember(ctx, row.id, who.id, "escort");
      credits -= row.fee;
    }
  }
  const marketHere = market(ctx, port);
  const origin = ctx.db.stationPlanHost.stationId.find(row.from);
  const left = origin
    ? allowance(origin.planId, port.planId, item) - (marketHere.used[item] ?? 0)
    : 0;
  const sale = left >= quantity && bid(marketHere, item, quantity);
  if (sale) {
    const { paid, shelf } = sale;
    moveStock(ctx, stationId, {
      kind: "captain-sell",
      ref: row.id,
      paid,
      moves: [{ ...shelf, ware: shelf.offer, change: quantity }],
    });
    credits += paid;
  }
  if (!sale && row.stage === "waiting") return;
  ctx.db.merchantCaptain.id.update({
    ...row,
    ...clear,
    credits,
    damage: "",
    stage: sale ? "bar" : "waiting",
    since: now,
    due: now + duration(rules.visit / 2),
    quantity: sale ? 0 : quantity,
  });
}

export function stepCaptains(ctx: Context, previous: bigint | undefined) {
  const now = nowOf(ctx);
  if (!periodStarts(previous, now, minute)) return;
  const ports = [...ctx.db.stationPlanHost.iter()].filter(
    (h) =>
      (h.stage === "public" || h.stage === "testers") &&
      Object.hasOwn(STATION_TRADE, h.planId),
  );
  const table = ctx.db.merchantCaptain;
  // Spread unsuccessful bids across the visit. A rejected quote writes nothing.
  const round = duration(rules.visit / MASTERS.length);
  for (const [i, m] of MASTERS.entries()) {
    const row = table.id.find(m.id);
    if (!row) {
      if (!rules.enabled || !ports.length) continue;
      const home =
        ports.find((p) => p.planId === (i % 2 ? "keystone" : "tumbe")) ??
        ports[0]!;
      table.insert({
        ...empty,
        id: m.id,
        home: home.stationId,
        stationId: home.stationId,
        from: "",
        stage: i % 3 === 0 ? "bar" : "berth",
        since: now,
        due: now + BigInt(i + 1) * round,
        credits: BigInt(rules.capital),
        small: false,
      });
      continue;
    }
    if (now < row.due) continue;
    const port = ports.find((p) => p.stationId === row.stationId);
    if (row.stage === "lost") {
      if (ports.some((p) => p.stationId === row.home))
        table.id.update({
          ...row,
          stationId: row.home,
          stage: "bar",
          since: now,
          due: now + duration(rules.visit / 2),
          small: true,
        });
      continue;
    }
    if (!port) continue;
    if (row.stage === "bar") {
      table.id.update({
        ...row,
        stage: "berth",
        due: now + duration(rules.visit / 2),
      });
      continue;
    }
    if (row.stage === "flight") {
      if (
        ![...ctx.db.freighter.by_delivery.filter(m.id)].some(
          (s) => s.stage !== "beaten",
        )
      )
        arrive(ctx, row, port);
      continue;
    }
    // One berth gets a turn per interval. Change the first bidder each day.
    if (
      !periodStarts(previous, now, round) ||
      Number((now / round + now / DAY) % BigInt(MASTERS.length)) !== i
    )
      continue;
    if (row.stage === "waiting") {
      arrive(ctx, row, port);
      continue;
    }
    if (!rules.enabled) continue;
    const to = ports.find((p) => p.planId !== port.planId);
    if (to) leave(ctx, row, port, to, temperament[i]!);
  }
}

export function lostCaptain(ctx: Context, row: Captain): Cargo {
  if (row.stage !== "flight") return [];
  const now = nowOf(ctx);
  ctx.db.merchantCaptain.id.update({
    ...row,
    ...empty,
    from: "",
    stage: "lost",
    since: now,
    due: now + BigInt(rules.rest) * DAY,
  });
  factionAccount(ctx, row.stationId, -rules.raid);
  const source = ctx.db.stationPlanHost.stationId.find(row.from);
  const shelf =
    source &&
    bulkShelves(source.planId).find(
      (s) => s.offer.definitionId === row.item && s.offer.price > 0,
    );
  return [
    [
      shelf?.shop.id ?? "",
      row.item,
      shelf?.offer.quality ?? "common",
      row.quantity,
    ],
  ];
}

/** Local reports only. Never a destination, another port's cargo or a position. */
export function captainNews(ctx: Read, stationId: string) {
  const rows = [
    ...(ctx.db.merchantCaptain?.by_port.filter(stationId) ?? []),
  ].filter((r) => r.stage !== "lost");
  const next = rows
    .filter((r) => r.stage === "flight")
    .sort((a, b) => Number(a.due - b.due))[0];
  const one = next ?? rows.sort((a, b) => Number(b.since - a.since))[0];
  const m = one && MASTERS.find((m) => m.id === one.id);
  if (!one || !m) return "";
  // The interface writes names in capitals.
  const ship = "Freighter " + m.ship.toUpperCase(),
    captain = m.profile.name.toUpperCase();
  if (!next)
    return one.stage === "bar"
      ? `${captain} of freighter ${m.ship.toUpperCase()} is at the bar`
      : `${ship} of ${captain} is at its berth`;
  const minutes = (next.due % DAY) / minute;
  const eta = [minutes / 60n, minutes % 60n]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return (
    `${ship} of ${captain} comes at ${eta} UTC` +
    (next.fee && !next.covered
      ? ` and looks for an escort, ${next.fee} cr`
      : "")
  );
}
