/** Grid orders share the ordinary machine, recipe, power and pay clocks. Only
 * the run starting now leaves the customer's crates. The rest is intent. */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  batchSeconds,
  machineNumbers,
} from "@sidereal/content/machine-numbers";
import { batchLimits } from "@sidereal/content/grade-settings";
import { goesToFreight } from "@sidereal/content/factory";
import { stockGrade, stockId } from "@sidereal/content/material-stock";
import { isInventoryItem } from "@sidereal/content/inventory";
import { SKILL_RANKS } from "@sidereal/content/progression";
import { plantGoods, recipeOf, type Floor } from "@sidereal/sim/factory-floor";
import {
  handLoad,
  handRoom,
  handTake,
  ofHands,
  orderLimit,
  orderOpen,
  resolveWork,
  routesOf,
  startOrder,
} from "@sidereal/sim/factory-orders";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { checkStationProduct } from "./machine-box";
import { assertTechnologyPlan } from "./ship-technology";
import { keepFreight, packWorkshopOutput } from "./station-freight";
import {
  takeWorkshopGoods,
  workshopGrids,
  workshopStock,
} from "./workshop-grid";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type Row = NonNullable<ReturnType<Db["factoryBatch"]["id"]["find"]>>;
type Line = NonNullable<ReturnType<Db["factoryLine"]["id"]["find"]>>;
type Actor = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
const isItem = (id: string) => isInventoryItem(stockId(id));
const reject = (message: string): never => {
  throw new SenderError(message);
};
const key = (lineId: string, machineId: string, characterId: string) =>
  JSON.stringify([lineId, machineId, characterId]);
export const runningBatch = (
  db: Read["db"],
  lineId: string,
  machineId: string,
) =>
  [...(db.factoryBatch?.by_line.filter(lineId) ?? [])].find(
    (r) => r.machineId === machineId && r.running,
  );
