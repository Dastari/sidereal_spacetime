import { afterEach, describe, expect, test, vi } from "vitest";
import { createDeveloperCanvas } from "@sidereal/canvas-ui/developer";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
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

  test("loads authored dialogues and reactions, adds a line, supports undo/redo, and opens real talk preview", async () => {
    const ui = createDeveloperCanvas(stubCanvas());
    ui.fluid = true;
    const saveDefinition = vi.fn(async () => ({}));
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
                kind === "dialogue" ? DIALOGUES[id]! : REACTIONS[id]!,
              ),
            },
          ],
        }),
      saveDefinition,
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
    expect(room.any()).toBe(true);

    ui.draw = () => room.draw({ x: 0, y: 0, w: 1440, h: 860 });
    const paint = () => {
      ui.fluid = true;
      ui.invalidate();
      ui.paint();
    };
    paint();

    // Add a new line via toolbar button, then undo and redo.
    const addLineHit = ui.hits.find(
      (h) => h.id === "developer-stories-tools-add-line",
    );
    expect(addLineHit).toBeDefined();
    addLineHit!.action?.();
    expect(room.steps().undo?.label).toMatch(/Add line/);

    room.steps().undo!.run();
    expect(room.steps().redo?.label).toMatch(/Add line/);
    room.steps().redo!.run();

    // Open the real TalkWindow via "Talk to them now".
    paint();
    const talkHit = ui.hits.find(
      (h) => h.id === "developer-stories-tools-talk-now",
    );
    expect(talkHit).toBeDefined();
    talkHit!.action?.();
    paint();

    // Real TalkWindow renders its choices and leave button!
    expect(ui.hits.some((h) => h.id === "talk-leave")).toBe(true);
    expect(ui.hits.some((h) => h.id.startsWith("talk-choice-"))).toBe(true);

    // Pressing Escape / stop closes the preview cleanly.
    expect(room.stop()).toBe(true);
    paint();
    expect(ui.hits.some((h) => h.id === "talk-leave")).toBe(false);

    room.close();
    ui.dispose();
  });
});
