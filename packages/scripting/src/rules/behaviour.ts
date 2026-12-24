/**
 * A reaction (#879): a small state machine for one person. Signals and time move it on. It has no
 * loops: one look moves it by one step at most.
 */
import { explain, holds, type Answer, type Facts } from "./evaluate";
import type { Action, Condition, SignalId } from "./vocabulary";

export interface BehaviourRule {
  /** Waits for this signal. */
  readonly on?: SignalId;
  /** Waits until the state is this old. */
  readonly afterMs?: number;
  readonly when?: Condition;
  readonly do?: readonly Action[];
  /** The next state. Without it the person stays in this one. */
  readonly go?: string;
}
/** Where an editor draws a state or a node, and a note of the author. The game ignores it. */
export interface EditorNote {
  readonly x: number;
  readonly y: number;
  readonly note?: string;
}
export interface Behaviour {
  readonly name: string;
  readonly about?: string;
  /** Switched off: nobody gets it, and whoever has it is let go. */
  readonly off?: boolean;
  /** Who reacts. */
  readonly by: "station-watch";
  readonly start: string;
  readonly states: Readonly<
    Record<
      string,
      { readonly rules: readonly BehaviourRule[]; readonly editor?: EditorNote }
    >
  >;
}
export interface BehaviourMoment {
  readonly state: string;
  readonly sinceMs: number;
}
export interface BehaviourStep {
  readonly rule: BehaviourRule;
  readonly state: string;
}

const waitsFor = (
  rule: BehaviourRule,
  signals: ReadonlySet<SignalId>,
  ageMs: number,
) =>
  (!rule.on || signals.has(rule.on)) &&
  (rule.afterMs === undefined || ageMs >= rule.afterMs);

/** The first rule of the present state that applies, or nothing. */
export function stepBehaviour(
  behaviour: Behaviour,
  at: BehaviourMoment | undefined,
  signals: ReadonlySet<SignalId>,
  facts: Facts,
  nowMs: number,
): BehaviourStep | undefined {
  const state = at?.state ?? behaviour.start,
    age = nowMs - (at?.sinceMs ?? nowMs);
  for (const rule of behaviour.states[state]?.rules ?? [])
    if (waitsFor(rule, signals, age) && holds(rule.when, facts))
      return { rule, state: rule.go ?? state };
  return undefined;
}

/** Why each rule of the present state applies or not. */
export function explainBehaviour(
  behaviour: Behaviour,
  at: BehaviourMoment | undefined,
  signals: ReadonlySet<SignalId>,
  facts: Facts,
  nowMs: number,
): Answer {
  const state = at?.state ?? behaviour.start,
    age = nowMs - (at?.sinceMs ?? nowMs),
    parts = (behaviour.states[state]?.rules ?? []).map((rule, i): Answer => {
      const inner: Answer[] = [];
      if (rule.on)
        inner.push({
          ok: signals.has(rule.on),
          why: `Signal ${rule.on} is ${signals.has(rule.on) ? "here" : "not here"}`,
        });
      if (rule.afterMs !== undefined)
        inner.push({
          ok: age >= rule.afterMs,
          why: `In this state for ${Math.round(age / 100) / 10} s, needs ${rule.afterMs / 1000} s`,
        });
      if (rule.when) inner.push(explain(rule.when, facts));
      const ok = inner.every((p) => p.ok);
      return {
        ok,
        why: `Rule ${i + 1}${rule.go ? `, to ${rule.go}` : ""}`,
        parts: inner,
      };
    });
  const first = parts.findIndex((p) => p.ok);
  return {
    ok: first >= 0,
    why: `${behaviour.name}: state ${state}, ${first < 0 ? "no rule applies" : `rule ${first + 1} applies`}`,
    parts,
  };
}
