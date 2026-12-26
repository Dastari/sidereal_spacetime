import { RANK_DEFAULTS } from "@sidereal/content/progression";
import {
  allocateStock,
  itemKey,
  stockGrade,
} from "@sidereal/content/material-stock";
import { partProduct } from "@sidereal/content/material-grades";
import { isGoodOpen, technologyOf } from "@sidereal/content/technology";
import { stockKey, gradedMaterial } from "@sidereal/content/material-stock";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  workshopLimits,
  workshopProducts,
  orderChoice,
} from "@sidereal/content/material-grades";
import { skillProgress } from "./progression";
import { stockId } from "@sidereal/content/material-stock";
/** What a machine on a line is told to make, how much, and what that asks of the
 * belts and crates around it (#698). Rules only: the server decides who may
 * give an order, and moves the goods that come back. */
import { STORE, TANK } from "@sidereal/content/conveyor";
import { transportFor } from "@sidereal/content/factory";
import { machineNumbers } from "@sidereal/content/machine-numbers";
import {
  madeIn,
  type Bill,
  type Product,
} from "@sidereal/content/industry-core";
import { shipPart, shipPartItemId } from "@sidereal/content/ship-part-items";
import { isHandmade } from "@sidereal/content/station-shops";
import type { FloorPort } from "./conveyor-layout";
import type { Network } from "./conveyor-network";
import {
  fitTanks,
  goodsLeavingBy,
  laneOf,
  lanesLeavingBy,
  lanesOf,
  recipeOf,
  tanksOf,
  type Floor,
  type FloorState,
} from "./factory-floor";
import {
  loadManual,
  machineOfLane,
  manualRoom,
  partHeld,
  type Plant,
} from "./factory";

export function limitsAt(
  floor: Floor,
  lane: string,
  skills: Iterable<{ skill: string; experience: number | bigint }>,
  ranks = RANK_DEFAULTS,
) {
  const rank = { industry: 0, engineering: 0 };
  for (const row of skills)
    if (row.skill === "industry" || row.skill === "engineering")
      rank[row.skill] = skillProgress(Number(row.experience), ranks).rank;
  const machine = floor.state.layout.machines.find(
    (m) => m.id === machineOfLane(lane),
  );
  return workshopLimits(machine?.technology ?? 1, rank);
}
/** Count an offered stack once, including what was already put into the hand slot.
 * Only the server's normal load transaction can move any of it. */
export function offeredStock(
  plant: Plant,
  items: readonly { definitionId: string; grade?: number; quantity?: number }[],
) {
  const stock: Bill = { ...plant.input };
  for (const [id, n] of Object.entries(plant.staged?.inputs ?? {}))
    put(stock, id, n);
  for (const item of items)
    if (gradedMaterial(item.definitionId))
      put(stock, itemKey(item), item.quantity ?? 1);
  return stock;
}
/** A distinct, one-batch quote. Keep the exact keys for refunds and replay. */
function offerBetter(p: Product, held?: Bill): Product[] {
  const r = p.recipe;
  if (
    !held ||
    !r ||
    gradedMaterial(p.id) ||
    p.id.startsWith("item:") ||
    !Object.keys(r.inputs).some((key) => gradedMaterial(stockId(key)))
  )
    return [p];
  const { used, missing } = allocateStock(held, r.inputs, true);
  if (
    !Object.keys(used).some(
      (key) => stockGrade(key) > 1 && used[key] > (r.inputs[key] ?? 0),
    )
  )
    return [p];
  for (const [id, n] of Object.entries(missing)) put(used, id, n);
  return [
    p,
    { ...p, recipe: { ...r, id: "workshop/accept/" + r.id, inputs: used } },
  ];
}
export function workChoices(
  p: Product,
  catalog: Floor["catalog"],
  limits: ReturnType<typeof workshopLimits>,
  held?: Bill,
) {
  if (!isGoodOpen(p.id)) return [];
  if (p.id.startsWith("component:") && technologyOf(p.id) > 1) {
    const part = partProduct(p, catalog, limits);
    return part ? offerBetter(part, held) : [];
  }
  const out = [...offerBetter(p, held), ...workshopProducts(p, limits)];
  const gun = handmadeOf(p.id);
  if (
    p.recipe &&
    (p.id === "metal-frame" ||
      p.id === "barrel" ||
      (gun && inventoryDefinition(gun).category === "weapon"))
  ) {
    for (let g = 2; g <= limits.grade; g++) {
      const inputs = Object.fromEntries(
        Object.entries(p.recipe.inputs).map(([key, n]) => [
          gradedMaterial(key) ? stockKey(key, g) : key,
          n,
        ]),
      );
      if (!Object.keys(inputs).some((key) => key.includes("#G"))) continue;
      out.push({
        ...p,
        id: gun ? p.id : stockKey(p.id, g),
        recipe: {
          ...p.recipe,
          id: "workshop/" + (gun ? "weapon" : "stock") + "/" + g + "/" + p.id,
          inputs,
        },
      });
    }
  }
  return out;
}

