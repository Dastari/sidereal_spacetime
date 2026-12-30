import { beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("../spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("../auth", () => ({ requireGame: () => {} }));
vi.mock("../station-ways", async (original) => ({
  ...(await original<object>()),
  stepStationWaysFor: () => {},
}));
vi.mock("../station-power", () => ({
  stepStationPower: () => {},
  stationPower: () => ({
    room: () => ({ level: "mains", sinceMicros: 0n }),
    door: () => ({ level: "mains", sinceMicros: 0n }),
    link: () => ({ level: "mains", sinceMicros: 0n }),
    supply: () => 1,
  }),
}));
vi.mock("../armoury", () => ({ eraseTestItems: () => {} }));
import { npcsOf } from "@sidereal/content/npcs";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import type { Dialogue } from "@sidereal/scripting/rules";
import { validateDefinition } from "@sidereal/sim/content-definitions";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { stationStructure } from "@sidereal/sim/station-structure";
import { servedAt } from "../station-shops";
import { onStationLeave } from "../station-hooks";
import { STATION, stationWorld, table } from "../station-test-world";
import { dialogueOf } from "./definitions";
import {
  chooseDialogue,
  endTalk,
  leaveTalks,
  ownDialogue,
  refreshTalk,
  startTalk,
} from "./dialogues";

const NPC = "keystone.orion-quartermaster";
let w: ReturnType<typeof stationWorld>;
const stand = (n: number, npcId = NPC, away = 1.8) => {
  const npc = npcPlaces(w.structure()).get(npcId)!,
    body = w.db.character.id.find(`c${n}`);
  body.localX = npc.x + (npc.faces[0] - npc.x) * away;
  body.localY = npc.y + (npc.faces[1] - npc.y) * away;
  w.db.stationVisit.characterId.find(`c${n}`).deck = npc.deck;
};
const talk = (n = 1): any => ownDialogue(w.as(n))[0];
const start = (n = 1, npcId = NPC) => startTalk(w.as(n), { npcId });
const choose = (kindOrText: string, n = 1) => {
  const view = talk(n),
    choice = view.choices.find(
      (c: any) => c.kind === kindOrText || c.text === kindOrText,
    );
  chooseDialogue(w.as(n), { serial: view.serial, choice: choice.n });
};
const note = (key: string, n = 1) =>
  w.db.personNote.id.find(`${NPC}|c${n}|${key}`)?.value;
/** What the server has read stays read, so each test has names of its own. */
let tests = 0;
const publish = (rule: Dialogue, revision = 1n, id = `test-${tests}`) => {
  const ref = `dialogue:${id}@${revision}`;
  w.db.contentDefinition.insert({
    definitionRef: ref,
    kind: "dialogue",
    definitionId: id,
    revision,
    payloadJson: JSON.stringify(rule),
  });
  const head = {
      definitionKey: `dialogue:${id}`,
      kind: "dialogue",
      definitionId: id,
      currentRevision: revision,
    },
    heads = w.db.contentDefinitionHead;
  if (heads.definitionKey.find(head.definitionKey))
    heads.definitionKey.update(head);
  else heads.insert(head);
};
const small = (nodes: Dialogue["nodes"]): Dialogue => ({
  name: "Test",
  people: [NPC],
  entries: [{ go: "a" }],
  nodes,
});
const bye = { id: "bye", kind: "leave", text: "Bye.", go: "end" } as const;

beforeEach(() => {
  tests++;
  w = stationWorld();
  w.db.stationPlanHost.stationId.find(STATION).stage = "public";
  Object.assign(w.db, {
    ruleState: table("id", {
      by_owner: "owner",
      by_station: "stationId",
      by_character: "characterId",
    }),
    personNote: table("id", { by_character: "characterId" }),
    ruleHealth: table("definition"),
    ruleTrace: table("seq"),
    activeDialogue: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    characterCurrency: table("id"),
    characterQuest: table("id", { by_character: "characterId" }),
    factionStance: table("key"),
  });
  for (const n of [1, 2]) {
    w.add(n, [0, 0]);
    stand(n);
  }
});

test("somebody with words of their own says those, and not what they share with others", () => {
  const words = small({ a: { text: "Yes?", choices: [bye] } });
  publish({ ...words, people: [NPC, "keystone.general"] });
  publish(words, 1n, `test-${tests}-own`);
  expect(dialogueOf(w.ctx, NPC)!.id).toBe(`test-${tests}-own`);
  expect(dialogueOf(w.ctx, "keystone.general")!.id).toBe(`test-${tests}`);
});
describe("the authored dialogues", () => {
  test("are valid, and somebody answers for every person of a station", () => {
    for (const [id, rule] of Object.entries(DIALOGUES)) {
      const checked = validateDefinition("dialogue", id, rule);
      expect(checked.ok ? [] : checked.issues, id).toEqual([]);
    }
    for (const { id } of [
      ...npcsOf("keystone"),
      ...npcPlaces(stationStructure("tumbe", 3)!).values(),
      ...npcPlaces(stationStructure("nelcynda", 1)!).values(),
    ])
      expect(dialogueOf(w.ctx, id), id).toBeDefined();
    expect(dialogueOf(w.ctx, NPC)!.id).toBe("quartermaster-keystone");
    expect(dialogueOf(w.ctx, "keystone.general")!.id).toBe("general-keystone");
  });
});
describe("goods and talk", () => {
  const ZENITH = "keystone.zenith-bar";
  const at = (npcId: string) => (stand(1, npcId), start(1, npcId), talk());
  test("wherever goods can be asked for, that is the first answer, and a guard sells nothing", () => {
    const places = new Map(
      [
        w.structure(),
        stationStructure("tumbe", 3)!,
        stationStructure("nelcynda", 1)!,
      ].flatMap((station) => [...npcPlaces(station)]),
    );
    for (const [id, rule] of Object.entries(DIALOGUES)) {
      const sells = rule.people.map(
        (who) => who.endsWith("*") || !!places.get(who)!.shopId,
      );
      // One of them without a shop: nobody who talks like this may offer goods.
      const first = sells.every(Boolean) ? 0 : -1;
      for (const [name, { choices, quest }] of Object.entries(rule.nodes)) {
        // An offer of work asks for a yes or a no, and the yes is the first key.
        if (quest) {
          expect(choices[0]!.kind, `${id} ${name}`).toBe("quest");
          continue;
        }
        const goods = choices.findIndex((c) => c.kind === "shop");
        expect(goods, `${id} ${name}`).toBe(first);
        if (!first) expect(choices[0]!.when).toBeUndefined();
      }
    }
    for (const [id, { shopId }] of places)
      if (!shopId) expect(dialogueOf(w.ctx, id)!.rule.people).toEqual([id]);
  });
  test("news opens the talk one time", () => {
    const news = at(ZENITH);
    expect(news.shop).toBe(false);
    expect(news.text).toMatch(/^A word before you order, Tester 1/);
    expect(at(ZENITH).shop).toBe(true);
    // The quartermaster introduces themselves once.
    expect(at(NPC).shop).toBe(false);
    expect(at(NPC).shop).toBe(true);
  });
  test("who comes back at once hears something else each time, and after a while the usual words", () => {
    const CHECKPOINT = "keystone.crew-checkpoint",
      { again } = DIALOGUES["checkpoint-keystone"]!.nodes,
      visit = () => at(CHECKPOINT).text as string;
    visit();
    const said = [visit(), visit(), visit(), visit()];
    expect(said[0]).toBe(again!.text.replace("{player}", "Tester 1"));
    expect(new Set(said).size).toBe(4);
    expect(visit()).toBe(said[3]);
    // After a while: from the beginning.
    w.ctx.timestamp = {
      microsSinceUnixEpoch:
        w.ctx.timestamp.microsSinceUnixEpoch + 4n * 60_000_000n,
    };
    expect(visit()).toBe(said[0]);
    // The goods still come first at a counter.
    at(NPC);
    at(NPC);
    expect(at(NPC).shop).toBe(true);
  });
  test("asking for the goods keeps the talk where it was", () => {
    const { text, serial } = at(NPC);
    choose("shop");
    expect(talk()).toMatchObject({ text, shop: true });
    expect(talk().serial).toBeGreaterThan(serial);
    // The way back shows this node, and its answers still count.
    choose("How is business?");
    expect(talk()).toMatchObject({ shop: false });
    expect(talk().text).toMatch(/flies round/);
  });
});
describe("a talk", () => {
  test("opens by what they remember, moves by answers and ends", () => {
    start();
    expect(talk()).toMatchObject({ npcId: NPC, mood: "friendly" });
    expect(talk().text).toMatch(/^We have not talked before.*Tester 1/);
    choose("How is business?");
    expect(talk().text).toMatch(/flies round the station/);
    choose("leave");
    expect(talk()).toBeUndefined();
    start();
    expect(talk().text).toMatch(/^Tester 1! Good to see you/);
    expect(note("met")).toBe(2);
    endTalk(w.as(1));
    expect(talk()).toBeUndefined();
  });
  test("sends numbers and words only, and a locked answer with its reason", () => {
    start();
    choose("leave");
    start();
    const view = talk();
    expect(view.choices.map((c: any) => c.n)).toEqual([1, 2, 3, 4, 5]);
    const locked = view.choices.filter((c: any) => c.locked);
    expect(locked.map((c: any) => c.locked)).toEqual([
      "Earn 100 Orion Crest Chits first",
    ]);
    const sent = JSON.stringify(view, (_, v) =>
      typeof v === "bigint" ? `${v}` : v,
    );
    for (const secret of ["locker", "atLeast", "ref", "again", "standing"])
      expect(sent).not.toContain(`"${secret}`);
    // A forged press on it does nothing.
    chooseDialogue(w.as(1), { serial: view.serial, choice: locked[0].n });
    expect(talk().text).toBe(view.text);
    expect(() =>
      chooseDialogue(w.as(1), { serial: talk().serial, choice: 9 }),
    ).toThrow("no such answer");
  });
  test("a second press counts once", () => {
    publish(
      small({
        a: {
          text: "A",
          choices: [
            {
              id: "on",
              kind: "say",
              text: "On",
              do: [{ do: "remember", key: "paid" }],
              go: "a",
            },
          ],
        },
      }),
    );
    start();
    const { serial } = talk();
    chooseDialogue(w.as(1), { serial, choice: 1 });
    chooseDialogue(w.as(1), { serial, choice: 1 });
    expect(note("paid")).toBe(1);
  });
  test("a hidden answer is not sent and leaves no gap", () => {
    publish(
      small({
        a: {
          text: "A",
          choices: [
            {
              id: "secret",
              kind: "say",
              text: "I know",
              when: { is: "remembers", key: "told" },
              go: "b",
            },
            bye,
          ],
        },
        b: { text: "B", choices: [bye] },
      }),
    );
    start();
    expect(talk().choices).toMatchObject([{ n: 1, text: "Bye." }]);
    expect(JSON.stringify(talk().choices)).not.toContain("I know");
  });
  test("an answer that is no longer possible shows the node anew", () => {
    publish(
      small({
        a: {
          text: "A",
          choices: [
            {
              id: "calm",
              kind: "say",
              text: "Calm",
              when: { not: { is: "remembers", key: "x" } },
              go: "b",
            },
            bye,
          ],
        },
        b: { text: "B", choices: [bye] },
      }),
    );
    start();
    const { serial } = talk();
    w.db.personNote.insert({
      id: `${NPC}|c1|x`,
      personId: NPC,
      characterId: "c1",
      key: "x",
      value: 1,
      atMs: 0,
    });
    chooseDialogue(w.as(1), { serial, choice: 1 });
    expect(talk()).toMatchObject({ text: "A", choices: [{ text: "Bye." }] });
    expect(talk().serial).toBeGreaterThan(serial);
  });
  test("goes on in the words and the music it began with when a new version is published", () => {
    publish({
      ...small({
        a: {
          text: "Old",
          cue: "greet",
          choices: [{ id: "on", kind: "say", text: "On", go: "b" }],
        },
        b: { text: "Old end", choices: [bye] },
      }),
      music: "28-conversation-v01",
    });
    start();
    expect(talk()).toMatchObject({
      music: "28-conversation-v01",
      cue: "greet",
    });
    publish(small({ a: { text: "New", choices: [bye] } }), 2n);
    choose("say");
    expect(talk()).toMatchObject({
      text: "Old end",
      music: "28-conversation-v01",
      cue: "",
    });
    choose("leave");
    start();
    expect(talk()).toMatchObject({ text: "New", music: "", cue: "" });
  });
  test("a published dialogue that is wrong is counted, and the general one answers", () => {
    publish({ ...small({}), entries: [{ go: "nowhere" }] });
    w.db.contentDefinitionHead.insert({
      definitionKey: "dialogue:quartermaster-keystone",
      kind: "dialogue",
      definitionId: "quartermaster-keystone",
      currentRevision: 7n,
    });
    start();
    expect(talk().text).toMatch(/^Welcome to Keystone/);
    expect(w.db.ruleHealth.iter()).toHaveLength(2);
  });
});
describe("who may talk, and until when", () => {
  test("two players talk with one person, each on their own", () => {
    start(1);
    start(2);
    choose("How is business?", 1);
    expect(talk(1).text).not.toBe(talk(2).text);
    expect(talk(2).text).toContain("Tester 2");
  });
  test("the clerk talks from the back of the desk without opening a physical service", () => {
    const clerk = "keystone.freight";
    stand(1, clerk, -1);
    expect(() =>
      servedAt(w.as(1), w.db.character.id.find("c1"), "freight"),
    ).toThrow("Go to the counter first");
    for (let visit = 0; visit < 2; visit++) {
      start(1, clerk);
      expect(talk()).toMatchObject({ npcId: clerk, shop: false });
      endTalk(w.as(1));
    }
  });
  test("the far end of a bar cannot start or sustain a talk, even for a late reply", () => {
    const npc = npcPlaces(w.structure()).get("keystone.zenith-bar")!;
    stand(1, npc.id);
    start(1, npc.id);
    const { serial } = talk();
    const body = w.db.character.id.find("c1");
    [body.localX, body.localY] = npc.desks[3]!;
    chooseDialogue(w.as(1), { serial, choice: 1 });
    expect(talk()).toBeUndefined();
    expect(() => start(1, npc.id)).toThrow("closer");
  });
  test("an evacuation stops a conversation even if another action refreshes it first", () => {
    start();
    w.db.stationState.insert({ stationId: STATION, level: "evacuation" });
    refreshTalk(w.as(1));
    expect(talk()).toBeUndefined();
    expect(() => start()).toThrow("on the way out");
  });
  test("not from far away, through a wall or with somebody of another place", () => {
    stand(1, NPC, 6);
    expect(() => start()).toThrow("closer");
    stand(1, "keystone.general");
    expect(() => start()).toThrow("closer");
    expect(() => start(1, "nobody")).toThrow("closer");
  });
  test("ends when they walk away, are hurt, leave or lose the line", () => {
    const gone = (how: () => void) => {
      w.db.activeDialogue.rows.clear();
      stand(1);
      start();
      w.run(200);
      expect(talk()).toBeDefined();
      how();
      expect(w.db.activeDialogue.iter()).toEqual([]);
    };
    gone(() => {
      stand(1, NPC, 6);
      w.run(100);
    });
    gone(() => onStationLeave(w.ctx, "c1", STATION));
    gone(() => leaveTalks(w.ctx, w.as(1).sender));
    gone(() => {
      w.db.characterVitals.insert({
        characterId: "c1",
        health: 50,
        maxHealth: 100,
        lifeState: "alive",
        lastDamageMicros: w.ctx.timestamp.microsSinceUnixEpoch + 1n,
      });
      w.run(100);
    });
  });
});
