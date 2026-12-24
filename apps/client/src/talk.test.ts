import { npcPlaces } from "@sidereal/sim/npc-places";
import { hostedStation } from "@sidereal/sim/station-structure";
import { beforeEach, expect, it, vi } from "vitest";
import { createTalk, type TalkHost } from "./talk";
import { talkParts } from "./talk-text";

const NPC = "keystone.orion-quartermaster";
const station = { stationId: "s", planId: "keystone", planRevision: 1 };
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
    still: () => true,
    changed: vi.fn(),
  } satisfies TalkHost;
let talk: ReturnType<typeof createTalk>;
beforeEach(() => {
  vi.clearAllMocks();
  rows = [row(1n)];
  talk = createTalk(host);
});
const settled = () => new Promise((done) => setTimeout(done));

it("shows the row of the server, and the same view until it changes", () => {
  const view = talk.read()!;
  expect(view).toMatchObject({
    role: "Quartermaster",
    faction: { name: "Orion Crest" },
    parts: ["Node 1"],
  });
  expect(talk.read()).toBe(view);
  rows = [row(2n)];
  expect(talk.read()!.key).not.toBe(view.key);
  rows = [];
  expect(talk.read()).toBeUndefined();
});
it("answers once, and remembers both sides", async () => {
  talk.read();
  talk.choose(1);
  talk.choose(1);
  expect(reducers.chooseDialogue).toHaveBeenCalledExactlyOnceWith({
    serial: 1n,
    choice: 1,
  });
  expect(talk.read()!.pending).toBe(true);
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
  rows = [row(9n, { startedMicros: 6n })];
  expect(talk.read()!.history).toEqual([]);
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
it("a refusal is told, and nothing of it stays", async () => {
  reducers.chooseDialogue.mockRejectedValueOnce(Error("no"));
  talk.read();
  talk.choose(1);
  await settled();
  expect(host.failed).toHaveBeenCalledOnce();
  rows = [row(2n)];
  expect(talk.read()).toMatchObject({ pending: false, history: [] });
});
it("turns links into things, places and money, and never fails on one", () => {
  const link = (text: string) => talkParts(text, host)[0];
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