export function resolveWork(
  floor: Floor,
  lane: string,
  choice: string,
  skills: Iterable<{ skill: string; experience: number | bigint }>,
  held?: Bill,
  ranks = RANK_DEFAULTS,
) {
  const [id] = choice.split("|");
  const p = floor.catalog.get(stockId(id));
  if (!p || !isGoodOpen(p.id)) throw Error("This machine cannot make that");
  if (
    choice === p.id &&
    !(p.id.startsWith("component:") && technologyOf(p.id) > 1)
  )
    return undefined;
  const work = workChoices(
    p,
    floor.catalog,
    limitsAt(floor, lane, skills, ranks),
    held,
  ).find((candidate) => orderChoice(candidate) === choice);
  if (!work) throw Error("The order has changed. Choose the recipe again");
  return work;
}
export type Order = {
  /** 0: until somebody stops it. */
  batches: number;
  done: number;
  paused?: boolean;
  /** Stopped before its end. The batch in the machine is still finished. */
  stopped?: boolean;
};
/** The part, as people own it, that a machine makes with this product (#1251).
 * Undefined for other goods, and for parts that nobody can have yet. */
export const shipPartOf = (productId: string): string | undefined => {
  const id = productId.startsWith("component:")
    ? shipPartItemId(productId.slice("component:".length))
    : "";
  return shipPart(id) && id;
};
/** The gun, tool or garment that a machine makes with this product (#1436). Undefined for other
 * goods, and for what nobody makes by hand. */
export const handmadeOf = (productId: string): string | undefined => {
  const id = productId.startsWith("item:")
    ? productId.slice("item:".length)
    : "";
  return isHandmade(id) ? id : undefined;
};
/** What people own of a product that no belt moves and no crate counts: a person takes it out. */
export const ofHands = (productId: string) =>
  shipPartOf(productId) ?? handmadeOf(productId);
/** Most batches in one order. */
export const MAX_BATCHES = 9999;

/** Whether another batch may begin. A machine without an entry runs without end,
 * as lines did before there were orders. */
export const orderOpen = (order: Order | undefined) =>
  !order || (!order.stopped && (!order.batches || order.done < order.batches));
/** Whether the machine works: a batch that has begun is always finished. */
export const orderRuns = (order: Order | undefined, plant: Plant) =>
  !order?.paused && (!!plant.job || orderOpen(order));

/** Slots a load can go to next, in one piece or the one after it. */
const after = (net: Network, s: number) => {
  const { piece, local, next } = net.slots[s];
  return net.pieces[piece].kind === "buffer" && !local ? [s + 1] : next;
};
/** Machine and crate ports that can be reached from a slot. Filters of sorters
 * are not looked at. */
export function sinksFrom(net: Network, start: number): FloorPort[] {
  const seen = new Set([start]);
  const out: FloorPort[] = [];
  for (const s of seen) {
    const { sink } = net.slots[s];
    if (sink !== undefined) out.push(net.sinks[sink]);
    for (const to of after(net, s)) seen.add(to);
  }
  return out;
}
type Route = { from: FloorPort; to: FloorPort[] };
const known = new WeakMap<Network, Route[]>();
/** Where the goods of each outlet can end up. */
export function routesOf(net: Network): Route[] {
  let routes = known.get(net);
  if (!routes) {
    routes = net.slots.flatMap(({ source }, s) =>
      source === undefined
        ? []
        : [{ from: net.sources[source], to: sinksFrom(net, s) }],
    );
    known.set(net, routes);
  }
  return routes;
}

/** Goods that this crate gives out, or that can still arrive in it: what the
 * machines before it make, hold and made last, and what lies on the way. */
