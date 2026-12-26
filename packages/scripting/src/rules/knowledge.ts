/**
 * What a character can learn (#1783): topics with facts, the lead that enough of them add up to, and
 * what tells them. Like quests and talks this is data that only the server reads. A client gets a text
 * when its character has read or heard it, and never how much there is to find.
 */
import { RuleCheck, isRow, type KnowsId, type RuleIssue } from "./validate";

export const TOPIC_KINDS = [
  "place",
  "ship",
  "person",
  "group",
  "goods",
  "danger",
] as const;
export type TopicKind = (typeof TOPIC_KINDS)[number];
/** From worst to best: heard somewhere, from somebody who should know, official or seen. */
export const SURENESS = ["rumour", "likely", "certain"] as const;
export type Sureness = (typeof SURENESS)[number];

/** Something that the server runs. While it is not there, nobody hears of it. */
export interface WorldThing {
  readonly is: "pirate-base";
  readonly id: string;
}
export interface TopicFact {
  /** One or two sentences. It is kept as it was learned. */
  readonly text: string;
  readonly sure: Sureness;
  /** True at one moment only: after some hours it is marked so. */
  readonly changes?: true;
}
export interface TopicLead {
  /** What to do about it. */
  readonly text: string;
  /** So many facts of the topic open it. */
  readonly needs: number;
  /** Metres. The first when it opens, the next with one fact more, and so on. */
  readonly radiiM: readonly number[];
  /** Whoever comes this near has found it. */
  readonly foundM: number;
}
export interface Topic {
  readonly name: string;
  readonly kind: TopicKind;
  readonly off?: boolean;
  readonly about?: WorldThing;
  readonly facts: Readonly<Record<string, TopicFact>>;
  readonly lead?: TopicLead;
}

/** `<topic>.<fact>` */
export type FactRef = `${string}.${string}`;
export function readFactRef(ref: string) {
  const at = ref.indexOf(".");
  return { topicId: ref.slice(0, at), factId: ref.slice(at + 1) };
}

/** A page of something that can be read. The first one whose topic is true now is shown. */
export interface ReadingPage<Briefing = object> {
  /** Without it the page is always true. */
  readonly topic?: string;
  /** For a wall screen: what it draws. `{ships}` and the like are figures of the moment. */
  readonly briefing?: Briefing;
  /** For paper, pads and terminals. */
  readonly text?: string;
  readonly tells?: readonly FactRef[];
}
/** Two people who talk where others can hear it. Whoever stands near until the last line knows it. */
export interface HeardTalk {
  readonly station: string;
  /** The first says the first line, the other the second, and so on. */
  readonly people: readonly [string, string];
  readonly topic?: string;
  readonly lines: readonly string[];
  readonly tells: readonly FactRef[];
}

export const KNOWLEDGE_LIMITS = {
  ...{ facts: 12, factLength: 160, radii: 4, tells: 4 },
  ...{ pages: 4, pageLength: 480, lines: 6, lineLength: 90 },
} as const;

const L = KNOWLEDGE_LIMITS;
export function topicIssues(v: unknown): RuleIssue[] {
  const check = new RuleCheck(() => true);
  if (!isRow(v)) return [{ path: "", message: "Not a topic" }];
  check.only(v, ["name", "kind", "off", "about", "facts", "lead"], "");
  check.text(v.name, "name", 40);
  check.oneOf(v.kind, TOPIC_KINDS, "kind");
  const facts = isRow(v.facts) ? v.facts : {},
    names = Object.keys(facts);
  if (!names.length || names.length > L.facts)
    check.add("facts", `1 to ${L.facts} facts`);
  for (const name of names.slice(0, L.facts)) {
    const fact = facts[name],
      at = `facts.${name}`;
    check.name(name, at);
    if (!isRow(fact)) {
      check.add(at, "Not a fact");
      continue;
    }
    check.only(fact, ["text", "sure", "changes"], at);
    check.text(fact.text, `${at}.text`, L.factLength);
    check.oneOf(fact.sure, SURENESS, `${at}.sure`);
  }
  if (v.about !== undefined) {
    if (!isRow(v.about)) check.add("about", "Not a thing of the world");
    else {
      check.only(v.about, ["is", "id"], "about");
      check.oneOf(v.about.is, ["pirate-base"], "about.is");
      check.text(v.about.id, "about.id", 80);
    }
  }
  const { lead } = v;
  if (lead === undefined) return check.issues;
  if (!isRow(lead)) check.add("lead", "Not a lead");
  else {
    check.only(lead, ["text", "needs", "radiiM", "foundM"], "lead");
    check.text(lead.text, "lead.text", L.factLength);
    check.number(lead.needs, "lead.needs", 1, Math.max(1, names.length));
    check.number(lead.foundM, "lead.foundM", 100, 5_000);
    check.list(lead.radiiM, "lead.radiiM", 1, L.radii, (r, at, i, all) => {
      check.number(r, at, 300, 50_000);
      // A step that nobody sees is no news.
      if (i && !((r as number) <= (all[i - 1] as number) * 0.7))
        check.add(at, "At most seven tenths of the one before it");
    });
    // It would point at nothing.
    if (!v.about) check.add("about", "A lead needs something of the world");
  }
  return check.issues;
}

