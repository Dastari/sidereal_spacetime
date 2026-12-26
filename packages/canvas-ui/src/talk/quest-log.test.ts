import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import {
  createQuestLog,
  drawQuestTracker,
  lessonKeys,
  questRevision,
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
it("formats giver names in capitals and keeps the row unclipped on phone widths", () => {
  expect(words).toContain("Report to GORAN");
  const phone = kitFixture(390, 844);
  const phoneWords: string[] = [];
  phone.ui.ctx.fillText = (text) => void phoneWords.push(text);
  const single: QuestLogView = {
    quests: [quest("a")],
    limit: 10,
    pending: false,
    connected: true,
  };
  const log = createQuestLog(() => single, act);
  phone.ui.draw = () => log.draw(phone.ui);
  phone.paint();
  const rowHit = phone.ui.hits.find((h) => h.id === "quest-row-a");
  expect(rowHit?.rect.h).toBe(62);
  phone.click("quest-abandon");
  phoneWords.length = 0;
  phone.paint();
  expect(phoneWords).toContain("Confirm");
});
it("shows the keys of the moment under the first job, and under nothing else", () => {
  const track = (lesson: boolean, helm: boolean) => {
    kit.ui.draw = () =>
      void drawQuestTracker(
        kit.ui,
        { x: 0, y: 0, w: 220, h: 0 },
        [quest("a", { lesson })],
        1,
        lessonKeys({ helm, deck: true }),
      );
    again();
    return words;
  };
  expect(track(true, false)).toEqual(expect.arrayContaining(["W", "Walk"]));
  expect(track(true, true)).toEqual(
    expect.arrayContaining(["Turn", "Look outside"]),
  );
  expect(track(false, false)).not.toContain("Walk");
  const does = (more: object) =>
    lessonKeys({ helm: true, deck: false, ...more }).map(([, what]) => what);
  expect(does({ call: true })).toContain("Call the station");
  expect(does({})).not.toContain("Call the station");
  // At the berth nothing is left to fly.
  expect(does({ docked: true, held: true })).toEqual(["Leave the helm"]);
  // Docking control lets go at any flight key, so they are not named while it flies.
  expect(does({ control: "offered" })).toContain("Dock for me");
  expect(does({ control: "flies" })).toEqual(["Look inside"]);
  // Nor while the station takes the ship down to its hangar.
  expect(does({ held: true })).toEqual([]);
});
it("says a whole step beside its count at the edge of the screen", () => {
  const text = "Leave the last glass in the East gallery and wait";
  kit.ui.draw = () =>
    void drawQuestTracker(kit.ui, { x: 0, y: 0, w: 220, h: 0 }, [
      quest("a", { steps: [{ text, done: false, have: 8, of: 15 }] }),
    ]);
  again();
  expect(words.join(" ")).toContain(text);
});

it("shows an idea as one quiet line without a name, and paints it again when it changes", () => {
  const idea = (text: string) =>
    quest("idea", { idea: true, name: "NAME", steps: [{ text, done: false }] });
  kit.ui.draw = () =>
    void drawQuestTracker(kit.ui, { x: 0, y: 0, w: 260, h: 0 }, [
      idea("You could mine"),
    ]);
  again();
  expect([...new Set(words)]).toEqual(["You could mine"]);
  expect(questRevision([idea("one")])).not.toBe(questRevision([idea("two")]));
});
it("is painted again for a new quest, a step, a clock and a notice, and for nothing else", () => {
  const step = (have: number) => ({
      steps: [{ text: "Walk", done: false, have, of: 4 }],
    }),
    a = questRevision([quest("a", step(1))]);
  expect(questRevision([quest("a", step(1))])).toBe(a);
  expect(
    questRevision([quest("a", step(1)), quest("b", { tracked: false })]),
  ).toBe(a);
  const others = [
    questRevision([]),
    questRevision([quest("a", step(2))]),
    questRevision([quest("a", { ...step(1), leftS: 9.5 })]),
    questRevision([quest("a", { ...step(1), leftS: 8.5 })]),
    questRevision([quest("a", step(1))], {
      title: "New quest",
      detail: "Walk",
      until: 1,
    }),
  ];
  expect(new Set([a, ...others]).size).toBe(6);
});
it("shows who has work here, also without a quest, and leads there", () => {
  const visit = vi.fn();
  Object.assign(act, { visit });
  view = {
    ...view,
    quests: [],
    work: [
      { id: "work:x", name: "Boxes", giver: "Goran", place: "Pier", way: true },
    ],
  };
  again();
  expect(words).toContain("Work on this station");
  kit.click("quest-visit");
  expect(visit).toHaveBeenCalledWith("work:x");
});
it("names a set once and keeps the names of other goods", () => {
  const items = (...names: string[]) =>
    names.map((name) => ({
      definition: {
        id: name,
        name,
        width: 1,
        height: 1,
        massKg: 1,
        assetId: "",
      },
      count: 1,
    }));
  const pays = (...names: string[]) => {
    view = {
      ...view,
      quests: [quest("a", { reward: { money: [], items: items(...names) } })],
    };
    again();
  };
  pays(
    "Nightshift pack",
    "Nightshift helmet",
    "Nightshift boots",
    "Nightshift belt",
  );
  expect(words).toContain("NIGHTSHIFT · 4 pieces");
  expect(words).not.toContain("NIGHTSHIFT BELT");
  pays("Nightshift pack", "Nightshift helmet", "Nightshift boots", "Medkit");
  expect(words).toContain("MEDKIT");
  expect(words.join()).not.toContain("pieces");
});
