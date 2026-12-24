import { npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation } from "@sidereal/sim/station-structure";
import { beforeEach, expect, it, vi } from "vitest";
import {
  createQuests,
  offerView,
  rewardView,
  roomOf,
  type QuestHost,
} from "./quests";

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
  ...more,
});
let rows: ReturnType<typeof row>[],
  kept: Record<string, string>,
  spot: typeof here | undefined;
const abandonQuest = vi.fn(async () => {}),
  host = {
    connection: () =>
      ({
        isActive: true,
        reducers: { abandonQuest },
        db: { ownQuests: { iter: () => rows } },
      }) as never,
    spot: () => spot,
    guide: vi.fn(),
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
it("remembers in this browser which quests are not followed", () => {
  const quests = createQuests(host);
  quests.open(() => {});
  log.track("a");
  expect(quests.read().find((q) => q.id === "a")!.tracked).toBe(false);
  expect(
    createQuests(host)
      .read()
      .find((q) => q.id === "a")!.tracked,
  ).toBe(false);
  log.track("a");
  expect(quests.read().every((q) => q.tracked)).toBe(true);
  vi.stubGlobal("localStorage", undefined);
  expect(createQuests(host).read()).toHaveLength(2);
});
it("lights the way and gets out of it", () => {
  const close = vi.fn();
  createQuests(host).open(close);
  log.show("b");
  expect(host.guide).not.toHaveBeenCalled();
  log.show("a");
  expect(host.guide).toHaveBeenCalledWith("atrium");
  expect(close).toHaveBeenCalled();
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
it("says what it pays, without things this client does not know", () => {
  expect(rewardView(reward)).toMatchObject({
    money: [
      { currency: "credits", amount: 200 },
      { currency: "chits:federation", amount: 15 },
    ],
    experience: 60,
    items: [{ definition: { id: "medkit" }, count: 2 }],
  });
  const none = { credits: 0, chitsOf: "", chits: 0, experience: 0, items: [] };
  expect(rewardView(none).money).toEqual([]);
  expect(
    offerView({ ...row("a"), steps: ["Walk"], repeatMinutes: 0 }, host),
  ).toMatchObject({ repeat: "One time", steps: ["Walk"] });
  expect(
    offerView({ ...row("a"), steps: [], repeatMinutes: 1440 }, host).repeat,
  ).toBe("Again after 24 h");
});