export function goodsOfStore(
  net: Network,
  state: Pick<FloorState, "plants" | "orders" | "belts"> & {
    bins: Record<string, { lanes?: string[][] }>;
  },
  storeId: string,
): string[] {
  const goods = new Set(state.bins[storeId]?.lanes?.flat());
  const arrives = (port: FloorPort) => port.owner === storeId;
  for (const { from, to } of routesOf(net)) {
    if (!to.some(arrives)) continue;
    if (from.ownerKind === "store")
      for (const id of state.bins[from.owner]?.lanes?.[laneOf(from)] ?? [])
        goods.add(id);
    else
      for (const id of lanesOf(state, from.owner)) {
        const { target, job, output } = state.plants[id]!;
        // What a lane beside the first one would make counts when it has an order.
        if (id === from.owner || orderOpen(state.orders?.[id]))
          goods.add(target);
        if (job) goods.add(job.product);
        for (const id in output) if (output[id]) goods.add(id);
      }
  }
  net.slots.forEach((_, s) => {
    const load = state.belts.loads[s];
    if (load && !goods.has(load.product) && sinksFrom(net, s).some(arrives))
      goods.add(load.product);
  });
  net.pieces.forEach(({ id, first }) => {
    const held = state.belts.buffers[id];
    if (held?.length && sinksFrom(net, first).some(arrives))
      for (const { product } of held) goods.add(product);
  });
  // They wait in their machine: no belt takes them, no crate holds them.
  return [...goods].filter((id) => !ofHands(id));
}

type Plan = {
  /** What each outlet of a crate must give, by store and lane. */
  lanes: { store: string; lane: number; product: string }[];
};
/** The other lanes of a machine that have an order. */
const lanesBeside = (state: FloorState, laneId: string) =>
  lanesOf(state, laneId).filter(
    (id) => id !== laneId && orderOpen(state.orders?.[id]),
  );
/** Whether a machine uses these goods: for its orders, or else for what it is set to make. */
function uses({ state, catalog }: Floor, machineId: string, product: string) {
  const lanes = lanesOf(state, machineId),
    open = lanes.filter((id) => orderOpen(state.orders?.[id]));
  return (open.length ? open : lanes).some(
    (id) => recipeOf(catalog, state.plants[id]!)?.inputs[product],
  );
}
/** What a machine needs with this recipe in one lane, the running lanes beside it included. */
function allInputs(floor: Floor, laneId: string, inputs: Bill): Bill {
  const all = { ...inputs };
  for (const id of lanesBeside(floor.state, laneId))
    Object.assign(
      all,
      recipeOf(floor.catalog, floor.state.plants[id]!)?.inputs,
    );
  return all;
}
/** Which part each inlet gets. With other lanes at work a belt keeps what it brings, as long as
 * every part has one: what lies on it is still of use. */
function share(
  parts: readonly string[],
  now: readonly (string | undefined)[],
  keep: boolean,
) {
  if (!keep) return now.map((_, i) => parts[i % parts.length]!);
  const out: (string | undefined)[] = [];
  now.forEach((part, i) => {
    if (part && parts.includes(part) && !out.includes(part)) out[i] = part;
  });
  for (const part of parts)
    if (!out.includes(part)) {
      const free = now.findIndex((_, i) => !out[i]);
      if (free >= 0) out[free] = part;
    }
  return now.map(
    (part, i) =>
      out[i] ??
      (part && parts.includes(part) ? part : parts[i % parts.length]!),
  );
}
/** How the belts of a machine would bring the parts of a product for one of its lanes, or why
 * they cannot. Each belt carries one kind of goods, for all lanes. A small machine needs none:
 * what no belt brings, a person puts in by hand. */
