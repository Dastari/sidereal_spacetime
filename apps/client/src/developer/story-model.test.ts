import { describe, expect, test } from "vitest";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import type { QuestStep, StepQuest } from "@sidereal/scripting/rules";
import { QUEST_KIND } from "@sidereal/sim/rule-definitions";
import {
  PLAYER_PRESETS,
  actionListGroups,
  behaviourGraph,
  conditionFields,
  createBehaviourTryout,
  createDialogueTryout,
  createQuestTryout,
  defaultAction,
  defaultCondition,
  defaultQuestStep,
  dialogueGraph,
  musicOptions,
  questGraph,
  speakerCandidates,
  stepInWords,
  storyAuditTraces,
  storyBoardGraph,
  storyCatalogues,
  storyDifferences,
  storySetIssues,
  validateStory,
} from "./story-model";

describe("story catalogues and approved shelf", () => {
  test("lists real approved NPCs, places, jobs, items, currencies, rooms, and public factions only", () => {
    const cat = storyCatalogues();
    expect(cat.people.some((p) => p.value === "keystone.general")).toBe(true);
    expect(cat.people.some((p) => p.value === "keystone.*")).toBe(true);
    expect(cat.concretePeople.every((p) => !p.value.endsWith(".*"))).toBe(true);
    expect(cat.places.some((p) => p.value === "keystone.atrium")).toBe(true);
    expect(cat.jobs.length).toBeGreaterThan(0);
    expect(cat.items.some((i) => i.value === "medkit")).toBe(true);
    expect(cat.currencies.some((c) => c.value === "credits")).toBe(true);
    expect(cat.rooms.some((r) => r.value === "atrium")).toBe(true);
    expect(cat.factions.some((f) => f.value === "federation")).toBe(true);
    expect(cat.factions.every((f) => !f.value.includes("shadow"))).toBe(true);
  });

  test("resolves concrete approved speakers for wildcard dialogues", () => {
    const speakers = speakerCandidates(DIALOGUES["counter-keystone"]!);
    expect(speakers.length).toBeGreaterThan(1);
    expect(speakers[0]!.value).toMatch(/^keystone\./);
  });

  test("formats music options from gameAudio.listMusic() tracks", () => {
    const opts = musicOptions([
      { id: "27-story-v01", title: "Story Beat", tag: "Story", seconds: 90 },
    ]);
    expect(opts[0]!.value).toBe("");
    expect(opts[1]).toMatchObject({
      value: "27-story-v01",
      label: "Story Beat · Story (27-story-v01)",
    });
  });
});

describe("graph layout and live validation", () => {
  test("builds dialogue graph with entries, draggable lines, choices, and goodbye node", () => {
    const qm = DIALOGUES["quartermaster-keystone"]!;
    const issues = validateStory("dialogue", qm);
    expect(issues).toEqual([]);
    const graph = dialogueGraph(qm, issues, { kind: "node", nodeId: "again" });
    expect(graph.nodes.some((n) => n.id === "entry:0")).toBe(true);
    expect(graph.nodes.some((n) => n.id === "node:again" && n.draggable)).toBe(
      true,
    );
    expect(graph.nodes.some((n) => n.id === "choice:again:locker")).toBe(true);
    expect(graph.nodes.some((n) => n.id === "end")).toBe(true);
  });

  test("builds quest graph and surfaces the repeatable-quest money-loop guard in plain words", () => {
    const check = QUESTS["quest-system-check"]! as StepQuest;
    expect(validateStory("quest", check)).toEqual([]);
    const graph = questGraph(check, [], 0);
    expect(graph.nodes.some((n) => n.id === "quest-start")).toBe(true);
    expect(graph.nodes.find((n) => n.id === "step:0")?.active).toBe(true);
    expect(graph.nodes.find((n) => n.id === "step:3")?.badge?.label).toBe(
      "Music",
    );
    expect(graph.nodes.some((n) => n.id === "quest-reward")).toBe(true);

    // Repeatable quest paying over 600 cr/h triggers plain-English money-loop guard.
    const loopQuest: StepQuest = {
      ...check,
      repeatMinutes: 10,
      reward: { credits: 500 },
    };
    const issues = validateStory("quest", loopQuest);
    expect(issues.some((i) => /600 credits per hour/i.test(i.message))).toBe(
      true,
    );
    const badGraph = questGraph(loopQuest, issues);
    expect(badGraph.nodes.find((n) => n.id === "quest-reward")?.invalid).toBe(
      true,
    );
  });

  test("builds behaviour graph with states and signal edges", () => {
    const rx = REACTIONS["raised-weapon"]!;
    const issues = validateStory("behaviour", rx);
    expect(issues).toEqual([]);
    const graph = behaviourGraph(rx, issues, "told");
    expect(graph.nodes.find((n) => n.id === "state:calm")?.badge?.label).toBe(
      "Start",
    );
    expect(graph.nodes.find((n) => n.id === "state:told")?.active).toBe(true);
    expect(
      graph.edges.some((e) => e.from === "state:calm" && e.to === "state:told"),
    ).toBe(true);
  });
});

