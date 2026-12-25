/** Deterministic movement of loads over a conveyor layout (#469).
 *
 * A chain is one unbroken belt: everything between two junctions or ends, round
 * corners and up ramps and lifts. Each beat a chain either moves one slot, with
 * all its loads and its empty stretches, or stands still as a whole. It moves
 * when its leading place is empty or can be handed over in the same beat, so one
 * free place at a junction is enough to start a waiting chain again. Loads keep
 * their spacing, because nothing ever moves against its own belt.
 *
 * There is no travelled distance to round and no order of pieces to depend on,
 * and a load is always in exactly one place. The rules run per chain. */
import { BUFFER_UNITS, type PieceKind } from "@sidereal/content/conveyor";
import {
  FloorIndex,
  piecePorts,
  shapeOf,
  type FactoryLayout,
  type FloorPort,
} from "./conveyor-layout";

export type Load = { id: number; product: string };
export type PieceFault = "damaged" | "obstructed" | "unpowered";
export type PieceState =
  "running" | "idle" | "blocked" | "unpowered" | "damaged" | "obstructed";

/** Where a load was at the start of the beat now being shown. */
export const FROM_PORT = -1;
export const FROM_BUFFER = -2;

type Slot = {
  piece: number;
  local: number;
  /** Next slots in port order: forward, left, right. */
  next: number[];
  before: number[];
  /** Machine or bin port joined to this slot. */
  sink?: number;
  source?: number;
  chain: number;
};
/** One unbroken belt, from its first slot to its leading one. */
export type Chain = {
  slots: number[];
  pieces: number[];
  /** A ring with no junction: its leading slot feeds its first. */
  ring: boolean;
};
type Piece = {
  id: string;
  kind: PieceKind;
  first: number;
  count: number;
  filter?: Set<string>;
  /** Exits a load may use when its own are taken: round the loop again. */
  round: number[];
};
export type Network = {
  pieces: Piece[];
  slots: Slot[];
  chains: Chain[];
  /** Machine and bin ports joined to a belt. */
  sinks: FloorPort[];
  sources: FloorPort[];
  byId: ReadonlyMap<string, number>;
};
export type NetworkState = {
  beat: number;
  loads: (Load | null)[];
  /** Slot each load came from, for drawing the beat. */
  from: number[];
  /** Stored loads per buffer piece, oldest first. */
  buffers: Record<string, Load[]>;
  /** Next side to serve, per splitter, sorter and merger. */
  turns: number[];
  /** Beats since the belt under each slot moved. Equal along a chain, except
   * for the rest of the beat in which the layout was changed. */
  still: number[];
};

/** Slots on a cycle, found once per layout. */
function loops(slots: readonly Slot[], through: (slot: number) => number[]) {
  const group = new Int32Array(slots.length).fill(-1);
  const seen = new Int32Array(slots.length).fill(-1);
  const low = new Int32Array(slots.length);
  const stack: number[] = [];
  let clock = 0;
  for (let root = 0; root < slots.length; root++) {
    if (seen[root] >= 0) continue;
    const work: { slot: number; edges: number[]; i: number }[] = [];
    const open = (slot: number) => {
      seen[slot] = low[slot] = clock++;
      stack.push(slot);
      work.push({ slot, edges: through(slot), i: 0 });
    };
    open(root);
    while (work.length) {
      const top = work[work.length - 1];
      if (top.i < top.edges.length) {
        const to = top.edges[top.i++];
        if (seen[to] < 0) open(to);
        else if (group[to] < 0)
          low[top.slot] = Math.min(low[top.slot], seen[to]);
        continue;
      }
      work.pop();
      if (work.length) {
        const up = work[work.length - 1].slot;
        low[up] = Math.min(low[up], low[top.slot]);
      }
      if (low[top.slot] === seen[top.slot])
        for (;;) {
          const s = stack.pop()!;
          group[s] = top.slot;
          if (s === top.slot) break;
        }
    }
  }
  return group;
}

