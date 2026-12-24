import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import {
  createQuestLog,
  drawQuestTracker,
  type QuestLogView,
  type QuestView,
} from "./quest-log";

const quest = (id: string, more: Partial<QuestView> = {}): QuestView => ({
  id,
  name: `Quest ${id}`,
  level: 1,
  giver: "Goran",
  place: "Supplies",
  parts: ["Walk about."],
  steps: [{ text: `Step of ${id}`, done: false, have: 1, of: 4 }],
  reward: { money: [{ currency: "credits", amount: 5 }], items: [] },
  ready: false,
  tracked: true,
  way: true,
  ...more,
});
let kit: ReturnType<typeof kitFixture>, words: string[], view: QuestLogView;
const act = {
  track: vi.fn(),
  show: vi.fn(),
  abandon: vi.fn(),
  close: vi.fn(),
};
beforeEach(() => {
  kit = kitFixture(1600, 900);
  words = [];
  kit.ui.ctx.fillText = (text) => void words.push(text);
  view = {
    quests: [quest("a"), quest("b", { ready: true, way: false })],
    limit: 10,
    pending: false,
    connected: true,
  };
  const log = createQuestLog(() => view, act);
  kit.ui.draw = () => log.draw(kit.ui);
  kit.paint();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const again = () => {
  words = [];
  kit.paint();
};

it("shows the chosen quest and hands its orders on", () => {
  expect(words).toContain("2 of 10");
  expect(words).toContain("Report to Goran");
  kit.click("quest-track");
  kit.click("quest-show");
  expect(act.track).toHaveBeenCalledWith("a");
  expect(act.show).toHaveBeenCalledWith("a");
  kit.click("quest-row-b");
  again();
  kit.click("quest-show");
  expect(act.show).toHaveBeenCalledTimes(1);
});
it("asks before it gives a quest up", () => {
  kit.click("quest-abandon");
  expect(act.abandon).not.toHaveBeenCalled();
  again();
  expect(words).toContain("Yes, give it up");
  kit.click("quest-abandon");
  expect(act.abandon).toHaveBeenCalledWith("a");
});
it("can do nothing without a connection, and says so when there is nothing", () => {
  view = { ...view, connected: false };
  again();
  kit.click("quest-track");
  expect(act.track).not.toHaveBeenCalled();
  view = { ...view, quests: [] };
  again();
  expect(words).toContain("No quests");
});
it("follows three at most, with the step the player is at", () => {
  const at = { x: 0, y: 0, w: 260, h: 0 };
  kit.ui.draw = () =>
    void drawQuestTracker(kit.ui, at, [
      quest("a"),
      quest("b", { tracked: false }),
      quest("c", { ready: true }),
      quest("d"),
      quest("e"),
    ]);
  again();
  const names = words.filter((w) => w.startsWith("Quest "));
  expect([...new Set(names)]).toEqual(["Quest a", "Quest c", "Quest d"]);
  expect(words).toContain("1 / 4");
  expect(words.join(" ")).toContain("Report to Goran");
});
