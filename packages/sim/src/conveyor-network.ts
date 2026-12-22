/** Deterministic movement of loads over a conveyor layout (#469).
 *
 * Loads stand in slots and the whole network moves together, one slot per beat.
 * A load moves when its next slot is empty or is being emptied in the same beat,
 * so a queue closes up at once and a completely full loop still turns. There is
 * no travelled distance to round, no order of pieces to depend on, and a load is
 * always in exactly one place. Cost per beat is linear in the number of slots. */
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
  /** Beats since anything moved, per piece. */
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
      slots.push({ piece: pieces.length, local: i, next: [], before: [] });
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
  return { pieces, slots, sinks, sources, byId };
}

export function emptyState(net: Network): NetworkState {
  return {
    beat: 0,
    loads: net.slots.map(() => null),
    from: net.slots.map(() => 0),
    buffers: Object.fromEntries(
      net.pieces.filter((p) => p.kind === "buffer").map((p) => [p.id, []]),
    ),
    turns: net.pieces.map(() => 0),
    still: net.pieces.map(() => 0),
  };
}

export type NetworkWorld = {
  /** Undefined when the piece can run. */
  fault(piece: string): PieceFault | undefined;
  /** Take a load into a machine or bin, or refuse it. */
  accept(port: FloorPort, load: Load): boolean;
  /** Bring one new load out of a machine or bin. */
  supply(port: FloorPort): Load | undefined;
};