export function compileNetwork(layout: FactoryLayout): Network {
  const index = new FloorIndex(layout);
  const pieces: Piece[] = [];
  const slots: Slot[] = [];
  const sinks: FloorPort[] = [];
  const sources: FloorPort[] = [];
  const byId = new Map<string, number>();
  for (const p of layout.pieces) {
    if (byId.has(p.id)) throw Error("Duplicate conveyor piece " + p.id);
    byId.set(p.id, pieces.length);
    const { slotAt } = shapeOf(p);
    for (let i = 0; i < slotAt.length; i++)
      slots.push({
        piece: pieces.length,
        local: i,
        next: [],
        before: [],
        chain: -1,
      });
    pieces.push({
      id: p.id,
      kind: p.kind,
      first: slots.length - slotAt.length,
      count: slotAt.length,
      round: [],
      ...(p.kind === "sorter" && { filter: new Set(p.filter) }),
    });
  }
  const join = (a: number, b: number) => {
    slots[a].next.push(b);
    slots[b].before.push(a);
  };
  // The slot at each port, from the lanes of the shape.
  const portSlot = (piece: number, name: string) => {
    const lane = shapeOf(layout.pieces[piece]).lanes.find(
      (l) => l.from === name || l.to === name,
    )!;
    return (
      pieces[piece].first +
      (lane.from === name ? lane.slots[0] : lane.slots[lane.slots.length - 1])
    );
  };
  layout.pieces.forEach((p, i) => {
    if (p.kind !== "buffer")
      for (const lane of shapeOf(p).lanes)
        for (let s = 1; s < lane.slots.length; s++)
          join(
            pieces[i].first + lane.slots[s - 1],
            pieces[i].first + lane.slots[s],
          );
  });
  layout.pieces.forEach((p, i) => {
    for (const port of piecePorts(p)) {
      const mate = index.mate(port);
      if (!mate) continue;
      const slot = portSlot(i, port.name);
      if (mate.ownerKind === "piece") {
        if (port.direction === "out")
          join(slot, portSlot(byId.get(mate.owner)!, mate.name));
      } else if (port.direction === "out") {
        slots[slot].sink = sinks.push(mate) - 1;
      } else slots[slot].source = sources.push(mate) - 1;
    }
  });
  const group = loops(slots, (s) => {
    const { piece, local, next } = slots[s];
    return pieces[piece].kind === "buffer" && !local ? [s + 1] : next;
  });
  layout.pieces.forEach((p, i) => {
    if (p.kind !== "sorter" || p.overflow === "wait") return;
    const { first } = pieces[i];
    pieces[i].round = slots[first].next.filter(
      (t) => group[t] === group[first],
    );
    if (p.overflow && !pieces[i].round.length) pieces[i].round = [first + 1];
  });
  return { pieces, slots, chains: findChains(slots), sinks, sources, byId };
}
/** A belt breaks where ways part or meet, and at the store of a buffer. */
function findChains(slots: Slot[]): Chain[] {
  const chains: Chain[] = [];
  const single = (s: number) => {
    const { before } = slots[s];
    return before.length === 1 && slots[before[0]].next.length === 1;
  };
  const follow = (first: number) => {
    const chain: Chain = { slots: [], pieces: [], ring: false };
    for (let s = first; ;) {
      slots[s].chain = chains.length;
      chain.slots.push(s);
      if (chain.pieces.at(-1) !== slots[s].piece)
        chain.pieces.push(slots[s].piece);
      const { next } = slots[s];
      if (next.length !== 1 || !single(next[0])) break;
      s = next[0];
      if (s === first) {
        chain.ring = true;
        break;
      }
    }
    chains.push(chain);
  };
  for (let s = 0; s < slots.length; s++) if (!single(s)) follow(s);
  for (let s = 0; s < slots.length; s++) if (slots[s].chain < 0) follow(s);
  return chains;
}

export function emptyState(net: Network): NetworkState {
  return {
    beat: 0,
    loads: net.slots.map(() => null),
    from: net.slots.map((_, s) => s),
    buffers: Object.fromEntries(
      net.pieces.filter((p) => p.kind === "buffer").map((p) => [p.id, []]),
    ),
    turns: net.pieces.map(() => 0),
    still: net.slots.map(() => STILL_MAX),
  };
}
export const STILL_MAX = 99;

export type NetworkWorld = {
  /** Undefined when the piece can run. */
  fault(piece: string): PieceFault | undefined;
  /** Take a load into a machine or bin, or refuse it. */
  accept(port: FloorPort, load: Load): boolean;
  /** Bring one new load out of a machine or bin. */
  supply(port: FloorPort): Load | undefined;
  /** Whose turn it was made a difference in this beat. */
  rivals?(): void;
};

