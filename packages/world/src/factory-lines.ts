import { stationTank } from "./jump-drive-parts";
import { stationFuelPerKj } from "@sidereal/content/economy-private";
import { economyFactors } from "@sidereal/content/economy-factors";
import { stationStaff } from "./station-staff";
import { RECOVERY } from "@sidereal/content/recycling";
import { SKILL_RANKS } from "@sidereal/content/progression";
import { access } from "./inventory";
import { weaponLevel } from "@sidereal/content/material-grades";
import { characterLevel } from "./item-gear";
import {
  itemKey,
  stockId,
  stockGrade,
  gradeMark,
} from "@sidereal/content/material-stock";
/**
 * Machines and belts that work while nobody is there (#565).
 *
 * Nothing here runs in the world step. A line is saved with the time of its
 * state. Looking at it, opening its crates, a power change or its own timer runs
 * the rules of `@sidereal/sim/factory-line` from that time to now, at a bounded
 * cost. The goods in its crates are ordinary items, never a second copy.
 */
import {
  addBatch,
  releaseBatch,
  runningBatch,
  serviceBatches,
} from "./factory-batches";
export {
  ownFactoryBatches,
  removeBatch as cancelFactoryBatch,
} from "./factory-batches";
import { TANK } from "@sidereal/content/conveyor";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { machineBuildPrice } from "@sidereal/content/build-prices";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { FACILITY_NAMES, goesToFreight } from "@sidereal/content/factory";
import { FACTORY_GOODS_IDS } from "@sidereal/content/factory-goods";
import { REPAIRS, type Bill } from "@sidereal/content/industry-core";
import { addBill } from "@sidereal/content/ship-materials";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import {
  applyScheduledMachineRepairs,
  clearPlant,
  createFloor,
  damageMachineInFloor,
  lanesAtWork,
  lanesOf,
  machineRepairPatchKits,
  nextScheduledRepairMicros,
  plantGoods,
  rebuildFloor,
  recipeOf,
  repairMachineInFloor,
  wakeRepaired,
  type Floor,
} from "@sidereal/sim/factory-floor";
import { machineOfLane } from "@sidereal/sim/factory";
import {
  advanceFloor,
  loadLine,
  lookAhead,
  saveLine,
  STEP_BUDGET,
  stockAtAGlance,
  wakeBudget,
  TICK_MICROS,
  ticksBetween,
  type Finished,
  type LineStock,
} from "@sidereal/sim/factory-line";
import {
  hullImpactMachineHits,
  LINE_CRATE,
  machineGapM,
  lineDesign,
  lanesLoadKw,
  lineObstacles,
  lineTanks,
  type LineDesign,
} from "@sidereal/sim/factory-line-designs";
import { BUILD_MACHINES, machineKindOf } from "@sidereal/sim/factory-build";
import { isMachineBox, readMachineBoxId } from "@sidereal/sim/machine-box";
import {
  handLoad,
  handRoom,
  handStock,
  handTake,
  handmadeOf,
  changeOrder,
  ofHands,
  serveOrders,
  routesOf,
  setRecipe,
  startOrder,
  resolveWork,
  offeredStock,
  type Returned,
} from "@sidereal/sim/factory-orders";
import { FIXTURE_REACH_M } from "@sidereal/sim/station-armoury";
import {
  isInventoryItem,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { CARGO_STANDING_OFFSET_M } from "@sidereal/sim/cargo-containers";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import {
  readStationDeckId,
  stationDeckId,
  wingToStation,
} from "@sidereal/sim/station-structure";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_ITEM_SOURCE,
} from "@sidereal/sim/station-shops";
import {
  agree,
  firstInside,
  insideOf,
  ranOn,
  readyIn,
  type InsideGoods,
} from "./factory-origins";
import {
  addOrigins,
  lotsOf,
  noOrigins,
  originsOf,
  takeLot,
  type Origins,
} from "./goods-origin";
import { activeCharacterFor } from "./active-character";
import { commitPin, itemDefinitions } from "./item-definitions";
import { forgetRoll } from "./item-rolls";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { layoutOf } from "./factory-floor-space";
import {
  addMachineBox,
  checkStationProduct,
  boxGoods,
  dropMachineBox,
  fillMachineBox,
  openBoxes,
  type BoxGoods,
} from "./machine-box";
import { shipLinesCooled, shipLinesPowered } from "./factory-power";
import { constructionCollision } from "./construction-doors";
import { canAccessShipCargo } from "./cargo-containers";
import { cargoOnGround, stowCrates } from "./factory-stow";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { wakeShipPower } from "./ship-rest";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { spawnDeckSalvageGoods } from "./salvage";
import type { LifecycleCause } from "./lifecycle";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { resolveInteriorVisibility } from "./interior-visibility";
import { prefabBindingOf } from "./combat-damage";
import { stationLineCooled, stationLinePowered } from "./factory-station-power";
import { wakeAt } from "./factory-timer";
import { noteShipGoodsMade } from "./hull-plans";
import { payBatches } from "./progression";
import { consumePatchKits } from "./patch-kits";
import { reachNow } from "./seat-reach";
import { isOwnStation } from "./own-station";
import { keepFreight } from "./station-freight";
import { changeStationLoad, stepStationPower } from "./station-power";
import { shotAtStationProperty } from "./station-watch";
import {
  stationPeople,
  stationPlace,
  stationSight,
  type StationReadContext,
} from "./station-visit";
import { stationStructureFor } from "./station-plans";
import { assertTechnologyPlan } from "./ship-technology";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ViewContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type LineRow = NonNullable<ReturnType<Db["factoryLine"]["id"]["find"]>>;
type RunRow = NonNullable<ReturnType<Db["factoryRun"]["lineId"]["find"]>>;
type Definitions = ReturnType<typeof itemDefinitions>;

const fail = (message: string): never => {
  throw new SenderError(message);
};
let catalogue: ReturnType<typeof manufacturingCatalog> | undefined;
const catalog = () => (catalogue ??= manufacturingCatalog());
const nowOf = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;

// ----------------------------------------------------------------- the crates

/** The goods lying in a crate, without what is in a bag there. */
export function itemsIn(ctx: Pick<Context, "db">, containerId: string) {
  return [...ctx.db.inventoryItemMembership.by_container.filter(containerId)]
    .map(({ itemId }) => ctx.db.inventoryItem.id.find(itemId))
    .filter((item): item is NonNullable<typeof item> => !!item);
}
type Item = ReturnType<typeof itemsIn>[number];
function crateOf(ctx: Context, defs: Definitions, containerId: string) {
  const container = ctx.db.inventoryContainer.id.find(containerId);
  if (!container) throw new Error("Lost crate " + containerId);
  const items = itemsIn(ctx, containerId);
  const taken = new Set<string>();
  for (const item of items) {
    const { width, height } = defs.item(item);
    const [w, h] = item.rotated ? [height, width] : [width, height];
    for (let dx = 0; dx < w; dx++)
      for (let dy = 0; dy < h; dy++)
        taken.add(item.x + dx + "," + (item.y + dy));
  }
  // Bags in the crate hold things too.
  let massKg = 0;
  let count = 0;
  for (const { itemId } of ctx.db.inventoryItemMembership.by_root.filter(
    containerId,
  )) {
    const item = ctx.db.inventoryItem.id.find(itemId);
    count++;
    if (item) massKg += defs.item(item).massKg * (item.quantity ?? 1);
  }
  const free = Math.min(
    container.width * container.height - taken.size,
    SCOPED_INVENTORY_LIMITS.items - count,
  );
  return {
    container,
    items,
    taken,
    free,
    spareKg: container.maxMassKg - massKg,
  };
}
type Crate = ReturnType<typeof crateOf>;
/** What a line may count on: its goods in the crate, and room for more. */
function stockOf(
  crate: Crate,
  defs: Definitions,
  goods: readonly string[],
): LineStock[string] {
  const stock: Record<string, number> = {};
  const other: Record<string, number> = {};
  for (const item of crate.items) {
    const id = itemKey(item),
      quantity = item.quantity;
    if (!goods.includes(id)) other[id] = (other[id] ?? 0) + (quantity ?? 1);
  }
  // A crate that nothing goes through.
  if (!goods.length) return { stock, capacity: 0, other };
  let room = 0;
  for (const id of goods) {
    const { maxStack = 1 } = defs.preview(stockId(id));
    const mine = crate.items.filter((item) => itemKey(item) === id);
    const held = mine.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
    if (held) stock[id] = held;
    // With one kind of goods, stacks that are not full count as well.
    if (goods.length === 1) room += mine.length * maxStack - held;
  }
  const stack = Math.min(
    ...goods.map((id) => defs.preview(stockId(id)).maxStack ?? 1),
  );
  const heavy = Math.max(
    ...goods.map((id) => defs.preview(stockId(id)).massKg),
  );
  room += Math.max(0, crate.free - (goods.length - 1)) * stack;
  room = Math.min(room, Math.floor(crate.spareKg / heavy + 1e-6));
  const total = Object.values(stock).reduce((sum, n) => sum + n, 0);
  return { stock, capacity: total + Math.max(0, room), other };
}
function wakeCraneOrders(ctx: Context, id: string) {
  if (id && ctx.db.factoryCrane) {
    for (const job of [
      ...ctx.db.factoryCrane.by_source.filter(id),
      ...ctx.db.factoryCrane.by_target.filter(id),
    ])
      if (job.on && !job.active)
        ctx.db.factoryCrane.id.update({ ...job, active: 1 });
  }
}
/** Make the items in a crate agree with what the line did. No revision changes:
 * a person who moves a stack at the same time is checked against the items.
 * Returns what was taken out and where it came from. */
