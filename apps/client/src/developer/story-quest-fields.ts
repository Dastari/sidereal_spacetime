/**
 * The terms of a quest as form fields (#876): its time, what ends it badly, what is lent and handed
 * over, and how it begins and ends. With these, everything that a quest can do is made in the editor.
 */
import type { PropertyField, PropertyGroup } from "@sidereal/canvas-ui/kit";
import {
  QUEST_FAILS,
  RULE_LIMITS,
  type Goods,
  type QuestFail,
  type QuestStep,
  type StepQuest,
} from "@sidereal/scripting/rules";
import { storyCatalogues, type Option } from "./story-model";

type Err = (path: string) => string | undefined;
type Edit<T> = ((next: T, label: string) => void) | undefined;

/** The same thing with this value, or without it. */
export function withValue<T extends object, K extends keyof T>(
  one: T,
  key: K,
  value: T[K] | undefined,
): T {
  const next = { ...one };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}
const whole = (typed: string) => {
  const n = Number(typed);
  return typed.trim() && Number.isFinite(n) ? Math.round(n) : undefined;
};
const FAILS: Record<QuestFail, string> = {
  caught: "Fails if caught",
  fallen: "Fails if knocked out",
};
export const failLabel = (why: QuestFail) => FAILS[why];

function goodsFields(p: {
  id: string;
  label: string;
  goods: Goods;
  path: string;
  err: Err;
  onChange: Edit<Goods>;
}): PropertyField[] {
  const { id, label, goods, path, err, onChange } = p;
  return [
    {
      id: `${id}-item`,
      label,
      kind: "choice",
      value: goods.item,
      options: storyCatalogues().items,
      disabled: !onChange,
      invalid: err(`${path}.item`),
      onChange: (item) => onChange?.({ ...goods, item }, `Change ${label}`),
    },
    {
      id: `${id}-count`,
      label: `${label}: how many`,
      kind: "number",
      min: 1,
      max: 99,
      step: 1,
      value: goods.count,
      disabled: !onChange,
      invalid: err(`${path}.count`),
      onChange: (count) =>
        onChange?.({ ...goods, count: Math.round(count) }, `Change ${label}`),
    },
  ];
}
const someGoods = (): Goods => ({
  item: storyCatalogues().items[0]?.value ?? "medkit",
  count: 1,
});

export function questTermGroups(
  q: StepQuest,
  err: Err,
  onChange: Edit<StepQuest>,
): PropertyGroup[] {
  const disabled = !onChange,
    gives = q.gives ?? [],
    fails = q.fails ?? [];
  const set = <K extends keyof StepQuest>(
    key: K,
    value: StepQuest[K] | undefined,
    label: string,
  ) => onChange?.(withValue(q, key, value), label);
  return [
    {
      id: "quest-terms",
      title: "Start, time and failure",
      fields: [
        {
          id: "quest-begins",
          label: "For every newcomer",
          description: "Needs level 1 and no condition.",
          kind: "toggle",
          value: !!q.begins,
          disabled,
          invalid: err("begins"),
          onChange: (on) =>
            set(
              "begins",
              on ? "new-character" : undefined,
              "Change how it begins",
            ),
        },
        {
          id: "quest-ends",
          label: "Over with its last step",
          description: "No report. Pays experience only.",
          kind: "toggle",
          value: !!q.ends,
          disabled,
          invalid: err("ends"),
          onChange: (on) =>
            set("ends", on ? "last-step" : undefined, "Change how it ends"),
        },
        {
          id: "quest-minutes",
          label: "Time limit (min)",
          description: "Up to the last step. Blank = no limit.",
          kind: "text",
          max: 5,
          value: q.minutes === undefined ? "" : String(q.minutes),
          disabled,
          invalid: err("minutes"),
          onChange: (typed) =>
            set("minutes", whole(typed), "Change time limit"),
        },
        ...QUEST_FAILS.map((why): PropertyField => ({
          id: `quest-fails-${why}`,
          label: FAILS[why],
          kind: "toggle",
          value: fails.includes(why),
          disabled,
          invalid: err("fails"),
          onChange: (on) => {
            const next = QUEST_FAILS.filter((one) =>
              one === why ? on : fails.includes(one),
            );
            set("fails", next.length ? next : undefined, "Change failure");
          },
        })),
      ],
    },
    {
      id: "quest-gives",
      title: "Lent to the player",
      fields: [
        {
          id: "quest-gives-many",
          label: "Things",
          description: "Taken back at the end.",
          kind: "number",
          min: 0,
          max: RULE_LIMITS.rewardItems,
          step: 1,
          value: gives.length,
          disabled,
          invalid: err("gives"),
          onChange: (n) => {
            const next = Array.from(
              { length: Math.round(n) },
              (_, i) => gives[i] ?? someGoods(),
            );
            set("gives", next.length ? next : undefined, "Change lent things");
          },
        },
        ...gives.flatMap((goods, i) =>
          goodsFields({
            id: `quest-gives-${i}`,
            label: `Thing ${i + 1}`,
            goods,
            path: `gives.${i}`,
            err,
            onChange:
              onChange &&
              ((one, label) =>
                set(
                  "gives",
                  gives.map((old, at) => (at === i ? one : old)),
                  label,
                )),
          }),
        ),
      ],
    },
  ];
}

