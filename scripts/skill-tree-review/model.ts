/** The rules of the game with one example character. Names, texts, costs and times are the real ones. */
import {
  ABILITIES,
  TALENTS,
  type TalentNode,
} from "../../packages/content/src/progression";
import { skillPart } from "../../packages/content/src/skill-parts";

export const BRANCHES = [
  "combat",
  "medicine",
  "exploration",
  "piloting",
  "gunnery",
  "engineering",
  "industry",
] as const;
export type Branch = (typeof BRANCHES)[number];
/** Close to the approved picture of the tree, strong enough for a dark window. */
export const COLOR: Record<Branch, string> = {
  combat: "#ff6258",
  medicine: "#43dd8b",
  exploration: "#b39bff",
  piloting: "#4fb0ff",
  gunnery: "#ff9b3f",
  engineering: "#f5d23c",
  industry: "#c2e04f",
};
export const byId = new Map(TALENTS.map((t) => [t.id, t] as const));
export const get = (id: string) => byId.get(id)!;
/** What a player sees as one skill: mastering is a part of it, not a skill of its own. */
export const NODES = TALENTS.filter((t) => !t.masters);
export const LINKS = NODES.filter((t) => t.joins);
export const kind = (t: TalentNode) =>
  t.joins ? "link" : t.final ? "final" : t.needs.length ? "path" : "start";
export const start = (b: Branch) =>
  NODES.find((t) => t.branch === b && kind(t) === "start")!;
export const paths = (b: Branch) =>
  NODES.filter((t) => t.branch === b && kind(t) === "path");
export const finalOf = (path: TalentNode) =>
  NODES.find((t) => t.final && t.needs[0] === path.id + "+")!;
export const other = (final: TalentNode) =>
  NODES.find((t) => t.final && t.branch === final.branch && t !== final)!;

export interface Person {
  readonly level: number;
  readonly into: number;
  readonly step: number;
  readonly points: number;
  readonly own: ReadonlySet<string>;
  readonly foot: readonly (string | undefined)[];
  readonly helm: readonly (string | undefined)[];
}
const person = (
  level: number,
  into: number,
  own: string[],
  foot: string[] = [],
  helm: string[] = [],
): Person => ({
  ...{ level, into, step: 300 + 80 * level, own: new Set(own) },
  points: level - own.reduce((n, id) => n + get(id).cost, 0),
  foot: [0, 1, 2].map((i) => foot[i]),
  helm: [0, 1, 2].map((i) => helm[i]),
});
export const VETERAN = person(
  22,
  1240,
  [
    ...["brace", "cover-me", "cover-me+"],
    ...["patch-up", "throw-medkit", "throw-medkit+", "triage-field"],
    ...["deep-breath", "throw-line", "shared-air"],
    ...["light-touch"],
  ],
  ["throw-medkit", "triage-field", "brace"],
);
export const NEW = person(3, 180, []);

export const pointsIn = (p: Person, b: Branch) =>
  [...p.own].reduce((n, id) => {
    const t = get(id);
    return n + (t.branch === b && !t.joins ? t.cost : 0);
  }, 0);
export type State = "mastered" | "learned" | "ready" | "locked" | "excluded";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const points = (n: number) => plural(n, "point");
export interface Need {
  readonly text: string;
  readonly met: boolean;
}
export function needs(p: Person, t: TalentNode): Need[] {
  const list: Need[] = [];
  if (t.joins)
    for (const b of t.joins as readonly Branch[]) {
      const have = pointsIn(p, b);
      list.push({
        text: `2 points in ${b.toUpperCase()} (you have ${have})`,
        met: have >= 2,
      });
    }
  for (const id of t.needs) {
    const need = get(id);
    list.push({
      text: need.masters
        ? `${get(need.masters).name.toUpperCase()} mastered`
        : `${need.name.toUpperCase()} learned`,
      met: p.own.has(id),
    });
  }
  return list;
}
export function stateOf(p: Person, t: TalentNode): State {
  if (p.own.has(t.id + "+")) return "mastered";
  if (p.own.has(t.id)) return "learned";
  if (t.final && p.own.has(other(t).id)) return "excluded";
  return needs(p, t).every((n) => n.met) && p.points >= t.cost
    ? "ready"
    : "locked";
}
export const canMaster = (p: Person, t: TalentNode) =>
  stateOf(p, t) === "learned" &&
  byId.has(t.id + "+") &&
  p.points >= get(t.id + "+").cost;

const time = (ms: number) =>
  ms % 60_000 === 0
    ? plural(ms / 60_000, "minute")
    : ms > 60_000
      ? `${Math.floor(ms / 60_000)} min ${(ms % 60_000) / 1000} s`
      : plural(ms / 1000, "second");
export function ability(t: TalentNode) {
  const a = ABILITIES.find((x) => x.id === t.id || x.id === t.id + "+");
  return a && { ...a, lasts: time(a.lastsMs), wait: time(a.waitMs) };
}
export const part = (t: TalentNode) => (t.uses ? skillPart(t.uses) : undefined);