const sourceOf = (ctx: Pick<Context, "db">, { id }: { id: string }) => {
  const { source } = ctx.db.inventoryItemPin.itemId.find(id) ?? {};
  return source === CRAFTED_ITEM_SOURCE || source === SHOP_ITEM_SOURCE
    ? source
    : undefined;
};
function writeCrate(
  ctx: Context,
  defs: Definitions,
  { container, items, taken, free }: Crate,
  before: Bill,
  after: Bill,
  origins?: Origins,
): InsideGoods {
  const out: InsideGoods = { goods: {}, origins: noOrigins() };
  const coming: Bill = {};
  for (const id of Object.keys(after))
    coming[id] = Math.max(0, after[id]! - (before[id] ?? 0));
  const nextCell = () => {
    for (let y = 0; y < container.height; y++)
      for (let x = 0; x < container.width; x++) {
        if (taken.has(x + "," + y)) continue;
        taken.add(x + "," + y);
        return [x, y] as const;
      }
    return undefined;
  };
  let notified = false;
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    let change = (after[id] ?? 0) - (before[id] ?? 0);
    if (change && !notified) {
      wakeCraneOrders(ctx, container.id);
      notified = true;
    }
    const mine = items
      .filter((item) => itemKey(item) === id)
      .map((item) => ({ ...item }));
    if (change < 0) {
      // Small stacks go first, so that cells come free.
      mine.sort((a, b) => (a.quantity ?? 1) - (b.quantity ?? 1));
      for (const item of mine) {
        if (!change) break;
        const n = Math.min(-change, item.quantity ?? 1);
        change += n;
        addBill(out.goods, { [id]: n });
        addOrigins(out.origins, originsOf(id, n, sourceOf(ctx, item)));
        if (n < (item.quantity ?? 1))
          ctx.db.inventoryItem.id.update({
            ...item,
            quantity: (item.quantity ?? 1) - n,
          });
        else {
          ctx.db.inventoryItem.id.delete(item.id);
          ctx.db.inventoryItemMembership.itemId.delete(item.id);
          ctx.db.inventoryItemPin.itemId.delete(item.id);
        }
      }
      if (change) throw new Error("Line took more than its crate held");
      continue;
    }
    if (!change) continue;
    const stackOf = (key: string) => defs.preview(stockId(key)).maxStack ?? 1,
      maxStack = stackOf(id);
    // On stacks of the same origin first, then into free cells while all that still comes has room
    // without them. In a full crate goods join any stack, which is then no work of a player (#2478).
    const put = (n: number, source: string | undefined, full: boolean) => {
      for (const item of mine) {
        if (!full && sourceOf(ctx, item) !== source) continue;
        const more = Math.min(n, maxStack - (item.quantity ?? 1));
        if (more <= 0) continue;
        item.quantity = (item.quantity ?? 1) + more;
        ctx.db.inventoryItem.id.update(item);
        const pin =
          full &&
          source !== CRAFTED_ITEM_SOURCE &&
          ctx.db.inventoryItemPin.itemId.find(item.id);
        if (pin && pin.source === CRAFTED_ITEM_SOURCE)
          ctx.db.inventoryItemPin.itemId.update({
            ...pin,
            source: source ?? "created",
          });
        n -= more;
        coming[id]! -= more;
      }
      while (n > 0) {
        const quantity = Math.min(n, maxStack);
        const later = Object.entries({
          ...coming,
          [id]: coming[id]! - quantity,
        }).reduce(
          (sum, [key, units]) => sum + Math.ceil(units / stackOf(key)),
          0,
        );
        if (!full && free - 1 < later) break;
        const cell = nextCell();
        if (!cell) break;
        free--;
        n -= quantity;
        coming[id]! -= quantity;
        const [x, y] = cell;
        const item = {
          id: ctx.newUuidV4().toString(),
          characterId: "",
          definitionId: stockId(id),
          grade: stockGrade(id),
          containerId: container.id,
          equipmentSlot: "",
          x,
          y,
          rotated: false,
          quantity,
        };
        defs.stage(item.id, item.definitionId);
        ctx.db.inventoryItem.insert(item);
        commitPin(ctx, defs, item.id, source);
        ctx.db.inventoryItemMembership.insert({
          itemId: item.id,
          revision: 1n,
          containerId: container.id,
          rootContainerId: container.id,
          rootCharacterId: "",
        });
        mine.push(item);
      }
      return n;
    };
    const lots = lotsOf(id, change, origins ?? noOrigins());
    const late = lots.map((lot) => put(lot.quantity, lot.source, false));
    if (late.some((n, i) => n && put(n, lots[i]!.source, true)))
      throw new Error("Line made more than its crate can hold");
  }
  return out;
}

/** Take so many of these goods out of a crate that holds them. */
export function takeFromCrate(
  ctx: Context,
  containerId: string,
  id: string,
  quantity: number,
) {
  const defs = itemDefinitions(ctx);
  const crate = crateOf(ctx, defs, containerId);
  return writeCrate(ctx, defs, crate, { [id]: quantity }, { [id]: 0 }).origins;
}
/** Put up to so many of these goods into a crate. Returns how many it took. */
export function crateRoom(ctx: Context, containerId: string, id: string) {
  const defs = itemDefinitions(ctx);
  const { stock, capacity } = stockOf(crateOf(ctx, defs, containerId), defs, [
    id,
  ]);
  return capacity - (stock[id] ?? 0);
}
export function addToCrate(
  ctx: Context,
  containerId: string,
  id: string,
  quantity: number,
  source?: string,
) {
  const defs = itemDefinitions(ctx);
  const crate = crateOf(ctx, defs, containerId);
  const { stock, capacity } = stockOf(crate, defs, [id]);
  const n = Math.min(quantity, capacity - (stock[id] ?? 0));
  if (n > 0)
    writeCrate(
      ctx,
      defs,
      crate,
      { [id]: 0 },
      { [id]: n },
      originsOf(id, n, source),
    );
  return Math.max(0, n);
}

// ------------------------------------------------------ loads of a crane (#1823)

/** Goods in the air: they are in no crate. */
export interface CraneLoad {
  id: string;
  n: number;
  /** Made by a line, as the pin of the item said. */
  crafted: boolean;
}
/** The products that a crate gives to its belts, and so the only ones to bring there. */
function crateTakes(ctx: Context, containerId: string): readonly string[] {
  const store = ctx.db.factoryStore.containerId.find(containerId),
    run = store && ctx.db.factoryRun.lineId.find(store.lineId),
    state = run && (JSON.parse(run.stateJson) as Floor["state"]);
  const lanes = store && state?.bins[store.storeId]?.lanes;
  return lanes ? [...new Set(lanes.flat())] : FACTORY_GOODS_IDS;
}
/** The heaviest load of one product that can go from crate to crate now, up to `mostKg`. A line that still works
 * waits until there is something worth a trip. */
export function craneLoad(
  ctx: Context,
  fromId: string,
  toId: string,
  only: string,
  mostKg: number,
): { id: string; n: number } | undefined {
  const { factoryStore, factoryLine } = ctx.db;
  const lines = [fromId, toId].map((id) => {
    const store = factoryStore.containerId.find(id);
    return store && factoryLine.id.find(store.lineId);
  });
  if (!lines[0] || !lines[1]) return undefined;
  const [rests] = lines.map((line) => bringUpToDate(ctx, line!));
  const takes = crateTakes(ctx, toId),
    held = new Map<string, number>();
  for (const item of itemsIn(ctx, fromId)) {
    const id = itemKey(item),
      quantity = item.quantity;
    if (
      FACTORY_GOODS_IDS.includes(stockId(id)) &&
      (takes === FACTORY_GOODS_IDS || takes.includes(id)) &&
      (!only || stockId(id) === only)
    )
      held.set(id, (held.get(id) ?? 0) + (quantity ?? 1));
  }
  if (!held.size) return undefined;
  const defs = itemDefinitions(ctx),
    to = crateOf(ctx, defs, toId);
  let best: { id: string; n: number; kg: number } | undefined;
  for (const [id, count] of held) {
    const { massKg } = defs.preview(stockId(id)),
      { stock, capacity } = stockOf(to, defs, [id]),
      n = Math.min(
        count,
        capacity - (stock[id] ?? 0),
        Math.floor(mostKg / massKg + 1e-6),
      ),
      kg = n * massKg;
    if (n > 0 && kg > (best?.kg ?? 0)) best = { id, n, kg };
  }
  return best && (rests || best.kg >= mostKg / 10) ? best : undefined;
}
/** Take a load out of a crate. The caller keeps it, or it is gone. */
export function takeLoad(
  ctx: Context,
  containerId: string,
  { id, n }: { id: string; n: number },
): CraneLoad[] {
  if (!ctx.db.inventoryContainer.id.find(containerId)) return [];
  beforeCrateChange(ctx, [containerId]);
  const lots = new Map<boolean, number>();
  let left = n;
  for (const item of itemsIn(ctx, containerId)) {
    if (itemKey(item) !== id || !left) continue;
    const held = item.quantity ?? 1,
      out = Math.min(left, held),
      crafted =
        ctx.db.inventoryItemPin.itemId.find(item.id)?.source ===
        CRAFTED_ITEM_SOURCE;
    left -= out;
    lots.set(crafted, (lots.get(crafted) ?? 0) + out);
    if (out < held)
      ctx.db.inventoryItem.id.update({ ...item, quantity: held - out });
    else {
      ctx.db.inventoryItem.id.delete(item.id);
      ctx.db.inventoryItemMembership.itemId.delete(item.id);
      ctx.db.inventoryItemPin.itemId.delete(item.id);
    }
  }
  return [...lots].map(([crafted, n]) => ({ id, n, crafted }));
}
/** Put a load into a crate. Returns what did not go in. */
export function putLoad(
  ctx: Context,
  containerId: string,
  load: readonly CraneLoad[],
): CraneLoad[] {
  if (!ctx.db.inventoryContainer.id.find(containerId)) return [...load];
  beforeCrateChange(ctx, [containerId]);
  return load.flatMap(({ id, n, crafted }) => {
    const left =
      n -
      addToCrate(
        ctx,
        containerId,
        id,
        n,
        crafted ? CRAFTED_ITEM_SOURCE : undefined,
      );
    return left ? [{ id, n: left, crafted }] : [];
  });
}

// ------------------------------------------------------------------ the state

function openLine(ctx: Context, line: LineRow, run: RunRow) {
  const defs = itemDefinitions(ctx);
  const { layout } = layoutOf(line.layoutJson);
  const stock: LineStock = {};
  const crates = new Map<string, Crate>();
  for (const { storeId, containerId } of ctx.db.factoryStore.by_line.filter(
    line.id,
  ))
    crates.set(storeId, crateOf(ctx, defs, containerId));
  const floor = loadLine(
    catalog(),
    layout,
    run.stateJson,
    (id, goods) => (stock[id] = stockOf(crates.get(id)!, defs, goods)),
  );
  // The saved reading lets the client run the same preview. Only the tank
  // row is authoritative, including when another floor has drawn from it.
  if (isOwnStation(ctx.db, line.instanceId)) {
    const tank = stationTank(ctx, line.instanceId);
    floor.state.fuel = {
      remaining: Math.round(tank.fuelL * 1e6),
      capacity: tank.tankCapacityL * 1e6,
      perKj: stationFuelPerKj.read(economyFactors()),
    };
  } else delete floor.state.fuel;
  const inside = run.originsJson
    ? {
        goods: insideOf(floor),
        origins: JSON.parse(run.originsJson) as Origins,
      }
    : firstInside(floor);
  return { defs, floor, stock, crates, inside, ready: readyIn(floor) };
}
const stockJson = ({ state }: Floor, before: LineStock) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(state.bins).map(([id, { stock, capacity }]) => {
        const { other = {} } = before[id]!;
        return [
          id,
          {
            stock,
            capacity,
            ...(Object.keys(other).length && { other }),
          },
        ];
      }),
    ),
  );
