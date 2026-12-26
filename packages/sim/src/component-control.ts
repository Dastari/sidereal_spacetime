/**
 * One reading of installed equipment for ships and stations (#337): what each part
 * does, what it is short of and which line or switch is to blame. The parts are the
 * same on both, so the words and the rules are too. Pure: the client builds its
 * window from it, the server decides who may switch (`controlReach`).
 */
import type {
  ShipComponentDefinition,
  ShipComponentPort,
} from "@sidereal/content/ship-components";
import { shipComponentCatalogFor } from "./prefab-ship-systems";

/** Reach of a hand from the casing of a machine to its own switch, metres. */
export const PART_SWITCH_REACH_M = 1.8;

export const CONTROL_CHANNELS = [
  "power",
  "coolant",
  "fuel",
  "data",
  "ventilation",
] as const;
export type ControlChannel = (typeof CONTROL_CHANNELS)[number];
/** Ships lay one pipe for coolant and fuel. */
export type ControlLineChannel = ControlChannel | "fluid";
export const CONTROL_GROUPS = [
  "Power",
  "Cooling",
  "Engines",
  "Shields and weapons",
  "Air and water",
  "Computers and sensors",
  "Tools",
  "Production",
  "Doors and docking",
] as const;
export type ControlGroup = (typeof CONTROL_GROUPS)[number];

export interface ControlPart {
  /** As the lines and the switches know it. */
  id: string;
  /** Ship component catalogue id. */
  component: string;
  name: string;
  on: boolean;
  destroyed?: boolean;
  /** 0..1 of what it does when whole. */
  performance?: number;
  /** 0..1 of the power it asks for. Left out: not known here. */
  supply?: number;
  /** Reactors and generators. */
  running?: boolean;
  energyJ?: number;
  /** Watts into (or out of) a store. */
  rateW?: number;
  /** The name of the section whose open breaker keeps power from it. */
  openBreaker?: string;
}
export interface ControlLine {
  id: string;
  channel: ControlLineChannel;
  from: string;
  to: string;
  cut: boolean;
}
export type ControlTone = "good" | "warning" | "danger" | "off";
export interface ControlReading {
  id: string;
  name: string;
  group: ControlGroup;
  tone: ControlTone;
  /** What it does now, in a few words. */
  state: string;
  /** What keeps it from working, worst first. Empty while it works. */
  missing: string[];
  figures: { label: string; value: string }[];
  /** 0..1, for parts that store power. */
  charge?: number;
  /** The services that it has a connection for. */
  channels: ControlChannel[];
  /** It draws, makes or stores power, so a switch does something. */
  switchable: boolean;
}

const GROUPS: Record<string, ControlGroup> = {
  propulsion: "Engines",
  thermal: "Cooling",
  weapon: "Shields and weapons",
  ammunition: "Shields and weapons",
  defense: "Shields and weapons",
  sensor: "Computers and sensors",
  utility: "Tools",
  structure: "Doors and docking",
};
const kind = (component: string) => component.split(".")[0]!;
function groupOf(def: ShipComponentDefinition): ControlGroup {
  if (def.family === "interior")
    return /^(computer-core|console)$/.test(kind(def.id))
      ? "Computers and sensors"
      : "Air and water";
  return GROUPS[def.family] ?? "Power";
}
/** A switch makes sense where power goes in, comes out or stays. */
export const componentSwitchable = ({
  power,
}: Pick<ShipComponentDefinition, "power">) =>
  power.activeKw > 0 ||
  power.idleKw > 0 ||
  power.generationKw > 0 ||
  power.storageKwh > 0;

/** Its casing has a switch for a hand inside the ship: rooms have one, and drives have a panel on
 * the inside of the hull. All other outside parts are switched at a console or from the helm. */
export const switchedByHand = (attach: string, componentId: string) =>
  attach === "interior" ||
  (attach === "face" && /^(ion-drive|thrust-block)\./.test(componentId));

const round = (v: number) =>
  v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
export const kilowatts = (kw: number) =>
  kw >= 1000 ? `${(kw / 1000).toFixed(1)} MW` : `${round(kw)} kW`;

