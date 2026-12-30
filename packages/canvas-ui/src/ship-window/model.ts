/** What the ship window knows of the own ship. The game fills it; nothing here is a rule. */
import { PART_GROUPS, type PartGroupId } from "@sidereal/content/part-purposes";
import type { Rect } from "../layout";

export { PART_GROUPS };
/** `off`: switched off, or asleep on a ship without power. That is no trouble of its own. `unknown`:
 * this player is not told. */
export type PartTone = "good" | "warning" | "danger" | "off" | "unknown";
export interface PartRepair {
  readonly targetId: string;
  /** Metres to it, and how far a hand reaches. */
  readonly distanceM: number;
  readonly reachM: number;
  readonly kitsNeeded: number;
  readonly kitsHave: number;
  readonly repairS: number;
  readonly patchS: number;
  readonly broken: boolean;
  /** Left out: this player has no say over the drones. */
  readonly dronesFirst?: boolean;
}
export interface ShipWindowPart {
  /** `mount:…`, as in the rest of the game. */
  readonly id: string;
  /** Catalogue id. Parts of one kind share a card. */
  readonly kind: string;
  readonly name: string;
  readonly size: string;
  readonly group: PartGroupId;
  readonly does: string;
  /** What else a player may search for. */
  readonly words: string;
  /** "On the roof, port side, above the cargo hold" */
  readonly place: string;
  readonly inside: boolean;
  /** Metres from the middle of the ship: x to starboard, y to the bow. */
  readonly box: Rect;
  readonly tone: PartTone;
  readonly state: string;
  /** What is wrong with it, or what that means. */
  readonly why?: string;
  readonly facts: readonly (readonly [label: string, value: string])[];
  readonly picture?: string;
  /** Kilowatts at full work, as damaged as it is. All of them 0 while it is broken or switched off. */
  readonly needsKw: number;
  /** A generator, also one that stands still. */
  readonly makes?: boolean;
  readonly heatKw: number;
  /** Heat it gives away. */
  readonly coolsKw: number;
  /** How much others notice of it now. */
  readonly loud: number;
  readonly drive?: "main" | "side";
  readonly switch?: { readonly on: boolean; readonly refusal?: string };
  readonly repair?: PartRepair;
}
export interface ShipStore {
  readonly share: number;
  /** Kilojoules. */
  readonly holds: number;
  readonly full: number;
  /** Kilowatts into it, or out of it when negative. */
  readonly flowKw: number;
  readonly givesKw: number;
  /** "5 min" until it is full or empty, when it is on its way there. */
  readonly time?: string;
}
export interface ShipCapacitor extends ShipStore {
  /** With an empty capacitor guns and shields fill more slowly from the generators. */
  readonly slow?: boolean;
  /** The heaviest gun that takes a pulse from it. */
  readonly shot?: { readonly name: string; readonly kj: number };
  readonly draws: readonly {
    readonly kind: string;
    readonly name: string;
    readonly words: string;
    readonly now?: string;
  }[];
}
export interface ShipWindowReading {
  /** The owner reads all of it. The crew does not read how the ship flies, and a pilot reads its power
   * and which parts they see. */
  readonly access: "owner" | "crew" | "pilot";
  /** Generators that run, and what they can give together where this player may know it. */
  readonly makers: { readonly count: number; readonly kw?: number };
  /** Heat that the ship gives away, and what is left of that after the loss of one radiator, two… */
  readonly cooling?: {
    readonly kw: number;
    readonly without: readonly number[];
  };
  readonly parts: readonly ShipWindowPart[];
  readonly capacitor?: ShipCapacitor;
  readonly battery?: ShipStore & { readonly lasts?: string };
  readonly shield?: {
    readonly hp: number;
    readonly full: number;
    readonly on: boolean;
    readonly delayS: number;
  };
  readonly sizeClass?: string;
  readonly beds: number;
  readonly pending?: string;
  readonly error?: string;
}
/** The ship from above, made by the renderer. The bow is at the right, port at the top. */
export interface ShipPicture {
  /** Metres from the middle of the ship to the left and to the upper edge. */
  readonly aft: number;
  readonly port: number;
  readonly k: number;
  readonly width: number;
  readonly height: number;
  readonly roof?: CanvasImageSource;
  readonly inside?: CanvasImageSource;
  readonly parts: ReadonlyMap<string, ShipPicturePart>;
}
export interface ShipPicturePart extends Rect {
  readonly side: "roof" | "inside";
  /** The point on it that is farthest from its edge. */
  readonly at: readonly [number, number];
  readonly cut: CanvasImageSource;
  readonly rim: CanvasImageSource;
  readonly pad: number;
}
/** Everything that the window asks the game for while it is open. */
export interface ShipWindowSource {
  /** Undefined: not a ship whose machines this player may read. */
  read(): ShipWindowReading | undefined;
  /** `long`: points along the longer side. */
  picture(long: number): ShipPicture | undefined;
  flip(id: string, on: boolean): void;
  repair(targetId: string, withKits: boolean): void;
  aimDrones(targetId: string, first: boolean): void;
  dispose(): void;
}
export type OpenShipWindow = (
  refresh: () => void,
  close: () => void,
) => ShipWindowSource;