describe("vocabulary-locked conditions and actions", () => {
  test("offers allowed conditions including tester", () => {
    let current = defaultCondition("tester");
    const fields = conditionFields({
      prefix: "c",
      condition: current,
      issues: [],
      path: "when",
      onChange: (next) => {
        if (next) current = next;
      },
    });
    const kindField = fields[0]!;
    expect(kindField.kind).toBe("choice");
    if (kindField.kind === "choice") {
      expect(kindField.options.some((o) => o.value === "tester")).toBe(true);
      expect(kindField.options.some((o) => o.value === "standing")).toBe(true);
    }
  });

  test("separates reaction actions from dialogue request actions", () => {
    const rxGroup = actionListGroups({
      prefix: "rx",
      title: "Then",
      actions: [defaultAction("say")],
      use: "reaction",
      allowShop: false,
      issues: [],
      path: "states.calm.rules.0.do",
      onChange: () => {},
    });
    const actField = rxGroup.fields.find((f) => f.id === "rx-0-do");
    expect(actField?.kind).toBe("choice");
    if (actField?.kind === "choice") {
      expect(actField.options.some((o) => o.value === "say")).toBe(true);
      expect(actField.options.some((o) => o.value === "open-shop")).toBe(false);
    }
  });
});

test("the words of a step follow what it asks for until the author writes their own", () => {
  const blank = QUEST_KIND.template("x") as unknown as { steps: QuestStep[] },
    step = blank.steps[0]!,
    hangar = stepInWords({ ...step, place: "keystone.h1" } as QuestStep, step);
  expect(hangar.text).toBe("Visit Hangar 1");
  const own = { ...hangar, text: "Look for the crate" };
  expect(
    stepInWords({ ...own, place: "keystone.atrium" } as QuestStep, own).text,
  ).toBe("Look for the crate");
  expect(defaultQuestStep("a", "talk").text).toMatch(/^Talk to /);
});

describe("live diff and try-out", () => {
  test("summarizes semantic differences for dialogues and quests", () => {
    const live = QUESTS["quest-system-check"]! as StepQuest;
    const draft: StepQuest = {
      ...live,
      music: "27-story-v01",
      reward: { credits: 75, experience: 10 },
    };
    const diff = storyDifferences("quest", live, draft);
    expect(diff.map((d) => d.id)).toEqual(["music", "reward"]);
    const { gives: _, ...noodles } = QUESTS["hot-noodles"]! as StepQuest;
    expect(
      storyDifferences("quest", QUESTS["hot-noodles"], {
        ...noodles,
        minutes: 6,
        fails: ["fallen", "caught"],
      }),
    ).toMatchObject([
      { id: "minutes", before: "4 min", after: "6 min" },
      { id: "fails", before: "fallen", after: "caught, fallen" },
      { id: "gives", before: "1 cargo-box", after: "Nothing" },
    ]);
  });

  test("walks all four step kinds on quest-system-check and respects step.when", () => {
    const q = QUESTS["quest-system-check"]! as StepQuest;
    const first = PLAYER_PRESETS.find((p) => p.id === "first")!;
    const armed = PLAYER_PRESETS.find((p) => p.id === "armed")!;
    const tester = PLAYER_PRESETS.find((p) => p.id === "tester")!;

    // Non-tester is locked out.
    const lockedSim = createQuestTryout(q, first);
    expect(lockedSim.state).toBe("locked");

    // Armed tester can take the quest, but step 1 blocks because weapon is raised!
    const armedSim = createQuestTryout(q, armed);
    expect(armedSim.state).toBe("free");
    armedSim.take();
    expect(armedSim.state).toBe("active");
    armedSim.advanceStep();
    expect(armedSim.stepIndex).toBe(0);
    expect(armedSim.traces[0]!.badge).toBe("Held back");

    // Holstered tester walks visit -> talk -> buy -> bring (with step music) -> hand in!
    const sim = createQuestTryout(q, tester);
    sim.take();
    expect(sim.stepIndex).toBe(0);
    sim.advanceStep(); // visit
    expect(sim.stepIndex).toBe(1);
    sim.advanceStep(); // talk
    expect(sim.stepIndex).toBe(2);
    sim.advanceStep(); // buy (also adds drink-water to bag!)
    expect(sim.state).toBe("ready");
    expect(sim.activeMusic).toBe("27-story-v01");
    sim.handIn();
    expect(sim.state).toBe("done");
    expect(sim.traces[0]!.badge).toBe("Paid");
  });

  test("tries a conversation in the real TalkView shape as different player kinds", () => {
    const qm = DIALOGUES["quartermaster-keystone"]!;
    const regular = {
      ...PLAYER_PRESETS.find((p) => p.id === "regular")!,
      notes: { met: 1, "locker-stock-news": 1 },
    };
    const tryRegular = createDialogueTryout(
      qm,
      "keystone.orion-quartermaster",
      regular,
    );
    const viewRegular = tryRegular.view()!;
    const lockerLocked = viewRegular.choices.find((c) =>
      c.text.includes("good locker"),
    );
    expect(lockerLocked?.locked).toMatch(/100 Orion Crest/);

    const bye = viewRegular.choices.find((c) => c.kind === "leave")!;
    tryRegular.choose(bye.n);
    expect(tryRegular.ended).toBe(true);
  });

  test("tries a reaction across signals and time", () => {
    const rx = REACTIONS["raised-weapon"]!;
    const armed = PLAYER_PRESETS.find((p) => p.id === "armed")!;
    const sim = createBehaviourTryout(rx, armed);
    expect(sim.state).toBe("calm");
    sim.signal("weapon-seen");
    expect(sim.state).toBe("told");
    sim.signal("weapon-lowered");
    expect(sim.state).toBe("watched");
  });
});

