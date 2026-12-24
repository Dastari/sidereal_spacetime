/** Checks definitions when they are saved and published (#879), with messages for the author. */
import type { Behaviour, BehaviourRule } from "./behaviour";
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
  kind: LinkKind | "currency" | "room",
  id: string,
) => boolean;

const NAME = /^[a-z][a-z0-9-]{0,39}$/;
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
/** Only after `behaviourIssues` found nothing. */
export const asBehaviour = (v: unknown) => v as Behaviour;
export type { BehaviourRule };