export type Choice = PartGroupId | "all" | "trouble";
export const inTrouble = ({ tone }: Pick<ShipWindowPart, "tone">) =>
  tone === "warning" || tone === "danger";
export const ofKind = (parts: readonly ShipWindowPart[], kind: string) =>
  parts.filter((p) => p.kind === kind);

/** What this player may read. A pilot is told of the power, and of the parts in sight. */
export const mayRead = ({ access }: ShipWindowReading, page: string) =>
  access !== "pilot" || ["Overview", "Systems", "Power"].includes(page);

/** The parts that a group or a search means. */
export function partsShown(
  parts: readonly ShipWindowPart[],
  choice: Choice,
  search = "",
) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    // What is called so comes first, then what does it: the tractor beam before the cargo door.
    const found = parts.flatMap((part) => {
      const said = `${part.name} ${part.does}`.toLowerCase(),
        text = `${said} ${part.words} ${part.place}`.toLowerCase(),
        at = said.indexOf(words[0]!) - part.name.length;
      return words.every((word) => text.includes(word))
        ? [{ part, at: said.includes(words[0]!) ? at : Infinity }]
        : [];
    });
    return found.sort((a, b) => a.at - b.at || 0).map(({ part }) => part);
  }
  if (choice === "all") return parts;
  if (choice === "trouble") return parts.filter(inTrouble);
  return parts.filter((p) => p.group === choice);
}
/** Kinds in the order of their parts, the hurt ones first. */
export const kindsOf = (parts: readonly ShipWindowPart[]) => [
  ...new Set(
    [...parts.filter(inTrouble), ...parts.filter((p) => !inTrouble(p))].map(
      (p) => p.kind,
    ),
  ),
];
/** One state for all parts of a kind, in words: colour alone says nothing. */
export function kindState(all: readonly ShipWindowPart[]): {
  tone: PartTone;
  words: string;
} {
  const [first] = all;
  if (!first) return { tone: "off", words: "" };
  if (all.length === 1) return { tone: first.tone, words: first.state };
  const bad = all.filter(inTrouble),
    off = all.filter((p) => p.tone === "off"),
    of = (n: number, words: string) => `${n} of ${all.length} ${words}`;
  if (bad.length) {
    const same = bad.every((p) => p.state === bad[0]!.state);
    return {
      tone: bad.some((p) => p.tone === "danger") ? "danger" : "warning",
      words: same
        ? of(bad.length, lowered(bad[0]!.state))
        : of(bad.length, bad.length === 1 ? "needs help" : "need help"),
    };
  }
  if (off.length) {
    const same = off.every((p) => p.state === off[0]!.state);
    return {
      tone: "off",
      words: of(off.length, same ? lowered(off[0]!.state) : "do not run"),
    };
  }
  const same = all.every((p) => p.state === first.state),
    dark = all.filter((p) => p.tone === "unknown").length;
  if (dark && !same)
    return { tone: "unknown", words: of(dark, "without a reading") };
  return {
    tone: same ? first.tone : "good",
    words:
      same && first.state !== "Works" ? first.state : of(all.length, "work"),
  };
}
const lowered = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** All parts in one sentence. */
export function healthWords(parts: readonly ShipWindowPart[]) {
  if (parts.some((p) => p.tone === "unknown"))
    return {
      bad: 0,
      off: 0,
      wait: 0,
      known: false,
      words: `You see ${parts.length} of its parts. How they do is for the owner to read, and for crew who may work on the machines.`,
    };
  const bad = parts.filter(inTrouble).length,
    off = parts.filter((p) => p.state === "Switched off").length,
    wait = parts.filter((p) => p.tone === "off").length - off,
    are = (n: number, words: string) =>
      `${n} of ${parts.length} parts ${n === 1 ? words.replace(/^are/, "is").replace(/^need/, "needs") : words}`;
  return {
    bad,
    off,
    wait,
    known: true,
    words:
      [
        bad && are(bad, "need help"),
        off === 1
          ? `${parts.find((p) => p.state === "Switched off")!.name.toUpperCase()} is switched off`
          : off && are(off, "are switched off"),
        wait && are(wait, "are without power"),
      ]
        .filter(Boolean)
        .join(". ") +
      (bad || off || wait ? "." : `All ${parts.length} parts work.`),
  };
}

/** Which picture shows most of these. */
export const sideFor = (parts: readonly ShipWindowPart[]): "roof" | "inside" =>
  parts.filter((p) => p.inside).length > parts.length / 2 ? "inside" : "roof";

/** "1,195" */
export const figure = (value: number, digits = 0) =>
  value.toLocaleString("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
export const kilometres = (m: number) =>
  m >= 1000 ? `${figure(m / 1000, 1)} km` : `${figure(m)} m`;
