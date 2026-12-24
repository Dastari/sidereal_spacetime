/** Checks definitions when they are saved and published (#879), with messages for the author. */
import type { Behaviour, BehaviourRule } from "./behaviour";
import {
  CHOICE_KINDS,
  HINTS,
  MOODS,
  TALK_END,
  type Dialogue,
} from "./dialogue";
import { QUEST_STEPS, type Quest } from "./quest";
import { parseText, type LinkKind } from "./text";
import {
  ACTIONS,
  CONDITIONS,
  RULE_LIMITS,
  SIGNALS,
  type ActionUse,
  type TermSpec,
  type ValueSpec,
} from "./vocabulary";

export interface RuleIssue {
  readonly path: string;
  readonly message: string;
}
/** Does an id exist? The caller knows the catalogues; this package knows only the words. */
export type KnowsId = (
  kind: LinkKind | "currency" | "room" | "job",
  id: string,
) => boolean;

const NAME = /^[a-z][a-z0-9-]{0,39}$/;
const TRACK = /^[a-z0-9][a-z0-9-]{0,63}$/;
type Row = Record<string, unknown>;
export const isRow = (v: unknown): v is Row =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** Collects what is wrong, each with the place in the definition. */
export class RuleCheck {
  readonly issues: RuleIssue[] = [];
  constructor(readonly knows: KnowsId) {}
  add(path: string, message: string) {
    // A broken paste must not make a list without an end.
    if (this.issues.length < 50) this.issues.push({ path, message });
  }
  only(row: Row, keys: readonly string[], path: string) {
    for (const key of Object.keys(row))
      if (!keys.includes(key))
        this.add(path ? `${path}.${key}` : key, "Unknown field");
  }
  name(v: unknown, path: string): v is string {
    if (typeof v === "string" && NAME.test(v)) return true;
    this.add(path, "Use small letters, digits and -, starting with a letter");
    return false;
  }
  music(v: unknown, path: string) {
    if (v === undefined) return;
    if (typeof v !== "string" || !TRACK.test(v))
      this.add(path, "Use small letters, digits and -, up to 64 characters");
  }
  text(v: unknown, path: string, max: number = RULE_LIMITS.textLength) {
    if (typeof v !== "string" || !v.trim()) this.add(path, "Write a text");
    else if (v.length > max) this.add(path, `At most ${max} characters`);
    else return true;
    return false;
  }
  /** Text with links: every link must lead somewhere. */
  line(v: unknown, path: string) {
    if (!this.text(v, path)) return;
    try {
      for (const part of parseText(v as string))
        if (part.type === "link") {
          const kind = part.kind === "money" ? "currency" : part.kind;
          if (!this.knows(kind, part.id))
            this.add(path, `Unknown ${kind} ${part.id}`);
          else if (kind === "quest" && !part.label)
            this.add(path, `Give the link to quest ${part.id} a name`);
        }
    } catch (e) {
      this.add(path, (e as Error).message);
    }
  }
  number(v: unknown, path: string, min: number, max: number) {
    if (!Number.isInteger(v) || (v as number) < min || (v as number) > max)
      this.add(path, `A whole number from ${min} to ${max}`);
  }
  editor(v: unknown, path: string) {
    if (v === undefined) return;
    if (!isRow(v)) return this.add(path, "A place with x and y");
    this.only(v, ["x", "y", "note"], path);
    for (const key of ["x", "y"])
      if (!Number.isFinite(v[key]) || Math.abs(v[key] as number) > 1e5)
        this.add(`${path}.${key}`, "A number up to 100000");
    if (v.note !== undefined) this.text(v.note, `${path}.note`, 400);
  }
  oneOf(v: unknown, of: readonly string[], path: string, optional = false) {
    if (!(optional && v === undefined) && !of.includes(v as string))
      this.add(path, `One of: ${of.join(", ")}`);
  }
  list(
    v: unknown,
    path: string,
    min: number,
    max: number,
    each: (one: unknown, at: string, i: number, all: unknown[]) => void,
  ) {
    if (!Array.isArray(v) || v.length < min || v.length > max)
      this.add(path, `A list of ${min} to ${max}`);
    if (Array.isArray(v))
      v.slice(0, max).forEach((one, i, all) =>
        each(one, `${path}.${i}`, i, all),
      );
  }
  noShop(v: unknown, path: string) {
    if (Array.isArray(v))
      v.forEach((a, i) => {
        if (isRow(a) && a.do === "open-shop")
          this.add(`${path}.${i}.do`, "Only in an answer that ends the talk");
      });
  }
  private value(spec: ValueSpec, v: unknown, path: string) {
    if (v === undefined) {
      if (spec.required) this.add(path, `${spec.label} is missing`);
      return;
    }
    switch (spec.type) {
      case "line":
        return this.line(v, path);
      case "key":
        return void this.name(v, path);
      case "number":
        return this.number(v, path, spec.min ?? 0, spec.max ?? 1e9);
      case "choice":
        if (!spec.options!.includes(v as string))
          this.add(path, `One of: ${spec.options!.join(", ")}`);
        return;
      case "rooms":
        if (
          !Array.isArray(v) ||
          !v.length ||
          v.length > RULE_LIMITS.rooms ||
          v.some((id) => typeof id !== "string" || !this.knows("room", id))
        )
          this.add(path, `1 to ${RULE_LIMITS.rooms} rooms of a station`);
        return;
      default:
        if (typeof v !== "string" || !this.knows(spec.type, v))
          this.add(path, `Unknown ${spec.type}`);
    }
  }
  private term(spec: TermSpec, row: Row, tag: string, path: string) {
    this.only(row, [tag, ...spec.values.map(({ key }) => key)], path);
    for (const v of spec.values) this.value(v, row[v.key], `${path}.${v.key}`);
  }
  condition(v: unknown, path: string) {
    let count = 0;
    const visit = (c: unknown, at: string, depth: number) => {
      // Say it once, not for every condition past the limit.
      if (++count > RULE_LIMITS.conditions) {
        if (count === RULE_LIMITS.conditions + 1)
          this.add(path, `At most ${RULE_LIMITS.conditions} conditions`);
        return;
      }
      if (depth > RULE_LIMITS.conditionDepth)
        return this.add(at, `At most ${RULE_LIMITS.conditionDepth} levels`);
      if (!isRow(c)) return this.add(at, "Choose a condition");
      for (const group of ["all", "any"] as const)
        if (group in c) {
          this.only(c, [group], at);
          const list = c[group];
          if (!Array.isArray(list) || !list.length)
            return this.add(`${at}.${group}`, "At least one condition");
          list.forEach((one, i) =>
            visit(one, `${at}.${group}.${i}`, depth + 1),
          );
          return;
        }
      if ("not" in c) {
        this.only(c, ["not"], at);
        return visit(c.not, `${at}.not`, depth + 1);
      }
      const spec = CONDITIONS.find(({ id }) => id === c.is);
      if (!spec) return this.add(`${at}.is`, "Unknown condition");
      this.term(spec, c, "is", at);
    };
    if (v !== undefined) visit(v, path, 1);
  }
  actions(v: unknown, path: string, use: ActionUse) {
    if (v === undefined) return;
    if (!Array.isArray(v) || v.length > RULE_LIMITS.actions)
      return this.add(path, `A list of up to ${RULE_LIMITS.actions} actions`);
    v.forEach((a, i) => {
      const at = `${path}.${i}`;
      if (!isRow(a)) return this.add(at, "Choose an action");
      const spec = ACTIONS.find(({ id }) => id === a.do);
      if (!spec) return this.add(`${at}.do`, "Unknown action");
      if (!(spec.uses as readonly ActionUse[]).includes(use))
        return this.add(
          `${at}.do`,
          use === "reaction"
            ? "Not possible in a reaction"
            : "Only possible in a reaction",
        );
      this.term(spec, a, "do", at);
    });
  }
}

