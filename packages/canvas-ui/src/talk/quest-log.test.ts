import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as phoneLayout from "../phone";
import { kitFixture, touchScreen } from "../kit/test-fixture";
import type { LeadView } from "./knowledge";
import { createQuestLog, type QuestLogView, type QuestView } from "./quest-log";
import { drawNextStep } from "./next-step";
import {
  drawQuestTracker,
  lessonKeys,
  questNumbers,
  questRevision,
} from "./quest-tracker";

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
  // Far away the autopilot is the first thing to know.
  expect(does({ fly: "Fly there", call: true }).slice(0, 2)).toEqual([
    "Fly there",
    "Call the station",
  ]);
  // At the berth nothing is left to fly.
  expect(does({ docked: true, held: true })).toEqual(["Leave the helm"]);
  // Docking control lets go at any flight key, so they are not named while it flies.
  expect(does({ control: "offered" })).toContain("Dock for me");
  expect(does({ control: "flies" })).toEqual(["Look inside"]);
  // Nor while the station takes the ship down to its hangar.
  expect(does({ held: true })).toEqual([]);
});
it("shows on a wide screen the next step of the job that leads, and lets go of it", () => {
  const act = {
      ...{ follow: vi.fn(), choose: vi.fn(), toggleMore: vi.fn() },
      more: false,
    },
    jobs = [
      quest("a", { steps: [{ text: "Second", done: false }] }),
      quest("b", {
        leads: true,
        routeLength: "190 m",
        steps: [
          { text: "Done before", done: true },
          { text: "Go there", done: false },
          { text: "What comes after", done: false },
        ],
      }),
      quest("c", { tracked: false }),
    ];
  let high = 0;
  kit.ui.draw = () =>
    void (high = drawNextStep(
      kit.ui,
      { x: 400, y: 10, w: 260, h: 0 },
      jobs,
      3,
      [],
      act,
    ));
  again();
  expect(high).toBeGreaterThan(80);
  expect(words).toEqual(
    expect.arrayContaining([
      "Go there",
      "QUEST B",
      "190 m",
      "Second",
      "1 more",
    ]),
  );
  // Of the other one no name, and nothing that is done or comes later.
  for (const word of ["QUEST A", "Done before", "What comes after"])
    expect(words).not.toContain(word);
  kit.click("tracker-a");
  expect(act.choose).toHaveBeenCalledWith("a");
  kit.click("tracker-more");
  expect(act.toggleMore).toHaveBeenCalled();
  // With the keys every control is there.
  kit.ui.keyboard = true;
  again();
  kit.click("tracker-eye-b");
  expect(act.follow).toHaveBeenCalledWith("b");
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
  const others = [
    // One that is not followed is named under the cards.
    questRevision([quest("a", step(1)), quest("b", { tracked: false })]),
    questRevision([]),
    questRevision([quest("a", step(2))]),
    questRevision([
      quest("a", { ...step(1), leads: true, routeLength: "50 m" }),
    ]),
    questRevision([quest("a", { ...step(1), leftS: 9.5 })]),
    questRevision([quest("a", step(1))], {
      title: "New quest",
      detail: "Walk",
      until: 1,
    }),
  ];
  expect(new Set([a, ...others]).size).toBe(7);
  // The way and the clock run: they change their own line, not the whole picture.
  const running = (of: { routeLength?: string; leftS?: number }) => {
      const all = [quest("a", { ...step(1), leads: true, ...of })];
      return [questRevision(all), questNumbers(all)];
    },
    ways = [running({ routeLength: "50 m" }), running({ routeLength: "40 m" })],
    clocks = [9.5, 9.1, 8.9].map((leftS) => running({ leftS }));
  expect(ways[0]![0]).toBe(ways[1]![0]);
  expect(ways[0]![1]).not.toBe(ways[1]![1]);
  expect(new Set(clocks.map(([whole]) => whole)).size).toBe(1);
  expect(clocks[0]![1]).toBe(clocks[1]![1]);
  expect(clocks[1]![1]).not.toBe(clocks[2]![1]);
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

const lead = (id: string, more: Partial<LeadView> = {}): LeadView => ({
  id,
  name: `Lead ${id}`,
  kind: "danger",
  state: "open",
  text: "Go and look.",
  area: "An area of 6 km",
  facts: [
    {
      id: "f",
      text: "They wait.",
      source: "Heard",
      when: "now",
      sure: "rumour",
    },
  ],
  missing: 1,
  tracked: false,
  map: true,
  ...more,
});
it("keeps open, leads, knowledge and finished apart, each with its own keys", () => {
  const trackLead = vi.fn();
  Object.assign(act, { trackLead });
  view = {
    ...view,
    quests: [quest("a"), quest("b", { tracked: false })],
    leads: [lead("x"), lead("y", { state: "crossed" })],
    topics: [
      {
        id: "t",
        name: "Ice",
        kind: "danger",
        facts: lead("x").facts,
        lead: "x",
      },
    ],
  };
  again();
  expect(words).toEqual(expect.arrayContaining(["Followed", "Not followed"]));
  expect(words).not.toContain("LEAD X");
  // The eye follows without choosing the row.
  kit.click("quest-eye-b");
  expect(act.track).toHaveBeenCalledWith("b");
  kit.click("quest-tab-knowledge");
  again();
  expect(words).toContain("They wait.");
  kit.click("quest-topic-lead");
  again();
  expect(words).toContain("LEAD X");
  kit.click("quest-lead-track");
  expect(trackLead).toHaveBeenCalledWith("x");
  kit.click("quest-tab-finished");
  again();
  expect(words).toContain("Nothing finished yet");
});
it("identifies the base reward in history even when the daily bonus changed the payout", () => {
  view = {
    ...view,
    past: [
      {
        ...quest("first"),
        state: "done",
        when: "just now",
        times: 1,
        reward: { money: [], items: [], experience: 40 },
      },
    ],
  };
  again();
  kit.click("quest-tab-finished");
  again();
  expect(words).toContain("40 XP");
  expect(words).toContain("Base reward");
});
it("follows, stops and chooses on the screen itself, and lets clicks through without that", () => {
  const follow = vi.fn(),
    choose = vi.fn(),
    draw = (on: boolean, more: boolean) => {
      kit.ui.draw = () =>
        void drawQuestTracker(
          kit.ui,
          { x: 0, y: 0, w: 260, h: 0 },
          [quest("a"), quest("b", { tracked: false })],
          3,
          [],
          on ? { follow, choose, more, toggleMore() {} } : undefined,
        );
      again();
    };
  draw(false, true);
  expect(kit.ui.hits.filter((h) => h.id.startsWith("tracker-"))).toEqual([]);
  draw(true, false);
  expect(words).toContain("1 more");
  kit.click("tracker-eye-a");
  kit.click("tracker-a");
  draw(true, true);
  kit.click("tracker-eye-b");
  expect(follow.mock.calls).toEqual([["a"], ["b"]]);
  expect(choose).toHaveBeenCalledWith("a");
});

it("keeps hand-in instructions and the countdown in phone detail with a long location", () => {
  touchScreen();
  const phone = kitFixture(360, 640),
    log = createQuestLog(() => view, act);
  phone.ui.phone = phoneLayout;
  phone.ui.phonePage = true;
  phone.ui.ctx.fillText = (word) => void words.push(word);
  view = {
    ...view,
    quests: [
      quest("patrol", {
        ready: true,
        leftS: 37,
        place: "The supplies counter at the far end of the freight concourse",
        station: "Keystone",
        steps: [{ text: "Fly the patrol", done: true, of: 4 }],
      }),
    ],
  };
  phone.ui.draw = () => log.draw(phone.ui);
  phone.paint();
  phone.click("quest-row-patrol");
  words = [];
  phone.paint();
  expect(phone.has("quest-row-patrol")).toBe(false);
  expect(words).toEqual(
    expect.arrayContaining([
      "0:37 left",
      "Report to GORAN",
      "4 / 4",
      "Rewards",
    ]),
  );
  expect(phone.find("quest-show").rect.h).toBeGreaterThanOrEqual(44);
  phone.click("quest-show");
  expect(act.show).toHaveBeenCalledWith("patrol");
  log.close();
  phone.paint();
  expect(phone.has("quest-row-patrol")).toBe(true);
  expect(act.close).not.toHaveBeenCalled();
});
