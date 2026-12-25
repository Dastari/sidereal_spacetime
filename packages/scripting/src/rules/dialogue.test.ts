import { describe, expect, test } from "vitest";
import {
  dialogueFits,
  dialogueIssues,
  explainNode,
  explainOpening,
  explanationLines,
  offeredChoices,
  openingOf,
  RULE_LIMITS,
  type Dialogue,
  type Facts,
  firstWords,
} from "./index";

const facts = (over: Partial<Facts> = {}): Facts => ({
  weaponRaised: () => false,
  room: () => "hall",
  station: () => undefined,
  atHelm: () => false,
  berth: () => undefined,
  wanted: () => false,
  itemCount: () => 0,
  money: () => 0,
  level: () => 1,
  earned: () => 0,
  atWar: () => false,
  note: () => undefined,
  quest: () => "locked",
  ...over,
});
const known = ["person:hub.cook", "person:hub.*", "faction:crest"];
const knows = (kind: string, id: string) => known.includes(`${kind}:${id}`);
const bye = { id: "bye", kind: "leave", text: "Bye.", go: "end" } as const;
const cook: Dialogue = {
  name: "Cook",
  people: ["hub.cook"],
  entries: [{ when: { is: "weapon-raised" }, go: "armed" }, { go: "hello" }],
  nodes: {
    armed: { text: "Put that away.", mood: "alarmed", choices: [bye] },
    hello: {
      text: "Hello, {player}.",
      choices: [
        {
          id: "shop",
          kind: "shop",
          text: "The menu?",
          do: [{ do: "open-shop" }],
          go: "end",
        },
        {
          id: "vip",
          kind: "ask",
          text: "The good table?",
          when: { is: "level", atLeast: 5 },
          locked: "From level 5",
          go: "hello",
        },
        {
          id: "secret",
          kind: "say",
          text: "I know what you did.",
          when: { is: "remembers", key: "told" },
          go: "armed",
        },
        bye,
      ],
    },
  },
};
/** A copy with one place changed. */
const changed = (path: string, value: unknown) => {
  const copy = structuredClone(cook) as any,
    keys = path.split("."),
    last = keys.pop()!;
  const at = keys.reduce((o, k) => o[k], copy);
  if (value === undefined) delete at[last];
  else at[last] = value;
  return copy;
};
const issue = (path: string, value: unknown) =>
  dialogueIssues(changed(path, value), knows)
    .map((i) => `${i.path}: ${i.message}`)
    .join("; ");

test("the first opening that holds is taken, and it says why", () => {
  expect(openingOf(cook, facts())?.go).toBe("hello");
  const armed = facts({ weaponRaised: () => true });
  expect(openingOf(cook, armed)?.go).toBe("armed");
  expect(explanationLines(explainOpening(cook, facts())).join("\n")).toMatch(
    /opens with hello/,
  );
});
test("an answer that is not possible is greyed with a reason, or not there at all", () => {
  const { hello } = cook.nodes;
  expect(
    offeredChoices(hello!, facts()).map(({ choice, locked }) => [
      choice.id,
      locked,
    ]),
  ).toEqual([
    ["shop", undefined],
    ["vip", "From level 5"],
    ["bye", undefined],
  ]);
  expect(
    explanationLines(explainNode(cook, "hello", facts())).join("\n"),
  ).toMatch(/vip, locked[^]*secret, hidden/);
});
test("a name is stronger than everybody there", () => {
  const all = { ...cook, people: ["hub.*"] };
  expect(dialogueFits(cook, "hub.cook")).toBeGreaterThan(
    dialogueFits(all, "hub.cook"),
  );
  expect(dialogueFits(all, "hub.guard")).toBeGreaterThan(0);
  expect(dialogueFits(all, "moon.guard")).toBe(0);
});
describe("what an author may publish", () => {
  test("a sound one", () => {
    expect(dialogueIssues(cook, knows)).toEqual([]);
    expect(issue("entries.1.quiet", true)).toBe("");
  });
  test("nothing with a mistake in it", () => {
    for (const [path, value] of [
      ["people", ["hub.nobody"]],
      ["people", []],
      ["entries", []],
      ["entries.1.go", "nowhere"],
      ["entries.0.quiet", true],
      ["entries.1.quiet", "yes"],
      ["nodes.hello.text", ""],
      ["nodes.hello.text", "See {place:hub.moon}"],
      ["nodes.hello.mood", "furious"],
      ["nodes.hello.choices", []],
      ["nodes.hello.choices.0.kind", "sing"],
      ["nodes.hello.choices.0.go", "hello"],
      ["nodes.hello.choices.1.go", "nowhere"],
      ["nodes.hello.choices.1.id", "shop"],
      ["nodes.hello.choices.1.text", "x".repeat(RULE_LIMITS.choiceLength + 1)],
      ["nodes.hello.choices.3.hint", "bomb"],
      ["nodes.hello.choices.3.do", [{ do: "watch-warn" }]],
      ["nodes.hello.choices.3.do", [{ do: "delete-world" }]],
      ["nodes.hello.do", [{ do: "open-shop" }]],
      ["nodes.hello.colour", "red"],
      ["nodes.end", { text: "x", choices: [bye] }],
    ] as const)
      expect(issue(path, value), `${path} = ${value}`).not.toBe("");
    // One answer is always possible.
    expect(
      issue("nodes.armed.choices", [{ ...bye, when: { is: "wanted" } }]),
    ).toMatch(/nobody is stuck/);
  });
});

test("the first words of a page name its links and never begin with a comma", () => {
  expect(firstWords("{player}, how nice. Sit down.", 20)).toBe(
    "How nice. Sit down.",
  );
  expect(
    firstWords(
      "Go to {place:keystone.atrium}. Bring {item:medkit|two kits}.",
      60,
    ),
  ).toBe("Go to atrium. Bring two kits.");
});
