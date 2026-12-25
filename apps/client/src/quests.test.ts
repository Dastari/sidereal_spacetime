import { npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation } from "@sidereal/sim/station-structure";
import { beforeEach, expect, it, vi } from "vitest";
import { createQuests, roomOf, type QuestHost } from "./quests";

const station = { stationId: "s", planId: "keystone", planRevision: 1 };
const at = npcPlaces(hostedStation(station)!).get("keystone.general")!;
const here = { station, deck: at.deck, x: at.faces[0], y: at.faces[1] };
const reward = {
  credits: 200,
  chitsOf: "federation",
  chits: 15,
  experience: 60,
  items: [
    { item: "medkit", count: 2 },
    { item: "gone", count: 1 },
  ],
};
const row = (questId: string, more = {}) => ({
  questId,
  name: `Quest ${questId}`,
  summary: "Help {person:keystone.general} with {item:medkit}.",
  giver: "keystone.general",
  level: 1,
  reward,
  state: "active",
  steps: [{ text: "Walk", done: false, have: 0, of: 0 }],
  leadsTo: "place:keystone.atrium",
  music: "",
  ...more,
});
let rows: ReturnType<typeof row>[],
  work: { npcId: string; name: string; ready: boolean }[] = [],
  kept: Record<string, string>,
  spot: typeof here | undefined;
const abandonQuest = vi.fn(async () => {}),
  setMusic = vi.fn(),
  host = {
    connection: () =>
      ({
        isActive: true,
        reducers: { abandonQuest },
        db: {
          ownQuests: { iter: () => rows },
          ownStationWork: { iter: () => work },
        },
      }) as never,
    spot: () => spot,
    guide: vi.fn(),
    setMusic,
    failed: vi.fn(),
    changed: vi.fn(),
  } satisfies QuestHost;
/** The actions that the log hands to its window. */
let log: any;
vi.mock("@sidereal/canvas-ui/talk", async (original) => ({
  ...(await original<object>()),
  createQuestLog: (read: unknown, actions: object) =>
    (log = { read, ...actions }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  rows = [row("a"), row("b", { state: "ready", leadsTo: "" })];
  kept = {};
  spot = here;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept[k] ?? null,
    setItem: (k: string, v: string) => (kept[k] = v),
  });
});

it("shows what can be handed in first, and the same list until something changes", () => {
  const quests = createQuests(host),
    list = quests.read();
  expect(list.map((q) => [q.id, q.ready, q.tracked, q.way])).toEqual([
    ["b", true, true, false],
    ["a", false, true, true],
  ]);
  expect(quests.read()).toBe(list);
  rows = [rows[0]!];
  expect(quests.read()).toHaveLength(1);
});
it("gives a quest up one time", async () => {
  createQuests(host).open(() => {});
  log.abandon("a");
  log.abandon("b");
  expect(log.read().pending).toBe(true);
  await new Promise((done) => setTimeout(done));
  expect(abandonQuest.mock.calls).toEqual([[{ questId: "a" }]]);
  expect(log.read().pending).toBe(false);
});
it("finds the room of a place and of a person, on this station only", () => {
  expect(roomOf("place:keystone.atrium", here)).toBe("atrium");
  expect(roomOf("person:keystone.general", here)).toBeTruthy();
  expect(roomOf("place:other.atrium", here)).toBeUndefined();
  expect(roomOf("place:keystone.nowhere", here)).toBeUndefined();
  expect(roomOf("place:keystone.atrium", undefined)).toBeUndefined();
  expect(roomOf("", here)).toBeUndefined();
});
it("projects tracked station map pins and fires the quest music call point only on change", () => {
  rows = [
    row("a", { leadsTo: "place:keystone.atrium", music: "27-story-v01" }),
    row("b", { leadsTo: "place:keystone.atrium", state: "ready", music: "" }),
  ];
  const quests = createQuests(host);
  quests.read();
  quests.read();
  expect(setMusic.mock.calls).toEqual([["27-story-v01"]]);
  expect(quests.pins()).toEqual([
    { room: "atrium", name: "Quest b", ready: true },
  ]);
  rows = [];
  quests.read();
  expect(setMusic.mock.calls).toEqual([["27-story-v01"], [undefined]]);
  expect(quests.pins()).toEqual([]);
});
it("lists each person with work once, marks them, and lights the way to them", () => {
  work = [
    { npcId: "keystone.general", name: "Find your feet", ready: false },
    { npcId: "keystone.freight", name: "One signature short", ready: false },
    { npcId: "keystone.freight", name: "Short weight", ready: true },
  ];
  const quests = createQuests(host);
  expect([...quests.marks()]).toEqual([
    ["keystone.general", false],
    ["keystone.freight", true],
  ]);
  quests.open(() => {});
  const views = log.read().work;
  expect(views).toHaveLength(2);
  expect(views).toContainEqual(
    expect.objectContaining({
      id: "work:keystone.freight",
      place: "Freight exchange",
      way: true,
    }),
  );
  log.visit("work:keystone.freight");
  expect(host.guide).toHaveBeenCalledWith("exchange");
  work = [];
  expect(quests.marks().size).toBe(0);
});