/** Belts at one machine or crate are served in turn. That matters only in a beat in
 * which they fare differently for the same goods: `world.rivals` hears of it. */
function rivals(world: NetworkWorld) {
  if (!world.rivals) return undefined;
  const known = new Map<string, string>();
  return ({ owner, ownerKind }: FloorPort, product: string, fate: string) => {
    const key = ownerKind === "store" ? owner : `${owner} ${product}`;
    const other = known.get(key);
    if (other === undefined) known.set(key, fate);
    else if (other !== fate) world.rivals!();
  };
}
/** Advance one beat. Returns the number of loads that moved. */
export function stepNetwork(
  net: Network,
  state: NetworkState,
  world: NetworkWorld,
): number {
  const { slots, pieces, chains } = net;
  const { loads, turns } = state;
  const { length } = chains;
  // One stopped piece holds the whole belt it is part of.
  const fault = pieces.map((p) => world.fault(p.id) !== undefined);
  const stopped = chains.map((c) => c.pieces.some((p) => fault[p]));
  const lead = chains.map((c) => c.slots[c.slots.length - 1]);
  /** Chains that move this beat, or are empty and could take a load. */
  const open = new Uint8Array(length);
  /** Leading slot that hands its load to each chain. */
  const gets = new Int32Array(length).fill(-1);
  const queue: number[] = [];
  const start = (chain: number) => {
    if (open[chain] || stopped[chain]) return;
    open[chain] = 1;
    queue.push(chain);
  };
  const give = (from: number, chain: number) => {
    gets[chain] = from;
    start(slots[from].chain);
  };
  /** Its leading load could move, but nothing has let it yet. */
  const waits = (chain: number) =>
    !open[chain] && !stopped[chain] && !!loads[lead[chain]];

  /** Allowed exits of a splitter or sorter for its waiting load. */
  const exits = (slot: number): number[] => {
    const { next: to, piece, local } = slots[slot];
    const p = pieces[piece];
    if (local || (p.kind !== "splitter" && p.kind !== "sorter")) return to;
    const joined = to.filter(
      (t) => slots[t].next.length || slots[t].sink !== undefined,
    );
    if (p.kind === "splitter") {
      if (!joined.length) return [to[0]];
      const first = turns[piece] || 1;
      return joined.sort(
        (a, b) =>
          ((slots[a].local - first + 3) % 3) -
          ((slots[b].local - first + 3) % 3),
      );
    }
    let own = joined.filter((t) => t !== to[0]);
    if (!own.length || !p.filter!.has(loads[slot]!.product)) own = [to[0]];
    else if (own.length > 1 && turns[piece] % 2) own.reverse();
    return [...own, ...p.round.filter((t) => !own.includes(t))];
  };
  const chose = (slot: number, to: number) => {
    const { piece } = slots[slot];
    const { kind } = pieces[piece];
    // Serve the side after the one just used.
    if (kind === "splitter") turns[piece] = (slots[to].local % 3) + 1;
    if (kind === "sorter" && slots[to].local > 1)
      turns[piece] = slots[to].local === 2 ? 1 : 0;
  };
  const isStore = (slot: number) =>
    pieces[slots[slot].piece].kind === "buffer" && !slots[slot].local;

  // 1. Chains that need nobody else: the leading place is empty, or the store of
  // a buffer has room, or a machine takes the load. The starting port alternates.
  const ends: number[] = [];
  for (let c = 0; c < length; c++) {
    if (stopped[c]) continue;
    const s = lead[c];
    if (!loads[s] || chains[c].ring) start(c);
    else if (slots[s].sink !== undefined) ends.push(c);
    else if (
      isStore(s) &&
      state.buffers[pieces[slots[s].piece].id].length < BUFFER_UNITS
    )
      start(c);
  }
  const arrived = rivals(world);
  for (let i = 0; i < ends.length; i++) {
    const c = ends[(i + state.beat) % ends.length];
    const s = lead[c];
    const port = net.sinks[slots[s].sink!];
    const taken = world.accept(port, loads[s]!);
    if (taken) start(c);
    arrived?.(port, loads[s]!.product, String(taken));
  }

  // 2. A moving chain has one free place behind it. A splitter waits until all
  // places that can be known are known, then serves its sides in turn.
  const waiting = new Set<number>();
  let head = 0;
  for (;;) {
    while (head < queue.length) offer(queue[head++]);
    if (!waiting.size) break;
    const s = Math.min(...waiting);
    waiting.delete(s);
    if (!waits(slots[s].chain)) continue;
    const to = exits(s).find(
      (t) => open[slots[t].chain] && gets[slots[t].chain] < 0,
    );
    if (to === undefined) continue;
    chose(s, to);
    give(s, slots[to].chain);
  }

  // 3. What remains waits for something that is also waiting. Where that closes
  // on itself the loop is full, and all of its chains move together.
  turnFullLoops();

  // 4. Move. New loads come out of machines only onto a moving belt.
  const next = loads.slice();
  const from = loads.map((_, i) => i);
  let count = 0;
  const stored: [string, Load][] = [];
  const sources: number[] = [];
  const active = new Uint8Array(length);
  for (let c = 0; c < length; c++) {
    if (!open[c]) continue;
    const { slots: line, ring } = chains[c];
    const first = line[0];
    const last = lead[c];
    const { piece, local, source } = slots[first];
    if (loads[last] && isStore(last))
      stored.push([pieces[slots[last].piece].id, loads[last]!]);
    for (let i = line.length - 1; i >= 0; i--) {
      if (loads[line[i]]) {
        active[c] = 1;
        count++;
      }
      if (!i) break;
      next[line[i]] = loads[line[i - 1]];
      from[line[i]] = line[i - 1];
    }
    next[first] = null;
    const back = ring ? last : gets[c];
    if (back >= 0) {
      next[first] = loads[back];
      from[first] = back;
    } else if (pieces[piece].kind === "buffer" && local) {
      next[first] = state.buffers[pieces[piece].id].shift() ?? null;
      from[first] = FROM_BUFFER;
    } else if (source !== undefined) sources.push(c);
    if (next[first]) active[c] = 1;
  }
  // A load rests in the store for at least one beat.
  for (const [id, load] of stored) state.buffers[id].push(load);
  const left = rivals(world);
  for (let i = 0; i < sources.length; i++) {
    const c = sources[(i + state.beat) % sources.length];
    const s = chains[c].slots[0];
    const port = net.sources[slots[s].source!];
    const load = world.supply(port);
    // What two outlets of a crate give depends on their own lanes.
    if (port.ownerKind === "machine") left?.(port, "", load?.product ?? "");
    if (!load) continue;
    next[s] = load;
    from[s] = FROM_PORT;
    active[c] = 1;
    count++;
  }

  state.loads = next;
  state.from = next.map((load, s) => (load ? from[s] : s));
  state.still = state.still.map((n, s) =>
    active[slots[s].chain] ? 0 : Math.min(n + 1, STILL_MAX),
  );
  state.beat++;
  return count;

  function offer(chain: number) {
    if (chains[chain].ring) return;
    const first = chains[chain].slots[0];
    const { before, piece, local } = slots[first];
    const p = pieces[piece];
    if (p.kind === "buffer" && local) {
      // A full store takes a load in the beat in which it gives one out.
      if (waits(slots[first - 1].chain)) start(slots[first - 1].chain);
      return;
    }
    const ready = before.filter((b) => waits(slots[b].chain));
    if (!ready.length) return;
    const behind = pieces[slots[ready[0]].piece];
    if (behind.kind === "splitter" || behind.kind === "sorter") {
      waiting.add(ready[0]);
      return;
    }
    // A merger: one load from each waiting side in turn.
    const side = turns[piece];
    const [pick] = ready.sort(
      (a, b) =>
        ((slots[a].local - side + 3) % 3) - ((slots[b].local - side + 3) % 3),
    );
    turns[piece] = (slots[pick].local + 1) % 3;
    give(pick, chain);
  }
  function turnFullLoops() {
    const OPEN = 1,
      DONE = 2;
    const mark = new Uint8Array(length);
    const follow = (chain: number) => {
      const s = lead[chain];
      return (isStore(s) ? [s + 1] : exits(s)).filter((t) =>
        waits(slots[t].chain),
      );
    };
    for (let root = 0; root < length; root++) {
      if (!waits(root) || mark[root]) continue;
      const path: { chain: number; edges: number[]; i: number }[] = [];
      const enter = (chain: number) => {
        mark[chain] = OPEN;
        path.push({ chain, edges: follow(chain), i: 0 });
      };
      enter(root);
      while (path.length) {
        const top = path[path.length - 1];
        const slot = top.edges[top.i++];
        if (slot === undefined) {
          mark[top.chain] = DONE;
          path.pop();
          continue;
        }
        const to = slots[slot].chain;
        if (!waits(to)) continue;
        if (!mark[to]) enter(to);
        else if (mark[to] === OPEN) {
          const cycle = path.splice(path.findIndex((n) => n.chain === to));
          for (const { chain, edges, i } of cycle) {
            const s = lead[chain];
            const t = edges[i - 1];
            open[chain] = 1;
            if (isStore(s)) continue;
            gets[slots[t].chain] = s;
            chose(s, t);
          }
        }
      }
    }
  }
}

