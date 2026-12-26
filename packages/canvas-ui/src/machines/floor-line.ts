import { stockId } from "@sidereal/content/material-stock";
/** Read the conveyor test floor as a line, and one of its machines as a window.
 * A server that reports the same facts can fill `LineView` directly. */
import { BUFFER_UNITS } from "@sidereal/content/conveyor";
import {
  floorReport,
  goodsLeavingBy,
  type Floor,
} from "@sidereal/sim/factory-floor";
import { orderOpen } from "@sidereal/sim/factory-orders";
import type { PieceState } from "@sidereal/sim/conveyor-network";
import {
  neighbours,
  type JunctionKind,
  type LineBelt,
  type LineStop,
  type LineView,
} from "./line";
import { laneBusy } from "./lanes";
import {
  machineView,
  productItem,
  type LinkState,
  type MachineLink,
  type MachineSnapshot,
} from "./view";
import { transportFor } from "@sidereal/content/factory";

const JUNCTIONS: Readonly<Record<string, readonly [JunctionKind, string]>> = {
  splitter: ["splitter", "Splitter"],
  merger: ["merger", "Merger"],
  sorter: ["sorter", "Sorter"],
  buffer: ["buffer", "Buffer"],
};

/** The run of plain belt behind one exit, up to the next stop. */
interface Run {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly pieces: readonly number[];
  /** Machine or store port at either end. */
  readonly out?: string;
  readonly in?: string;
  /** Exit slot of a sorter this run leaves by. */
  readonly side?: boolean;
}

/** The layout does not change while a line runs, so this is worked out once. */
export function readRuns({ net }: Pick<Floor, "net">): Run[] {
  const stopOf = (piece: number) =>
    JUNCTIONS[net.pieces[piece].kind] ? net.pieces[piece].id : undefined;
  const exits = net.pieces.map(() => new Map<number, number>());
  const sinks = new Map<number, number>();
  net.slots.forEach((slot, s) => {
    if (slot.sink !== undefined) sinks.set(slot.piece, slot.sink);
    for (const to of slot.next)
      if (net.slots[to].piece !== slot.piece)
        exits[slot.piece].set(net.slots[to].piece, s);
  });
  const runs: Run[] = [];
  const follow = (
    from: string,
    first: number | undefined,
    start: Partial<Run>,
    before?: number,
  ) => {
    const pieces: number[] = [];
    let at = first;
    let last = before;
    while (at !== undefined && !stopOf(at) && !pieces.includes(at)) {
      pieces.push(at);
      last = at;
      at = [...exits[at].keys()][0];
    }
    const sink =
      at === undefined && last !== undefined && sinks.has(last)
        ? net.sinks[sinks.get(last)!]
        : undefined;
    const to =
      at !== undefined
        ? (stopOf(at) ?? `end-${runs.length}`)
        : (sink?.owner ?? `end-${runs.length}`);
    runs.push({
      id: `run-${runs.length}`,
      from,
      to,
      pieces,
      in: sink?.name,
      ...start,
    });
  };
  net.slots.forEach((slot) => {
    if (slot.source === undefined) return;
    const { owner, name } = net.sources[slot.source];
    follow(owner, slot.piece, { out: name });
  });
  net.pieces.forEach((piece, i) => {
    if (!stopOf(i)) return;
    for (const [to, slot] of exits[i])
      follow(piece.id, to, {
        // A sorter's own exits come after the way straight on.
        side: piece.kind === "sorter" && slot - piece.first > 1,
      });
    if (sinks.has(i)) follow(piece.id, undefined, {}, i);
  });
  return runs;
}

/** What each run can carry, from the makers and stores behind it. */
function goodsOn(floor: Floor, runs: readonly Run[]) {
  const { net, state, catalog } = floor;
  const solid = (id: string) => {
    const p = catalog.get(stockId(id));
    return !!p && transportFor(p) === "belt";
  };
  const goods = runs.map(() => new Set<string>());
  for (let changed = true; changed;) {
    changed = false;
    runs.forEach((run, i) => {
      const bin = state.bins[run.from],
        plant = state.plants[run.from];
      let ids: string[];
      if (bin) {
        const lane = Number(run.out?.split("_")[1] ?? 1) - 1;
        ids = bin.lanes?.[lane] ?? [];
      } else if (plant)
        ids = goodsLeavingBy(floor, {
          owner: run.from,
          ownerKind: "machine",
          name: run.out ?? "solid_out",
        }).filter(solid);
      else {
        ids = runs.flatMap((r, j) => (r.to === run.from ? [...goods[j]] : []));
        const filter = net.pieces[net.byId.get(run.from)!]?.filter;
        if (run.side && filter) ids = ids.filter((id) => filter.has(id));
      }
      for (const id of ids)
        if (!goods[i].has(id)) {
          goods[i].add(id);
          changed = true;
        }
    });
  }
  return goods;
}

/** The conveyor rules decide what a belt does. This only gives it the words of
 * the machine windows. A run is one chain, so all its pieces agree. */
const BELT_STATES: Readonly<Record<PieceState, LinkState>> = {
  running: "moving",
  blocked: "held",
  idle: "empty",
  unpowered: "held",
  damaged: "broken",
  obstructed: "broken",
};
/** Only a fault can differ along a chain, and it is what the player must see. */
function runState(states: readonly PieceState[]): LinkState {
  const seen = states.map((s) => BELT_STATES[s]);
  return seen.find((s) => s === "broken") ?? seen[0];
}

/** What the floor itself does not know of a machine, or how to work it out from
 * what it does know. */
type MachineFacts = Readonly<
  Record<
    string,
    | Partial<MachineSnapshot>
    | ((own: MachineSnapshot) => Partial<MachineSnapshot>)
  >
>;