/** Advance one beat. Returns the number of loads that moved. */
export function stepNetwork(
  net: Network,
  state: NetworkState,
  world: NetworkWorld,
): number {
  const { slots, pieces } = net;
  const { loads, turns } = state;
  const next = loads.slice();
  const from = loads.map((_, i) => i);
  const stopped = pieces.map((p) => world.fault(p.id) !== undefined);
  const moved = new Uint8Array(slots.length);
  const active = new Uint8Array(pieces.length);
  const queue: number[] = [];
  let head = 0;
  let count = 0;
  const running = (slot: number) => !stopped[slots[slot].piece];
  const leave = (slot: number) => {
    next[slot] = null;
    moved[slot] = 1;
    active[slots[slot].piece] = 1;
    count++;
    queue.push(slot);
  };
  const go = (a: number, b: number) => {
    const load = loads[a]!;
    leave(a);
    next[b] = load;
    from[b] = a;
    active[slots[b].piece] = 1;
  };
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
      const start = turns[piece] || 1;
      return joined.sort(
        (a, b) =>
          ((slots[a].local - start + 3) % 3) -
          ((slots[b].local - start + 3) % 3),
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

  // 1. Loads leave into machines. The starting port alternates.
  const ends: number[] = [];
  for (let s = 0; s < slots.length; s++) {
    if (!loads[s]) queue.push(s);
    else if (slots[s].sink !== undefined && running(s)) ends.push(s);
  }
  for (let i = 0; i < ends.length; i++) {
    const s = ends[(i + state.beat) % ends.length];
    if (world.accept(net.sinks[slots[s].sink!], loads[s]!)) leave(s);
  }

  // 2. Fill every hole from behind. A splitter waits until all holes that can
  // be known are known, then serves its sides in turn.
  const waiting = new Set<number>();
  const free = (s: number) => !next[s];
  fill();

  // 3. Loads enter buffers. The room is what was free before this beat, or was
  // made by a load that left during it.
  let intake = false;
  pieces.forEach((p, i) => {
    if (p.kind !== "buffer" || stopped[i]) return;
    const s = p.first;
    if (loads[s] && !moved[s] && state.buffers[p.id].length < BUFFER_UNITS) {
      state.buffers[p.id].push(loads[s]!);
      intake = true;
      leave(s);
    }
  });

  // The places freed in front of the buffers fill the same way.
  if (intake) fill();

  // 4. What remains waits for something that is also waiting. Where that chain
  // closes on itself the loop is full, and all of it turns together.
  turnFullLoops();

  // 5. New loads come out of machines.
  const starts: number[] = [];
  for (let s = 0; s < slots.length; s++)
    if (slots[s].source !== undefined && !next[s] && running(s)) starts.push(s);
  for (let i = 0; i < starts.length; i++) {
    const s = starts[(i + state.beat) % starts.length];
    const load = world.supply(net.sources[slots[s].source!]);
    if (!load) continue;
    next[s] = load;
    from[s] = FROM_PORT;
    active[slots[s].piece] = 1;
    count++;
  }

  state.loads = next;
  state.from = from;
  state.still = state.still.map((n, i) =>
    active[i] ? 0 : Math.min(n + 1, 99),
  );
  state.beat++;
  return count;

  function fill() {
    for (;;) {
      while (head < queue.length) fillHole(queue[head++]);
      if (!waiting.size) return;
      const s = Math.min(...waiting);
      waiting.delete(s);
      const to = exits(s).find(free);
      if (to !== undefined) {
        chose(s, to);
        go(s, to);
      }
    }
  }
  function fillHole(hole: number) {
    if (!free(hole) || !running(hole)) return;
    const { before, piece, local } = slots[hole];
    const p = pieces[piece];
    if (p.kind === "buffer" && local === 1) {
      const load = state.buffers[p.id].shift();
      if (load) {
        next[hole] = load;
        from[hole] = FROM_BUFFER;
        active[piece] = 1;
        count++;
      }
      return;
    }
    const ready = before.filter((b) => loads[b] && !moved[b] && running(b));
    if (!ready.length) return;
    const behind = slots[ready[0]];
    const { kind } = pieces[behind.piece];
    if ((kind === "splitter" || kind === "sorter") && !behind.local) {
      waiting.add(ready[0]);
      return;
    }
    let pick = ready[0];
    if (p.kind === "merger" && local === 3) {
      const start = turns[piece];
      pick = ready.sort(
        (a, b) =>
          ((slots[a].local - start + 3) % 3) -
          ((slots[b].local - start + 3) % 3),
      )[0];
      turns[piece] = (slots[pick].local + 1) % 3;
    }
    go(pick, hole);
  }
  function turnFullLoops() {
    const OPEN = 1,
      DONE = 2;
    const mark = new Uint8Array(slots.length);
    const stuck = (s: number) => !!loads[s] && !moved[s] && running(s);
    const follow = (s: number) => {
      const p = pieces[slots[s].piece];
      return p.kind === "buffer" && slots[s].local === 0 ? [s + 1] : exits(s);
    };
    for (let root = 0; root < slots.length; root++) {
      if (!stuck(root) || mark[root]) continue;
      const path: { slot: number; edges: number[]; i: number }[] = [];
      const open = (slot: number) => {
        mark[slot] = OPEN;
        path.push({ slot, edges: follow(slot).filter(stuck), i: 0 });
      };
      open(root);
      while (path.length) {
        const top = path[path.length - 1];
        const to = top.edges[top.i++];
        if (to === undefined) {
          mark[top.slot] = DONE;
          path.pop();
        } else if (!moved[to] && mark[to] === OPEN) {
          const cycle = path.splice(path.findIndex((n) => n.slot === to));
          turnLoop(cycle.map((n) => n.slot));
        } else if (!moved[to] && !mark[to]) open(to);
      }
    }
  }
  function turnLoop(cycle: number[]) {
    cycle.forEach((s, i) => {
      const to = cycle[(i + 1) % cycle.length];
      const { piece, local } = slots[s];
      const p = pieces[piece];
      moved[s] = 1;
      active[piece] = 1;
      count++;
      if (p.kind === "buffer" && local === 0) {
        const store = state.buffers[p.id];
        store.push(loads[s]!);
        next[to] = store.shift()!;
        from[to] = FROM_BUFFER;
      } else {
        next[to] = loads[s];
        from[to] = s;
        chose(s, to);
      }
    });
  }
}

/** What the player sees on the status light. */
export function pieceState(
  net: Network,
  state: NetworkState,
  piece: number,
  fault?: PieceFault,
): PieceState {
  if (fault) return fault;
  const { first, count, kind, id } = net.pieces[piece];
  let held = kind === "buffer" ? state.buffers[id].length : 0;
  for (let i = 0; i < count; i++) if (state.loads[first + i]) held++;
  // A short wait at a junction is still normal running.
  const still = state.still[piece];
  return held
    ? still > 2
      ? "blocked"
      : "running"
    : still > 4
      ? "idle"
      : "running";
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
  old.pieces.forEach((p, i) => {
    const to = net.byId.get(p.id);
    const same = to !== undefined && net.pieces[to].kind === p.kind;
    const q = to === undefined ? undefined : net.pieces[to];
    for (let s = 0; s < p.count; s++) {
      const load = state.loads[p.first + s];
      if (!load) continue;
      // A straight belt that becomes a junction keeps its two loads: the entry
      // place is always first, and a merger leaves by its fourth place.
      const place =
        !q || s >= q.count
          ? -1
          : same || !s
            ? s
            : s === 1 && p.count === 2
              ? q.kind === "merger"
                ? 3
                : 1
              : -1;
      if (place >= 0 && !moved.loads[q!.first + place]) {
        moved.loads[q!.first + place] = load;
      } else returned.push(load);
    }
    const store = state.buffers[p.id];
    if (store?.length)
      if (moved.buffers[p.id]) moved.buffers[p.id] = [...store];
      else returned.push(...store);
    if (same) {
      moved.turns[to!] = state.turns[i];
      moved.still[to!] = state.still[i];
    }
  });
  moved.from = moved.loads.map((_, i) => i);
  return { state: moved, returned };
}
