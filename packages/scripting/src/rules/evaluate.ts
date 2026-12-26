/** Answers conditions, and says why (#879). Pure: the server hands in what is true. */
import type { QuestState } from "./quest";
import type { BerthState, Condition, HiddenPlace } from "./vocabulary";

/** What is known about one player at this moment. Each is asked only when a condition needs it. */
export interface Facts {
  weaponRaised(): boolean;
  room(): string | undefined;
  /** The plan of the station whose deck the player stands on. */
  station(): string | undefined;
  atHelm(): boolean;
  /** How far the ship of the player is with docking at a station. */
  berth(station: string): BerthState | undefined;
  wanted(): boolean;
  itemCount(definitionId: string): number;
  money(currency: string): number;
  level(): number;
  /** Chits earned from a faction in all. */
  earned(factionId: string): number;
  atWar(factionId: string): boolean;
  quest(id: string): QuestState;
  /** A note of the person this is about. */
  note(key: string): { value: number; ageMs: number } | undefined;
  /** Marked as a tester or holding developer rights. */
  tester?(): boolean;
  developer?(): boolean;
  /** The alarm of the station is on. */
  alarm?(): boolean;
  /** A hidden place that is in the world, and new to the player. */
  unknownPlace?(place: HiddenPlace): boolean;
  /** A fact that the player has learned. */
  knows?(fact: string): boolean;
  /** One that is true now, and new to the player. */
  canLearn?(fact: string): boolean;
}

export interface Answer {
  readonly ok: boolean;
  /** In plain words, with the value that was found. */
  readonly why: string;
  readonly parts?: readonly Answer[];
}

/** Does it hold? No text is made, so that the world step can ask often. */
export function holds(condition: Condition | undefined, facts: Facts): boolean {
  if (!condition) return true;
  if ("all" in condition) return condition.all.every((c) => holds(c, facts));
  if ("any" in condition) return condition.any.some((c) => holds(c, facts));
  if ("not" in condition) return !holds(condition.not, facts);
  switch (condition.is) {
    case "weapon-raised":
      return facts.weaponRaised();
    case "in-room":
      return condition.rooms.includes(facts.room() ?? "");
    case "on-station":
      return facts.station() === condition.station;
    case "at-helm":
      return facts.atHelm();
    case "berth": {
      const state = facts.berth(condition.station);
      return state === "held" || state === condition.state;
    }
    case "wanted":
      return facts.wanted();
    case "has-item":
      return facts.itemCount(condition.item) >= (condition.count ?? 1);
    case "has-money":
      return facts.money(condition.currency) >= condition.atLeast;
    case "level":
      return facts.level() >= condition.atLeast;
    case "standing":
      return facts.earned(condition.faction) >= condition.atLeast;
    case "at-war":
      return facts.atWar(condition.faction);
    case "quest":
      return facts.quest(condition.quest) === condition.state;
    case "remembers": {
      const note = facts.note(condition.key);
      return (
        !!note &&
        note.value >= (condition.atLeast ?? 1) &&
        note.ageMs <= (condition.withinMinutes ?? Infinity) * 60_000
      );
    }
    case "tester":
      return facts.tester?.() ?? false;
    case "developer":
      return facts.developer?.() ?? false;
    case "alarm":
      return facts.alarm?.() ?? false;
    case "unknown-place":
      return facts.unknownPlace?.(condition.place) ?? false;
    case "knows":
      return facts.knows?.(condition.fact) ?? false;
    case "can-learn":
      return facts.canLearn?.(condition.fact) ?? false;
  }
}

/** The same answer as `holds`, with the reason for every part. */
export function explain(
  condition: Condition | undefined,
  facts: Facts,
): Answer {
  if (!condition) return { ok: true, why: "No condition" };
  const ok = holds(condition, facts);
  if ("all" in condition || "any" in condition) {
    const all = "all" in condition,
      parts = (all ? condition.all : condition.any).map((c) =>
        explain(c, facts),
      ),
      met = parts.filter((p) => p.ok).length;
    return {
      ok,
      why: `${met} of ${parts.length} hold, needs ${all ? "all" : "one"}`,
      parts,
    };
  }
  if ("not" in condition)
    return { ok, why: "Must not hold", parts: [explain(condition.not, facts)] };
  return { ok, why: wordsFor(condition, facts) };
}
type Leaf = Extract<Condition, { is: string }>;
function wordsFor(c: Leaf, facts: Facts): string {
  switch (c.is) {
    case "weapon-raised":
      return facts.weaponRaised()
        ? "A weapon is raised"
        : "No weapon is raised";
    case "in-room":
      return `Room is ${facts.room() ?? "none"}, needs ${c.rooms.join(" or ")}`;
    case "on-station":
      return `Station is ${facts.station() ?? "none"}, needs ${c.station}`;
    case "at-helm":
      return facts.atHelm() ? "Sits at the helm" : "Is not at the helm";
    case "berth":
      return `Berth at ${c.station} is ${facts.berth(c.station) ?? "none"}, needs ${c.state}`;
    case "wanted":
      return facts.wanted() ? "Is wanted here" : "Is not wanted here";
    case "has-item":
      return `Carries ${facts.itemCount(c.item)} of ${c.item}, needs ${c.count ?? 1}`;
    case "has-money":
      return `Has ${facts.money(c.currency)} ${c.currency}, needs ${c.atLeast}`;
    case "level":
      return `Level is ${facts.level()}, needs ${c.atLeast}`;
    case "standing":
      return `Earned ${facts.earned(c.faction)} with ${c.faction}, needs ${c.atLeast}`;
    case "at-war":
      return `${facts.atWar(c.faction) ? "At war" : "At peace"} with ${c.faction}`;
    case "quest":
      return `Quest ${c.quest} is ${facts.quest(c.quest)}, needs ${c.state}`;
    case "remembers": {
      const note = facts.note(c.key),
        needs = `needs ${c.atLeast ?? 1}${c.withinMinutes ? ` within ${c.withinMinutes} min` : ""}`;
      return note
        ? `Note ${c.key} is ${note.value}, ${Math.round(note.ageMs / 60_000)} min old, ${needs}`
        : `No note ${c.key}, ${needs}`;
    }
    case "tester":
      return facts.tester?.() ? "Is a tester" : "Is not a tester";
    case "developer":
      return facts.developer?.() ? "Is a developer" : "Is not a developer";
    case "alarm":
      return facts.alarm?.() ? "The alarm is on" : "No alarm";
    case "unknown-place":
      return facts.unknownPlace?.(c.place)
        ? `Does not know ${c.place}`
        : `Knows ${c.place}, or it is not in the world`;
    case "knows":
      return `${facts.knows?.(c.fact) ? "Knows" : "Does not know"} ${c.fact}`;
    case "can-learn":
      return facts.canLearn?.(c.fact)
        ? `Does not know ${c.fact}`
        : `Knows ${c.fact}, or it is not true now`;
  }
}
/** An explanation as indented lines, for a log or an editor. */
export const explanationLines = (a: Answer, depth = 0): string[] => [
  `${"  ".repeat(depth)}${a.ok ? "yes" : "no"}: ${a.why}`,
  ...(a.parts ?? []).flatMap((p) => explanationLines(p, depth + 1)),
];
