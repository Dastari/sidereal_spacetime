/** Linked machines as one line: stops, the belts between them, and what holds
 * the line back. Pure, and the same for a test floor and a server. */
import { inSentence, lengthText, SHIP_POWER_STOP } from "./status";
import type { LinkState, MachineItem, MachineStop, MachineView } from "./view";

export type JunctionKind = "splitter" | "merger" | "sorter" | "buffer" | "end";
interface Stop {
  readonly id: string;
  readonly name: string;
}
export interface LineMachine extends Stop {
  readonly kind: "machine";
  /** Of a machine with several lanes, the one that says most: one that stands still before one
   * that works, and that before one without an order. */
  readonly view: MachineView;
  /** All of them, when there is more than one. */
  readonly lanes?: readonly MachineView[];
}
export interface LineStore extends Stop {
  readonly kind: "store";
  readonly stock: readonly {
    readonly item: MachineItem;
    readonly count: number;
  }[];
  readonly capacity: number;
  /** The reader may not open it: how much lies in it is not known. */
  readonly uncounted?: boolean;
  /** Takes nothing more, whatever room it has. */
  readonly closed?: boolean;
}
export interface LineJunction extends Stop {
  /** `end` is a belt that leads nowhere yet. */
  readonly kind: JunctionKind;
  /** Buffers only: loads waiting inside. */
  readonly held?: number;
  readonly capacity?: number;
}
export type LineStop = LineMachine | LineStore | LineJunction;
export interface LineBelt {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly kind: "belt" | "pipe";
  readonly state: LinkState;
  /** Goods that can come this way. */
  readonly items: readonly MachineItem[];
  /** Stopped because the belts themselves have no power. */
  readonly unpowered?: boolean;
}
export interface LineView {
  readonly stops: readonly LineStop[];
  readonly belts: readonly LineBelt[];
}
export interface LineFinding extends MachineStop {
  /** `limit`: the line runs, and these stops set its pace. */
  readonly kind: "stopped" | "limit";
  /** Stops and belts to mark. */
  readonly at: readonly string[];
}

const machines = (line: LineView) =>
  line.stops.filter((s): s is LineMachine => s.kind === "machine");
/** The lanes of a machine that have an order. */
const working = ({ view, lanes }: LineMachine) => {
  const active = lanes?.filter((v) => v.order?.active) ?? [];
  return active.length ? active : [view];
};
const makes = (m: LineMachine, product: string) =>
  working(m).filter((v) => v.product.id === product);
const stockOf = (s: LineStore) => s.stock.reduce((n, x) => n + x.count, 0);
const list = (names: readonly string[]) =>
  names.length < 3
    ? names.join(" and ")
    : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;

/** Machines and stores that send this product to a stop, past any junctions.
 * `down` looks the other way: who takes it. */
export function neighbours(
  line: LineView,
  id: string,
  product?: string,
  down = false,
) {
  const found = new Set<LineMachine | LineStore>();
  const seen = new Set<string>([id]);
  const open = [id];
  while (open.length) {
    const at = open.pop()!;
    for (const belt of line.belts) {
      if ((down ? belt.from : belt.to) !== at) continue;
      if (product && !belt.items.some((i) => i.id === product)) continue;
      const next = down ? belt.to : belt.from;
      if (seen.has(next)) continue;
      seen.add(next);
      const stop = line.stops.find((s) => s.id === next);
      if (stop?.kind === "machine" || stop?.kind === "store") found.add(stop);
      else open.push(next);
    }
  }
  return [...found];
}

/** How hard each machine must work, from 0 to 1 and above, for the last ones in
 * the line to run without a pause. Above 1 it cannot keep up. */
export function lineLoad(line: LineView) {
  const all = machines(line);
  const load = new Map<string, number>();
  const speed = (m: LineMachine, product: string) =>
    makes(m, product).reduce((sum, v) => sum + v.output.batch / v.seconds, 0);
  const makers = (m: LineMachine, product: string) =>
    neighbours(line, m.id, product).filter(
      (s): s is LineMachine =>
        s.kind === "machine" && !!makes(s, product).length,
    );
  const next = new Map(
    all.map((m) => [
      m.id,
      neighbours(line, m.id, m.view.product.id, true).filter(
        (s): s is LineMachine => s.kind === "machine" && s !== m,
      ),
    ]),
  );
  /** Work backwards. A machine in a loop counts what is known when it is met. */
  const visiting = new Set<string>();
  const work = (m: LineMachine): number => {
    const known = load.get(m.id);
    if (known !== undefined) return known;
    if (visiting.has(m.id)) return 0;
    visiting.add(m.id);
    const users = next.get(m.id)!;
    let share = users.length ? 0 : 1;
    for (const user of users) {
      const need = working(user).reduce((sum, v) => {
        const part = v.inputs.find((i) => i.item.id === m.view.product.id);
        return sum + (part ? part.batch / v.seconds : 0);
      }, 0);
      if (!need) continue;
      const wanted = work(user) * need;
      const total = makers(user, m.view.product.id).reduce(
        (sum, x) => sum + speed(x, m.view.product.id),
        0,
      );
      if (total) share += wanted / total;
    }
    load.set(m.id, share);
    return share;
  };
  all.forEach(work);
  return load;
}

/** The first thing to look at. A fault comes before a slow machine, and the
 * machine that causes a stop before those that only wait for it. */
