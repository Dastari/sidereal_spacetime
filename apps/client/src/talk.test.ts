import { npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation } from "@sidereal/sim/station-structure";
import { beforeEach, expect, it, vi } from "vitest";
import { createTalk, type TalkHost } from "./talk";
import { talkParts } from "./talk-text";

const NPC = "keystone.orion-quartermaster";
const station = { stationId: "s", planId: "keystone", planRevision: 3 };
const npc = npcPlaces(hostedStation(station)!).get(NPC)!;
const spot = (away = 1.8) => ({
  station,
  deck: npc.deck,
  x: npc.x + (npc.faces[0] - npc.x) * away,
  y: npc.y + (npc.faces[1] - npc.y) * away,
});
const row = (serial: bigint, more = {}) => ({
  npcId: NPC,
  startedMicros: 5n,
  serial,
  text: `Node ${serial}`,
  mood: "friendly",
  choices: [
    {
      n: 1,
      kind: "ask",
      text: "Why?",
      locked: "",
      hint: "",
      hintText: "",
    },
    {
      n: 2,
      kind: "shop",
      text: "Goods",
      locked: "",
      hint: "",
      hintText: "",
    },
  ],
  shop: false,
  music: "",
  cue: "",
  ...more,
});
let rows: ReturnType<typeof row>[];
const reducers = {
    startTalk: vi.fn(async () => {}),
    chooseDialogue: vi.fn(async () => {}),
    endTalk: vi.fn(async () => {}),
  },
  host = {
    connection: () =>
      ({
        isActive: true,
        reducers,
        db: { ownDialogue: { iter: () => rows } },
      }) as never,
    spot,
    guide: vi.fn(),
    openShop: vi.fn(),
    closeShop: vi.fn(),
    failed: vi.fn(),
    asked: vi.fn(),
    still: () => true,
    changed: vi.fn(),
    music: vi.fn(),
  } satisfies TalkHost;
let talk: ReturnType<typeof createTalk>;
beforeEach(() => {
  vi.clearAllMocks();
  rows = [row(1n)];
  talk = createTalk(host);
});
const settled = () => new Promise((done) => setTimeout(done));

