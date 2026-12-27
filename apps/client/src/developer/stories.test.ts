import { afterEach, describe, expect, test, vi } from "vitest";
import { createDeveloperCanvas } from "@sidereal/canvas-ui/developer";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import { DEFINITION_KIND_SPECS } from "@sidereal/sim/content-definitions";
import { createStoriesRoom } from "./stories";
import type { DefinitionCalls } from "./definitions";

function stubCanvas(w = 1440, h = 860) {
  const noop = () => {};
  const ctx = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      Reflect.get(target, key) ??
      (key === "measureText"
        ? (v: string) => ({ width: v.length * 7 })
        : /^create.*Gradient$/.test(String(key))
          ? () => ({ addColorStop: noop })
          : noop),
    set: (target, key, val) => Reflect.set(target, key, val),
  });
  const canvas = {
    width: w,
    height: h,
    clientWidth: w,
    clientHeight: h,
    style: { cursor: "" },
    dataset: {},
    closest: () => null,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: w,
      height: h,
      right: w,
      bottom: h,
    }),
    focus: noop,
    setPointerCapture: noop,
    hasPointerCapture: () => true,
    releasePointerCapture: noop,
    getContext: () => ctx,
    setAttribute: noop,
    addEventListener: noop,
    removeEventListener: noop,
  };
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    addEventListener: noop,
    removeEventListener: noop,
  });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    activeElement: canvas,
    addEventListener: noop,
    removeEventListener: noop,
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", noop);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  return canvas as unknown as HTMLCanvasElement;
}