/** Power of the place now, or undefined while a ship works out its own. */
const powered = (ctx: Context, line: LineRow) =>
  readStationDeckId(line.deckId)
    ? stationLinePowered(ctx, line)
    : shipLinesPowered(ctx, line.instanceId);
/** Does something carry the heat of its machines away now? */
const cooled = (ctx: Context, line: LineRow) =>
  readStationDeckId(line.deckId)
    ? stationLineCooled(ctx, line)
    : shipLinesCooled(ctx, line.instanceId);
const setCooled = (state: Floor["state"], on: boolean) => {
  if (on) delete state.cooled;
  else state.cooled = false;
};
/** Tell the ship or the station what its line draws: its belts, and the lanes at work. A line that
 * has come to rest draws nothing; one that waits for power goes on asking for it. Without `draws`
 * it stays as it was, but never below the lanes that have a batch now, nor above all with an order. */
function syncLoad(
  ctx: Context,
  line: LineRow,
  { powered: on, ...state }: Floor["state"],
  draws?: ReadonlySet<string>,
) {
  const run = ctx.db.factoryRun.lineId.find(line.id)!;
  const resting = run.restMicros && run.savedMicros >= run.restMicros;
  const old = ctx.db.factoryLoad.lineId.find(line.id);
  const { layout } = layoutOf(line.layoutJson),
    loadOf = (lanes: Iterable<string>) =>
      lanesLoadKw(layout, new Set(lanes)) * 1000,
    open = lanesAtWork(state);
  const loadW =
    resting && on
      ? 0
      : draws
        ? loadOf(draws)
        : Math.min(
            loadOf(open),
            Math.max(
              old?.loadW ?? Infinity,
              loadOf(open.filter((id) => state.plants[id]!.job)),
            ),
          );
  if (old?.loadW === loadW) return;
  const row = { lineId: line.id, shipId: line.instanceId, loadW };
  const write = () => {
    if (old) ctx.db.factoryLoad.lineId.update(row);
    else ctx.db.factoryLoad.insert(row);
  };
  if (readStationDeckId(line.deckId))
    return changeStationLoad(ctx, line.instanceId, write);
  write();
  wakeShipPower(ctx.db, line.instanceId);
}

/** Run a floor from one moment to another. Power and cooling that came or went on
 * the way count from their own moment on. What the step budget leaves stays for
 * later. */
function replay(floor: Floor, run: RunRow, now: bigint, steps: number) {
  const finished: (Finished & { fromMicros: bigint })[] = [];
  const turns = [...run.turns];
  const coolTurns = [...run.coolTurns];
  let at = run.savedMicros;
  let budget = steps;
  for (;;) {
    const [power] = turns;
    const [cool] = coolTurns;
    const cooling = !!cool && (!power || cool.atMicros < power.atMicros);
    const turn = cooling ? cool : power;
    const until = turn && turn.atMicros < now ? turn.atMicros : now;
    const ticks = ticksBetween(at, until);
    const { tick } = floor.state;
    const done = advanceFloor(floor, ticks, { budget });
    for (const batch of done.finished)
      finished.push({
        ...batch,
        fromMicros: at + BigInt(batch.tick - tick) * TICK_MICROS,
      });
    at += BigInt(done.ticks) * TICK_MICROS;
    budget -= done.steps;
    const behind = done.ticks < ticks;
    if (behind || !turn) return { at, turns, coolTurns, finished, behind };
    if (cooling) {
      setCooled(floor.state, turn.on);
      coolTurns.shift();
    } else {
      floor.state.powered = turn.on;
      turns.shift();
    }
  }
}

/**
 * Bring a line up to now, then let `change` alter it. A line whose saved state
 * cannot be read is left alone: its crates still open, and the log says why.
 * Returns the floor as it is now.
 */
export function settleLine(
  ctx: Context,
  lineId: string,
  /** Whoever puts goods in or takes some out and knows what they are changes `inside` too. */
  change?: (floor: Floor, inside: InsideGoods) => void,
  steps = STEP_BUDGET,
  /** Manual commands finish their ownership changes after settlement. The
   * scheduled wake rechecks the queue once the whole command has committed. */
  dispatch = !change,
): Floor | undefined {
  const line = ctx.db.factoryLine.id.find(lineId);
  if (!line) return undefined;
  // Nobody counts the power of an empty station. This notes each change on the
  // line, with its time.
  if (readStationDeckId(line.deckId)) stepStationPower(ctx, line.instanceId);
  const run = ctx.db.factoryRun.lineId.find(lineId);
  if (!run) return undefined;
  let open: ReturnType<typeof openLine>;
  let done: ReturnType<typeof replay>;
  try {
    open = openLine(ctx, line, run);
    done = replay(open.floor, run, nowOf(ctx), steps);
  } catch (error) {
    console.error(`Factory line ${lineId} cannot go on: ${String(error)}`);
    return undefined;
  }
  const { defs, floor, stock, crates, inside, ready } = open;
  const { at, turns, coolTurns, finished, behind } = done;
  if (floor.state.fuel) {
    const tank = stationTank(ctx, line.instanceId),
      fuelL = floor.state.fuel.remaining / 1e6;
    if (fuelL !== tank.fuelL)
      ctx.db.shipJumpDrive.shipId.update({
        ...tank,
        fuelL,
        revision: tank.revision + 1n,
      });
  }
  // First what left the crates, then what came: only so is it known where that is from.
  const stored = [...crates].map(([id, crate]) => {
    const was = stock[id]!.stock,
      now = floor.state.bins[id]!.stock,
      [less, more]: [Bill, Bill] = [{}, {}];
    for (const good of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const n = (now[good] ?? 0) - (was[good] ?? 0);
      if (n) (n > 0 ? more : less)[good] = Math.abs(n);
    }
    return { crate, less, more };
  });
  const taken: InsideGoods = { goods: {}, origins: noOrigins() };
  for (const { crate, less } of stored) {
    const { goods, origins } = writeCrate(ctx, defs, crate, less, {});
    addBill(taken.goods, goods);
    addOrigins(taken.origins, origins);
  }
  const into = ranOn(inside, floor, catalog(), {
    ...{ ready, taken, batches: finished },
    into: stored.map(({ more }) => more),
  });
  stored.forEach(({ crate, more }, i) =>
    writeCrate(ctx, defs, crate, {}, more, into[i]),
  );
  payOrders(ctx, lineId, finished, floor.state.plants);
  let turned =
    turns.length < run.turns.length || coolTurns.length < run.coolTurns.length;
  if (!behind) {
    // The same already, unless a new plan put the room into another section.
    const on = powered(ctx, line) ?? floor.state.powered;
    turned ||= floor.state.powered !== on;
    floor.state.powered = on;
    const cool = cooled(ctx, line) ?? floor.state.cooled !== false;
    turned ||= (floor.state.cooled !== false) !== cool;
    setCooled(floor.state, cool);
  }
  const autoRepaired = applyScheduledMachineRepairs(
    floor,
    Number(nowOf(ctx) / 1000n),
  );
  change?.(floor, inside);
  const moved = dispatch && !behind && serviceBatches(ctx, line, floor);
  agree(inside, insideOf(floor));
  const originsJson = JSON.stringify(inside.origins);
  for (const { machine, id } of openBoxes(ctx, line, floor.state.layout))
    fillMachineBox(ctx, defs, floor, machine.id, id);
  const changed = moved || !!change || turned || behind || autoRepaired;
  const stateJson = saveLine(floor);
  const stockNow = stockJson(floor, stock);
  const restMicros = changed ? 0n : run.restMicros;
  // A second settlement in the same transaction can still change stock, or
  // consume a power transition. Only replay removes entries from the queues.
  if (
    at !== run.savedMicros ||
    restMicros !== run.restMicros ||
    turns.length !== run.turns.length ||
    coolTurns.length !== run.coolTurns.length ||
    stateJson !== run.stateJson ||
    stockNow !== run.stockJson ||
    originsJson !== run.originsJson
  )
    ctx.db.factoryRun.lineId.update({
      lineId,
      stateJson,
      stockJson: stockNow,
      savedMicros: at,
      turns,
      coolTurns,
      restMicros,
      originsJson,
    });
  if (changed) wakeAt(ctx, lineId, nowOf(ctx) + SOON_MICROS);
  if (change || finished.length)
    for (const job of ctx.db.factoryCrane?.by_line.filter(lineId) ?? [])
      if (
        job.on &&
        !job.active &&
        job.toId.startsWith("input:") &&
        job.note.startsWith("Input")
      )
        ctx.db.factoryCrane.id.update({ ...job, active: 1 });
  // Every lane with an order, until the timer has found out which of them really work.
  syncLoad(
    ctx,
    line,
    floor.state,
    changed ? new Set(lanesAtWork(floor.state)) : undefined,
  );
  return floor;
}

/** Put another layout under a line that is up to date. Returns the goods of
 * pieces that are gone and where they came from. The caller has emptied the crates that go, has made the
 * new ones, and settles the line afterwards. */