it("answers once, and remembers both sides", async () => {
  talk.read();
  talk.choose(1);
  talk.choose(1);
  expect(reducers.chooseDialogue).toHaveBeenCalledExactlyOnceWith({
    serial: 1n,
    choice: 1,
  });
  expect(talk.read()!.pending).toBe(true);
  // The refusal of an earlier answer goes away with it.
  expect(host.asked).toHaveBeenCalledOnce();
  rows = [row(2n)];
  await settled();
  expect(talk.read()).toMatchObject({
    pending: false,
    history: [
      { own: false, text: "Node 1" },
      { own: true, text: "Why?" },
    ],
  });
  // Another talk begins without them.
  const { key } = talk.read()!;
  rows = [row(2n, { startedMicros: 6n })];
  expect(talk.read()!.history).toEqual([]);
  // The window keeps the words of a key: the same number in another talk is something new.
  expect(talk.read()!.key).not.toBe(key);
});
it("shows the goods at once when there is nothing new, with the talk behind them", async () => {
  rows = [row(4n, { shop: true })];
  talk.start(NPC);
  await settled();
  expect(reducers.startTalk).toHaveBeenCalledWith({ npcId: NPC });
  expect(host.openShop).toHaveBeenCalledExactlyOnceWith(
    "shop:orion-quartermaster",
  );
  expect(talk.read()).toBeUndefined();
  expect(talk.behind("weapons")).toBeUndefined();
  // Back to the talk: the window shows, and closing the goods does not end it.
  talk.behind("orion-quartermaster")!();
  expect(host.closeShop).toHaveBeenCalledOnce();
  talk.goodsClosed();
  expect(reducers.endTalk).not.toHaveBeenCalled();
  expect(talk.read()).toMatchObject({ parts: ["Node 4"], history: [] });
  expect(talk.behind("orion-quartermaster")).toBeUndefined();
});
it("keeps the same spoken line across choice refreshes and shop visits", async () => {
  const first = talk.read()!;
  rows = [row(2n, { text: "Node 1" })];
  expect(talk.read()!.historyKey).toBe(first.historyKey);
  talk.choose(2);
  rows = [row(3n, { text: "Node 1", shop: true })];
  await settled();
  expect(talk.read()).toBeUndefined();
  talk.behind("orion-quartermaster")!();
  expect(talk.read()!.historyKey).toBe(first.historyKey);
});
it("stays in front when only its answers change", () => {
  rows = [row(4n, { shop: true })];
  talk.read();
  talk.behind("orion-quartermaster")!();
  rows = [row(5n, { shop: true })];
  expect(talk.read()).toMatchObject({ parts: ["Node 5"] });
  // Asked for again, the goods come in front again.
  talk.choose(2);
  rows = [row(6n, { shop: true })];
  expect(talk.read()).toBeUndefined();
});
it("opens the goods when they are asked for, and leaving them ends the talk", async () => {
  talk.start(NPC);
  await settled();
  expect(host.openShop).not.toHaveBeenCalled();
  talk.read();
  talk.choose(2);
  rows = [row(2n, { shop: true })];
  await settled();
  expect(host.openShop).toHaveBeenCalledOnce();
  expect(talk.read()).toBeUndefined();
  talk.goodsClosed();
  expect(reducers.endTalk).toHaveBeenCalledOnce();
  // The talk stayed where it was.
  talk.behind("orion-quartermaster")!();
  expect(talk.read()!.history).toEqual([]);
});
it("turns links into things, places and money, and never fails on one", () => {
  const link = (text: string) => talkParts(text, host)[0];
  expect(link("{skill:half-load|reload}")).toMatchObject({
    label: "reload",
    link: { kind: "skill", node: { name: "Half Load" } },
  });
  expect(link("{skill:gone|old}")).toBe("old");
  expect(link("{item:medkit}")).toMatchObject({ link: { kind: "item" } });
  expect(link("{money:credits:600}")).toMatchObject({ label: "600 cr" });
  expect(link("{faction:federation}")).toMatchObject({ label: "Orion Crest" });
  expect(link("{person:keystone.general}")).toMatchObject({
    link: { kind: "person" },
  });
  const hall = link("{place:keystone.atrium}") as any;
  expect(hall.link.card.rows[0].value).toMatch(/ m$/);
  hall.link.pin();
  expect(host.guide).toHaveBeenCalledWith("atrium");
  expect(link("{item:gone|the old gun}")).toBe("the old gun");
  expect(link("odd } text")).toBe("odd } text");
});

it("asks for the music of a page once, and lets it end with the talk", async () => {
  const piece = { music: "28-conversation-v01" };
  // Nothing of its own.
  talk.read();
  expect(host.music).not.toHaveBeenCalled();
  rows = [row(2n, { ...piece, cue: "greet" })];
  talk.read();
  talk.read();
  talk.choose(1);
  talk.read();
  expect(host.music).toHaveBeenCalledExactlyOnceWith({
    ...piece,
    cue: "greet",
    mood: "friendly",
    key: `${NPC}:5:2`,
  });
  // A page without a cue lets it go on.
  rows = [row(3n, piece)];
  await settled();
  talk.read();
  expect(host.music).toHaveBeenCalledOnce();
  // The goods end it, and back at the talk it begins again.
  rows = [row(4n, { ...piece, cue: "offer", shop: true })];
  talk.read();
  expect(host.music.mock.lastCall).toEqual([]);
  talk.behind("orion-quartermaster")!();
  talk.read();
  expect(host.music.mock.lastCall).toMatchObject([{ cue: "offer" }]);
  rows = [];
  talk.read();
  talk.read();
  expect(host.music.mock.lastCall).toEqual([]);
  expect(host.music).toHaveBeenCalledTimes(4);
});

it("commits only the chosen, accepted response even when the talk closes immediately", async () => {
  const commit = vi.fn(),
    reply = vi.fn(() => commit);
  const conversation = createTalk({ ...host, reply });
  conversation.read();
  conversation.choose(1);
  conversation.choose(1);
  rows = [];
  await settled();
  expect(reply).toHaveBeenCalledExactlyOnceWith("Why?");
  expect(commit).toHaveBeenCalledOnce();
  rows = [row(2n)];
  conversation.read();
  reducers.chooseDialogue.mockRejectedValueOnce(
    new Error("No longer available"),
  );
  conversation.choose(2);
  await settled();
  expect(commit).toHaveBeenCalledOnce();
});