/** What a chain is doing: the one truth for belts, lights, goods and sound. */
export type ChainState = "moving" | "waiting" | "empty";
export function chainState(
  net: Network,
  state: NetworkState,
  chain: number,
): ChainState {
  const { slots } = net.chains[chain];
  if (!state.still[slots[0]]) return "moving";
  return slots.some((s) => state.loads[s]) ? "waiting" : "empty";
}

/** Beats a belt may rest before its light changes. A chain that queues at a busy
 * merger moves up every second or third beat, and that is normal running. */
export const SETTLE = 2;
/** What the player sees on the status light. A junction belongs to several chains
 * and shows a queue only when none of them moves. */
export function pieceState(
  net: Network,
  state: NetworkState,
  piece: number,
  fault?: PieceFault,
): PieceState {
  if (fault) return fault;
  const { first, count } = net.pieces[piece];
  let still = STILL_MAX;
  let held = false;
  for (let s = first; s < first + count; s++) {
    still = Math.min(still, state.still[s]);
    held ||= net.chains[net.slots[s].chain].slots.some((q) => state.loads[q]);
  }
  return still <= SETTLE ? "running" : held ? "blocked" : "idle";
}

/** Every load on the belts, in order of its place. */
export function loadsOn(net: Network, state: NetworkState): Load[] {
  return [
    ...state.loads.filter((l): l is Load => !!l),
    ...net.pieces.flatMap((p) => state.buffers[p.id] ?? []),
  ];
}