export function behaviourIssues(v: unknown, knows: KnowsId): RuleIssue[] {
  const check = new RuleCheck(knows);
  if (!isRow(v)) return [{ path: "", message: "Not a reaction" }];
  check.only(v, ["name", "about", "off", "by", "start", "states"], "");
  check.text(v.name, "name", 80);
  if (v.about !== undefined) check.text(v.about, "about", 400);
  if (v.off !== undefined && typeof v.off !== "boolean")
    check.add("off", "Yes or no");
  if (v.by !== "station-watch") check.add("by", "One of: station-watch");
  const states = isRow(v.states) ? v.states : {},
    names = Object.keys(states);
  if (!names.length || names.length > RULE_LIMITS.states)
    check.add("states", `1 to ${RULE_LIMITS.states} states`);
  if (!Object.hasOwn(states, String(v.start)))
    check.add("start", "Not one of the states");
  for (const name of names.slice(0, RULE_LIMITS.states)) {
    const path = `states.${name}`,
      state = states[name];
    check.name(name, path);
    if (!isRow(state) || !Array.isArray(state.rules)) {
      check.add(`${path}.rules`, "A list of rules");
      continue;
    }
    check.only(state, ["rules", "editor"], path);
    check.editor(state.editor, `${path}.editor`);
    if (state.rules.length > RULE_LIMITS.rulesPerState)
      check.add(`${path}.rules`, `At most ${RULE_LIMITS.rulesPerState} rules`);
    state.rules.slice(0, RULE_LIMITS.rulesPerState).forEach((rule, i) => {
      const at = `${path}.rules.${i}`;
      if (!isRow(rule)) return check.add(at, "Not a rule");
      check.only(rule, ["on", "afterMs", "when", "do", "go"], at);
      if (rule.on !== undefined && !SIGNALS.some(({ id }) => id === rule.on))
        check.add(`${at}.on`, "Unknown signal");
      if (rule.afterMs !== undefined)
        check.number(rule.afterMs, `${at}.afterMs`, 200, RULE_LIMITS.waitMs);
      // It would fire in every look.
      if (rule.on === undefined && rule.afterMs === undefined)
        check.add(at, "Needs a signal or a time");
      if (rule.go !== undefined && !Object.hasOwn(states, String(rule.go)))
        check.add(`${at}.go`, "Not one of the states");
      if (rule.go === undefined && rule.afterMs === undefined)
        check.add(
          `${at}.go`,
          "Needs a next state, or it repeats in every look",
        );
      check.condition(rule.when, `${at}.when`);
      check.actions(rule.do, `${at}.do`, "reaction");
    });
  }
  return check.issues;
}
export function dialogueIssues(v: unknown, knows: KnowsId): RuleIssue[] {
  const check = new RuleCheck(knows);
  if (!isRow(v)) return [{ path: "", message: "Not a dialogue" }];
  check.only(v, ["name", "about", "off", "people", "entries", "nodes"], "");
  check.text(v.name, "name", 80);
  if (v.about !== undefined) check.text(v.about, "about", 400);
  if (v.off !== undefined && typeof v.off !== "boolean")
    check.add("off", "Yes or no");
  check.list(v.people, "people", 1, RULE_LIMITS.people, (id, at) => {
    if (typeof id !== "string" || !knows("person", id))
      check.add(at, "Unknown person");
  });
  const nodes = isRow(v.nodes) ? v.nodes : {},
    names = Object.keys(nodes),
    leads = (go: unknown, at: string, end: boolean) => {
      if (
        typeof go !== "string" ||
        !(Object.hasOwn(nodes, go) || (end && go === TALK_END))
      )
        check.add(at, `Not one of the nodes${end ? `, or ${TALK_END}` : ""}`);
    };
  if (!names.length || names.length > RULE_LIMITS.nodes)
    check.add("nodes", `1 to ${RULE_LIMITS.nodes} nodes`);
  if (Object.hasOwn(nodes, TALK_END))
    check.add(`nodes.${TALK_END}`, "This name ends a talk");
  check.list(v.entries, "entries", 1, RULE_LIMITS.entries, (e, at, i, all) => {
    if (!isRow(e)) return check.add(at, "Not an opening");
    check.only(e, ["when", "go", "quiet"], at);
    check.condition(e.when, `${at}.when`);
    leads(e.go, `${at}.go`, false);
    if (e.quiet !== undefined && typeof e.quiet !== "boolean")
      check.add(`${at}.quiet`, "Yes or no");
    const node = e.quiet && nodes[String(e.go)];
    if (
      isRow(node) &&
      !(
        Array.isArray(node.choices) &&
        node.choices.some(
          (c) =>
            isRow(c) &&
            c.when === undefined &&
            Array.isArray(c.do) &&
            c.do.some((a) => isRow(a) && a.do === "open-shop"),
        )
      )
    )
      check.add(`${at}.quiet`, "Its node has no answer that opens the shop");
    // Otherwise some player finds nobody to talk to.
    if (i === all.length - 1 && e.when !== undefined)
      check.add(`${at}.when`, "The last opening has no condition");
  });
  for (const name of names.slice(0, RULE_LIMITS.nodes)) {
    const path = `nodes.${name}`,
      node = nodes[name];
    check.name(name, path);
    if (!isRow(node)) {
      check.add(path, "Not a node");
      continue;
    }
    check.only(
      node,
      ["text", "mood", "quest", "do", "choices", "editor"],
      path,
    );
    if (node.quest !== undefined && !knows("quest", node.quest as string))
      check.add(`${path}.quest`, "Unknown quest");
    check.line(node.text, `${path}.text`);
    check.oneOf(node.mood, MOODS, `${path}.mood`, true);
    check.actions(node.do, `${path}.do`, "request");
    check.noShop(node.do, `${path}.do`);
    check.editor(node.editor, `${path}.editor`);
    const ids = new Set<unknown>();
    let open = false;
    check.list(
      node.choices,
      `${path}.choices`,
      1,
      RULE_LIMITS.choices,
      (c, at) => {
        if (!isRow(c)) return check.add(at, "Not an answer");
        check.only(
          c,
          [
            "id",
            "kind",
            "text",
            "when",
            "locked",
            "hint",
            "hintText",
            "do",
            "go",
          ],
          at,
        );
        if (check.name(c.id, `${at}.id`) && ids.has(c.id))
          check.add(`${at}.id`, "Another answer here has this id");
        ids.add(c.id);
        check.oneOf(c.kind, CHOICE_KINDS, `${at}.kind`);
        check.text(c.text, `${at}.text`, RULE_LIMITS.choiceLength);
        check.condition(c.when, `${at}.when`);
        if (c.locked !== undefined) {
          check.text(c.locked, `${at}.locked`, RULE_LIMITS.choiceLength);
          if (c.when === undefined)
            check.add(`${at}.locked`, "Needs a condition");
        }
        check.oneOf(c.hint, HINTS, `${at}.hint`, true);
        if (c.hintText !== undefined)
          check.text(c.hintText, `${at}.hintText`, 12);
        check.actions(c.do, `${at}.do`, "request");
        leads(c.go, `${at}.go`, true);
        if (c.go !== TALK_END) check.noShop(c.do, `${at}.do`);
        if (c.when === undefined) open = true;
      },
    );
    if (Array.isArray(node.choices) && node.choices.length && !open)
      check.add(
        `${path}.choices`,
        "One answer needs no condition, so that nobody is stuck",
      );
  }
  return check.issues;
}
/** Only after `dialogueIssues` found nothing. */
export const asDialogue = (v: unknown) => v as Dialogue;
/** Only after `behaviourIssues` found nothing. */
export const asBehaviour = (v: unknown) => v as Behaviour;
export type { BehaviourRule };

