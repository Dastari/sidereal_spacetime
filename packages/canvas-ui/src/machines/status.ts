/** Why a machine stopped, and what the player can do about it. */
import type { KitIcon } from "../kit/display/icon";
import type { KitTone } from "../kit/display/text";
import {
  linkFor,
  type MachineItem,
  type MachineService,
  type MachineState,
  type MachineStop,
  type MachineView,
} from "./view";

export const MACHINE_STATES: Readonly<
  Record<
    MachineState,
    { readonly label: string; readonly icon: KitIcon; readonly tone: KitTone }
  >
> = {
  off: { label: "Off", icon: "power", tone: "neutral" },
  idle: { label: "Idle", icon: "clock", tone: "neutral" },
  paused: { label: "Paused", icon: "pause", tone: "warning" },
  working: { label: "Working", icon: "play", tone: "success" },
  starved: { label: "Needs input", icon: "warning", tone: "warning" },
  full: { label: "Output full", icon: "crate", tone: "warning" },
  power: { label: "No power", icon: "bolt", tone: "danger" },
  cooling: { label: "Too hot", icon: "snowflake", tone: "danger" },
  fuel: { label: "No fuel", icon: "flame", tone: "danger" },
  damaged: { label: "Damaged", icon: "wrench", tone: "danger" },
  locked: { label: "No access", icon: "lock", tone: "neutral" },
};

/** A name inside a sentence: "Iron Ore" becomes "iron ore", "Battery bank LG"
 * keeps its size and a people's name keeps its capital. */
export const inSentence = (name: string) =>
  name
    .split(" ")
    .map((word) =>
      /^[A-Z][a-z]+$/.test(word) && word !== "Hamal"
        ? word.toLowerCase()
        : word,
    )
    .join(" ");
export const number = (n: number) => n.toLocaleString("en-AU");
/** Drydock jobs take hours, smelter batches seconds. */
export function lengthText(seconds: number) {
  const s = Math.ceil(seconds);
  if (s < 120) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const rest = Math.round((s % 3600) / 60);
  const h = Math.floor(s / 3600) + (rest === 60 ? 1 : 0);
  return rest % 60 ? `${h} h ${rest} min` : `${h} h`;
}
/** Units over time, in the shortest unit of time that makes at least one. */
export function rateText(units: number, seconds: number) {
  const perMinute = (units * 60) / seconds;
  const [n, unit] =
    perMinute >= 1
      ? [perMinute, "min"]
      : perMinute * 60 >= 1
        ? [perMinute * 60, "h"]
        : [perMinute * 1440, "day"];
  return `${Math.round(n * 10) / 10} / ${unit}`;
}
export const lineWord = (item: Pick<MachineItem, "via">) =>
  item.via === "liquid" || item.via === "gas"
    ? "pipe"
    : item.via === "gantry"
      ? "gantry"
      : "belt";

const missing = (v: MachineView) =>
  v.inputs.find((i) => i.count + i.staged < i.batch);

function starved(v: MachineView): MachineStop {
  const tone = "warning";
  if (v.deposit && v.deposit.remaining <= 0)
    return {
      tone,
      title: "The deposit is empty",
      advice: "Move the extractor to another deposit.",
    };
  const need = missing(v);
  if (!need)
    return { tone, title: "Waiting for input", advice: "Load the next batch." };
  const name = inSentence(need.item.name);
  const have = need.count + need.staged;
  const short = need.batch - have;
  if (v.size === "sm" && !linkFor(v, "in", need.item.id)) {
    // One slot: what is left in it can block the ingredient that is missing.
    if (v.loaded && v.loaded.item.id !== need.item.id)
      return {
        tone,
        title: `Needs ${name} next`,
        advice: `Take the ${inSentence(v.loaded.item.name)} out of the input slot, then put in ${number(short)} × ${name}.`,
        action: "unload",
      };
    return {
      tone,
      title: have ? `Not enough ${name}` : `Out of ${name}`,
      advice: have
        ? `One batch needs ${number(need.batch)} and has ${number(have)}. Put ${number(short)} more in the input slot.`
        : `One batch needs ${number(need.batch)}. Put ${name} in the input slot.`,
      action: "load",
    };
  }
  const line = lineWord(need.item);
  if (v.linked) {
    const link = linkFor(v, "in", need.item.id);
    if (!link)
      return {
        tone,
        title: `No ${line} brings ${name}`,
        advice: `Connect a ${line} with ${name} to a free input.`,
      };
    if (link.state === "broken")
      return {
        tone: "danger",
        title: `The ${name} ${line} is broken`,
        advice: `Repair the ${line} from ${link.other.name}.`,
      };
    if (link.state !== "moving")
      return {
        tone,
        title: `No ${name} is arriving`,
        advice: `${link.other.name} has none to send. Check why it stopped.`,
      };
    return {
      tone,
      title: `Waiting for ${name}`,
      advice: `${number(have)} of ${number(need.batch)} are here. The rest is coming from ${link.other.name}.`,
    };
  }
  return {
    tone,
    title: have ? `Not enough ${name}` : `Out of ${name}`,
    advice: `One batch needs ${number(need.batch)} and has ${number(have)}. Send ${number(short)} more by ${line}.`,
  };
}