/** Does a fact exist? */
export type KnowsFact = (ref: string) => boolean;
const tells = (check: RuleCheck, v: unknown, at: string, facts: KnowsFact) =>
  check.list(v, at, 0, L.tells, (ref, one) => {
    if (typeof ref !== "string" || !facts(ref)) check.add(one, "Unknown fact");
  });
export function readingIssues(
  v: unknown,
  facts: KnowsFact,
  topics: (id: string) => boolean,
): RuleIssue[] {
  const check = new RuleCheck(() => true);
  check.list(v, "pages", 1, L.pages, (page, at, i, all) => {
    if (!isRow(page)) return check.add(at, "Not a page");
    check.only(page, ["topic", "briefing", "text", "tells"], at);
    if (page.topic !== undefined && !topics(String(page.topic)))
      check.add(`${at}.topic`, "Unknown topic");
    // Otherwise somebody reads nothing at all.
    if (i === all.length - 1 && page.topic !== undefined)
      check.add(`${at}.topic`, "The last page is always true");
    if (page.text !== undefined)
      check.text(page.text, `${at}.text`, L.pageLength);
    if (page.text === undefined && !isRow(page.briefing))
      check.add(at, "Needs a text or a briefing");
    if (page.tells !== undefined)
      tells(check, page.tells, `${at}.tells`, facts);
  });
  return check.issues;
}
export function heardTalkIssues(
  v: unknown,
  facts: KnowsFact,
  knows: KnowsId,
): RuleIssue[] {
  const check = new RuleCheck(knows);
  if (!isRow(v)) return [{ path: "", message: "Not a talk" }];
  check.only(v, ["station", "people", "topic", "lines", "tells"], "");
  check.list(v.people, "people", 2, 2, (id, at) => {
    if (typeof id !== "string" || !knows("person", id))
      check.add(at, "Unknown person");
  });
  check.list(v.lines, "lines", 2, L.lines, (line, at) =>
    check.text(line, at, L.lineLength),
  );
  tells(check, v.tells, "tells", facts);
  return check.issues;
}

// ---------------------------------------------------------------------- areas

export interface Area {
  readonly x: number;
  readonly y: number;
  readonly radiusM: number;
}
/** The thing is never nearer to the edge than this share. */
const INSIDE = 0.8;
const TENS = (v: number) => Math.round(v / 10) * 10 || 0;
/**
 * An area of this size round something, somewhere inside `last` if there is one. `random` gives numbers from 0
 * to 1. The middle is chosen by chance once and then kept, so nobody finds the place by looking twice.
 */
export function areaRound(
  thing: { x: number; y: number },
  radiusM: number,
  random: () => number,
  last?: Area,
): Area {
  const fits = (at: { x: number; y: number }) =>
    !last ||
    Math.hypot(at.x - last.x, at.y - last.y) <= last.radiusM - radiusM + 1e-6;
  for (let i = 0; i < 24; i++) {
    const far = Math.sqrt(random()) * INSIDE * radiusM - 10,
      a = random() * Math.PI * 2,
      at = {
        x: TENS(thing.x + Math.cos(a) * far),
        y: TENS(thing.y + Math.sin(a) * far),
      };
    if (fits(at)) return { ...at, radiusM };
  }
  // Hardly ever: the thing is near the edge of the last area, or has moved out of it.
  const away = last ? Math.hypot(thing.x - last.x, thing.y - last.y) : 0,
    back = last ? Math.max(0, away - (last.radiusM - radiusM)) : 0,
    share = back <= radiusM * INSIDE && away ? back / away : 0;
  return {
    x: TENS(thing.x + ((last?.x ?? thing.x) - thing.x) * share),
    y: TENS(thing.y + ((last?.y ?? thing.y) - thing.y) * share),
    radiusM,
  };
}
