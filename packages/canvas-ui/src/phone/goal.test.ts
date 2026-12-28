import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import type { QuestView } from "../talk/quest-log";
import { overlaps, type Rect } from "../layout";
import type { GameUIState } from "../index";
import { createPlayerControls } from "../input/controls";
import { foot } from "./foot";
import { goalLine, goalOf } from "./goal";
import { helm } from "./helm";
import { ownPlace, type Play } from "./play";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const quest = (over: Partial<QuestView>) =>
  ({
    ...{ id: "q", name: "Your first job", steps: [], parts: [] },
    ...{ ready: false, tracked: true, ...over },
  }) as unknown as QuestView;

it("shows the quest the marker leads to, never one that is not followed or only an idea", () => {
  const a = quest({ id: "a" }),
    b = quest({ id: "b", leads: true });
  expect(goalOf()).toBeUndefined();
  expect(
    goalOf([quest({ tracked: false }), quest({ idea: true })]),
  ).toBeUndefined();
  expect(goalOf([a, b])).toBe(b);
  expect(goalOf([a, quest({ tracked: false, leads: true })])).toBe(a);
});

it("says the step that is next with its count, and opens the quest log", () => {
  const f = kitFixture(390, 844),
    open = vi.fn(),
    q = quest({
      steps: [
        { text: "Dock at the station", done: true },
        { text: "Load the crates", done: false, have: 1, of: 4 },
      ] as unknown as QuestView["steps"],
    });
  const words: string[] = [];
  f.ui.ctx.fillText = (text: string) => void words.push(text);
  f.ui.draw = () =>
    void goalLine(f.ui, { x: 10, y: 100, w: 370, h: 80 }, q, open);
  f.paint();
  expect(words).toContain("Load the crates");
  expect(words).toContain("1 / 4");
  expect(words.join()).not.toContain("Dock at");
  expect(f.find("phone-goal").rect.h).toBeGreaterThanOrEqual(44);
  f.click("phone-goal");
  expect(open).toHaveBeenCalledOnce();
});

it("is there on every phone, on foot and at the helm, and never on the own ship (#2528)", () => {
  const q = quest({
    steps: [
      { text: "Go to the counter of the freight exchange", done: false },
    ] as unknown as QuestView["steps"],
  });
  for (const [w, h] of [
    [320, 568],
    [360, 640],
    [390, 844],
    [568, 320],
    [667, 375],
  ] as const)
    for (const seated of [true, false]) {
      const f = kitFixture(w, h),
        words: string[] = [];
      f.ui.ctx.fillText = (text: string) => void words.push(text);
      let at: Rect | undefined;
      const p = {
        ui: f.ui,
        controls: createPlayerControls(),
        state: {
          ...{ seated, shipHud: seated ? {} : undefined },
        } as GameUIState,
        ...{ actions: {}, menu: vi.fn(), map: vi.fn(), say: () => false },
        goal: (area: Rect) => {
          at = goalLine(f.ui, area, q, vi.fn());
        },
      } as unknown as Play;
      f.ui.draw = () => (seated ? helm(p) : foot(p));
      f.paint();
      const where = `${w} x ${h} ${seated ? "helm" : "foot"}`;
      expect(words.join(" "), where).toContain("Go to the counter");
      expect(overlaps(at!, ownPlace(f.ui)), where).toBe(false);
      for (const { id, rect } of f.ui.hits)
        if (id !== "phone-goal")
          expect(overlaps(at!, rect), `${where} ${id}`).toBe(false);
      if (h >= 568 || w > h)
        expect(
          f.ui.hits.some((x) => x.id === "phone-goal"),
          where,
        ).toBe(true);
    }
});