/** What `leads` of a step may be. */
const leadOptions = (): Option[] => {
  const { stations, places, concretePeople } = storyCatalogues(),
    of = (kind: string, all: readonly Option[]) =>
      all.map(({ value, label }) => ({ value: `${kind}:${value}`, label }));
  return [
    { value: "helm", label: "The helm of their ship" },
    { value: "gun-platform", label: "The gun platform" },
    ...of("station", stations),
    ...of("place", places),
    ...of("person", concretePeople),
    ...concretePeople.map(({ value, label }) => ({
      value: `field:${value}`,
      label: `Asteroid field near ${label}`,
    })),
  ];
};

/** What only this kind of step has, besides what it is about. */
export function stepTermFields(
  step: QuestStep,
  index: number,
  err: Err,
  onChange: Edit<QuestStep>,
): PropertyField[] {
  const id = `step-${index}`,
    at = `steps.${index}`,
    disabled = !onChange;
  if (step.kind === "until")
    return [
      {
        id: `${id}-leads`,
        label: "Marker leads to",
        kind: "choice",
        value: step.leads,
        options: leadOptions(),
        disabled,
        invalid: err(`${at}.leads`),
        onChange: (leads) => onChange?.({ ...step, leads }, "Change marker"),
      },
    ];
  if (step.kind === "deed")
    return [
      {
        id: `${id}-place`,
        label: "Marker leads to",
        kind: "choice",
        value: step.leads ?? (step.place ? `place:${step.place}` : ""),
        options: [{ value: "", label: "Nowhere" }, ...leadOptions()],
        disabled,
        invalid: err(`${at}.leads`) ?? err(`${at}.place`),
        onChange: (leads) =>
          onChange?.(
            withValue(
              withValue(step, "place", undefined),
              "leads",
              leads || undefined,
            ),
            "Change marker",
          ),
      },
    ];
  const found: PropertyField = {
    id: `${id}-leads`,
    label: "The thing is found at",
    description: "The marker leads there until they have it.",
    kind: "choice",
    value: step.leads ?? "",
    options: [{ value: "", label: "Not told" }, ...leadOptions()],
    disabled,
    invalid: err(`${at}.leads`),
    onChange: (leads) =>
      onChange?.(withValue(step, "leads", leads || undefined), "Change marker"),
  };
  if (step.kind === "bring") return [found];
  if (step.kind !== "visit" && step.kind !== "talk") return [];
  const { takes } = step;
  return [
    ...(step.kind === "visit"
      ? [
          {
            id: `${id}-seconds`,
            label: "Stay this long (s)",
            description: "Blank = arriving is enough.",
            kind: "text",
            max: 4,
            value: step.seconds === undefined ? "" : String(step.seconds),
            disabled,
            invalid: err(`${at}.seconds`),
            onChange: (typed) =>
              onChange?.(
                withValue(step, "seconds", whole(typed)),
                "Change time to stay",
              ),
          } satisfies PropertyField,
        ]
      : []),
    {
      id: `${id}-takes`,
      label: step.kind === "visit" ? "Uses a thing up" : "Hands a thing over",
      description: "Without it, the step waits.",
      kind: "toggle",
      value: !!takes,
      disabled,
      invalid: err(`${at}.takes`),
      onChange: (on) =>
        onChange?.(
          withValue(step, "takes", on ? someGoods() : undefined),
          "Change what it takes",
        ),
    },
    ...(takes
      ? goodsFields({
          id: `${id}-takes`,
          label: "Thing",
          goods: takes,
          path: `${at}.takes`,
          err,
          onChange:
            onChange &&
            ((one, label) => onChange({ ...step, takes: one }, label)),
        }).concat(found)
      : []),
  ];
}