function planFor(
  floor: Floor,
  machineId: string,
  product: Product | undefined,
  isItem: (id: string) => boolean,
): Plan | string {
  const { net, state, catalog } = floor;
  const plant = state.plants[machineId];
  const recipe = plant && product && madeIn(product, plant.facility).recipe;
  if (!plant || !product || recipe?.facility !== plant.facility)
    return "This machine cannot make that";
  const nameOf = (id: string) =>
    (catalog.get(stockId(id))?.name ?? id).toLowerCase();
  const { bufferUnits } = machineNumbers(plant.facility);
  const tooling = recipe.id.includes("workshop/part/");
  const byHand = plant.size === "sm";
  const owner = machineOfLane(machineId);
  const beside = lanesBeside(state, machineId);
  const beltedOut = net.sources.some(
    (source, i) => source.owner === owner && sinksFrom(net, i).length > 0,
  );
  // People collect liquids and finished equipment at every size. A connected
  // output belt still cannot carry these, and only small machines accept hand feeds.
  if (
    !(isItem(stockId(product.id)) || ofHands(product.id)) ||
    ((ofHands(product.id) || transportFor(product) !== "belt") && beltedOut)
  )
    return "A belt cannot take that away";
  const parts: string[] = [];
  const inputs = allInputs(floor, machineId, recipe.inputs);
  const { without } = fitTanks(floor, machineId, inputs);
  for (const id of Object.keys(inputs).sort()) {
    const via = transportFor(catalog.get(stockId(id))!);
    if (via === "belt" && isItem(stockId(id))) parts.push(id);
    else if (byHand && isItem(stockId(id))) continue;
    else if (via !== "liquid" || without.has(id))
      return `Nothing brings ${nameOf(id)} to this machine`;
  }
  if (
    recipe.output > bufferUnits ||
    (!tooling &&
      Object.values(recipe.inputs).reduce((sum, n) => sum + n, 0) > bufferUnits)
  )
    return "One batch is too large for this machine";
  const routes = routesOf(net);
  const ports = net.sinks
    .filter((port) => port.owner === owner)
    .sort((a, b) => laneOf(a) - laneOf(b));
  const more = `${beside.length ? "With its other lanes it needs" : "Needs"} ${parts.length} belts, one for each part`;
  if (tooling && parts.length > ports.length && !byHand) {
    // A dedicated snapped crate can supply successive materials on the same belt.
    const lanes: Plan["lanes"] = [];
    for (const { from, to } of routes) {
      if (!to.some((port) => ports.includes(port))) continue;
      if (from.ownerKind !== "store" || to.some((p) => p.owner !== owner))
        return "Connect a dedicated supply crate";
      for (const product of parts)
        lanes.push({ store: from.owner, lane: laneOf(from), product });
    }
    return lanes.length ? { lanes } : "Connect a dedicated supply crate";
  }
  if (parts.length > ports.length && !byHand)
    return parts.length > 1 ? more : `Needs a belt with ${nameOf(parts[0]!)}`;
  // The goods of this lane leave beside those of the others.
  if (beside.length && transportFor(product) === "belt")
    for (const { from, to } of routes) {
      if (from.owner !== owner) continue;
      const leaving = lanesLeavingBy(floor, from);
      if (
        leaving.includes(machineId) &&
        beside.some((id) => leaving.includes(id)) &&
        to.length &&
        to.every((p) => p.ownerKind === "machine") &&
        !to.some((p) => uses(floor, p.owner, product.id))
      )
        return "Its belt leads to a machine that does not use that";
    }
  const lanes: Plan["lanes"] = [];
  const feedsOf = (port: FloorPort) =>
    routes.filter(({ to }) => to.includes(port));
  const brings = (port: FloorPort) => {
    const from = feedsOf(port)[0]?.from;
    return from?.ownerKind === "store"
      ? state.bins[from.owner].lanes?.[laneOf(from)]?.[0]
      : from && goodsLeavingBy(floor, from)[0];
  };
  const parted = share(parts, ports.map(brings), beside.length > 0);
  for (const [i, port] of ports.entries()) {
    if (!parts.length) break;
    const part = parted[i]!;
    const feeds = feedsOf(port);
    if (!feeds.length) {
      if (byHand) continue;
      return "A belt to this machine starts nowhere";
    }
    for (const { from, to } of feeds) {
      if (from.ownerKind === "machine") {
        if (goodsLeavingBy(floor, from).some((id) => id !== part))
          return "Another machine feeds this one";
        continue;
      }
      const lane = laneOf(from);
      const same = lanes.find((l) => l.store === from.owner && l.lane === lane);
      if (same && same.product !== part) return more;
      // What this machine leaves would lie in front of the other one for ever.
      const others = to.filter(
        (p) => p.ownerKind === "machine" && p.owner !== owner,
      );
      if (others.some((p) => !uses(floor, p.owner, part)))
        return "The same belt feeds another machine";
      if (!same) lanes.push({ store: from.owner, lane, product: part });
    }
  }
  return { lanes };
}