function full(v: MachineView): MachineStop {
  const tone = "warning";
  const kept = v.leftover ?? v.output;
  const name = inSentence(kept.item.name);
  if (v.size === "sm" && !linkFor(v, "out", kept.item.id))
    return v.leftover
      ? {
          tone,
          title: `The output slot holds ${name}`,
          advice: `Collect it to start making ${inSentence(v.output.item.name)}.`,
          action: "collect",
        }
      : {
          tone,
          title: "The output slot is full",
          advice: `Collect the ${name} to make room for the next batch.`,
          action: "collect",
        };
  const line = lineWord(kept.item);
  if (v.linked) {
    const link = linkFor(v, "out", kept.item.id);
    if (!link)
      return {
        tone,
        title: `Nothing takes the ${name} away`,
        advice: `Connect a ${line} to an output.`,
      };
    if (link.state === "broken")
      return {
        tone: "danger",
        title: `The ${name} ${line} is broken`,
        advice: `Repair the ${line} to ${link.other.name}.`,
      };
    if (link.state === "held")
      return {
        tone,
        title: `${link.other.name} is full`,
        advice: `It takes no more ${name}. Use some there, or connect another machine.`,
      };
  }
  return {
    tone,
    title:
      v.buffer.output < v.buffer.capacity
        ? "No room for the next batch"
        : "The output is full",
    advice: `It holds ${number(kept.count)} × ${name}. Move some out by ${line}.`,
  };
}

const SHORTAGE = {
  power: {
    off: "Power is not connected",
    low: "Not enough power",
    noun: "power",
    connect: "Run a power cable to the tap under this machine.",
    fix: "Add a generator, or turn off another machine.",
  },
  cooling: {
    off: "Cooling is not connected",
    low: "Not enough cooling",
    noun: "cooling",
    connect: "Run coolant pipes to the taps under this machine.",
    fix: "Add a radiator, or turn off another hot machine.",
  },
  fuel: {
    off: "Fuel is not connected",
    low: "Not enough fuel",
    noun: "fuel heat",
    connect: "Run a fuel line to the tap under this machine.",
    fix: "Fill the fuel tank, or add another one.",
  },
} as const;
/** A ship keeps its battery for the crew: its machines wait for a reactor or a berth. */
export const SHIP_POWER_STOP: MachineStop = {
  tone: "warning",
  title: "Waiting for ship power",
  advice:
    "Machines do not run on the battery. They carry on by themselves when a reactor runs or the ship is docked.",
};
/** The lines lie in the floor: what stops is the pump or the radiator of the ship. */
const SHIP_COOLING_STOP: MachineStop = {
  tone: "danger",
  title: "The ship is not cooling its machines",
  advice: "Check that its coolant pump runs and its radiator is whole.",
};
function shortage(v: MachineView, kind: MachineService["kind"]): MachineStop {
  if (kind === "power" && v.aboard) return SHIP_POWER_STOP;
  const words = SHORTAGE[kind];
  const s = v.services.find((x) => x.kind === kind);
  if (kind === "cooling" && v.aboard && s?.connected === false)
    return SHIP_COOLING_STOP;
  if (s?.connected === false)
    return { tone: "danger", title: words.off, advice: words.connect };
  const gets =
    s?.gotKw === undefined ? "" : ` and gets ${Math.floor(s.gotKw)} kW`;
  return {
    tone: "danger",
    title: words.low,
    advice: `It needs ${s?.needKw ?? 0} kW of ${words.noun}${gets}. ${words.fix}`,
  };
}

export function describeStop(v: MachineView): MachineStop | undefined {
  switch (v.state) {
    case "locked":
      return {
        tone: "primary",
        title: "You cannot use this machine",
        advice: "Ask its owner to give you access.",
      };
    case "damaged":
      return {
        tone: "danger",
        title: "This machine is damaged",
        advice:
          "Repair it with a patch kit or a ship repair bay before it can run again.",
      };
    case "off":
      return {
        tone: "primary",
        title: "The machine is off",
        advice: "Turn it on to start production.",
      };
    case "paused":
      return {
        tone: "primary",
        title: "Production is paused",
        advice: v.remainingMs
          ? "The current batch keeps its place."
          : "Resume to start the next batch.",
      };
    case "starved":
      return starved(v);
    case "full":
      return full(v);
    case "power":
    case "cooling":
    case "fuel":
      return shortage(v, v.state);
  }
}
