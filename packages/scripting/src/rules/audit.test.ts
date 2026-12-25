import { describe, expect, test } from "vitest";
import {
  behaviourGraphIssues,
  dialogueGraphIssues,
  storySetIssues,
  storyUsedBy,
  TALK_END,
  type Behaviour,
  type Dialogue,
  type Quest,
  type Scene,
  type StoryCollection,
} from "./index";

const baseDialogue = (): Dialogue => ({
  name: "Shopkeeper",
  people: ["keystone.general"],
  entries: [
    { when: { is: "remembers", key: "met" }, go: "again" },
    { go: "hello" },
  ],
  nodes: {
    hello: {
      text: "Hello.",
      choices: [
        {
          id: "take",
          kind: "quest",
          text: "Give me work.",
          do: [{ do: "start-quest", quest: "q1" }],
          go: "accepted",
        },
        { id: "bye", kind: "leave", text: "Bye.", go: TALK_END },
      ],
    },
    accepted: {
      text: "Good luck.",
      choices: [{ id: "bye", kind: "leave", text: "On my way.", go: TALK_END }],
    },
    again: {
      text: "Back again?",
      choices: [
        {
          id: "finish",
          kind: "quest",
          text: "All done.",
          when: { is: "quest", quest: "q1", state: "ready" },
          do: [{ do: "finish-quest", quest: "q1" }],
          go: TALK_END,
        },
        { id: "bye", kind: "leave", text: "Bye.", go: TALK_END },
      ],
    },
  },
});

const baseQuest = (): Quest => ({
  name: "First errand",
  summary: "Walk to the atrium.",
  giver: "keystone.general",
  level: 1,
  steps: [
    {
      id: "visit",
      kind: "visit",
      place: "keystone.atrium",
      text: "Walk to the Atrium",
    },
  ],
  reward: { credits: 100 },
});

const baseBehaviour = (): Behaviour => ({
  name: "Watch warning",
  by: "station-watch",
  start: "calm",
  states: {
    calm: {
      rules: [{ on: "weapon-seen", go: "warned" }],
    },
    warned: {
      rules: [{ on: "weapon-lowered", go: "calm" }],
    },
  },
});

describe("dialogueGraphIssues", () => {
  test("passes on a clean reachable dialogue that can exit", () => {
    expect(dialogueGraphIssues("shop", baseDialogue())).toEqual([]);
  });

  test("flags shadowed openings after an unconditional entry", () => {
    const d: Dialogue = {
      ...baseDialogue(),
      entries: [
        { go: "hello" },
        { when: { is: "remembers", key: "met" }, go: "again" },
      ],
    };
    const issues = dialogueGraphIssues("shop", d);
    expect(
      issues.some(
        (i) => i.code === "shadowed-opening" && i.path === "entries.1",
      ),
    ).toBe(true);
    expect(
      issues.some((i) => i.code === "unreachable-node" && i.nodeId === "again"),
    ).toBe(true);
  });

  test("flags unreachable dialogue nodes", () => {
    const d: Dialogue = {
      ...baseDialogue(),
      nodes: {
        ...baseDialogue().nodes,
        orphan: {
          text: "Nobody can get here.",
          choices: [{ id: "bye", kind: "leave", text: "Bye.", go: TALK_END }],
        },
      },
    };
    const issues = dialogueGraphIssues("shop", d);
    expect(issues).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "unreachable-node",
        path: "nodes.orphan",
        nodeId: "orphan",
      }),
    ]);
  });

  test("flags dead-end cycles that can never reach TALK_END", () => {
    const d: Dialogue = {
      name: "Loop",
      people: ["keystone.general"],
      entries: [{ go: "a" }],
      nodes: {
        a: {
          text: "Go to b.",
          choices: [{ id: "next", kind: "say", text: "Okay.", go: "b" }],
        },
        b: {
          text: "Back to a.",
          choices: [{ id: "back", kind: "say", text: "Again.", go: "a" }],
        },
      },
    };
    const issues = dialogueGraphIssues("loop", d);
    expect(
      issues.filter((i) => i.code === "dead-end-cycle").map((i) => i.nodeId),
    ).toEqual(["a", "b"]);
    expect(issues.every((i) => i.severity === "error")).toBe(true);
  });

  test("warns when every exit from a node requires a condition", () => {
    const d: Dialogue = {
      name: "Pay to leave",
      people: ["keystone.general"],
      entries: [{ go: "a" }],
      nodes: {
        a: {
          text: "Pay up or stay.",
          choices: [
            {
              id: "pay",
              kind: "pay",
              text: "Pay",
              when: { is: "has-money", currency: "credits", atLeast: 100 },
              go: TALK_END,
            },
            { id: "loop", kind: "say", text: "Wait", go: "a" },
          ],
        },
      },
    };
    expect(dialogueGraphIssues("pay", d)).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "conditional-dead-end",
        nodeId: "a",
      }),
    ]);
  });
});