export function ownFactoryBatches(ctx: Read) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  return [...ctx.db.factoryBatch.by_character.filter(actor.id)].map(
    ({
      lineId,
      machineId,
      productId,
      total,
      done,
      pendingCount,
      running,
      reason,
      seconds,
    }) => ({
      id: JSON.stringify([lineId, machineId]),
      lineId,
      machineId,
      productId,
      total,
      done: done + (pendingCount ? 1 : 0),
      running,
      reason,
      seconds,
    }),
  );
}
function permitted(ctx: Context, line: Line, actor: Actor) {
  if (readStationDeckId(line.deckId))
    return !!lineDesign(line.designId)?.public;
  const access = ctx.db.gameShipAccess.shipId.find(line.instanceId);
  return (
    access?.characterId === actor.id &&
    access.lifecycle === "active" &&
    ctx.db.ship.id.find(line.instanceId)?.owner.isEqual(actor.owner)
  );
}
function quote(
  ctx: Context,
  floor: Floor,
  line: Line,
  actor: Actor,
  machineId: string,
  choice: string,
) {
  const plant = floor.state.plants[machineId];
  if (
    !plant ||
    plant.size !== "sm" ||
    routesOf(floor.net).some(
      ({ from, to }) =>
        from.owner === machineId || to.some((p) => p.owner === machineId),
    )
  )
    return reject("Choose a Small machine without belts");
  if (!permitted(ctx, line, actor))
    return reject("You need access to this workshop");
  const target = choice.split("|")[0]!;
  assertTechnologyPlan(ctx, actor.id, target);
  checkStationProduct(ctx, line.instanceId, target, true);
  const work = resolveWork(
    floor,
    machineId,
    choice,
    ctx.db.characterSkill.by_character.filter(actor.id),
    undefined,
    SKILL_RANKS,
  );
  const product = work ?? floor.catalog.get(target);
  if (
    !product ||
    choice.includes("workshop/accept/") ||
    (ofHands(target) && !goesToFreight(product))
  )
    return reject("Make this by hand");
  const reason = orderLimit(floor, machineId, target, isItem, work);
  if (reason) return reject(reason);
  const recipe = recipeOf(floor.catalog, {
    target,
    facility: plant.facility,
    work,
  })!;
  const parts = Object.entries(recipe.inputs);
  if (!parts.length) return reject("This recipe has no grid inputs");
  const stock = workshopStock(
    ctx,
    actor,
    line.instanceId,
    new Set(Object.keys(recipe.inputs)),
  );
  const available = Math.min(
    ...parts.map(([id, n]) => Math.floor((stock[id] ?? 0) / n)),
  );
  return { recipe, parts, stock, available, target, work };
}
export function addBatch(
  ctx: Context,
  line: Line,
  actor: Actor,
  floor: Floor,
  args: { machineId: string; productId: string; batches: number },
) {
  const { machineId, productId, batches } = args,
    id = key(line.id, machineId, actor.id);
  if (ctx.db.factoryBatch.id.find(id)) reject("You already have an order here");
  if (
    [...ctx.db.factoryBatch.by_character.filter(actor.id)].length >=
    batchLimits.orders()
  )
    reject("Finish or cancel another grid order first");
  if (batches > batchLimits.runs())
    reject("Choose at most " + batchLimits.runs() + " runs");
  try {
    const { available, recipe } = quote(
      ctx,
      floor,
      line,
      actor,
      machineId,
      productId,
    );
    const total = batches || Math.min(available, batchLimits.runs());
    if (!total) reject("Put enough for one run in your grid crates");
    ctx.db.factoryBatch.insert({
      id,
      lineId: line.id,
      instanceId: line.instanceId,
      machineId,
      productId,
      total,
      done: 0,
      running: false,
      characterId: actor.id,
      turn: 0,
      pendingGoods: "",
      pendingCount: 0,
      queuedMicros: ctx.timestamp.microsSinceUnixEpoch,
      seenMicros: ctx.timestamp.microsSinceUnixEpoch,
      reason: "Waiting for a turn",
      seconds: batchSeconds(recipe),
    });
  } catch (e) {
    reject(e instanceof Error ? e.message : String(e));
  }
}
/** The current run, if any, remains the customer's ordinary paid order. */
export function removeBatch(
  ctx: Context,
  { lineId, machineId }: { lineId: string; machineId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const row =
    actor && ctx.db.factoryBatch.id.find(key(lineId, machineId, actor.id));
  if (!row) return reject("You have no grid order here");
  releaseBatch(ctx, row);
}
/** A full or departed ship leaves the bench free for another order.
 * Cancelling a pending delivery leaves it at the owner's Freight exchange. */
export function releaseBatch(ctx: Context, row: Row) {
  const owner = row.pendingCount && ctx.db.character.id.find(row.characterId);
  if (owner)
    keepFreight(
      ctx,
      owner,
      row.instanceId,
      stockId(row.pendingGoods),
      "common",
      row.pendingCount,
      Infinity,
      row.pendingCount,
      stockGrade(row.pendingGoods),
    );
  ctx.db.factoryBatch.id.delete(row.id);
}
function wait(ctx: Context, row: Row, reason: string) {
  if (row.reason !== reason) ctx.db.factoryBatch.id.update({ ...row, reason });
}
const accessReason = "No access to a grid crate";
const waiting = "Waiting for a turn";
function serve(
  ctx: Context,
  line: Line,
  floor: Floor,
  machineId: string,
  rows: Row[],
) {
  const { state } = floor,
    plant = state.plants[machineId],
    db = ctx.db;
  if (!plant) return false;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const blocked = state.broken?.includes(machineId)
    ? "Needs repair"
    : !state.powered
      ? "No power"
      : state.cooled === false
        ? "No cooling"
        : state.fuel &&
            state.fuel.remaining <
              state.fuel.perKj *
                Math.ceil(machineNumbers(plant.facility).fuelKw)
          ? "Refill the station tank"
          : "";
  let changed = false;
  for (const row of [...rows]) {
    if (!row.running && !row.pendingCount) continue;
    const product = row.pendingGoods || plant.target;
    const n = row.pendingCount || plant.output[product];
    if (!n) {
      wait(ctx, row, blocked);
      continue;
    }
    const owner = db.character.id.find(row.characterId);
    const access =
      owner &&
      permitted(ctx, line, owner) &&
      workshopGrids(ctx, owner, line.instanceId).size;
    const goods = ofHands(product) ?? product;
    const loaded = access
      ? packWorkshopOutput(ctx, owner!, line.instanceId, goods, n, row.id)
      : 0;
    const pending = n - loaded;
    const shared = !!readStationDeckId(line.deckId);
    if (row.running && (shared || loaded)) {
      handTake(floor, machineId, "out", { [product]: shared ? n : loaded });
      changed = true;
    }
    if (pending) {
      const reason = access ? "Make room in a grid crate" : accessReason;
      if (shared && (row.running || loaded)) {
        Object.assign(row, {
          running: false,
          reason,
          pendingGoods: goods,
          pendingCount: pending,
        });
        db.factoryBatch.id.update(row);
      } else wait(ctx, row, reason);
      continue;
    }
    row.running = false;
    row.pendingGoods = "";
    row.pendingCount = 0;
    row.done++;
    if (row.done === row.total) {
      db.factoryBatch.id.delete(row.id);
      rows.splice(rows.indexOf(row), 1);
    } else {
      if (++row.turn >= batchLimits.turn()) {
        row.turn = 0;
        row.queuedMicros = now;
      }
      db.factoryBatch.id.update(row);
    }
  }
  if (rows.some((r) => r.running)) return changed;
  const busy =
    orderOpen(state.orders?.[machineId]) ||
    Object.values(plantGoods(plant)).some((n) => n > 0);
  rows.sort((a, b) =>
    a.queuedMicros < b.queuedMicros
      ? -1
      : a.queuedMicros > b.queuedMicros
        ? 1
        : a.id < b.id
          ? -1
          : 1,
  );
  let taken = busy;
  for (const row of rows) {
    if (row.pendingCount) continue;
    if (blocked || taken) {
      wait(ctx, row, blocked || waiting);
      continue;
    }
    const actor = db.character.id.find(row.characterId);
    if (
      !actor ||
      !permitted(ctx, line, actor) ||
      !workshopGrids(ctx, actor, line.instanceId).size
    ) {
      wait(ctx, row, accessReason);
      continue;
    }
    let q: ReturnType<typeof quote>;
    try {
      q = quote(ctx, floor, line, actor, machineId, row.productId);
    } catch (e) {
      wait(ctx, row, e instanceof Error ? e.message : "Recipe unavailable");
      continue;
    }
    if (!q.available) {
      const [id, count] = q.parts.find(([id, n]) => (q.stock[id] ?? 0) < n)!;
      wait(
        ctx,
        row,
        "Need " +
          (count - (q.stock[id] ?? 0)) +
          " more " +
          (floor.catalog.get(stockId(id))?.name ?? id).toLowerCase(),
      );
      continue;
    }
    const back = startOrder(floor, machineId, q.target, 1, isItem, q.work);
    if (Object.keys(back.goods).length) reject("Empty the machine first");
    for (const [id, n] of q.parts) {
      if (
        handRoom(floor, machineId, id).room < n ||
        takeWorkshopGoods(ctx, actor, line.instanceId, id, n, row.id) !== n
      )
        reject("Grid stock changed");
      handLoad(floor, machineId, id, n);
    }
    const id = line.id + "#" + machineId;
    db.factoryOrder.id.delete(id);
    db.factoryOrder.insert({
      id,
      lineId: line.id,
      characterId: actor.id,
      productId: q.target,
      grade: stockGrade(q.target),
      seenMicros: row.seenMicros,
    });
    db.factoryBatch.id.update({
      ...row,
      running: true,
      reason: "",
      seconds: batchSeconds(q.recipe),
    });
    changed = taken = true;
  }
  return changed;
}
export function serviceBatches(ctx: Context, line: Line, floor: Floor) {
  const groups = new Map<string, Row[]>();
  for (const row of ctx.db.factoryBatch?.by_line.filter(line.id) ?? []) {
    const rows = groups.get(row.machineId) ?? [];
    rows.push(row);
    groups.set(row.machineId, rows);
  }
  let changed = false;
  for (const [id, rows] of groups)
    if (serve(ctx, line, floor, id, rows)) changed = true;
  return changed;
}