/** Why a machine cannot make this where it stands. Undefined when it can. */
export function orderLimit(
  floor: Floor,
  machineId: string,
  productId: string,
  isItem: (id: string) => boolean,
  work?: Product,
): string | undefined {
  const plan = planFor(
    floor,
    machineId,
    work ?? floor.catalog.get(productId),
    isItem,
  );
  return typeof plan === "string" ? plan : undefined;
}

const put = (bill: Bill, id: string, n: number) => {
  if (n > 0) bill[id] = (bill[id] ?? 0) + n;
};
/** Loads that nothing in front of them takes any more, off the belts. */
function clearBelts(floor: Floor): Bill {
  const { net, state } = floor;
  const cleared: Bill = {};
  const useless = (s: number, product: string) => {
    const to = sinksFrom(net, s);
    // An open belt end is somebody's building site, not a wrong order.
    return (
      to.length > 0 &&
      !to.some(
        ({ owner, ownerKind }) =>
          ownerKind === "store" || uses(floor, owner, product),
      )
    );
  };
  state.belts.loads.forEach((load, s) => {
    if (!load || !useless(s, load.product)) return;
    put(cleared, load.product, 1);
    state.belts.loads[s] = null;
    state.belts.from[s] = s;
  });
  net.pieces.forEach(({ id, first }) => {
    const held = state.belts.buffers[id];
    if (!held?.length) return;
    state.belts.buffers[id] = held.filter(({ product }) => {
      if (!useless(first, product)) return true;
      put(cleared, product, 1);
      return false;
    });
  });
  return cleared;
}

/** Loads of a belt that now brings something else to this machine: they would lie in front of the
 * new goods for as long as the other lanes have enough of them. */
function clearSwapped({ net, state }: Floor, laneId: string, plan: Plan): Bill {
  const cleared: Bill = {};
  if (!lanesBeside(state, laneId).length) return cleared;
  const owner = machineOfLane(laneId);
  const swapped = new Map<FloorPort, string>();
  for (const { from, to } of routesOf(net)) {
    const now = plan.lanes.find(
      (l) => l.store === from.owner && l.lane === laneOf(from),
    );
    if (now) for (const port of to) swapped.set(port, now.product);
  }
  const wrong = (s: number, product: string) => {
    const to = sinksFrom(net, s);
    return (
      to.length > 0 &&
      to.every(
        (p) => p.owner === owner && (swapped.get(p) ?? product) !== product,
      )
    );
  };
  state.belts.loads.forEach((load, s) => {
    if (!load || !wrong(s, load.product)) return;
    put(cleared, load.product, 1);
    state.belts.loads[s] = null;
    state.belts.from[s] = s;
  });
  net.pieces.forEach(({ id, first }) => {
    const held = state.belts.buffers[id];
    if (!held?.length) return;
    state.belts.buffers[id] = held.filter(({ product }) => {
      if (!wrong(first, product)) return true;
      put(cleared, product, 1);
      return false;
    });
  });
  return cleared;
}

/** What the crates give out, so that each belt brings what its machine needs. */
function setLanes({ net, state }: Floor, { lanes: wanted }: Plan) {
  for (const id of new Set(wanted.map(({ store }) => store))) {
    const lanes = state.bins[id].lanes ?? [];
    // An outlet without a belt gives nothing, whatever it once offered.
    state.bins[id].lanes = Array.from({ length: STORE.lanes }, (_, lane) =>
      net.sources.some((p) => p.owner === id && laneOf(p) === lane)
        ? (lanes[lane] ?? [])
        : [],
    );
  }
  for (const { store, lane } of wanted)
    state.bins[store].lanes![lane] = [
      ...new Set(
        wanted
          .filter((l) => l.store === store && l.lane === lane)
          .map((l) => l.product),
      ),
    ];
}
/** After belts changed: the crates serve the machines that have work. */
export function serveOrders(floor: Floor, isItem: (id: string) => boolean) {
  const { state, catalog } = floor;
  for (const [id, { target }] of Object.entries(state.plants)) {
    if (!orderOpen(state.orders?.[id])) continue;
    const plan = planFor(
      floor,
      id,
      state.plants[id]?.work ?? catalog.get(target),
      isItem,
    );
    if (typeof plan !== "string") setLanes(floor, plan);
  }
}