export function relayLine(ctx: Context, line: LineRow, layout: FactoryLayout) {
  const run = ctx.db.factoryRun.lineId.find(line.id)!;
  closeMachineBoxes(ctx, line, true);
  const { floor, inside, ready } = openLine(ctx, line, run);
  for (const job of [...(ctx.db.factoryCrane?.by_line.filter(line.id) ?? [])]) {
    if (
      !layout.overhead?.some((p) => p.id === job.craneId) ||
      (job.toId.startsWith("input:") &&
        !layout.machines.some((m) =>
          job.toId.startsWith("input:" + m.id + ":"),
        ))
    ) {
      ctx.db.factoryCrane.id.delete(job.id);
      if (job.loadW) wakeShipPower(ctx.db, line.instanceId);
    }
  }
  const goods: Bill = rebuildFloor(
    floor,
    layout,
    ({ facility, size }) =>
      BUILD_MACHINES[machineKindOf(facility, size)].target,
  );
  for (const row of [...(ctx.db.factoryBatch?.by_line.filter(line.id) ?? [])]) {
    if (!floor.state.plants[row.machineId]) releaseBatch(ctx, row);
    else if (
      row.running &&
      routesOf(floor.net).some(
        ({ from, to }) =>
          from.owner === row.machineId ||
          to.some((p) => p.owner === row.machineId),
      )
    )
      fail("Cancel the grid order before adding a belt");
  }
  serveOrders(floor, isItem);
  // What a machine had ready it has made itself; the rest lay on belts and in inputs.
  const made = addBill(ready, readyIn(floor), -1);
  const origins = takeLot(
    inside.goods,
    inside.origins,
    addBill({ ...goods }, made, -1),
  );
  addBill(origins.crafted, made);
  ctx.db.factoryLine.id.update({ ...line, layoutJson: JSON.stringify(layout) });
  ctx.db.factoryRun.lineId.update({
    ...run,
    stateJson: saveLine(floor),
    restMicros: 0n,
    originsJson: JSON.stringify(inside.origins),
  });
  for (const { id } of [...ctx.db.factoryOrder.by_line.filter(line.id)])
    if (!floor.state.plants[id.slice(line.id.length + 1)])
      ctx.db.factoryOrder.id.delete(id);
  return { goods, origins };
}

// ------------------------------------------------------------------- the timer

/** After a change, the next stop is worked out this much later, not in the
 * transaction of the person who made the change. */
const SOON_MICROS = 200_000n;
/** Look again at a line whose stop is too far off to work out in one go. So it never
 * lies far behind, and a person who opens a machine of it does not wait. */
const UNKNOWN_REST_MICROS = 100_000_000n;

/** The timer of a line: it stops now, or somebody changed it a moment ago. */
export function wakeLine(ctx: Context, { wake }: { wake: { lineId: string } }) {
  if (!ctx.sender.isEqual(ctx.databaseIdentity)) fail("Server schedule only");
  const { lineId } = wake;
  const row = ctx.db.factoryLine.id.find(lineId);
  if (!row) return;
  closeMachineBoxes(ctx, row);
  const budget = wakeBudget(layoutOf(row.layoutJson).layout);
  const floor = settleLine(ctx, lineId, undefined, budget);
  const run = ctx.db.factoryRun.lineId.find(lineId);
  if (!floor || !run) return; // It cannot go on.
  const nextRepair = nextScheduledRepairMicros(floor);
  const dueRepair =
    nextRepair !== undefined && nextRepair > nowOf(ctx)
      ? nextRepair
      : undefined;
  // The ship woke it, but nothing changed: it still stops when it would have.
  if (run.restMicros > nowOf(ctx)) {
    const next =
      dueRepair !== undefined && dueRepair < run.restMicros
        ? dueRepair
        : run.restMicros;
    wakeAt(ctx, lineId, next);
  } else if (run.restMicros && dueRepair !== undefined) {
    wakeAt(ctx, lineId, dueRepair);
  }
  if (run.restMicros) return;
  // Behind: the next timer is set already.
  if (ticksBetween(run.savedMicros, nowOf(ctx))) return;
  const line = ctx.db.factoryLine.id.find(lineId)!;
  const { rest: ticks, draws } = lookAhead(
    openLine(ctx, line, run).floor,
    budget,
    new Set(
      [...(ctx.db.factoryBatch?.by_line.filter(lineId) ?? [])]
        .filter((row) => row.running)
        .map((row) => row.machineId),
    ),
  );
  const rest =
    ticks === undefined ? 0n : run.savedMicros + BigInt(ticks) * TICK_MICROS;
  if (run.restMicros !== rest)
    ctx.db.factoryRun.lineId.update({ ...run, restMicros: rest });
  const planned =
    ticks === undefined
      ? nowOf(ctx) + UNKNOWN_REST_MICROS
      : rest > nowOf(ctx)
        ? rest
        : undefined;
  const nextWake =
    planned !== undefined && dueRepair !== undefined
      ? planned < dueRepair
        ? planned
        : dueRepair
      : (planned ?? dueRepair);
  if (nextWake !== undefined) wakeAt(ctx, lineId, nextWake);
  syncLoad(ctx, line, floor.state, draws);
  // What it made weighs other than what it took.
  if (!readStationDeckId(line.deckId))
    markShipFlightDirty(ctx, line.instanceId);
}

// --------------------------------------------------- calls from other parts

/** Before anybody moves items in or out of these containers. */
export function beforeCrateChange(
  ctx: Context,
  containerIds: readonly (string | undefined)[],
) {
  const lines = new Set<string>();
  const boxes = new Map<string, BoxGoods>();
  for (const id of containerIds) {
    if (id) wakeCraneOrders(ctx, id);
    const store = id && ctx.db.factoryStore?.containerId.find(id);
    if (store) lines.add(store.lineId);
    const box = id && readMachineBoxId(id);
    if (!box) continue;
    commanded(ctx, box, true);
    lines.add(box.lineId);
    boxes.set(id, { in: {}, out: {} });
  }
  for (const lineId of lines)
    if (!settleLine(ctx, lineId, () => {}) && boxes.size)
      fail("This line cannot go on");
  for (const id of boxes.keys()) boxes.set(id, boxGoods(ctx, id));
  return boxes;
}
/** After things moved: what somebody put into a machine or took out of it counts in the machine.
 * Throws when it does not take that. */
export function afterCrateChange(
  ctx: Context,
  before: ReturnType<typeof beforeCrateChange>,
) {
  for (const [id, was] of before) {
    const now = boxGoods(ctx, id);
    const { lineId, machineId } = readMachineBoxId(id)!;
    settleLine(ctx, lineId, (floor) => {
      for (const side of ["out", "in"] as const)
        for (const good of new Set([
          ...Object.keys(was[side]),
          ...Object.keys(now[side]),
        ])) {
          const n = (now[side][good] ?? 0) - (was[side][good] ?? 0);
          if (n < 0) {
            const product =
              Object.keys(handStock(floor, machineId, side)).find(
                (id) => ofHands(id) === good,
              ) ?? good;
            if (
              side === "out" &&
              ofHands(product) &&
              goesToFreight(floor.catalog.get(product)!) &&
              isOwnStation(
                ctx.db,
                ctx.db.factoryLine.id.find(lineId)!.instanceId,
              )
            )
              fail(
                "Choose “To cargo grid” on the machine to store this on the station",
              );
            handTake(floor, machineId, side, { [product]: -n });
          }
          if (n <= 0) continue;
          const { room, reason } = handRoom(floor, machineId, good);
          if (side === "out" || reason) fail(reason ?? "Nothing goes in there");
          if (n > room) fail(`It has room for ${room} more. Split the stack`);
          handLoad(floor, machineId, good, n);
        }
    });
  }
}
/** Open a machine as a storage: the things in it lie there until nobody stands at it. */
export function openFactoryMachine(
  ctx: Context,
  args: { lineId: string; machineId: string },
) {
  const { line, actor } = commanded(ctx, args, true);
  const { machines } = layoutOf(line.layoutJson).layout;
  const place = stationPlace(ctx, actor),
    deck = ctx.db.constructionDeck.id.find(line.deckId),
    ship = ctx.db.constructionInstance.id.find(line.instanceId);
  addMachineBox(
    ctx,
    line,
    machines.find(({ id }) => id === args.machineId)!,
    place
      ? { elevationM: place.elevationM, revision: 1n }
      : {
          elevationM: deck!.elevation + CARGO_STANDING_OFFSET_M,
          revision: ship!.revision,
        },
  );
  if (!settleLine(ctx, line.id)) fail("This line cannot go on");
}
/** Does this person stand at the machine that a box belongs to? */
export function atMachineBox(
  ctx: ViewContext & Parameters<typeof reachNow>[0],
  actor: { id: string; localX: number; localY: number },
  containerId: string,
) {
  const box = readMachineBoxId(containerId),
    line = box && ctx.db.factoryLine.id.find(box.lineId);
  return !!line && machineWithin(ctx, line, box.machineId, actor);
}
/** Forget the boxes that nobody stands at, or all of them before the ship changes. */
export function closeMachineBoxes(ctx: Context, line: LineRow, all = false) {
  const { layout } = layoutOf(line.layoutJson);
  const boxes = openBoxes(ctx, line, layout);
  if (!boxes.length) return;
  const people = all
    ? []
    : readStationDeckId(line.deckId)
      ? [...stationPeople(ctx, line.instanceId)].map(({ body }) => body)
      : [...ctx.db.character.by_ship.filter(line.instanceId)];
  for (const { machine, id } of boxes)
    if (
      !people.some(
        (one) => one.connected && machineWithin(ctx, line, machine.id, one),
      )
    )
      dropMachineBox(ctx, id);
}
// ---------------------------------------------------------------------- people

const HOUR_TICKS = 72_000;
/** Pay whoever gave the orders for what was finished, in parts of an hour. */
function payOrders(
  ctx: Context,
  lineId: string,
  finished: ReturnType<typeof replay>["finished"],
  plants: Floor["state"]["plants"],
) {
  if (!finished.length) return;
  for (const machine of new Set(finished.map((batch) => batch.machine))) {
    const order = ctx.db.factoryOrder.id.find(orderIdOf(lineId, machine));
    if (!order) continue;
    const parts = finished
      .filter((batch) => batch.machine === machine)
      .flatMap(({ fromMicros, every, count }) => {
        const each = Math.max(1, Math.floor(HOUR_TICKS / (every || 1)));
        return Array.from({ length: Math.ceil(count / each) }, (_, i) => ({
          atMicros: fromMicros + BigInt(i * each * every) * TICK_MICROS,
          count: Math.min(each, count - i * each),
        }));
      });
    // A new order waits for the last batch, so all of these are of one product.
    payBatches(
      ctx,
      order.characterId,
      order.productId,
      (
        catalog().get(stockId(order.productId))?.name ?? order.productId
      ).toLowerCase() + gradeMark(order.productId),
      parts,
      order.seenMicros,
    );
    noteShipGoodsMade(
      ctx,
      order.characterId,
      stockId(order.productId),
      parts.reduce((sum, { count }) => sum + count, 0) *
        (recipeOf(catalog(), plants[machine]!)?.output ?? 0),
    );
  }
}
/** Orders are kept by lane; the first lane has the id of its machine. */
const orderIdOf = (lineId: string, machineId: string) =>
  `${lineId}#${machineId}`;
