import { expect, test } from "vitest";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { DEFINITION_KIND_SPECS } from "@sidereal/sim/content-definitions";
import { knowsId } from "@sidereal/sim/rule-definitions";
import {
  dialogueIssues,
  pageName,
  RULE_LIMITS,
  storySetIssues,
  type Dialogue,
  type Quest,
} from "@sidereal/scripting/rules";
import { offerQuest } from "./story-offer";

const quest: Quest = {
  ...(DEFINITION_KIND_SPECS.quest.template("lost-crate") as unknown as Quest),
  name: "Lost crate",
  off: false,
};
const general = DIALOGUES["general-keystone"]!,
  blank: Dialogue = {
    ...(DEFINITION_KIND_SPECS.dialogue.template("x") as unknown as Dialogue),
    off: false,
    people: general.people,
  };

test.each([
  ["a shipped keeper", general],
  ["somebody with nothing to say yet", blank],
])("%s offers the quest, waits for it and pays for it", (_, talk) => {
  const next = offerQuest(talk, "lost-crate", quest)!.talk;
  expect(dialogueIssues(next, knowsId)).toEqual([]);
  // The check of all stories finds nobody missing: it can be taken and handed in.
  const issues = (talk: Dialogue) =>
    storySetIssues({
      dialogues: new Map([["talk", talk]]),
      quests: new Map([["lost-crate", quest]]),
      behaviours: new Map(),
    }).filter((issue) => issue.id === "lost-crate");
  expect(issues(talk)).not.toEqual([]);
  expect(issues(next)).toEqual([]);
  // A stranger can ask for it at once, or one question further on where the first page is full.
  const home = next.nodes[talk.entries.at(-1)!.go]!.choices;
  expect(
    [...home, ...home.flatMap((c) => next.nodes[c.go]?.choices ?? [])].map(
      (c) => c.id,
    ),
  ).toContain("lost-crate-ask");
  // What was there before stays, and the goodbye stays the last answer.
  for (const [id, node] of Object.entries(talk.nodes)) {
    expect(next.nodes[id]!.choices).toEqual(
      expect.arrayContaining([...node.choices]),
    );
    if (node.choices.at(-1)?.kind === "leave")
      expect(next.nodes[id]!.choices.at(-1)!.kind).toBe("leave");
  }
});

test("two quests of one person are asked for in different words", () => {
  const both = offerQuest(
    offerQuest(blank, "lost-crate", quest)!.talk,
    "second",
    {
      ...quest,
      name: "Second",
    },
  )!.talk;
  const asked = both.nodes[blank.entries.at(-1)!.go]!.choices.flatMap((c) =>
    c.id.endsWith("-ask") ? [c.text] : [],
  );
  expect(asked).toEqual([
    "Do you have something for me to do?",
    "Tell me about “Second”.",
  ]);
});

test("any name of a quest gives pages that can be saved", () => {
  const id = "3-crates-for-somebody-who-waits-in-the-atrium",
    name = "3 crates for somebody who waits in the atrium",
    offer = offerQuest(blank, id, { ...quest, name })!;
  expect(
    dialogueIssues(offer.talk, (kind, of) => of === id || knowsId(kind, of)),
  ).toEqual([]);
  expect(pageName(offer.talk, offer.page)).toMatch(/^Offer: 3 crates/);
});

test("a full page gives no room for another quest", () => {
  const [home, node] = Object.entries(blank.nodes)[0]!;
  expect(
    offerQuest(
      {
        ...blank,
        nodes: {
          [home]: {
            ...node,
            choices: Array.from({ length: RULE_LIMITS.choices }, (_, n) => ({
              ...node.choices[0]!,
              id: `answer-${n}`,
            })),
          },
        },
      },
      "lost-crate",
      quest,
    ),
  ).toBeUndefined();
});