/** Move the running state onto a changed layout. Loads on pieces that are gone,
 * or have no such place any more, are handed back and never dropped. */
export function carryOver(
  old: Network,
  state: NetworkState,
  net: Network,
): { state: NetworkState; returned: Load[] } {
  const moved = emptyState(net);
  const returned: Load[] = [];
  moved.beat = state.beat;
  /** The place of an old slot in the new network, or -1. */
  const placeOf = (slot: number) => {
    const { piece, local: s } = old.slots[slot];
    const p = old.pieces[piece];
    const to = net.byId.get(p.id);
    if (to === undefined) return -1;
    const q = net.pieces[to];
    if (s >= q.count) return -1;
    if (q.kind === p.kind || !s) return q.first + s;
    // A straight belt that becomes a junction keeps its two loads: the entry
    // place is always first, and a merger leaves by its fourth place.
    if (s === 1 && p.count === 2)
      return q.first + (q.kind === "merger" ? 3 : 1);
    return -1;
  };
  const places = old.slots.map((_, s) => placeOf(s));
  places.forEach((place, s) => {
    const load = state.loads[s];
    if (place < 0 || moved.loads[place]) {
      if (load) returned.push(load);
      return;
    }
    // Belts finish the beat they are in as they began it.
    moved.still[place] = state.still[s];
    if (!load) return;
    moved.loads[place] = load;
    const from = state.from[s];
    const back = from < 0 ? from : places[from];
    const { before, source } = net.slots[place];
    if (
      from < 0
        ? from === FROM_BUFFER || source !== undefined
        : net.chains[net.slots[place].chain].slots.includes(back) ||
          before.includes(back)
    )
      moved.from[place] = back;
  });
  old.pieces.forEach((p, i) => {
    const to = net.byId.get(p.id);
    const same = to !== undefined && net.pieces[to].kind === p.kind;
    const store = state.buffers[p.id];
    if (store?.length)
      if (moved.buffers[p.id]) moved.buffers[p.id] = [...store];
      else returned.push(...store);
    if (same) moved.turns[to!] = state.turns[i];
  });
  return { state: moved, returned };
}