export function findBottleneck(line: LineView): LineFinding | undefined {
  const name = (id: string) =>
    line.stops.find((s) => s.id === id)?.name ?? "the next belt";
  const all = machines(line);
  if (!all.length) return undefined;

  const cut = line.belts.filter((b) => b.state === "broken");
  if (cut.length)
    return {
      kind: "stopped",
      at: cut.map((b) => b.id),
      tone: "danger",
      title:
        cut.length > 1 ? `${cut.length} belts are broken` : "A belt is broken",
      advice: `Repair the belt from ${name(cut[0].from)} to ${name(cut[0].to)}.`,
    };

  const own = (m: LineMachine) =>
    !["working", "idle", "starved", "full"].includes(m.view.state);
  const faulty = all.filter(own);
  if (faulty.length) {
    const [first] = faulty;
    const same = faulty.filter((m) => m.view.state === first.view.state);
    const every = same.length === all.length && all.length > 1;
    const stop = first.view.stop;
    return {
      kind: "stopped",
      at: faulty.map((m) => m.id),
      tone: stop?.tone ?? "warning",
      title: every
        ? `Every machine: ${inSentence(stop?.title ?? "Stopped")}`
        : `${list(same.map((m) => m.name))}: ${inSentence(stop?.title ?? "Stopped")}`,
      advice: (stop?.advice ?? "").replace(
        "this machine",
        same.length > 1 ? "each machine" : "this machine",
      ),
    };
  }
  if (line.belts.some((b) => b.unpowered))
    return {
      kind: "stopped",
      at: line.belts.flatMap((b) => (b.unpowered ? [b.id] : [])),
      ...(all.some((m) => m.view.aboard)
        ? SHIP_POWER_STOP
        : {
            tone: "danger" as const,
            title: "The belts have no power",
            advice: "Run a power cable to them.",
          }),
    };

  // A machine that waits is a sign. An empty or full store at the end is a cause.
  for (const m of all) {
    if (m.view.state !== "starved") continue;
    for (const need of m.view.inputs) {
      if (need.count >= need.batch) continue;
      const from = neighbours(line, m.id, need.item.id);
      const goods = inSentence(need.item.name);
      if (!from.length)
        return {
          kind: "stopped",
          at: [m.id],
          tone: "warning",
          title: `Nothing brings ${goods} to ${m.name}`,
          advice: "Connect a belt from a machine or store that has it.",
        };
      const dry = from.filter(
        (s): s is LineStore =>
          s.kind === "store" &&
          !s.stock.some((x) => x.item.id === need.item.id && x.count > 0),
      );
      if (dry.length === from.length)
        return {
          kind: "stopped",
          at: dry.map((s) => s.id),
          tone: "warning",
          title: `${list(dry.map((s) => s.name))} ${dry.length > 1 ? "have" : "has"} no ${goods}`,
          advice: `${m.name} waits for it.${m.view.cratesShut ? "" : ` Put more ${goods} in.`}`,
        };
    }
  }
  for (const m of all) {
    const to = neighbours(line, m.id, undefined, true);
    const goods = inSentence(m.view.output.item.name);
    // A shut store is worth telling before the belt to it has filled up.
    if (!to.length && m.view.state !== "full") continue;
    if (!to.length)
      return {
        kind: "stopped",
        at: [m.id],
        tone: "warning",
        title: `Nothing takes the ${goods} away`,
        advice: `Connect a belt from ${m.name} to a machine or store.`,
      };
    const shut = to.filter(
      (s): s is LineStore =>
        s.kind === "store" && (!!s.closed || stockOf(s) >= s.capacity),
    );
    if (shut.length === to.length)
      return {
        kind: "stopped",
        at: shut.map((s) => s.id),
        tone: "warning",
        title: `${list(shut.map((s) => s.name))} ${shut.length > 1 ? "take" : "takes"} no more ${goods}`,
        advice: m.view.cratesShut
          ? `${m.name} waits until there is room.`
          : shut.some((s) => !s.closed)
            ? "Empty it, or connect another store."
            : "Open it, or connect another store.",
      };
  }

  const load = lineLoad(line);
  const most = Math.max(...load.values());
  if (!(most > 0) || all.length < 2) return undefined;
  const slow = all.filter((m) => load.get(m.id)! > most - 0.001);
  const names = list(slow.map((m) => m.name));
  const spare = slow.find(
    ({ lanes = [] }) => lanes.length > 1 && lanes.some((v) => !v.order?.active),
  );
  return {
    kind: "limit",
    at: slow.map((m) => m.id),
    tone: "primary",
    title: `${names} ${slow.length > 1 ? "set" : "sets"} the pace`,
    advice: spare
      ? `${spare.name} has a lane without an order. Give it one for more ${inSentence(spare.view.output.item.name)}.`
      : most > 1.001
        ? `The rest of the line could run ${Math.round(most * 10) / 10} times as fast. Add another machine for ${inSentence(slow[0].view.output.item.name)}.`
        : "Every other machine has time to spare. For more, add another one of these.",
  };
}

/** One line about a machine on the overview. */
export function stopLine(s: LineMachine) {
  const { view: v } = s;
  if (v.state === "working")
    return v.remainingMs === undefined
      ? "Working"
      : `${lengthText(v.remainingMs / 1000)} left`;
  return (
    {
      starved: "Needs input",
      full: "Output full",
      idle: "Ready",
      power: "No power",
      cooling: "Too hot",
      fuel: "No fuel",
      damaged: "Damaged",
      locked: "No access",
      off: "Off",
      paused: "Paused",
    } as const
  )[v.state];
}