export function createFloorLine(
  floor: Floor,
  names: Readonly<Record<string, string>>,
  /** False for somebody who may not open the crates. */
  counted = true,
) {
  let runs = readRuns(floor),
    goods = goodsOn(floor, runs),
    net = floor.net;
  const nameOf = (id: string) => names[id] ?? id;
  const itemOf = (id: string) => productItem(floor.catalog, id);

  function read(over: MachineFacts = {}) {
    if (net !== floor.net) {
      net = floor.net;
      runs = readRuns(floor);
      goods = goodsOn(floor, runs);
    }
    const { state } = floor;
    const report = floorReport(floor);
    const belts = runs.map((run, i): LineBelt => {
      const states = run.pieces.map((p) => report.pieces[p].state);
      return {
        id: run.id,
        from: run.from,
        to: run.to,
        kind: "belt",
        // Two junctions side by side have no belt between them to look at.
        state: run.pieces.length ? runState(states) : "moving",
        items: [...goods[i]].map(itemOf),
        unpowered: states.includes("unpowered"),
      };
    });
    const junctions: LineStop[] = net.pieces.flatMap((p) => {
      const kind = JUNCTIONS[p.kind];
      if (!kind) return [];
      const held = state.belts.buffers[p.id];
      return [
        {
          id: p.id,
          kind: kind[0],
          name: names[p.id] ?? kind[1],
          ...(held && { held: held.length, capacity: BUFFER_UNITS }),
        },
      ];
    });
    const stores: LineStop[] = report.bins.map((bin) => ({
      id: bin.id,
      kind: "store",
      name: nameOf(bin.id),
      stock: Object.entries(bin.stock).map(([id, count]) => ({
        item: itemOf(id),
        count,
      })),
      capacity: bin.capacity,
      ...(!counted && { uncounted: true }),
      closed: bin.closed,
    }));
    const ends: LineStop[] = belts.flatMap((b) =>
      b.to.startsWith("end-")
        ? [{ id: b.to, kind: "end" as const, name: "Open end" }]
        : [],
    );
    // Neighbours are found before the machines, whose windows name them.
    const outline: LineView = {
      belts,
      stops: [
        ...junctions,
        ...stores,
        ...state.layout.machines.map(
          (m) =>
            ({
              id: m.id,
              kind: "store",
              name: nameOf(m.id),
              stock: [],
              capacity: 0,
            }) as const,
        ),
      ],
    };
    const beltsOf = (id: string): MachineLink[] =>
      runs.flatMap((run, i) => {
        const out = run.from === id;
        const port = out ? run.out : run.to === id ? run.in : undefined;
        if (!port || !belts[i].items.length) return [];
        const far = neighbours(
          {
            ...outline,
            belts: belts.filter(
              (b, j) => i === j || (b.from !== id && b.to !== id),
            ),
          },
          id,
          belts[i].items[0].id,
          out,
        );
        const [first] = far;
        return [
          {
            port,
            items: belts[i].items,
            via: "belt",
            state: belts[i].state,
            other: {
              id: first?.id ?? belts[i].id,
              name: first
                ? first.name +
                  (far.length > 1 ? ` and ${far.length - 1} more` : "")
                : "an open belt",
              crate: state.layout.stores.some((s) => s.id === first?.id),
            },
          },
        ];
      });
    /** A tank stands right at the inlet, without a pipe to look at. */
    const tanksOf = (id: string): MachineLink[] =>
      (state.layout.tanks ?? []).flatMap((spot) => {
        const tank = state.tanks[spot.id],
          plant = state.plants[id];
        if (spot.machine !== id || !tank || !plant) return [];
        const item = itemOf(tank.product);
        return [
          {
            port: "fluid_in" + (spot.lane ? `_${spot.lane + 1}` : ""),
            items: [item],
            via: item.via,
            state: tank.stock > 0 ? "moving" : "empty",
            other: {
              id: spot.id,
              name: names[spot.id] ?? `${item.name} tank`,
              crate: true,
            },
          },
        ];
      });
    /** The lanes of a machine share its belts and its tanks. */
    const known = new Map<string, MachineLink[]>();
    const linksOf = (id: string) => {
      let links = known.get(id);
      if (!links) known.set(id, (links = [...beltsOf(id), ...tanksOf(id)]));
      return links;
    };
    const snapshot = (m: (typeof report.machines)[number]): MachineSnapshot => {
      const own: MachineSnapshot = {
        id: m.id,
        name: nameOf(m.machine),
        plant: state.plants[m.id],
        catalog: floor.catalog,
        status: m.status === "off" ? undefined : m.status,
        on: m.status === "off" ? false : undefined,
        damaged: m.status === "damaged",
        order: {
          batches: m.job?.batches ?? 0,
          endless: !m.job?.batches,
          done: m.job?.done ?? 0,
          active: orderOpen(m.job),
          paused: m.job?.paused,
        },
        links: linksOf(m.machine),
        mixedBelts: true,
      };
      const more = over[m.id];
      return { ...own, ...(typeof more === "function" ? more(own) : more) };
    };
    const line: LineView = {
      belts,
      stops: [
        ...stores,
        ...state.layout.machines.map(({ id }): LineStop => {
          const lanes = report.machines
            .filter(({ machine }) => machine === id)
            .map((m) => machineView(snapshot(m)));
          return {
            id,
            kind: "machine",
            name: nameOf(id),
            view:
              lanes.find((v) => laneBusy(v) && v.state !== "working") ??
              lanes.find(laneBusy) ??
              lanes[0]!,
            ...(lanes.length > 1 && { lanes }),
          };
        }),
        ...junctions,
        ...ends,
      ],
    };
    return line;
  }
  return { read, floor };
}
export type FloorLine = ReturnType<typeof createFloorLine>;