/** Goods that go back into a crate, because the new order has no use for them. */
export type Returned = { store?: string; goods: Bill };
/** What feeds a machine: the crate its belts begin at. */
const crateBefore = (net: Network, machineId: string) =>
  routesOf(net).find(
    ({ from, to }) =>
      from.ownerKind === "store" &&
      to.some(({ owner }) => owner === machineOfLane(machineId)),
  )?.from.owner;
/** The plan for a lane that has nothing to do, or an Error for the player. */
function planIdle(
  floor: Floor,
  machineId: string,
  productId: string,
  isItem: (id: string) => boolean,
  work?: Product,
): Plan {
  const { state, catalog } = floor;
  const plant = state.plants[machineId];
  if (!plant) throw Error("No such machine");
  const plan = planFor(
    floor,
    machineId,
    work ?? catalog.get(productId),
    isItem,
  );
  if (typeof plan === "string") throw Error(plan);
  if (orderOpen(state.orders?.[machineId])) throw Error("Stop its order first");
  if (plant.job) throw Error("The last batch is not finished yet");
  return plan;
}
/**
 * Choose what a waiting machine makes, before it has an order, so that its hand
 * slot takes the goods for it. Throws like `startOrder`.
 */
export function setRecipe(
  floor: Floor,
  machineId: string,
  productId: string,
  isItem: (id: string) => boolean,
  work?: Product,
): Returned {
  planIdle(floor, machineId, productId, isItem, work);
  const plant = floor.state.plants[machineId];
  const goods: Bill = {};
  if (
    plant.target !== productId ||
    JSON.stringify(plant.work?.recipe) !== JSON.stringify(work?.recipe)
  ) {
    if (work) plant.work = work;
    else delete plant.work;
    const { inputs } = madeIn(
      work ?? floor.catalog.get(productId)!,
      plant.facility,
    ).recipe!;
    for (const [id, n] of Object.entries(plant.staged?.inputs ?? {}))
      put(goods, id, n);
    delete plant.staged;
    for (const [id, n] of Object.entries(plant.input)) {
      const keep = Math.min(n, inputs[id] ?? 0);
      put(goods, id, n - keep);
      if (keep) plant.input[id] = keep;
      else delete plant.input[id];
    }
    const all = allInputs(floor, machineId, inputs);
    for (const [tank, liquid] of fitTanks(floor, machineId, all).fills)
      tank.product = liquid;
    plant.target = productId;
    // What it made before were other goods: it waits for its first order of these.
    const { batches = 0 } = floor.state.orders?.[machineId] ?? {};
    floor.state.orders = {
      ...floor.state.orders,
      [machineId]: { batches, done: 0, stopped: true },
    };
  }
  return { store: crateBefore(floor.net, machineId), goods };
}
/**
 * Give a lane of a machine a new order. Throws an Error that a player can read when it
 * cannot be. The caller puts `returned` into its crate or undoes everything.
 */
export function startOrder(
  floor: Floor,
  machineId: string,
  productId: string,
  batches: number,
  isItem: (id: string) => boolean,
  work?: Product,
): Returned {
  const { state } = floor;
  if (!Number.isSafeInteger(batches) || batches < 0 || batches > MAX_BATCHES)
    throw Error("Choose between 1 and " + MAX_BATCHES + " batches");
  if (work?.recipe?.id.startsWith("workshop/accept/") && batches !== 1)
    throw Error("Confirm better stock for one batch at a time");
  const plan = planIdle(floor, machineId, productId, isItem, work);
  const { store, goods } = setRecipe(floor, machineId, productId, isItem, work);
  setLanes(floor, plan);
  state.orders = { ...state.orders, [machineId]: { batches, done: 0 } };
  for (const cleared of [
    clearSwapped(floor, machineId, plan),
    clearBelts(floor),
  ])
    for (const [id, n] of Object.entries(cleared)) put(goods, id, n);
  state.status[machineId] = "idle";
  return { store, goods };
}

/** Pause, resume or stop the order of a lane. */
export function changeOrder(
  { state }: Floor,
  machineId: string,
  change: "pause" | "resume" | "stop",
) {
  const plant = state.plants[machineId];
  if (!plant) throw Error("No such machine");
  const { paused, ...order } = state.orders?.[machineId] ?? {
    batches: 0,
    done: 0,
  };
  if (!orderOpen(order) && !plant.job) throw Error("It has no order");
  state.orders = {
    ...state.orders,
    [machineId]:
      change === "pause"
        ? { ...order, paused: true }
        : change === "stop"
          ? { ...order, stopped: true }
          : order,
  };
  if (change === "pause") state.status[machineId] = "paused";
  else if (state.status[machineId] === "paused")
    state.status[machineId] = plant.job ? "working" : "idle";
}