const NEEDS: Record<ControlChannel, string> = {
  power: "power",
  coolant: "coolant",
  fuel: "fuel",
  data: "a computer",
  ventilation: "air",
};
const LINES: Record<ControlChannel, string> = {
  power: "power line",
  coolant: "coolant pipe",
  fuel: "fuel pipe",
  data: "data line",
  ventilation: "air duct",
};
const carries = (line: ControlLine, channel: ControlChannel) =>
  line.channel === channel ||
  (line.channel === "fluid" && (channel === "coolant" || channel === "fuel"));

type Known = ControlPart & { def: ShipComponentDefinition };
/** A part that gives something to the others on its line. */
function gives({ def, on, destroyed, running, energyJ }: Known, c: string) {
  if (!on || destroyed) return false;
  switch (c) {
    case "power":
      return (
        (def.power.generationKw > 0 && running !== false) ||
        (def.power.storageKwh > 0 && (energyJ ?? 1) > 0)
      );
    case "coolant":
      return /^(radiator|heat-sink|coolant-pump)$/.test(kind(def.id));
    case "fuel":
      return kind(def.id) === "fuel-tank";
    default:
      return def.ports.some((p) => p.channel === c && p.direction === "out");
  }
}
const takes = (port: ShipComponentPort, c: ControlChannel) =>
  port.channel === c && port.direction === "in";