describe("behaviourGraphIssues", () => {
  test("passes on a clean reaction", () => {
    expect(behaviourGraphIssues("watch", baseBehaviour())).toEqual([]);
  });

  test("flags unreachable states and trap states", () => {
    const b: Behaviour = {
      name: "Stuck watch",
      by: "station-watch",
      start: "calm",
      states: {
        calm: { rules: [{ on: "weapon-seen", go: "stuck" }] },
        stuck: { rules: [{ on: "weapon-seen", afterMs: 5000, go: "stuck" }] },
        ghost: { rules: [{ on: "weapon-lowered", go: "calm" }] },
      },
    };
    const issues = behaviourGraphIssues("watch", b);
    expect(issues).toContainEqual(
      expect.objectContaining({ code: "trap-state", nodeId: "stuck" }),
    );
    expect(issues).toContainEqual(
      expect.objectContaining({ code: "unreachable-state", nodeId: "ghost" }),
    );
  });
});

describe("storySetIssues and storyUsedBy", () => {
  test("passes when every quest is offered and finished by its giver's dialogue", () => {
    const set: StoryCollection = {
      dialogues: new Map([["shop", baseDialogue()]]),
      quests: new Map([["q1", baseQuest()]]),
      behaviours: new Map([["watch", baseBehaviour()]]),
    };
    expect(storySetIssues(set)).toEqual([]);

    const refs = storyUsedBy(set, { kind: "quest", id: "q1" });
    expect(refs).toEqual([
      expect.objectContaining({
        direction: "incoming",
        kind: "dialogue",
        id: "shop",
        role: "offers",
        nodeId: "hello",
      }),
      expect.objectContaining({
        direction: "incoming",
        kind: "dialogue",
        id: "shop",
        role: "finishes",
        nodeId: "again",
      }),
    ]);
  });

  test("flags unoffered and unfinishable quests, including wildcard shadowing", () => {
    const wildcardOffers: Dialogue = {
      name: "Wildcard",
      people: ["keystone.*"],
      entries: [{ go: "hello" }],
      nodes: {
        hello: {
          text: "Hi.",
          choices: [
            {
              id: "start",
              kind: "quest",
              text: "Start",
              do: [{ do: "start-quest", quest: "q1" }],
              go: TALK_END,
            },
            {
              id: "done",
              kind: "quest",
              text: "Finish",
              do: [{ do: "finish-quest", quest: "q1" }],
              go: TALK_END,
            },
            { id: "bye", kind: "leave", text: "Bye.", go: TALK_END },
          ],
        },
      },
    };
    const specificWithoutQuest: Dialogue = {
      name: "General",
      people: ["keystone.general"],
      entries: [{ go: "hello" }],
      nodes: {
        hello: {
          text: "No quests here.",
          choices: [{ id: "bye", kind: "leave", text: "Bye.", go: TALK_END }],
        },
      },
    };
    const set: StoryCollection = {
      dialogues: new Map([
        ["wild", wildcardOffers],
        ["gen", specificWithoutQuest],
      ]),
      quests: new Map([["q1", baseQuest()]]),
      behaviours: new Map(),
    };
    const codes = storySetIssues(set).map((i) => i.code);
    expect(codes).toContain("quest-not-offered");
    expect(codes).toContain("quest-no-finish");
  });

  test("flags quest prerequisite cycles and unknown quest references", () => {
    const qa: Quest = {
      ...baseQuest(),
      name: "Quest A",
      when: { is: "quest", quest: "qb", state: "done" },
    };
    const qb: Quest = {
      ...baseQuest(),
      name: "Quest B",
      when: { is: "quest", quest: "qa", state: "done" },
    };
    const d: Dialogue = {
      ...baseDialogue(),
      nodes: {
        ...baseDialogue().nodes,
        hello: {
          text: "Talk about missing quest.",
          quest: "missing-quest",
          choices: [{ id: "bye", kind: "leave", text: "Bye.", go: TALK_END }],
        },
      },
    };
    const set: StoryCollection = {
      dialogues: new Map([["shop", d]]),
      quests: new Map([
        ["qa", qa],
        ["qb", qb],
      ]),
      behaviours: new Map(),
    };
    const issues = storySetIssues(set);
    expect(
      issues.filter((i) => i.code === "quest-prereq-cycle").map((i) => i.id),
    ).toEqual(["qa", "qb"]);
    expect(issues).toContainEqual(
      expect.objectContaining({
        code: "unknown-quest-ref",
        kind: "dialogue",
        id: "shop",
      }),
    );
  });

  test("tracks quest talk steps to matching dialogues for Used by", () => {
    const clerk: Dialogue = {
      name: "Freight clerk",
      people: ["keystone.freight"],
      entries: [{ go: "hi" }],
      nodes: {
        hi: {
          text: "Signed.",
          choices: [{ id: "bye", kind: "leave", text: "Bye.", go: TALK_END }],
        },
      },
    };
    const q: Quest = {
      ...baseQuest(),
      steps: [
        {
          id: "freight",
          kind: "talk",
          person: "keystone.freight",
          text: "Talk to freight",
        },
      ],
    };
    const set: StoryCollection = {
      dialogues: new Map([
        ["shop", baseDialogue()],
        ["freight", clerk],
      ]),
      quests: new Map([["q1", q]]),
      behaviours: new Map(),
    };
    expect(storyUsedBy(set, { kind: "dialogue", id: "freight" })).toEqual([
      expect.objectContaining({
        direction: "incoming",
        kind: "quest",
        id: "q1",
        role: "talk-step",
      }),
    ]);
  });

  test("tracks play-scene links and flags unknown scene references when scenes are loaded", () => {
    const intro: Scene = {
      name: "Dock intro",
      station: "keystone",
      room: "keystone.atrium",
      durationMs: 6000,
      cast: [
        {
          id: "oliver",
          person: "keystone.general",
          x: 0,
          y: 0,
          deck: 2,
          facing: 0,
        },
      ],
      cues: [
        {
          id: "line-1",
          atMs: 500,
          kind: "say",
          actor: "oliver",
          text: "About {quest:q1}.",
          durationMs: 2000,
        },
      ],
      onEnd: [{ do: "start-quest", quest: "q1" }],
    };
    const d: Dialogue = {
      ...baseDialogue(),
      nodes: {
        ...baseDialogue().nodes,
        hello: {
          ...baseDialogue().nodes.hello!,
          do: [
            { do: "play-scene", scene: "dock-intro" },
            { do: "play-scene", scene: "missing-scene" },
          ],
        },
      },
    };
    const set: StoryCollection = {
      dialogues: new Map([["shop", d]]),
      quests: new Map([["q1", baseQuest()]]),
      behaviours: new Map(),
      scenes: new Map([["dock-intro", intro]]),
    };
    const issues = storySetIssues(set);
    expect(issues).toContainEqual(
      expect.objectContaining({
        severity: "error",
        code: "unknown-scene-ref",
        kind: "dialogue",
        id: "shop",
      }),
    );
    expect(storyUsedBy(set, { kind: "scene", id: "dock-intro" })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          direction: "incoming",
          kind: "dialogue",
          id: "shop",
          role: "plays-scene",
          nodeId: "hello",
        }),
        expect.objectContaining({
          direction: "outgoing",
          kind: "quest",
          id: "q1",
          role: "offers",
        }),
      ]),
    );
  });
});