// ------------------------------------------------------------------- by hand

const total = (bill: Bill) =>
  Object.values(bill).reduce((sum, n) => sum + n, 0);
const tanksFor = (state: FloorState, machineId: string, liquid: string) =>
  tanksOf(state, machineId).filter(({ product }) => product === liquid);
/** How much of these goods still fits into the input slot of a small machine, or into the tanks
 * of a larger one. Zero comes with a reason that a player can read. */
export function handRoom(
  { state, catalog }: Floor,
  machineId: string,
  productId: string,
): { room: number; reason?: string } {
  const plant = state.plants[machineId];
  if (plant?.size !== "sm") {
    const tanks = tanksFor(state, machineId, productId);
    const room = tanks.reduce((sum, t) => sum + TANK.units - t.stock, 0);
    if (room > 0) return { room };
    return {
      room: 0,
      reason: tanks.length ? "The tank is full" : "No hand slot here",
    };
  }
  const inputs = recipeOf(catalog, plant)?.inputs ?? {};
  if (!inputs[productId])
    return { room: 0, reason: "Its order has no use for that" };
  const room = manualRoom(plant, inputs, productId);
  return room ? { room } : { room, reason: "The input slot is full" };
}
/** How much of these goods the order of a machine still asks for, beyond what it holds. */
export function orderNeeds(
  { state, catalog }: Floor,
  machineId: string,
  productId: string,
): number {
  const plant = state.plants[machineId]!,
    order = state.orders?.[machineId];
  if (!order?.batches || !orderOpen(order)) return Infinity;
  const batches = order.batches - order.done - (plant.job ? 1 : 0);
  const each = recipeOf(catalog, plant)?.inputs[productId] ?? 0;
  return Math.max(0, batches * each - partHeld(plant, productId));
}
/** Goods put into the input slot. The caller has asked `handRoom`. */
export const handLoad = (
  { state, catalog }: Floor,
  machineId: string,
  productId: string,
  units: number,
) => {
  const plant = state.plants[machineId]!;
  if (plant.size !== "sm")
    for (const tank of tanksFor(state, machineId, productId)) {
      const n = Math.min(units, TANK.units - tank.stock);
      tank.stock += n;
      units -= n;
    }
  else loadManual(plant, recipeOf(catalog, plant)!.inputs, productId, units);
};
/** What lies in a slot of a machine, of all its lanes, for a person to take. The batches in the
 * machine stay in it. */
export function handStock(
  { state }: Floor,
  machineId: string,
  slot: "in" | "out",
): Bill {
  const goods: Bill = {};
  for (const bill of slotBills(state, machineId, slot))
    for (const [id, n] of Object.entries(bill)) put(goods, id, n);
  if (slot === "in")
    for (const { product, stock } of tanksOf(state, machineId))
      put(goods, product, stock);
  return goods;
}
const slotBills = (state: FloorState, machineId: string, slot: "in" | "out") =>
  lanesOf(state, machineId).flatMap((id) => {
    const { input, output, staged } = state.plants[id]!;
    return slot === "out" ? [output] : [input, staged?.inputs ?? {}];
  });
/** Take goods out of a slot, or change nothing and throw. */
export function handTake(
  floor: Floor,
  machineId: string,
  slot: "in" | "out",
  goods: Bill,
) {
  const held = handStock(floor, machineId, slot);
  if (Object.entries(goods).some(([id, n]) => n > (held[id] ?? 0)))
    throw Error("The machine does not hold that");
  for (const [id, wanted] of Object.entries(goods)) {
    let left = wanted;
    for (const tank of slot === "in"
      ? tanksFor(floor.state, machineId, id)
      : []) {
      const n = Math.min(left, tank.stock);
      tank.stock -= n;
      left -= n;
    }
    for (const bill of slotBills(floor.state, machineId, slot)) {
      const n = Math.min(left, bill[id] ?? 0);
      if (!n) continue;
      left -= n;
      bill[id] -= n;
      if (!bill[id]) delete bill[id];
    }
  }
  for (const id of lanesOf(floor.state, machineId)) {
    const plant = floor.state.plants[id]!;
    if (plant.staged && !total(plant.staged.inputs)) delete plant.staged;
  }
}