export function readControl(
  catalogRevision: string,
  given: readonly ControlPart[],
  lines: readonly ControlLine[],
  /** Every line there is was given: a machine without one gets nothing. */
  complete = false,
): ControlReading[] {
  const defs = new Map(
    shipComponentCatalogFor(catalogRevision).components.map((d) => [d.id, d]),
  );
  const parts = new Map<string, Known>();
  for (const part of given) {
    const def = defs.get(part.component);
    if (def) parts.set(part.id, { ...part, def });
  }
  // Lines by their ends, so that a large station is walked once a channel.
  const ends = new Map<ControlChannel, Map<string, ControlLine[]>>();
  for (const c of CONTROL_CHANNELS) {
    const at = new Map<string, ControlLine[]>();
    for (const line of lines)
      if (carries(line, c))
        for (const end of [line.from, line.to])
          at.set(end, [...(at.get(end) ?? []), line]);
    ends.set(c, at);
  }
  const reached = (
    c: ControlChannel,
    from: (part: Known) => boolean,
    cutToo: boolean,
  ) => {
    const at = ends.get(c)!,
      seen = new Set([...parts.values()].filter(from).map((p) => p.id)),
      queue = [...seen];
    for (let id = queue.pop(); id !== undefined; id = queue.pop())
      for (const line of at.get(id) ?? []) {
        if (line.cut && !cutToo) continue;
        const next = line.from === id ? line.to : line.from;
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    return seen;
  };
  /** Who reaches a working source on whole lines, a channel at a time. */
  const fed = new Map(
    CONTROL_CHANNELS.map((c) => [c, reached(c, (p) => gives(p, c), false)]),
  );
  /** A ship's pipe carries coolant or fuel: what stands on it says which. */
  const meant = new Map(
    (["coolant", "fuel"] as const).map((c) => [
      c as ControlChannel,
      reached(
        c,
        (p) => gives({ ...p, on: true, destroyed: false, running: true }, c),
        true,
      ),
    ]),
  );

  return [...parts.values()].map((part): ControlReading => {
    const { id, def, on, destroyed, supply, running, energyJ } = part,
      { power, heat } = def,
      generates = power.generationKw > 0,
      stores = power.storageKwh > 0,
      switchable = componentSwitchable(def),
      charge = stores
        ? Math.max(0, Math.min(1, (energyJ ?? 0) / (power.storageKwh * 3.6e6)))
        : undefined;
    const missing: string[] = [];
    if (destroyed) missing.push("It is destroyed. Repair or replace it");
    else if (!on) missing.push("It is switched off");
    else {
      if (part.openBreaker)
        missing.push(`The breaker of ${part.openBreaker} is open`);
      const short = supply !== undefined && supply < 0.995 && !generates;
      for (const c of CONTROL_CHANNELS) {
        if (!def.ports.some((port) => takes(port, c))) continue;
        const own = (ends.get(c)!.get(id) ?? []).filter(
          (l) => l.channel !== "fluid" || meant.get(c)?.has(id),
        );
        if (!own.length) {
          // Where nobody laid any, common lines serve everything.
          if (complete && ends.get(c)!.size)
            missing.push(`No ${LINES[c]} reaches it`);
          continue;
        }
        const cut = own.filter((l) => l.cut).length;
        if (own.length === cut) missing.push(`Its ${LINES[c]} is cut`);
        else if (!fed.get(c)!.has(id) && (c !== "power" || !part.openBreaker))
          missing.push(
            `No ${NEEDS[c].replace(/^a /, "")} arrives on its ${LINES[c]}`,
          );
      }
      if (!missing.length && short)
        missing.push(
          supply > 0
            ? "There is too little power for everything. Switch something off, or start another reactor"
            : "There is no power for it. Start a reactor, or dock at a station",
        );
      if (!missing.length && generates && running === false)
        missing.push(
          def.ports.some((p) => takes(p, "fuel"))
            ? "It waits for fuel, or for power to start it. Without power, start it by hand: go to it and hold the key shown there"
            : "It gives nothing now",
        );
    }
    const state = destroyed
      ? "Destroyed"
      : !on
        ? "Switched off"
        : generates
          ? running === false
            ? "Stands still"
            : "Runs"
          : stores
            ? `${Math.round(charge! * 100)}% charged` +
              (part.rateW && Math.abs(part.rateW) >= 500
                ? part.rateW > 0
                  ? ", charging"
                  : ", giving power"
                : "")
            : !switchable
              ? "In place"
              : supply === undefined
                ? "On"
                : supply >= 0.995
                  ? "Runs"
                  : supply > 0
                    ? `Gets ${Math.round(supply * 100)}% of its power`
                    : "No power";
    const performance = part.performance ?? 1;
    const tone: ControlTone = destroyed
      ? "danger"
      : !on
        ? "off"
        : missing.length
          ? supply === 0 || (generates && running === false)
            ? "danger"
            : "warning"
          : performance < 0.7
            ? "warning"
            : "good";
    const figures: ControlReading["figures"] = [];
    const add = (label: string, value: string) =>
      figures.push({ label, value });
    if (generates)
      add("Gives up to", kilowatts(power.generationKw * performance));
    if (stores) {
      add("Holds", `${round(power.storageKwh)} kWh`);
      add("Gives up to", kilowatts(power.maxDischargeKw));
    }
    if (power.activeKw > 0 && !generates)
      add("Needs at work", kilowatts(power.activeKw));
    if (power.idleKw > 0 && power.idleKw !== power.activeKw)
      add("Needs at rest", kilowatts(power.idleKw));
    if (heat.rejectionKw > 0)
      add("Takes away heat", kilowatts(heat.rejectionKw));
    else if (heat.activeKw > 0) add("Makes heat", kilowatts(heat.activeKw));
    if (performance < 0.995)
      add("Condition", `${Math.round(performance * 100)}%`);
    add("Size", def.sizeClass);
    return {
      id,
      name: part.name,
      group: groupOf(def),
      tone,
      state,
      missing,
      figures,
      charge,
      channels: CONTROL_CHANNELS.filter((c) =>
        def.ports.some((p) => p.channel === c),
      ),
      switchable,
    };
  });
}

const WORST: Record<ControlTone, number> = {
  danger: 0,
  warning: 1,
  off: 2,
  good: 3,
};
/** Trouble first, then by group and name. */
export const inTrouble = (r: ControlReading) =>
  r.tone === "danger" || r.tone === "warning";
export function sortControl<T extends ControlReading>(rows: readonly T[]) {
  return [...rows].sort(
    (a, b) =>
      Number(inTrouble(b)) - Number(inTrouble(a)) ||
      (inTrouble(a) ? WORST[a.tone] - WORST[b.tone] : 0) ||
      CONTROL_GROUPS.indexOf(a.group) - CONTROL_GROUPS.indexOf(b.group) ||
      a.name.localeCompare(b.name, "en", { numeric: true }),
  );
}