test("a new opening is one change, not one for each opening below it", () => {
  const before = DIALOGUES["general-keystone"]!,
    entries = [
      ...before.entries.slice(0, 2),
      { when: { is: "tester" as const }, go: "hello" },
      ...before.entries.slice(2),
    ];
  const added = storyDifferences("dialogue", before, { ...before, entries });
  expect(added.map((c) => [c.id, c.before])).toEqual([
    ["entries.2", undefined],
  ]);
  const gone = storyDifferences("dialogue", { ...before, entries }, before);
  expect(gone.map((c) => [c.id, c.after])).toEqual([["entries.2", undefined]]);
});

describe("quest board and audit helpers", () => {
  test("lays out all shipped stories with offer/finish and talk-step edges and clean checks", () => {
    const stories = {
      dialogues: new Map(Object.entries(DIALOGUES)),
      quests: new Map(Object.entries(QUESTS)),
      behaviours: new Map(Object.entries(REACTIONS)),
    };
    const issues = storySetIssues(stories);
    expect(issues).toEqual([]);

    const all = storyBoardGraph(stories, issues, "all");
    expect(all.nodes.length).toBe(
      stories.dialogues.size + stories.quests.size + stories.behaviours.size,
    );
    expect(
      all.edges.some(
        (e) =>
          e.from === "dialogue:general-keystone" &&
          e.to === "quest:find-your-feet" &&
          e.label === "Give & finish",
      ),
    ).toBe(true);
    expect(
      all.edges.some(
        (e) =>
          e.from === "quest:find-your-feet" &&
          e.to === "dialogue:freight-keystone" &&
          e.label === "Talk step",
      ),
    ).toBe(true);

    const linked = storyBoardGraph(stories, issues, "linked");
    expect(linked.nodes.length).toBeLessThan(all.nodes.length);
    expect(linked.nodes.some((n) => n.id === "dialogue:freight-keystone")).toBe(
      true,
    );
    expect(linked.nodes.some((n) => n.id === "dialogue:food-keystone")).toBe(
      false,
    );

    const rows = storyAuditTraces(stories, issues, () => {});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.badge).toBe("All clean");
  });

  test("marks dead-end dialogue nodes and unoffered quests on graphs", () => {
    const broken = {
      ...DIALOGUES["general-keystone"]!,
      nodes: {
        ...DIALOGUES["general-keystone"]!.nodes,
        trap: {
          text: "Stuck forever.",
          choices: [
            { id: "stay", kind: "say" as const, text: "Stay", go: "trap" },
          ],
        },
      },
      entries: [
        { when: { is: "remembers" as const, key: "stuck" }, go: "trap" },
        ...DIALOGUES["general-keystone"]!.entries,
      ],
    };
    const stories = {
      dialogues: new Map([["general-keystone", broken]]),
      quests: new Map([["patrol-federation", QUESTS["patrol-federation"]!]]),
      behaviours: new Map(),
    };
    const issues = storySetIssues(stories);
    const dlgGraph = dialogueGraph(
      broken,
      [],
      { kind: "story" },
      undefined,
      issues.filter((i) => i.kind === "dialogue"),
    );
    const trapNode = dlgGraph.nodes.find((n) => n.id === "node:trap");
    expect(trapNode?.invalid).toBe(true);
    expect(trapNode?.badge?.label).toBe("Dead end");

    const board = storyBoardGraph(stories, issues, "all");
    const patrolCard = board.nodes.find(
      (n) => n.id === "quest:patrol-federation",
    );
    expect(patrolCard?.badge?.label).toBe("Not offered");
  });
});