export function questIssues(v: unknown, knows: KnowsId): RuleIssue[] {
  const check = new RuleCheck(knows);
  if (!isRow(v)) return [{ path: "", message: "Not a quest" }];
  const job = v.job !== undefined;
  check.only(
    v,
    [
      "name",
      "about",
      "off",
      "summary",
      "giver",
      "level",
      "music",
      // A job has its own wait, steps and pay.
      ...(job ? ["job"] : ["when", "repeatMinutes", "steps", "reward"]),
    ],
    "",
  );
  check.text(v.name, "name", 60);
  if (v.about !== undefined) check.text(v.about, "about", 400);
  if (v.off !== undefined && typeof v.off !== "boolean")
    check.add("off", "Yes or no");
  check.line(v.summary, "summary");
  check.music(v.music, "music");
  const known = (kind: Parameters<KnowsId>[0], id: unknown, at: string) => {
    if (typeof id !== "string" || !knows(kind, id) || id.endsWith("*"))
      check.add(at, `Unknown ${kind}`);
  };
  known("person", v.giver, "giver");
  check.number(v.level, "level", 1, 100);
  if (job) {
    known("job", v.job, "job");
    if (v.level !== 1) check.add("level", "A job is open to everybody: 1");
    return check.issues;
  }
  check.condition(v.when, "when");
  if (v.repeatMinutes !== undefined)
    check.number(v.repeatMinutes, "repeatMinutes", 5, 43_200);
  const ids = new Set<unknown>();
  check.list(v.steps, "steps", 1, RULE_LIMITS.steps, (s, at, i, all) => {
    if (!isRow(s)) return check.add(at, "Not a step");
    const counts = s.kind === "buy" || s.kind === "bring",
      target =
        s.kind === "visit" ? "place" : s.kind === "talk" ? "person" : "item";
    check.only(
      s,
      [
        "id",
        "kind",
        "text",
        "when",
        "music",
        "hidden",
        "editor",
        target,
        ...(counts ? ["count"] : []),
      ],
      at,
    );
    if (check.name(s.id, `${at}.id`) && ids.has(s.id))
      check.add(`${at}.id`, "Another step has this id");
    ids.add(s.id);
    check.oneOf(s.kind, QUEST_STEPS, `${at}.kind`);
    check.text(s.text, `${at}.text`, RULE_LIMITS.choiceLength);
    check.condition(s.when, `${at}.when`);
    check.music(s.music, `${at}.music`);
    if (s.hidden !== undefined && typeof s.hidden !== "boolean")
      check.add(`${at}.hidden`, "Yes or no");
    check.editor(s.editor, `${at}.editor`);
    known(target, s[target], `${at}.${target}`);
    if (counts) check.number(s.count, `${at}.count`, 1, 99);
    if (s.kind === "bring" && i !== all.length - 1)
      check.add(`${at}.kind`, "Things are handed over last");
  });
  const { reward } = v;
  if (!isRow(reward)) check.add("reward", "What it pays");
  else {
    check.only(reward, ["credits", "chits", "experience", "items"], "reward");
    if (!Object.keys(reward).length) check.add("reward", "What it pays");
    if (reward.credits !== undefined)
      check.number(reward.credits, "reward.credits", 1, 100_000);
    if (reward.experience !== undefined)
      check.number(reward.experience, "reward.experience", 1, 5_000);
    if (reward.chits !== undefined) {
      const chits = isRow(reward.chits) ? reward.chits : {};
      check.only(chits, ["faction", "amount"], "reward.chits");
      known("currency", `chits:${chits.faction}`, "reward.chits.faction");
      check.number(chits.amount, "reward.chits.amount", 1, 500);
    }
    if (reward.items !== undefined)
      check.list(
        reward.items,
        "reward.items",
        1,
        RULE_LIMITS.rewardItems,
        (one, at) => {
          if (!isRow(one)) return check.add(at, "Not an item");
          check.only(one, ["item", "count"], at);
          known("item", one.item, `${at}.item`);
          check.number(one.count, `${at}.count`, 1, 99);
        },
      );
  }
  return check.issues;
}
/** Call it only with something that has no issues. */
export const asQuest = (v: object) => v as Quest;
