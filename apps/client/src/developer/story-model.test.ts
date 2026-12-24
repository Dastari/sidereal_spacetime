import { describe, expect, test } from "vitest";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import {
  PLAYER_PRESETS,
  actionListGroups,
  behaviourGraph,
  conditionFields,
  createBehaviourTryout,
  createDialogueTryout,
  defaultAction,
  defaultCondition,
  dialogueGraph,
  speakerCandidates,
  storyCatalogues,
  storyDifferences,
  validateStory,
} from "./story-model";

describe("story catalogues and approved shelf", () => {
  test("lists real approved NPCs, items, currencies, rooms, and public factions only", () => {
    const cat = storyCatalogues();
    expect(cat.people.some((p) => p.value === "keystone.general")).toBe(true);
    expect(cat.people.some((p) => p.value === "keystone.*")).toBe(true);
    expect(cat.items.some((i) => i.value === "medkit")).toBe(true);
    expect(cat.currencies.some((c) => c.value === "credits")).toBe(true);
    expect(cat.rooms.some((r) => r.value === "atrium")).toBe(true);
    expect(cat.factions.some((f) => f.value === "federation")).toBe(true);
    // Secret factions are never exposed.
    expect(cat.factions.every((f) => !f.value.includes("shadow"))).toBe(true);
  });

  test("resolves concrete approved speakers for wildcard dialogues", () => {
    const speakers = speakerCandidates(DIALOGUES["counter-keystone"]!);
    expect(speakers.length).toBeGreaterThan(1);
    expect(speakers[0]!.value).toMatch(/^keystone\./);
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

  test("marks invalid dialogue nodes immediately when a rule is broken", () => {
    const broken = {
      ...DIALOGUES["general-keystone"]!,
      nodes: {
        ...DIALOGUES["general-keystone"]!.nodes,
        hello: {
          ...DIALOGUES["general-keystone"]!.nodes.hello!,
          text: "",
        },
      },
    };
    const issues = validateStory("dialogue", broken);
    expect(issues.length).toBeGreaterThan(0);
    const graph = dialogueGraph(broken, issues, {
      kind: "node",
      nodeId: "hello",
    });
    expect(graph.nodes.find((n) => n.id === "node:hello")?.invalid).toBe(true);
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
  test("offers only allowed conditions and builds valid defaults", () => {
    let current = defaultCondition("standing");
    const fields = conditionFields({
      prefix: "c",
      condition: current,
      issues: [],
      path: "entries.0.when",
      onChange: (next) => {
        if (next) current = next;
      },
    });
    const kindField = fields[0]!;
    expect(kindField.kind).toBe("choice");
    if (kindField.kind === "choice") {
      expect(kindField.options.some((o) => o.value === "standing")).toBe(true);
      expect(kindField.options.some((o) => o.value === "weapon-raised")).toBe(
        true,
      );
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
      expect(actField.options.some((o) => o.value === "give-money")).toBe(
        false,
      );
    }
  });
});

describe("live diff and try-out", () => {
  test("summarizes semantic differences between live and draft stories", () => {
    const live = DIALOGUES["general-keystone"]!;
    const draft = {
      ...live,
      nodes: {
        ...live.nodes,
        hello: { ...live.nodes.hello!, text: "Updated greeting, {player}." },
      },
    };
    const diff = storyDifferences("dialogue", live, draft);
    expect(diff).toEqual([
      expect.objectContaining({
        id: "nodes.hello.text",
        label: "Line hello: Text",
        after: "Updated greeting, {player}.",
      }),
    ]);
  });

  test("tries a conversation in the real TalkView shape as different player kinds", () => {
    const qm = DIALOGUES["quartermaster-keystone"]!;
    const regular = {
      ...PLAYER_PRESETS.find((p) => p.id === "regular")!,
      notes: { met: 1, "locker-stock-news": 1 },
    };
    const crest = PLAYER_PRESETS.find((p) => p.id === "crest")!;

    const tryRegular = createDialogueTryout(
      qm,
      "keystone.orion-quartermaster",
      regular,
    );
    const viewRegular = tryRegular.view()!;
    expect(viewRegular.name).toBeTruthy();
    const lockerLocked = viewRegular.choices.find((c) =>
      c.text.includes("good locker"),
    );
    expect(lockerLocked?.locked).toMatch(/100 Orion Crest/);

    const tryCrest = createDialogueTryout(
      qm,
      "keystone.orion-quartermaster",
      crest,
    );
    // Crest preset has patrol-federation ready, so it opens on patrol-federation-back or again.
    expect(tryCrest.view()).toBeDefined();
    expect(tryCrest.traces.length).toBeGreaterThan(0);

    // Choose "I have to go." on regular visitor to verify ending works cleanly.
    const bye = viewRegular.choices.find((c) => c.kind === "leave")!;
    tryRegular.choose(bye.n);
    expect(tryRegular.ended).toBe(true);
    expect(tryRegular.view()).toBeUndefined();
  });

  test("tries a reaction across signals and time", () => {
    const rx = REACTIONS["raised-weapon"]!;
    const armed = PLAYER_PRESETS.find((p) => p.id === "armed")!;
    const sim = createBehaviourTryout(rx, armed);
    expect(sim.state).toBe("calm");
    sim.signal("weapon-seen");
    expect(sim.state).toBe("told");
    sim.advance(5);
    expect(sim.state).toBe("told");
    sim.signal("weapon-lowered");
    expect(sim.state).toBe("watched");
    expect(sim.traces.length).toBeGreaterThanOrEqual(4);
  });
});
