import { afterEach, describe, expect, test, vi } from "vitest";
import { createDeveloperCanvas } from "@sidereal/canvas-ui/developer";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import { stableStringify } from "@sidereal/sim/layout-geometry";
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

    // Add a new line, undo and redo.
    const addLineHit = ui.hits.find(
      (h) => h.id === "developer-stories-tools-add-line",
    );
    expect(addLineHit).toBeDefined();
    addLineHit!.action?.();
    expect(room.steps().undo?.label).toMatch(/Add line/);
    room.steps().undo!.run();
    expect(room.steps().redo?.label).toMatch(/Add line/);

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
});