type LineOwner = Pick<LineRow, "deckId" | "instanceId" | "designId">;
/** Hand machines of a station that are there for everybody. */
const isPublic = ({ deckId, designId }: LineOwner) =>
  !!readStationDeckId(deckId) && !!lineDesign(designId)?.public;
/** The owner of a ship gives orders there, a tester on a station, until stations
 * have staff. */
const mayOrder = (ctx: ViewContext, line: LineOwner) =>
  readStationDeckId(line.deckId)
    ? isPublic(line) || stationStaff(ctx.db, ctx.sender)
    : ownedGameShipAccess(ctx, line.instanceId, line.deckId).useObjects;
/** Whoever may use the crates of a ship may build there and use the hand slots. */
const mayUse = (
  ctx: ViewContext,
  line: LineOwner,
  actor: { id: string },
  /** None in a view, which cannot see a grant run out. */
  nowMicros?: bigint,
) =>
  readStationDeckId(line.deckId)
    ? mayOrder(ctx, line)
    : canAccessShipCargo(ctx, line.instanceId, actor, nowMicros);
/** A public machine belongs to whoever gave it its order, for as long as anything
 * lies in it. What lies there does not go away by itself, so the saved state says
 * it as well as the state of now. */
function checkTurn(
  ctx: Context,
  { lineId, machineId }: { lineId: string; machineId: string },
  actor: { id: string },
  hands: boolean,
) {
  const run = ctx.db.factoryRun.lineId.find(lineId);
  const plants = run
    ? (JSON.parse(run.stateJson) as Floor["state"]).plants
    : {};
  let mine = false;
  // Hands reach into all lanes, an order is for one of them.
  for (const id of hands ? lanesOf({ plants }, machineId) : [machineId]) {
    const holder = ctx.db.factoryOrder.id.find(
      orderIdOf(lineId, id),
    )?.characterId;
    const plant = plants[id];
    if (holder === actor.id) mine = true;
    else if (plant && sumOf(plantGoods(plant)))
      fail("Somebody else's goods are in this machine");
  }
  if (hands && !mine) fail("Choose what it makes first");
}
/** Nobody keeps a public machine for ever (coordinator, 2026-12-25): a day after its
 * holder last stood by it, their goods go to the Freight exchange of the station,
 * where they wait for them. Done when anybody looks, so it needs no timer. */
const HOLD_MICROS = 24n * 3_600_000_000n;
function freeMachines(ctx: Context, line: LineRow) {
  if (!isPublic(line)) return;
  for (const order of [...ctx.db.factoryOrder.by_line.filter(line.id)]) {
    if (nowOf(ctx) - order.seenMicros < HOLD_MICROS) continue;
    const machineId = order.id.slice(line.id.length + 1);
    if (runningBatch(ctx.db, line.id, machineId)) continue;
    let made = "",
      goods: Bill = {};
    // Up to now first: what it finished meanwhile is theirs, and they are paid for it.
    const floor = settleLine(ctx, line.id, (now) => {
      made = now.state.plants[machineId]?.target ?? "";
      goods = clearPlant(now, machineId);
    });
    if (!floor) continue;
    ctx.db.factoryOrder.id.delete(order.id);
    const holder = ctx.db.character.id.find(order.characterId);
    if (!holder) continue;
    for (const [id, n] of Object.entries(goods))
      keepFreight(
        ctx,
        holder,
        line.instanceId,
        ofHands(id) ?? stockId(id),
        "common",
        n,
        Infinity,
        id === made ? n : 0,
        stockGrade(id),
      );
  }
}
const sumOf = (bill: Record<string, number>) =>
  Object.values(bill).reduce((all, n) => all + n, 0);
function machineWithin(
  ctx: Parameters<typeof reachNow>[0],
  line: Pick<LineRow, "layoutJson" | "x" | "y">,
  machineId: string,
  actor: { id: string; localX: number; localY: number },
) {
  const gap = machineGapM(layoutOf(line.layoutJson).layout, machineId, [
    actor.localX - line.x,
    actor.localY - line.y,
  ]);
  // A step more than the client asks for: they may be walking.
  const reachM = reachNow(ctx, actor.id, "screen", FIXTURE_REACH_M + 0.5);
  return reachM !== undefined && gap <= reachM;
}
/** The line and machine that a person stands at and may command. `hands`: only
 * to put goods in or take them out. Orders name a lane of it. */
export function commanded(
  ctx: Context,
  { lineId, machineId }: { lineId: string; machineId: string },
  hands = false,
  queue = false,
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const line = [...linesInView(ctx)].find(({ id }) => id === lineId);
  if (!actor || !line) return fail("You are not at this machine");
  if (hands) {
    if (!mayUse(ctx, line, actor, nowOf(ctx)))
      fail("You need access to the cargo of this ship");
  } else if (!mayOrder(ctx, line))
    fail("Only the owner can give this machine orders");
  if (!machineWithin(ctx, line, machineOfLane(machineId), actor))
    fail("Go to the machine first");
  freeMachines(ctx, line);
  if (!queue) {
    if (runningBatch(ctx.db, lineId, machineId))
      fail("A grid order is running");
    if (isPublic(line)) checkTurn(ctx, { lineId, machineId }, actor, hands);
  }
  return { actor, line };
}
/** What a player can hold and a crate can take. */
const isItem = (id: string) => isInventoryItem(stockId(id));

export function queueFactoryBatch(
  ctx: Context,
  args: {
    lineId: string;
    machineId: string;
    productId: string;
    batches: number;
  },
) {
  const { actor, line } = commanded(ctx, args, false, true);
  if (
    !settleLine(
      ctx,
      args.lineId,
      (floor) => addBatch(ctx, line, actor, floor, args),
      STEP_BUDGET,
      true,
    )
  )
    fail("This line cannot go on");
}
/** Tell a lane of a machine what to make and how much; 0 batches is until it is stopped. */
export function orderFactoryMachine(
  ctx: Context,
  args: {
    lineId: string;
    machineId: string;
    productId: string;
    batches: number;
  },
) {
  tellMachine(ctx, args, (floor, work) =>
    startOrder(
      floor,
      args.machineId,
      work?.id ?? args.productId,
      args.batches,
      isItem,
      work,
    ),
  );
}
/** Choose what a waiting machine makes, so that goods for it can be put in before
 * it is started. */