describe("createStoriesRoom", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("loads conversations, quests, and reactions; edits with undo; previews talk and quest steps", async () => {
    const ui = createDeveloperCanvas(stubCanvas());
    const playMusic = vi.fn();
    const stopMusic = vi.fn();
    const calls: DefinitionCalls = {
      definitionKinds: async () =>
        JSON.stringify([
          {
            kind: "dialogue",
            may: ["definition.read", "definition.write", "definition.publish"],
            count: 1,
            drafts: 0,
          },
          {
            kind: "quest",
            may: ["definition.read", "definition.write", "definition.publish"],
            count: 1,
            drafts: 0,
          },
          {
            kind: "behaviour",
            may: ["definition.read", "definition.write", "definition.publish"],
            count: 1,
            drafts: 0,
          },
        ]),
      definitions: async ({ kind }) =>
        JSON.stringify(
          kind === "dialogue"
            ? [
                {
                  id: "general-keystone",
                  revision: "0",
                  latest: 0,
                  current: 0,
                  published: stableStringify(DIALOGUES["general-keystone"]!),
                },
              ]
            : kind === "quest"
              ? [
                  {
                    id: "quest-system-check",
                    revision: "0",
                    latest: 0,
                    current: 0,
                    published: stableStringify(QUESTS["quest-system-check"]!),
                  },
                ]
              : [
                  {
                    id: "raised-weapon",
                    revision: "0",
                    latest: 0,
                    current: 0,
                    published: stableStringify(REACTIONS["raised-weapon"]!),
                  },
                ],
        ),
      definition: async ({ kind, id }) =>
        JSON.stringify({
          past: [
            {
              revision: 0,
              retired: false,
              by: "The game",
              micros: "0",
              payload: stableStringify(
                kind === "dialogue"
                  ? DIALOGUES[id]!
                  : kind === "quest"
                    ? QUESTS[id]!
                    : REACTIONS[id]!,
              ),
            },
          ],
        }),
      saveDefinition: async () => ({}),
      discardDefinition: async () => ({}),
      publishDefinition: async () => ({}),
      retireDefinition: async () => ({}),
    };

    const room = createStoriesRoom(ui, {
      ask: async (q) => JSON.parse(await q(calls)),
      choose: () => {},
      music: {
        listMusic: () => [
          {
            id: "27-story-v01",
            title: "Story Beat",
            tag: "Story",
            seconds: 90,
          },
        ],
        playMusic,
        stopMusic,
      },
      still: () => true,
    });

    room.open();
    await new Promise((r) => setTimeout(r, 20));
    expect(room.any()).toBe(true);

    ui.draw = () => room.draw({ x: 0, y: 0, w: 1440, h: 860 });
    const paint = () => {
      ui.fluid = true;
      ui.invalidate();
      ui.paint();
    };
    paint();

    // Add a new page, undo and redo.
    const addLineHit = ui.hits.find(
      (h) => h.id === "developer-stories-tools-add-line",
    );
    expect(addLineHit).toBeDefined();
    addLineHit!.action?.();
    expect(room.steps().undo?.label).toMatch(/Add page/);
    room.steps().undo!.run();
    expect(room.steps().redo?.label).toMatch(/Add page/);

    // Switch to the real quest in the outliner and add a step + try it out.
    const questCmd = room
      .commands()
      .find((c) => c.id === "story-quest-quest-system-check");
    expect(questCmd).toBeDefined();

    // Open "Talk to them now" and verify graph zoom, traces, and publish stay above TalkWindow.
    const talkHit = ui.hits.find(
      (h) => h.id === "developer-stories-tools-talk-now",
    );
    expect(talkHit).toBeDefined();
    talkHit!.action?.();
    paint();
    paint();
    const talkLeave = ui.hits.find((h) => h.id === "talk-leave");
    const zoomIn = ui.hits.find((h) => h.id === "developer-stories-graph-in");
    const publishHit = ui.hits.find(
      (h) => h.id === "developer-stories-publish",
    );
    expect(talkLeave).toBeDefined();
    expect(zoomIn).toBeDefined();
    expect(zoomIn!.rect.y + zoomIn!.rect.h).toBeLessThan(talkLeave!.rect.y);
    if (publishHit)
      expect(publishHit.rect.y + publishHit.rect.h).toBeLessThan(
        talkLeave!.rect.y,
      );
    expect(room.stop()).toBe(true);
    paint();

    questCmd!.run();
    paint();

    const addStepHit = ui.hits.find(
      (h) => h.id === "developer-stories-tools-add-step",
    );
    expect(addStepHit).toBeDefined();
    addStepHit!.action?.();
    expect(room.steps().undo?.label).toMatch(/Add step/);
    room.steps().undo!.run();

    // Start quest try-out and pick Tester preset.
    paint();
    const tryQuest = ui.hits.find(
      (h) => h.id === "developer-stories-tools-try-quest",
    );
    expect(tryQuest).toBeDefined();
    tryQuest!.action?.();
    paint();
    const testerChip = ui.hits.find(
      (h) => h.id === "developer-stories-tryout-chip-tester",
    );
    expect(testerChip).toBeDefined();
    testerChip!.action?.();
    paint();
    expect(
      ui.hits.some((h) => h.id === "developer-stories-tryout-act-take"),
    ).toBe(true);

    room.close();
    ui.dispose();
  });

  test("opens the Quest board, jumps via Used by to exact dialogue node, and jumps from a check finding", async () => {
    const ui = createDeveloperCanvas(stubCanvas());
    const brokenGeneral = {
      ...DIALOGUES["general-keystone"]!,
      nodes: {
        ...DIALOGUES["general-keystone"]!.nodes,
        orphan: {
          text: "Unreachable line.",
          choices: [
            { id: "bye", kind: "leave" as const, text: "Bye.", go: "end" },
          ],
        },
      },
    };
    const calls: DefinitionCalls = {
      definitionKinds: async () =>
        JSON.stringify([
          {
            kind: "dialogue",
            may: ["definition.read", "definition.write"],
            count: 2,
            drafts: 0,
          },
          {
            kind: "quest",
            may: ["definition.read", "definition.write"],
            count: 2,
            drafts: 0,
          },
          {
            kind: "behaviour",
            may: ["definition.read", "definition.write"],
            count: 1,
            drafts: 0,
          },
        ]),
      definitions: async ({ kind }) =>
        JSON.stringify(
          kind === "dialogue"
            ? [
                {
                  id: "general-keystone",
                  revision: "0",
                  latest: 0,
                  current: 0,
                  published: stableStringify(brokenGeneral),
                },
                {
                  id: "freight-keystone",
                  revision: "0",
                  latest: 0,
                  current: 0,
                  published: stableStringify(DIALOGUES["freight-keystone"]!),
                },
              ]
            : kind === "quest"
              ? [
                  {
                    id: "find-your-feet",
                    revision: "0",
                    latest: 0,
                    current: 0,
                    published: stableStringify(QUESTS["find-your-feet"]!),
                  },
                  {
                    id: "patrol-federation",
                    revision: "0",
                    latest: 0,
                    current: 0,
                    published: stableStringify(QUESTS["patrol-federation"]!),
                  },
                ]
              : [
                  {
                    id: "raised-weapon",
                    revision: "0",
                    latest: 0,
                    current: 0,
                    published: stableStringify(REACTIONS["raised-weapon"]!),
                  },
                ],
        ),
      definition: async () => JSON.stringify({ past: [] }),
      saveDefinition: async () => ({}),
      discardDefinition: async () => ({}),
      publishDefinition: async () => ({}),
      retireDefinition: async () => ({}),
    };

    const room = createStoriesRoom(ui, {
      ask: async (q) => JSON.parse(await q(calls)),
      choose: () => {},
      still: () => true,
    });
    room.open();
    await new Promise((r) => setTimeout(r, 20));
    ui.draw = () => room.draw({ x: 0, y: 0, w: 1440, h: 860 });
    const paint = () => {
      ui.fluid = true;
      ui.invalidate();
      ui.paint();
    };
    paint();

    // Open Quest board via toolbar toggle.
    const boardBtn = ui.hits.find(
      (h) => h.id === "developer-stories-tools-board-view",
    );
    expect(boardBtn).toBeDefined();
    boardBtn!.action?.();
    paint();

    // Board renders cards for quests and dialogues plus clickable check rows.
    const feetCard = ui.hits.find(
      (h) => h.id === "developer-stories-node-quest:find-your-feet",
    );
    expect(feetCard).toBeDefined();
    feetCard!.action?.();
    paint();

    // Click the incoming "Offers" Used-by link -> opens general-keystone right at find-your-feet-offer!
    const offerLink = ui.hits.find((h) =>
      h.id.startsWith(
        "developer-stories-link-0-incoming-dialogue-general-keystone-offers",
      ),
    );
    expect(offerLink).toBeDefined();
    offerLink!.action?.();
    paint();
    expect(
      ui.hits.some(
        (h) => h.id === "developer-stories-node-node:find-your-feet-offer",
      ),
    ).toBe(true);

    // Return to Board and click the unreachable-node check row -> jumps straight to orphan node.
    const boardCmd = room.commands().find((c) => c.id === "story-board");
    expect(boardCmd).toBeDefined();
    boardCmd!.run();
    paint();
    const orphanCheck = ui.hits.find((h) =>
      h.id.includes("general-keystone-unreachable-node"),
    );
    expect(orphanCheck).toBeDefined();
    orphanCheck!.action?.();
    paint();
    expect(
      ui.hits.some((h) => h.id === "developer-stories-node-node:orphan"),
    ).toBe(true);

    room.close();
    ui.dispose();
  });

  test("a new quest keeps its name, and its giver offers it with one press", async () => {
    const ui = createDeveloperCanvas(stubCanvas());
    const favour = {
        ...DEFINITION_KIND_SPECS.quest.template("favour"),
        giver: "keystone.gunsmith",
      },
      shared = stableStringify(DIALOGUES["guns-keystone"]!);
    const store: Record<string, Record<string, object>> = {
      quest: {
        ...Object.fromEntries(
          Object.entries(QUESTS).map(([id, quest]) => [
            id,
            { id, revision: "0", latest: 0, published: stableStringify(quest) },
          ]),
        ),
        favour: {
          id: "favour",
          revision: "0",
          latest: 0,
          published: stableStringify(favour),
        },
      },
      dialogue: {
        "guns-keystone": {
          id: "guns-keystone",
          revision: "0",
          latest: 0,
          published: shared,
        },
        "general-keystone": {
          id: "general-keystone",
          revision: "0",
          latest: 0,
          published: stableStringify(DIALOGUES["general-keystone"]!),
        },
      },
    };
    const calls = {
      definitionKinds: async () =>
        JSON.stringify(
          ["dialogue", "quest"].map((kind) => ({
            kind,
            may: ["definition.read", "definition.write", "definition.publish"],
          })),
        ),
      definitions: async ({ kind }: { kind: string }) =>
        JSON.stringify(Object.values(store[kind]!)),
      definition: async () => JSON.stringify({ past: [] }),
      saveDefinition: async (d: {
        kind: string;
        definitionId: string;
        payloadJson: string;
      }) => {
        store[d.kind]![d.definitionId] = {
          latest: 0,
          ...store[d.kind]![d.definitionId],
          id: d.definitionId,
          revision: "1",
          draft: d.payloadJson,
          draftSha256: "sha",
        };
      },
    } as unknown as DefinitionCalls;
    let picked: readonly { id: string; run: () => void }[] = [],
      room!: ReturnType<typeof createStoriesRoom>;
    const kept = new Map<string, string>();
    const enter = () => {
      room = createStoriesRoom(ui, {
        storage: {
          getItem: (key) => kept.get(key) ?? null,
          setItem: (key, value) => void kept.set(key, value),
          removeItem: (key) => void kept.delete(key),
        },
        ask: async (q) => JSON.parse(await q(calls)),
        choose: (_placeholder, items) => {
          picked = items;
        },
        still: () => true,
      });
      room.open();
    };
    enter();
    const settle = () => new Promise((r) => setTimeout(r, 20));
    await settle();
    ui.draw = () => room.draw({ x: 0, y: 0, w: 1440, h: 860 });
    const hit = (id: string) => {
      ui.fluid = true;
      ui.invalidate();
      ui.paint();
      return ui.hits.find((h) => h.id === id);
    };
    const make = (name: string) => {
      hit("developer-stories-list-add")!.action!();
      picked.find((p) => p.id === "new-quest")!.run();
      hit("developer-new-story-text")!.edit!.change(name);
      hit("developer-new-story-accept")!.action!();
    };
    make("Lost crate");
    // Leaving for another story saves it; the same name again makes a second one.
    make("Lost crate");
    await settle();
    expect(store.quest!["lost-crate"]).toMatchObject({
      draft: expect.stringContaining('"name":"Lost crate"'),
    });
    hit("developer-stories-form-tools-quest-offer")!.action!();
    await settle();
    expect(store.quest).toHaveProperty("lost-crate-2");
    expect(hit("developer-stories-node-node:lost-crate-2-offer")).toBeTruthy();
    // A conversation cannot come before the quest it speaks of, and says so.
    const said = vi.fn();
    ui.ctx.fillText = said;
    hit("developer-stories-publish");
    expect(said.mock.calls.map(([text]) => text).join(" ")).toMatch(
      "Publish the quest “LOST CRATE” first",
    );
    // It is offered now.
    room
      .commands()
      .find((c) => c.id === "story-quest-lost-crate-2")!
      .run();
    expect(hit("developer-stories-tools-add-step")).toBeTruthy();
    expect(hit("developer-stories-form-tools-quest-offer")).toBeUndefined();
    // Somebody who shares their words with others gets their own, and the others keep theirs.
    const open = (id: string) =>
      room
        .commands()
        .find((c) => c.id === `story-quest-${id}`)!
        .run();
    open("favour");
    hit("developer-stories-form-tools-quest-offer")!.action!();
    open("favour");
    await settle();
    expect(hit("developer-stories-form-tools-quest-offer")).toBeUndefined();
    expect(store.dialogue!["keystone-gunsmith"]).toMatchObject({
      draft: expect.stringContaining('"people":["keystone.gunsmith"]'),
    });
    expect(store.dialogue!["guns-keystone"]).not.toHaveProperty("draft");
    hit("developer-stories-tools-copy-story")!.action!();
    hit("developer-new-story-text")!.edit!.change("A second favour");
    hit("developer-new-story-accept")!.action!();
    open("favour");
    await settle();
    expect(
      JSON.parse((store.quest!["a-second-favour"] as { draft: string }).draft),
    ).toMatchObject({
      name: "A second favour",
      off: true,
      giver: favour.giver,
    });
    expect(store.quest!["favour"]).not.toHaveProperty("draft");
    // From the game back into the editor, it goes on where the author left.
    room.close();
    enter();
    await settle();
    expect(hit("developer-stories-fields-quest-meta-quest-name")).toBeTruthy();
    room.close();
    ui.dispose();
  });

  test("opens a scene timeline, adds cast and cues with undo, and toggles reduced motion", async () => {
    const ui = createDeveloperCanvas(stubCanvas());
    const sampleScene = {
      name: "Dock briefing",
      station: "keystone",
      room: "atrium",
      durationMs: 12000,
      cast: [
        { id: "visitor", person: "player", x: 0, y: 0, deck: 2, facing: 0 },
        {
          id: "oliver",
          person: "keystone.general",
          x: 2,
          y: 0,
          deck: 2,
          facing: Math.PI,
        },
      ],
      cues: [
        {
          id: "fade-in",
          atMs: 0,
          kind: "fade",
          to: "clear",
          durationMs: 600,
        },
        {
          id: "line-1",
          atMs: 800,
          kind: "say",
          actor: "oliver",
          text: "Welcome aboard.",
          durationMs: 2400,
        },
      ],
    };
    const calls: DefinitionCalls = {
      definitionKinds: async () =>
        JSON.stringify([
          {
            kind: "scene",
            may: ["definition.read", "definition.write", "definition.publish"],
            count: 1,
            drafts: 0,
          },
        ]),
      definitions: async () =>
        JSON.stringify([
          {
            id: "dock-briefing",
            revision: "0",
            latest: 0,
            current: 0,
            published: stableStringify(sampleScene),
          },
        ]),
      definition: async () => JSON.stringify({ past: [] }),
      saveDefinition: async () => ({}),
      discardDefinition: async () => ({}),
      publishDefinition: async () => ({}),
      retireDefinition: async () => ({}),
    };

    let picked: readonly { id: string; run: () => void }[] = [];
    const tryScene = vi.fn((_scene: unknown, done: () => void) => done());
    const room = createStoriesRoom(ui, {
      ask: async (q) => JSON.parse(await q(calls)),
      choose: (_placeholder, items) => {
        picked = items;
      },
      tryScene,
      still: () => true,
    });
    room.open();
    await new Promise((r) => setTimeout(r, 20));
    ui.draw = () => room.draw({ x: 0, y: 0, w: 1440, h: 860 });
    const paint = () => {
      ui.fluid = true;
      ui.invalidate();
      ui.paint();
    };
    paint();

    // Timeline stage and cue hits render.
    expect(
      ui.hits.some(
        (h) => h.id === "developer-stories-timeline-stage-actor-visitor",
      ),
    ).toBe(true);
    expect(
      ui.hits.some((h) => h.id === "developer-stories-timeline-cue-line-1"),
    ).toBe(true);

    // "Try in game" launches local playback when the scene is valid.
    const tryGame = ui.hits.find(
      (h) => h.id === "developer-stories-tools-scene-try-game",
    );
    expect(tryGame).toBeDefined();
    expect(tryGame!.disabled).toBeFalsy();
    tryGame!.action?.();
    expect(tryScene).toHaveBeenCalledTimes(1);
    expect(tryScene.mock.calls[0]![0]).toMatchObject({
      name: "Dock briefing",
      station: "keystone",
    });

    // Add a cast member and undo/redo it.
    const addCast = ui.hits.find(
      (h) => h.id === "developer-stories-tools-scene-add-actor",
    );
    expect(addCast).toBeDefined();
    addCast!.action?.();
    expect(room.steps().undo?.label).toMatch(/Add actor/);
    room.steps().undo!.run();
    expect(room.steps().redo?.label).toMatch(/Add actor/);
    room.steps().redo!.run();
    paint();

    // Add a speech cue via the + Cue palette.
    const addCue = ui.hits.find(
      (h) => h.id === "developer-stories-tools-scene-add-cue",
    );
    expect(addCue).toBeDefined();
    addCue!.action?.();
    const sayChoice = picked.find((p) => p.id === "cue-say");
    expect(sayChoice).toBeDefined();
    sayChoice!.run();
    expect(room.steps().undo?.label).toMatch(/Add say cue/);
    paint();

    // Toggle Reduced motion and Play/Pause cleanly.
    const reducedBtn = ui.hits.find(
      (h) => h.id === "developer-stories-tools-scene-still",
    );
    expect(reducedBtn).toBeDefined();
    reducedBtn!.action?.();
    const playBtn = ui.hits.find(
      (h) => h.id === "developer-stories-tools-scene-play",
    );
    expect(playBtn).toBeDefined();
    playBtn!.action?.();
    paint();
    playBtn!.action?.();

    room.close();
    ui.dispose();
  });
});
