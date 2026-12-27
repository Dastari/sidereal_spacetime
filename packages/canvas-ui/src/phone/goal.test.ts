import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import type { QuestView } from "../talk/quest-log";
import { goalLine, goalOf } from "./goal";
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