export function setFactoryRecipe(
  ctx: Context,
  args: { lineId: string; machineId: string; productId: string },
) {
  tellMachine(ctx, args, (floor, work) =>
    setRecipe(floor, args.machineId, work?.id ?? args.productId, isItem, work),
  );
}
function tellMachine(
  ctx: Context,
  args: { lineId: string; machineId: string; productId: string },
  tell: (floor: Floor, work: ReturnType<typeof resolveWork>) => Returned,
) {
  const { lineId, machineId } = args;
  const productId = args.productId.split("|")[0]!;
  const { actor, line } = commanded(ctx, args);
  assertTechnologyPlan(ctx, actor.id, productId);
  const floor = settleLine(ctx, lineId, (now) => {
    let back: Returned;
    try {
      checkStationProduct(ctx, line.instanceId, productId);
      const owner = args.productId.includes("workshop/accept/")
        ? access(ctx, ctx.timestamp.microsSinceUnixEpoch)
        : undefined;
      const work = resolveWork(
        now,
        machineId,
        args.productId,
        ctx.db.characterSkill?.by_character.filter(actor.id) ?? [],
        owner && now.state.plants[machineId]?.size === "sm"
          ? offeredStock(
              now.state.plants[machineId]!,
              owner.data.items.filter(
                (i) =>
                  !i.equipmentSlot && owner.carriedContainer(i.containerId),
              ),
            )
          : undefined,
        SKILL_RANKS,
      );
      const plant = now.state.plants[machineId];
      if (
        plant &&
        Object.keys(plant.output).some(
          (id) => id.startsWith("item:") && plant.output[id]! > 0,
        )
      )
        fail("Collect the finished equipment first");
      back = tell(now, work);
      if (plant) {
        delete plant.madeLevel;
        const item = handmadeOf(productId);
        if (item && inventoryDefinition(item).category === "weapon")
          plant.madeLevel = weaponLevel(characterLevel(ctx, actor.id), 1);
        if (work?.recipe?.id.startsWith("workshop/weapon/"))
          plant.madeLevel = weaponLevel(
            characterLevel(ctx, actor.id),
            Math.min(
              ...Object.keys(work.recipe.inputs)
                .filter((key) => key.includes("#G"))
                .map(stockGrade),
            ),
          );
      }
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
    putBack(ctx, lineId, back);
  });
  if (!floor) fail("This line cannot go on");
  // The crates again, with other goods in mind and with what came back.
  settleLine(ctx, lineId, () => {});
  const id = orderIdOf(lineId, machineId);
  ctx.db.factoryOrder.id.delete(id);
  ctx.db.factoryOrder.insert({
    id,
    lineId,
    characterId: actor.id,
    productId,
    grade: stockGrade(productId),
    seenMicros: nowOf(ctx),
  });
}
/** Goods that a new order has no use for go back into the crate they came from. */
function putBack(ctx: Context, lineId: string, { store, goods }: Returned) {
  const ids = Object.keys(goods);
  if (!ids.length) return;
  const row = [...ctx.db.factoryStore.by_line.filter(lineId)].find(
    ({ storeId }) => storeId === store,
  );
  if (!row) return fail("Take the goods out of the machine first");
  const defs = itemDefinitions(ctx);
  const crate = crateOf(ctx, defs, row.containerId);
  const { stock, capacity } = stockOf(crate, defs, ids);
  if (sumOf(stock) + sumOf(goods) > capacity)
    fail(
      `Make room in the ${crate.container.name.toLowerCase()} first: ` +
        ids
          .map(
            (id) =>
              `${goods[id]} × ${defs.preview(stockId(id)).name.toLowerCase()}${gradeMark(id)}`,
          )
          .join(" and ") +
        " must go back into it",
    );
  writeCrate(ctx, defs, crate, {}, goods);
}
/** Pause, resume or stop the order of a machine. */
export function changeFactoryOrder(
  ctx: Context,
  args: { lineId: string; machineId: string; change: string },
) {
  const { change } = args;
  if (change !== "pause" && change !== "resume" && change !== "stop")
    return fail("Unknown change");
  commanded(ctx, args);
  const floor = settleLine(ctx, args.lineId, (now) => {
    try {
      changeOrder(now, args.machineId, change);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  });
  if (!floor) fail("This line cannot go on");
}

/** The middle of a line, which decides the room it is seen from. */
export function middleOf(line: LineRow) {
  const { bounds } = layoutOf(line.layoutJson).layout;
  return {
    x: line.x + (bounds.x0 + bounds.x1) / 2,
    y: line.y + (bounds.y0 + bounds.y1) / 2,
  };
}
/** Lines of the ship somebody is aboard: the owner sees all, a guest the rooms in
 * view. */
function* shipLinesInView(
  ctx: ViewContext,
  actor: NonNullable<ReturnType<Db["character"]["id"]["find"]>>,
) {
  const at = ctx.db.constructionLocation.characterId.find(actor.id);
  const near =
    at && at.instanceId === actor.shipId
      ? [...ctx.db.factoryLine.by_instance.filter(at.instanceId)].filter(
          ({ deckId }) => deckId === at.deckId,
        )
      : [];
  if (!at || !near.length) return;
  if (
    !ownedGameShipAccess(ctx, at.instanceId, at.deckId).readInterior &&
    !acceptedPassengerAccess(ctx, actor.id).readInterior
  )
    return;
  const instance = ctx.db.constructionInstance.id.find(at.instanceId);
  const deck = ctx.db.constructionDeck.id.find(at.deckId);
  if (!instance || !deck) return;
  const sight = resolveInteriorVisibility(ctx, actor, instance, deck);
  for (const line of near) {
    const { x, y } = middleOf(line);
    if (sight.isPointVisible(x, y)) yield line;
  }
}
export function* linesInView(ctx: ViewContext & StationReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return;
  const place = stationPlace(ctx, actor);
  if (!place) return yield* shipLinesInView(ctx, actor);
  const near = [
    ...ctx.db.factoryLine.by_instance.filter(place.stationId),
  ].filter(({ deckId }) => deckId === place.deckId);
  // Nothing on this deck: the position stays unread.
  if (!near.length) return;
  const { sees } = stationSight(ctx, place);
  for (const line of near)
    if (sees({ deck: place.deck, ...middleOf(line) })) yield line;
}
export function visibleFactoryLines(ctx: ViewContext) {
  const out = [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  for (const { createdMicros: _, ...line } of linesInView(ctx)) {
    const run = ctx.db.factoryRun.lineId.find(line.id);
    if (!run || !actor) continue;
    const use = mayUse(ctx, line, actor);
    let stateJson = run.stateJson;
    if (isOwnStation(ctx.db, line.instanceId)) {
      const state = JSON.parse(stateJson) as Floor["state"];
      const tank = use && ctx.db.shipJumpDrive.shipId.find(line.instanceId);
      if (!tank) delete state.fuel;
      else if (state.fuel) state.fuel.remaining = Math.round(tank.fuelL * 1e6);
      stateJson = JSON.stringify(state);
    }
    out.push({
      ...line,
      stateJson,
      // What lies in the crates is for whoever may open them (#1786).
      stockJson: use
        ? run.stockJson
        : JSON.stringify(stockAtAGlance(JSON.parse(run.stockJson))),
      savedMicros: run.savedMicros,
      cratesJson: JSON.stringify(
        Object.fromEntries(
          use
            ? [...ctx.db.factoryStore.by_line.filter(line.id)].map(
                ({ storeId, containerId }) => [storeId, containerId],
              )
            : [],
        ),
      ),
      mayOrder: mayOrder(ctx, line),
      mayUse: use,
      cranesJson: JSON.stringify(
        [...(ctx.db.factoryCrane?.by_line.filter(line.id) ?? [])].map(
          (job) => ({
            id: job.craneId,
            run: JSON.parse(job.runJson),
            on: job.on,
            note: use ? job.note : "",
            ...(use &&
              mayOrder(ctx, line) && {
                job: {
                  from: job.fromId,
                  to: job.toId,
                  keep: job.keep,
                  goods: job.goods,
                },
              }),
          }),
        ),
      ),
      paidJson:
        (use && ctx.db.factoryBuild.lineId.find(line.id)?.paidJson) || "{}",
    });
  }
  return out;
}
/** Bring the crates of a line up to now, unless that was a moment ago or it rests. Returns if it rests. */
function bringUpToDate(ctx: Context, line: LineRow): boolean {
  const run = ctx.db.factoryRun.lineId.find(line.id);
  if (!run) return true;
  const resting =
    !!run.restMicros &&
    run.savedMicros >= run.restMicros &&
    !run.turns.length &&
    !run.coolTurns.length;
  if (nowOf(ctx) - run.savedMicros < 1_000_000n) return resting;
  if (resting) {
    const now = JSON.parse(run.stateJson) as Floor["state"];
    if (
      now.powered === (powered(ctx, line) ?? true) &&
      (now.cooled !== false) === (cooled(ctx, line) ?? true)
    )
      return true;
  }
  settleLine(ctx, line.id);
  return false;
}
/** A person looks at the lines around them: bring the crates up to now. A line
 * that has come to rest costs nothing. */
export function lookAtFactory(ctx: Context) {
  for (const line of linesInView(ctx)) {
    freeMachines(ctx, line);
    closeMachineBoxes(ctx, line);
    noteSeen(ctx, line.id);
    bringUpToDate(ctx, line);
  }
}

/** Whoever gave an order is paid for what it makes in the hours after they were
 * last there. */
const SEEN_STEP_MICROS = 600_000_000n;
function noteSeen(ctx: Context, lineId: string) {
  let me: string | undefined;
  for (const order of [...ctx.db.factoryOrder.by_line.filter(lineId)]) {
    if (nowOf(ctx) - order.seenMicros < SEEN_STEP_MICROS) continue;
    me ??= activeCharacterFor(ctx.db, ctx.sender)?.id;
    if (order.characterId !== me) continue;
    // What was finished before this visit counts from the visit before it.
    settleLine(ctx, lineId);
    // A scheduled grid run can finish during settlement and give the
    // machine to another customer. Never replace that customer's order.
    const current = ctx.db.factoryOrder.id.find(order.id);
    if (current?.characterId === me)
      ctx.db.factoryOrder.id.update({ ...current, seenMicros: nowOf(ctx) });
  }
  for (const row of [...(ctx.db.factoryBatch?.by_line.filter(lineId) ?? [])]) {
    if (nowOf(ctx) - row.seenMicros < SEEN_STEP_MICROS) continue;
    me ??= activeCharacterFor(ctx.db, ctx.sender)?.id;
    if (row.characterId === me)
      ctx.db.factoryBatch.id.update({ ...row, seenMicros: nowOf(ctx) });
  }
}

// -------------------------------------------------------------------- operator

function record(
  ctx: Context,
  args: { operationId: string },
  kind: string,
  run: () => unknown,
) {
  requireShipOperator(ctx);
  const request = archiveJson(args);
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const summary = run();
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson(summary),
    createdMicros: nowOf(ctx),
  });
}
const lineIdOf = (instanceId: string, designId: string) =>
  `${instanceId}/${designId}`;

type Spot = {
  deckId: string;
  /** Corner of the layout, in metres of the place. */
  x: number;
  y: number;
  elevationM: number;
  revision: bigint;
  /** Of a station; what is aboard a ship belongs to its owner. */
  roomId?: string;
  people: { x: number; y: number }[];
  /** Says if a person could stand at this point now. */
  clear?: (x: number, y: number) => boolean;
  /** Moves what is loose out of the way, once the line stands. */
  makeRoom?: () => void;
};
function stationSpot(ctx: Context, stationId: string, design: LineDesign) {
  const host = ctx.db.stationPlanHost.stationId.find(stationId);
  const station = host && stationStructureFor(ctx.db, host);
  if (!station) return undefined;
  const { place } = design;
  const room = "room" in place ? station.rooms.get(place.room) : undefined;
  if (!room || !("planId" in place) || place.planId !== host.planId)
    return fail("No such line for this station");
  const wing = station.plan.wings.find((w) => w.id === room.wing)!;
  if (wing.angleDeg) fail("Lines stand in wings that are not turned");
  const [x, y] = wingToStation(wing, design.origin);
  return {
    deckId: stationDeckId(stationId, room.deck),
    x,
    y,
    elevationM: station.decks.get(room.deck)!.elevationM,
    revision: 1n,
    roomId: room.id,
    people: [...stationPeople(ctx, stationId)].filter(
      ({ deck }) => deck === room.deck,
    ),
  } satisfies Spot;
}
export const peopleOnDeck = (ctx: Context, shipId: string, deckId: string) =>
  [...ctx.db.character.by_ship.filter(shipId)]
    .filter(
      ({ id }) =>
        ctx.db.constructionLocation.characterId.find(id)?.deckId === deckId,
    )
    .map(({ localX, localY }) => ({ x: localX, y: localY }));
function shipSpot(ctx: Context, shipId: string, design: LineDesign) {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  const prefab = instance && prefabBindingOf(instance)?.doc.id;
  if (!instance || !prefab || !ctx.db.ship.id.find(shipId)) return undefined;
  const { place } = design;
  if (!("prefabId" in place) || place.prefabId !== prefab)
    return fail("No such line for this kind of ship");
  const deckId = instance.spawnDeckId;
  const deck = ctx.db.constructionDeck.id.find(deckId);
  if (!deck) return fail("Unknown deck");
  const [x, y] = design.origin;
  const { x0, y0, x1, y1 } = design.layout.bounds;
  const crates = cargoOnGround(ctx, shipId, deckId, {
    x0: x + x0,
    y0: y + y0,
    x1: x + x1,
    y1: y + y1,
  }).map(({ id }) => id);
  const { obstacles, segments, ...rest } = constructionCollision(
    ctx,
    instance,
    deckId,
  );
  // Those move once the line stands.
  const other = ({ id }: { id: string }) =>
    !crates.some((crate) => id.includes(crate));
  const frame = {
    ...rest,
    obstacles: obstacles.filter(other),
    segments: segments.filter(other),
  };
  return {
    deckId,
    x,
    y,
    elevationM: deck.elevation + CARGO_STANDING_OFFSET_M,
    revision: instance.revision,
    people: peopleOnDeck(ctx, shipId, deckId),
    clear: (x: number, y: number) =>
      canOccupyDeck(frame, { shipId, deckId, position: [x, y] }, CLEAR_M),
    makeRoom: () =>
      stowCrates(
        ctx,
        instance,
        deckId,
        crates,
        design.crates.map(({ access }) => [x + access[0], y + access[1]]),
      ),
  } satisfies Spot;
}
/** Free floor around each point of the ground a line will stand on. */
const CLEAR_M = 0.15;

/** The container of a crate and where people open it. */
export function addCrate(
  { db }: Context,
  crate: {
    containerId: string;
    lineId: string;
    storeId: string;
    name: string;
    at: readonly [number, number];
    access: readonly [number, number];
    place: {
      instanceId: string;
      deckId: string;
      elevationM: number;
      revision: bigint;
    };
  },
) {
  const { containerId, lineId, storeId, place } = crate;
  const { instanceId, deckId } = place;
  db.inventoryContainer.insert({
    id: containerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: crate.name,
    ...LINE_CRATE,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: instanceId,
    localX: crate.at[0],
    localY: crate.at[1],
    carried: false,
  });
  db.inventoryContainerScope.insert({
    containerId,
    rootContainerId: containerId,
    revision: 1n,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId,
    deckId,
    placedObjectId: `factory:${containerId}`,
    instanceRevision: place.revision,
    definitionRevision: "factory-crate",
    accessX: crate.access[0],
    accessY: crate.access[1],
    accessZ: place.elevationM,
    lifecycle: "active",
  });
  db.factoryStore.insert({ containerId, lineId, storeId });
}
/** Forget an empty crate. */
export function dropCrate({ db }: Context, containerId: string) {
  db.stationContainerPolicy.containerId.delete(containerId);
  db.inventoryContainerScope.containerId.delete(containerId);
  db.inventoryContainer.id.delete(containerId);
  db.factoryStore.containerId.delete(containerId);
}
/** Forget a line whose crates are gone. */
export function dropLine(ctx: Context, line: LineRow) {
  const { db } = ctx;
  closeMachineBoxes(ctx, line, true);
  const wake = db.factoryWake.lineId.find(line.id);
  if (wake) db.factoryWake.scheduledId.delete(wake.scheduledId);
  for (const row of [...(db.factoryBatch?.by_line.filter(line.id) ?? [])])
    releaseBatch(ctx, row);
  for (const { id } of [...db.factoryOrder.by_line.filter(line.id)])
    db.factoryOrder.id.delete(id);
  db.factoryRun.lineId.delete(line.id);
  db.factoryBuild.lineId.delete(line.id);
  for (const job of [...(db.factoryCrane?.by_line.filter(line.id) ?? [])])
    db.factoryCrane.id.delete(job.id);
  const drop = () => db.factoryLoad.lineId.delete(line.id);
  if (readStationDeckId(line.deckId))
    changeStationLoad(ctx, line.instanceId, drop);
  else {
    drop();
    markShipFlightDirty(ctx, line.instanceId);
    wakeShipPower(db, line.instanceId);
  }
  db.factoryLine.id.delete(line.id);
}

/** Set up a line on a station or a ship. A station owns its line and everything
 * in it; aboard a ship all of it belongs to the owner of the ship. */
export function placeFactoryLine(
  ctx: Context,
  args: { operationId: string; instanceId: string; designId: string },
) {
  record(ctx, args, "place-factory-line", () => {
    const design = lineDesign(args.designId);
    if (!design) return fail("No such line");
    return { lineId: standLine(ctx, args.instanceId, design) };
  });
}
/** Put up a line; its place is free. */
export function standLine(
  ctx: Context,
  instanceId: string,
  design: LineDesign,
) {
  const { db } = ctx;
  const spot: Spot =
    stationSpot(ctx, instanceId, design) ??
    shipSpot(ctx, instanceId, design) ??
    fail("Unknown station or ship");
  const { x, y, deckId, roomId } = spot;
  const id = lineIdOf(instanceId, design.id);
  if (db.factoryLine.id.find(id)) fail("This line is already there");
  const own = lineObstacles(id, design.layout, [x, y]);
  const xs = own.flatMap(({ vertices }) => vertices.map(([px]) => px));
  const ys = own.flatMap(({ vertices }) => vertices.map(([, py]) => py));
  for (const person of spot.people)
    if (
      person.x > Math.min(...xs) - 0.5 &&
      person.x < Math.max(...xs) + 0.5 &&
      person.y > Math.min(...ys) - 0.5 &&
      person.y < Math.max(...ys) + 0.5
    )
      fail("Someone stands there");
  for (const { vertices } of own) {
    const [[x0, y0], , [x1, y1]] = vertices;
    for (let px = x0 + CLEAR_M; px < x1; px += CLEAR_M * 2)
      for (let py = y0 + CLEAR_M; py < y1; py += CLEAR_M * 2)
        if (spot.clear && !spot.clear(px, py))
          fail("Something stands in the way");
  }
  const bins: Floor["state"]["bins"] = {};
  for (const crate of design.crates) {
    const containerId = `${id}/${crate.store}`;
    const at = design.layout.stores.find((s) => s.id === crate.store)!;
    addCrate(ctx, {
      containerId,
      lineId: id,
      storeId: crate.store,
      name: crate.name,
      at: [x + at.x, y + at.y],
      access: [x + crate.access[0], y + crate.access[1]],
      place: { ...spot, instanceId },
    });
    // A ship crate follows the cargo access of its ship.
    if (roomId) {
      // A wipe of all ships leaves the policies of station crates behind.
      db.stationContainerPolicy.containerId.delete(containerId);
      db.stationContainerPolicy.insert({
        containerId,
        stationId: instanceId,
        roomId,
        transferPolicy: crate.policy ?? "read_only",
        unitPriceCredits: 0n,
        lesseeCharacterId: "",
        revision: 1n,
        updatedMicros: nowOf(ctx),
      });
    }
    bins[crate.store] = { stock: {}, capacity: 0, lanes: crate.lanes };
  }
  const floor = createFloor(
    catalog(),
    design.layout,
    design.orders,
    bins,
    "standard",
    lineTanks(design),
  );
  // Each person says for themselves what a public machine makes.
  if (design.public)
    floor.state.orders = Object.fromEntries(
      Object.keys(floor.state.plants).map((id) => [
        id,
        { batches: 0, done: 0, stopped: true },
      ]),
    );
  db.factoryLine.insert({
    id,
    instanceId,
    deckId,
    designId: design.id,
    name: design.name,
    x,
    y,
    layoutJson: JSON.stringify(design.layout),
    createdMicros: nowOf(ctx),
  });
  db.factoryRun.insert({
    lineId: id,
    stateJson: saveLine(floor),
    stockJson: "{}",
    savedMicros: nowOf(ctx),
    restMicros: 0n,
    turns: [],
    coolTurns: [],
    originsJson: "",
  });
  spot.makeRoom?.();
  settleLine(ctx, id, () => {});
  return id;
}
/** Take a line away with everything in it. On a station all of it belongs to the
 * station; aboard a ship somebody has to empty the crates first. */
export function removeFactoryLine(
  ctx: Context,
  args: { operationId: string; lineId: string },
) {
  record(ctx, args, "remove-factory-line", () => {
    const { db } = ctx;
    const floor = settleLine(ctx, args.lineId);
    const line = db.factoryLine.id.find(args.lineId);
    if (!line) return fail("No such line");
    const aboard = !readStationDeckId(line.deckId);
    for (const store of [...db.factoryStore.by_line.filter(args.lineId)]) {
      const { containerId } = store;
      const members = [
        ...db.inventoryItemMembership.by_root.filter(containerId),
      ];
      if (aboard && members.length)
        fail("Take the goods out of its crates first");
      // A bag somebody left in a crate is theirs, not the station's.
      if (members.some(({ containerId: inside }) => inside !== containerId))
        fail("Empty the bags in the crates first");
      for (const { itemId } of members) {
        db.inventoryItem.id.delete(itemId);
        forgetRoll(ctx, itemId);
        db.inventoryItemPin.itemId.delete(itemId);
        db.inventoryItemMembership.itemId.delete(itemId);
      }
      dropCrate(ctx, containerId);
    }
    dropLine(ctx, line);
    return { line, last: floor && saveLine(floor) };
  });
}
/** Put goods into a crate or a liquid into a tank of a line: how a station gets its ore for now. */
export function supplyFactoryLine(
  ctx: Context,
  args: {
    operationId: string;
    lineId: string;
    storeId: string;
    definitionId: string;
    quantity: number;
  },
) {
  record(ctx, args, "supply-factory-line", () => {
    let added = 0;
    const floor = settleLine(ctx, args.lineId, (now) => {
      const tank = now.state.tanks[args.storeId];
      if (tank) {
        if (tank.product !== args.definitionId)
          fail("This tank does not take that");
        added = Math.min(args.quantity, TANK.units - tank.stock);
        if (added <= 0) fail("The tank is full");
        tank.stock += added;
        return;
      }
      const store = [...ctx.db.factoryStore.by_line.filter(args.lineId)].find(
        ({ storeId }) => storeId === args.storeId,
      );
      const bin = now.state.bins[args.storeId];
      // A crate for what the machines make takes metal for building as well.
      const takes = bin?.lanes?.flat() ?? FACTORY_GOODS_IDS;
      if (!store || !bin || !takes.includes(args.definitionId))
        return fail("This crate does not take these goods");
      // No belt goes through the crate of a yard, so the line counts no room in it.
      if (!bin.capacity) {
        added = addToCrate(
          ctx,
          store.containerId,
          args.definitionId,
          args.quantity,
        );
        if (!added) fail("The crate is full");
        return;
      }
      added = Math.min(
        args.quantity,
        bin.capacity - Object.values(bin.stock).reduce((sum, n) => sum + n, 0),
      );
      if (added <= 0) return fail("The crate is full");
      const defs = itemDefinitions(ctx);
      const after = {
        ...bin.stock,
        [args.definitionId]: (bin.stock[args.definitionId] ?? 0) + added,
      };
      writeCrate(
        ctx,
        defs,
        crateOf(ctx, defs, store.containerId),
        bin.stock,
        after,
      );
      bin.stock = after;
    });
    if (!floor) fail("No such line");
    return { added };
  });
}
/** Who may use a crate of a line on a station. */
export function setFactoryCratePolicy(
  ctx: Context,
  args: {
    operationId: string;
    lineId: string;
    storeId: string;
    policy: string;
  },
) {
  record(ctx, args, "set-factory-crate-policy", () => {
    const { policy } = args;
    if (policy !== "read_only" && policy !== "staff_only" && policy !== "free")
      return fail("Policy must be read_only, staff_only or free");
    const store = [...ctx.db.factoryStore.by_line.filter(args.lineId)].find(
      ({ storeId }) => storeId === args.storeId,
    );
    const old =
      store &&
      ctx.db.stationContainerPolicy.containerId.find(store.containerId);
    if (!old) return fail("No such crate on a station");
    ctx.db.stationContainerPolicy.containerId.update({
      ...old,
      transferPolicy: policy,
      revision: old.revision + 1n,
      updatedMicros: nowOf(ctx),
    });
    return { containerId: old.containerId, from: old.transferPolicy, policy };
  });
}
/** Break or repair a machine by hand, until shots can do it. */
export function setFactoryMachineDamaged(
  ctx: Context,
  args: {
    operationId: string;
    lineId: string;
    machineId: string;
    damaged: boolean;
  },
) {
  record(ctx, args, "damage-factory-machine", () => {
    const floor = settleLine(ctx, args.lineId, ({ state }) => {
      if (!state.plants[args.machineId]) fail("No such machine");
      const others = (state.broken ?? []).filter((id) => id !== args.machineId);
      state.broken = args.damaged ? [...others, args.machineId] : others;
      if (!args.damaged) wakeRepaired(state, args.machineId);
      else
        for (const id of lanesOf(state, args.machineId))
          state.status[id] = "damaged";
    });
    if (!floor) fail("No such line");
    return { machine: args.machineId, damaged: args.damaged };
  });
}

/** Apply real handheld shot damage to a factory machine (#700). */
export function damageFactoryMachineByShot(
  ctx: Context,
  lineId: string,
  machineId: string,
  damage: number,
  cause: LifecycleCause,
): {
  damage: number;
  targetState: string;
  targetHp: number;
  targetMaxHp: number;
} {
  const line = ctx.db.factoryLine?.id.find(lineId);
  if (!line) return { damage: 0, targetState: "", targetHp: 0, targetMaxHp: 0 };
  const layoutBefore = layoutOf(line.layoutJson).layout;
  const spot = layoutBefore.machines.find((m) => m.id === machineId);
  if (!spot) return { damage: 0, targetState: "", targetHp: 0, targetMaxHp: 0 };

  const isStationOwned = !!readStationDeckId(line.deckId);
  const buildRow = ctx.db.factoryBuild?.lineId.find(lineId);
  const paid: Record<string, Bill> = buildRow
    ? JSON.parse(buildRow.paidJson)
    : {};
  const buildCost =
    paid[machineId] ?? machineBuildPrice(spot.facility, spot.size);

  let outcome: ReturnType<typeof damageMachineInFloor>;
  let nextLayout: FactoryLayout | undefined;
  let lanes: string[] = [];
  settleLine(ctx, lineId, (floor) => {
    lanes = lanesOf(floor.state, machineId);
    outcome = damageMachineInFloor(floor, machineId, damage, buildCost, {
      keepDestroyed: isStationOwned,
      repairMs: REPAIRS.wait * 60000,
      recoverShare: RECOVERY.machine,
      nowMs: Number(nowOf(ctx) / 1000n),
    });
    if (outcome?.destroyed) nextLayout = floor.state.layout;
  });
  if (!outcome)
    return { damage: 0, targetState: "", targetHp: 0, targetMaxHp: 0 };

  // Wake ship power/repair bays when a shipboard machine is damaged so drones can dispatch.
  if (!isStationOwned && outcome.applied > 0)
    wakeShipPower(ctx.db, line.instanceId);

  // Public station machines react with the same Watch/wanted rules as other station property.
  if (isStationOwned && cause.actorId)
    shotAtStationProperty(ctx, cause.actorId);

  if (outcome.destroyed && nextLayout) {
    for (const row of [...(ctx.db.factoryBatch?.by_line.filter(lineId) ?? [])])
      if (row.machineId === machineId) releaseBatch(ctx, row);
    for (const id of lanes)
      ctx.db.factoryOrder.id.delete(orderIdOf(lineId, id));
    if (buildRow) {
      delete paid[machineId];
      ctx.db.factoryBuild.lineId.update({
        ...buildRow,
        paidJson: JSON.stringify(paid),
      });
    }
    const latest = ctx.db.factoryLine.id.find(lineId);
    if (latest) {
      if (
        !nextLayout.pieces.length &&
        !nextLayout.machines.length &&
        !nextLayout.stores.length
      ) {
        dropLine(ctx, latest);
      } else {
        ctx.db.factoryLine.id.update({
          ...latest,
          layoutJson: JSON.stringify(nextLayout),
        });
        if (!isStationOwned) {
          markShipFlightDirty(ctx, latest.instanceId);
          wakeShipPower(ctx.db, latest.instanceId);
        }
      }
    }
    spawnDeckSalvageGoods(ctx, {
      shipId: line.instanceId,
      deckId: line.deckId,
      x: line.x + spot.x + 0.5,
      y: line.y + spot.y + 0.5,
      sourceId: `${lineId}#${machineId}`,
      sourceName: `Destroyed ${(FACILITY_NAMES[spot.facility] ?? spot.facility).toLowerCase()}`,
      goods: outcome.dropped,
      cause,
    });
  }

  return {
    damage: outcome.applied,
    targetState: outcome.destroyed ? "destroyed" : "damaged",
    targetHp: outcome.hp,
    targetMaxHp: outcome.maxHp,
  };
}

export interface ShipFactoryMachineImpactHit {
  lineId: string;
  machineId: string;
  damage: number;
  targetState: string;
  targetHp: number;
  targetMaxHp: number;
}

/**
 * Propagate a penetrating ship hull impact at ship-local `local` (`[x, y]`) on
 * `deckIndex` into nearby player-placed factory machines on that ship (#422).
 * Ships without factory lines exit after a single index lookup.
 */
export function damageShipFactoryMachinesAtImpact(
  ctx: Context,
  shipId: string,
  deckIndex: number,
  local: readonly [number, number],
  penetrationDamage: number,
  cause: LifecycleCause,
): ShipFactoryMachineImpactHit[] {
  if (
    !ctx.db.factoryLine?.by_instance ||
    !(penetrationDamage > 0) ||
    !Number.isFinite(penetrationDamage)
  ) {
    return [];
  }
  const lines = [...ctx.db.factoryLine.by_instance.filter(shipId)];
  if (!lines.length) return [];

  let targetDeckId = `deck-${deckIndex}`;
  let matchedDeck = false;
  if (ctx.db.constructionDeck?.by_instance) {
    for (const deck of ctx.db.constructionDeck.by_instance.filter(shipId)) {
      if (deck.sourceDeckId === targetDeckId) {
        targetDeckId = deck.id;
        matchedDeck = true;
        break;
      }
    }
  }
  if (!matchedDeck && deckIndex === 0) {
    const instance = ctx.db.constructionInstance?.id.find(shipId);
    if (instance?.spawnDeckId) targetDeckId = instance.spawnDeckId;
  }

  lines.sort((a, b) => a.id.localeCompare(b.id));
  const results: ShipFactoryMachineImpactHit[] = [];
  for (const line of lines) {
    if (readStationDeckId(line.deckId) || line.deckId !== targetDeckId)
      continue;
    const layout = layoutOf(line.layoutJson).layout;
    const hits = hullImpactMachineHits(
      layout,
      [line.x, line.y],
      [local[0], local[1]],
      penetrationDamage,
    );
    for (const hit of hits) {
      const outcome = damageFactoryMachineByShot(
        ctx,
        line.id,
        hit.machineId,
        hit.damage,
        cause,
      );
      if (outcome.damage > 0) {
        results.push({
          lineId: line.id,
          machineId: hit.machineId,
          ...outcome,
        });
      }
    }
  }
  return results;
}

/** Repair a damaged factory machine so it resumes right where it stopped (#700). */
export function repairFactoryMachine(
  ctx: Context,
  args: { lineId: string; machineId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return fail("Active character required");
  const line = ctx.db.factoryLine.id.find(args.lineId);
  if (!line) return fail("No such line");
  const stationDeck = readStationDeckId(line.deckId);
  if (stationDeck) {
    const visit = ctx.db.stationVisit?.characterId.find(actor.id);
    if (
      !visit ||
      visit.stationId !== stationDeck.stationId ||
      visit.deck !== stationDeck.deck
    )
      return fail("Move onto the machine deck to repair it");
  } else {
    const loc = ctx.db.constructionLocation.characterId.find(actor.id);
    if (
      !loc ||
      loc.instanceId !== line.instanceId ||
      loc.deckId !== line.deckId
    )
      return fail("Move onto the machine deck to repair it");
    if (
      !canAccessShipCargo(
        ctx,
        line.instanceId,
        actor,
        ctx.timestamp.microsSinceUnixEpoch,
      )
    )
      return fail("You need access to the cargo of this ship");
  }
  const layout = layoutOf(line.layoutJson).layout;
  const spot = layout.machines.find((m) => m.id === args.machineId);
  if (!spot) return fail("No such machine");
  if (
    machineGapM(layout, args.machineId, [
      actor.localX - line.x,
      actor.localY - line.y,
    ]) > FIXTURE_REACH_M
  )
    return fail("Move closer to repair this machine");

  const current = settleLine(ctx, args.lineId);
  if (!current) return fail("Unable to repair machine");
  if (!current.state.plants[args.machineId]) return fail("No such machine");
  const kitsNeeded = machineRepairPatchKits(
    current,
    args.machineId,
    REPAIRS.machine,
  );
  if (kitsNeeded <= 0) return fail("Machine is not damaged");

  consumePatchKits(ctx, {
    actor,
    count: kitsNeeded,
    reason: "machine-repair",
    causationId: `machine-repair:${args.lineId}:${args.machineId}@${nowOf(ctx)}`,
    shipId: stationDeck ? undefined : line.instanceId,
    deckId: line.deckId,
    onLineCrate: (crateLineId) => {
      settleLine(ctx, crateLineId, () => {});
    },
  });

  let repaired = false;
  const floor = settleLine(ctx, args.lineId, (f) => {
    const res = repairMachineInFloor(f, args.machineId);
    if (!res) return fail("No such machine");
    if (!res.repaired) return fail("Machine is not damaged");
    repaired = true;
  });
  if (!floor || !repaired) return fail("Unable to repair machine");
}

/** Complete an autonomous repair-drone mend on a damaged shipboard factory machine (#422). */
export function repairFactoryMachineByDrone(
  ctx: Context,
  lineId: string,
  machineId: string,
): boolean {
  let repaired = false;
  settleLine(ctx, lineId, (floor) => {
    const res = repairMachineInFloor(floor, machineId);
    if (res?.repaired) repaired = true;
  });
  return repaired;
}
