/** Offscreen piracy for station deliveries only. Hauls, player freight and
 * orders have their own custody and never enter a delivery manifest. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { PIRATE_LOOT } from "@sidereal/content/shop-economy";
import { SERVICE_DEPOTS } from "@sidereal/content/star-systems";
import { DEPOT_PLAN } from "@sidereal/content/service-depots";
import { wareKey } from "@sidereal/content/station-shops";
import {
  parseCargo,
  tradedShelves,
  type Cargo,
} from "@sidereal/sim/station-economy";
import { lastingSecret } from "./lasting-secret";
import { needsPatrol, PIRATE_BASES } from "./pirate-bases";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Base = NonNullable<ReturnType<Context["db"]["pirateBase"]["id"]["find"]>>;
type Delivery = NonNullable<
  ReturnType<Context["db"]["stationDelivery"]["id"]["find"]>
>;

export const REPLACEMENTS = { buildMicros: 43_200_000_000n, spare: 1 };

/** Clock production stops at the old limit. Only stolen goods fund the extra
 * reserve. Station patrols share this clock but never the pirate settings. */
export function stockAt(
  row: Pick<Base, "ships" | "stock" | "stockMicros"> & { id?: string },
  now: bigint,
) {
  const base = PIRATE_BASES.find((b) => b.id === row.id);
  const funded = base && PIRATE_LOOT.enabled;
  const most = row.ships + REPLACEMENTS.spare,
    buildMicros = BigInt(
      Math.round(
        Number(base?.buildMicros ?? REPLACEMENTS.buildMicros) *
          (funded ? PIRATE_LOOT.fallback : 1),
      ),
    );
  if (row.stock >= most)
    return {
      stock: Math.min(row.stock, most + (funded ? PIRATE_LOOT.reserve : 0)),
      stockMicros: now,
    };
  const built = (now - row.stockMicros) / buildMicros;
  return BigInt(row.stock) + built >= BigInt(most)
    ? { stock: most, stockMicros: now }
    : {
        stock: row.stock + Number(built),
        stockMicros: row.stockMicros + built * buildMicros,
      };
}

const priceLists = new WeakMap<
  ReturnType<typeof tradedShelves>,
  Map<string, number>
>();
/** Fail closed for a manifest containing anything but regular shop stock.
 * Use authored unit prices, never scarcity prices or player money. */
export function cargoValue(plan: string, goods: Cargo) {
  const shelves = tradedShelves(plan);
  let prices = priceLists.get(shelves);
  if (!prices) {
    prices = new Map(
      shelves.map(({ shop, offer }) => [
        shop.id + " " + wareKey(offer),
        offer.price,
      ]),
    );
    priceLists.set(shelves, prices);
  }
  let value = 0;
  for (const [shopId, definitionId, quality, count] of goods) {
    const price = prices.get(shopId + " " + wareKey({ definitionId, quality }));
    if (price === undefined || !Number.isSafeInteger(count) || count <= 0)
      return 0;
    value += price * count;
  }
  return Math.floor(value);
}

export function captured(base: Base, now: bigint, value: number) {
  const ready = stockAt(base, now);
  const total = base.loot + value;
  const cap = base.ships + REPLACEMENTS.spare + PIRATE_LOOT.reserve;
  const built = Math.min(
    cap - ready.stock,
    Math.floor(total / PIRATE_LOOT.cost),
  );
  return {
    ...base,
    ...ready,
    stock: ready.stock + built,
    loot: Math.min(PIRATE_LOOT.cost - 1, total - built * PIRATE_LOOT.cost),
  };
}

/** A visible pirate kill replaces the crate drop. No one else gets that cargo. */
export function takePrize(
  ctx: Context,
  attacker: string,
  stationId: string,
  goods: Cargo,
) {
  if (!PIRATE_LOOT.enabled) return false;
  const pirate = ctx.db.pirateShip.shipId.find(attacker);
  const base = pirate && ctx.db.pirateBase.id.find(pirate.baseId);
  if (!base?.on) return false;
  const value = cargoValue(
    ctx.db.stationPlanHost.stationId.find(stationId)?.planId ?? DEPOT_PLAN,
    goods,
  );
  if (!value) return false;
  ctx.db.pirateBase.id.update(
    captured(base, ctx.timestamp.microsSinceUnixEpoch, value),
  );
  return true;
}

export function raidChance(stock: number, value: number) {
  return PIRATE_LOOT.enabled && stock > 0
    ? (PIRATE_LOOT.risk * Math.min(1, value / PIRATE_LOOT.cost) * stock) /
        (stock + 1)
    : 0;
}

export function robbed(ctx: Context, delivery: Delivery, planId: string) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    !PIRATE_LOOT.enabled ||
    delivery.flown ||
    !delivery.loaded ||
    delivery.safeTrips < 9 ||
    delivery.goods === "[]" ||
    !db.pirateBase ||
    !db.lastingSecretRow
  )
    return false;
  const host = db.stationPlanHost.stationId.find(delivery.stationId);
  if (host && host.stage !== "public") return false;
  const system =
    host?.systemId ??
    Object.keys(SERVICE_DEPOTS).find(
      (id) => SERVICE_DEPOTS[id].id === delivery.stationId,
    );
  if (!system) return false;
  const active = PIRATE_BASES.flatMap((b) => {
    if (
      b.systemId !== system ||
      (b.station && b.station !== delivery.stationId) ||
      (needsPatrol(b) && !db.stationPatrol.stationId.find(b.station!)?.on)
    )
      return [];
    const row = db.pirateBase.id.find(b.id);
    return row?.on && now >= row.restMicros && stockAt(row, now).stock > 0
      ? [row]
      : [];
  });
  if (!active.length) return false;
  const goods = parseCargo(delivery.goods),
    value = cargoValue(planId, goods);
  if (!value) return false;
  const dice = lastingSecret(
    db,
    "shop-raid",
    delivery.id + "@" + delivery.arrivesMicros,
  );
  if (!dice) return false;
  const base = active[dice[0] % active.length];
  const roll =
    new DataView(dice.buffer, dice.byteOffset).getUint32(1) / 2 ** 32;
  if (roll >= raidChance(stockAt(base, now).stock, value)) return false;
  const next = captured(base, now, value);
  if (next.stock !== base.stock || next.loot !== base.loot)
    db.pirateBase.id.update(next);
  return true;
}
