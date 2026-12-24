import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { createQuestLog, type QuestLogView, type QuestView } from "./quest-log";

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
