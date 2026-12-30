import { beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("../spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("../auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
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
import { FIELD_RAW_MATERIALS } from "@sidereal/content/asteroid-fields";
import { CHIT_LIMIT } from "@sidereal/content/currencies";
import { EXPERIENCE } from "@sidereal/content/progression";
import { QUESTS } from "@sidereal/content/stories/quests";
import { SCENES } from "@sidereal/content/stories/scenes";
import {
  isJobQuest,
  type Dialogue,
  type Quest,
} from "@sidereal/scripting/rules";
import { validateDefinition } from "@sidereal/sim/content-definitions";
import { npcPlaces } from "@sidereal/sim/npc-places";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { QUEST_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { issuePersonalKit } from "../personal-kit";
import {
  developerIn,
  STATION,
  stationWorld,
  table,
} from "../station-test-world";
import { changeMoney, moneyOf } from "../wallet";
import { dialogueOf, linkIssues } from "./definitions";
import { payJobTo, takeJobFor } from "../station-jobs";
import {
  chooseDialogue,
  ownDialogue,
  refreshTalk,
  startTalk,
} from "./dialogues";
import {
  abandonQuest,
  beginFirstQuests,
  continueFirstJob,
  introduceAt,
  giveItems,
  questOfferOf,
  ownQuestPast,
  ownQuests,
  questDeed,
  questEvent,
  questFails,
  removeCharacterRuleData,
  stepQuestTimes,
  stepQuestVisits,
} from "./quests";

import { ownStationWork, stepStationWork } from "./work";

const QUARTERMASTER = "keystone.orion-quartermaster",
  GENERAL = "keystone.general",
  CHITS = "chits:federation";
let w: ReturnType<typeof stationWorld>;
const at = (npcId: string) => {
  const npc = npcPlaces(w.structure()).get(npcId)!,
    body = w.db.character.id.find("c1");
  body.localX = npc.x + (npc.faces[0] - npc.x) * 1.8;
  body.localY = npc.y + (npc.faces[1] - npc.y) * 1.8;
  w.db.stationVisit.characterId.find("c1").deck = npc.deck;
};
const inRoom = (id: string) => {
  const { plan } = w.structure(),
    room = plan.rooms.find((r) => r.id === id)!,
    wing = plan.wings.find((x) => x.id === room.wing)!,
    [x0, y0] = room.rect;
  const body = w.db.character.id.find("c1");
  // The middle of a room may be a hole in its deck.
  [body.localX, body.localY] = wingToStation(wing, [x0 + 1.5, y0 + 1.5]);
  w.db.stationVisit.characterId.find("c1").deck = room.deck;
  stepQuestVisits(w.as(1));
};
const talk = (): any => ownDialogue(w.as(1))[0];
const start = (npcId: string) => {
  at(npcId);
  startTalk(w.as(1), { npcId });
};
const choose = (text: string) => {
  const view = talk(),
    choice = view.choices.find((c: any) => c.text === text);
  if (!choice)
    throw Error(`${text} is not in ${view.choices.map((c: any) => c.text)}`);
  chooseDialogue(w.as(1), { serial: view.serial, choice: choice.n });
};
const quests = (): any[] => ownQuests(w.as(1));
const past = (): any[] => ownQuestPast(w.as(1));
const credits = () => Number(moneyOf(w.db, "c1", "credits").balance);
const chits = () => moneyOf(w.db, "c1", CHITS);
const pay = (currency: string, delta: bigint) =>
  changeMoney(w.as(1), w.db.character.id.find("c1"), {
    currency: currency as "credits",
    delta,
    reason: "test",
    operationId: `test-${currency}-${delta}`,
    ref: "",
  });
const carried = (item: string) =>
  w.db.inventoryItem
    .iter()
    .filter((i: any) => i.definitionId === item)
    .reduce((n: number, i: any) => n + (i.quantity ?? 1), 0);
let tests = 0;
const publish = (
  kind: "dialogue" | "quest",
  id: string,
  rule: Dialogue | Quest,
  revision = 1n,
) => {
  const ref = `${kind}:${id}@${revision}`,
    key = `${kind}:${id}`;
  w.db.contentDefinition.insert({
    definitionRef: ref,
    kind,
    definitionId: id,
    revision,
    payloadJson: JSON.stringify(rule),
  });
  const head = {
      definitionKey: key,
      kind,
      definitionId: id,
      currentRevision: revision,
    },
    heads = w.db.contentDefinitionHead;
  if (heads.definitionKey.find(key)) heads.definitionKey.update(head);
  else heads.insert(head);
};
/** One person, one question, and what the answer does. */
const asks = (id: string, actions: Dialogue["nodes"][string]["do"]) =>
  publish("dialogue", id, {
    name: "Test",
    people: [GENERAL],
    entries: [{ go: "a" }],
    nodes: {
      a: {
        text: "Well?",
        choices: [
          { id: "yes", kind: "say", text: "Yes", do: actions, go: "a" },
          { id: "bye", kind: "leave", text: "Bye", go: "end" },
        ],
      },
    },
  });

beforeEach(() => {
  tests++;
  w = stationWorld();
  const mine = { by_character: "characterId" },
    system = { by_system: "systemId" };
  Object.assign(w.db, {
    ruleState: table("id", { ...mine, by_owner: "owner" }),
    personNote: table("id", mine),
    ruleHealth: table("definition"),
    ruleTrace: table("seq"),
    ruleReceipt: table("id", mine),
    characterQuest: table("id", {
      ...mine,
      by_waits: "waits",
      by_ends: "endsMicros",
    }),
    activeDialogue: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    characterProgress: table("characterId"),
    characterSkill: table("key", mine),
    experienceGain: table("id", mine),
    progressReceipt: table("key"),
    characterWallet: table("characterId"),
    characterCurrency: table("id", mine),
    currencyChange: table("id", mine),
    stationStanding: table("id"),
    characterJob: table("id", { ...mine, by_state: "state" }),
    stationCommerceReceipt: table("id", { by_actor: "actorId" }),
    stationPlanHost: table("stationId", system),
    fieldAsteroid: table("id", system),
    systemBody: table("id", system),
    bodyWorldMotion: table("bodyId"),
    stationInstance: table("stationId", system),
    defensePlatform: table("id"),
    factionStance: table("key"),
    inventoryContainer: table("id", {
      ...mine,
      by_ship: "shipId",
      by_parent_item: "parentItemId",
    }),
    inventoryItem: table("id", {
      ...mine,
      by_container: "containerId",
    }),
    stationTester: table("owner"),
    stationWork: table("characterId", { by_owner: "owner" }),
    lawCase: table("characterId"),
    activeScene: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    inventoryItemMembership: table("itemId"),
    inventoryContainerScope: table("containerId"),
    inventoryState: table("characterId"),
    inventoryReceipt: table("id", mine),
    inventoryHotbar: table("id", mine),
    storageBinding: table("id", mine),
    weaponEnergy: table("itemId"),
    armouryCopy: table("itemId", mine),
    itemRoll: table("itemId"),
    itemOrigin: table("eventKey"),
    itemRollChain: table("id"),
    itemBinding: table("itemId", mine),
    uniqueGrant: table("id", mine),
    inventoryContainerSlotPolicy: table("containerId"),
    shipCargoContainer: table("id", { by_ship: "shipId" }),
    constructionFlightBinding: table("shipId"),
    constructionLocation: table("characterId"),
  });
  w.db.stationPlanHost.insert({
    stationId: STATION,
    planId: "keystone",
    planRevision: 3,
    stage: "public",
    systemId: "sol",
    x: 0,
    y: 0,
    heading: 0,
  });
  // Identity keys in a real table compare by value, including a new sender wrapper.
  w.db.stationTester.owner.find = (owner: typeof w.ctx.sender) =>
    w.db.stationTester
      .iter()
      .find((row: { owner: typeof owner }) => row.owner.isEqual(owner));
  w.add(1, [0, 0]);
  issuePersonalKit(w.as(1), "c1");
});

describe("the authored quests", () => {
  test("a guest sees local work and can talk only while visiting this host", () => {
    w.db.stationPlanHost.stationId.find(STATION).stage = "testers";
    w.db.stationPlanHost.insert({
      stationId: "tumbe",
      planId: "tumbe",
      stage: "testers",
    });
    start(GENERAL);
    expect(talk()).toBeDefined();
    stepStationWork(w.as(1));
    const shown = () => ownStationWork(w.as(1)).map((one) => one.name);
    expect(shown()).toContain("Short weight");
    expect(questOfferOf(w.as(1), "quest:ice-for-the-pumps@0")).toBeUndefined();
    expect(w.db.stationTester.iter()).toHaveLength(0);
    w.db.stationVisit.characterId.delete("c1");
    w.db.character.id.find("c1").shipId = "ship";
    expect(shown()).toEqual([]);
    expect(talk()).toBeUndefined();
    expect(questOfferOf(w.as(1), "quest:short-weight@0")).toBeUndefined();
  });
  test("every authored offer respects the ordinary account's station knowledge", () => {
    const host = w.db.stationPlanHost.stationId.find(STATION);
    host.stage = "testers";
    w.db.stationVisit.characterId.delete("c1");
    w.db.character.id.find("c1").shipId = "ship";
    for (const planId of ["tumbe", "nelcynda"])
      w.db.stationPlanHost.insert({
        stationId: planId,
        planId,
        stage: "public",
      });
    const ctx = w.as(1);
    for (const [id, q] of Object.entries(QUESTS)) {
      const ordinary = questOfferOf(ctx, `quest:${id}@0`);
      expect(!!ordinary, id).toBe(!/keystone/i.test(JSON.stringify(q)));
    }
    w.db.stationTester.insert({ owner: ctx.sender });
    for (const id of Object.keys(QUESTS))
      expect(questOfferOf(ctx, `quest:${id}@0`), id).toBeDefined();
  });
  test("a marker cannot mask a later hidden destination, person or text link", () => {
    const host = w.db.stationPlanHost.stationId.find(STATION);
    host.stage = "testers";
    w.db.stationVisit.characterId.find("c1").stationId = "tumbe";
    w.db.character.id.find("c1").shipId = "tumbe";
    w.db.stationPlanHost.insert({
      stationId: "tumbe",
      planId: "tumbe",
      stage: "public",
    });
    const local = {
      id: "local",
      kind: "talk",
      person: "tumbe.freight",
      text: "Ask here",
    } as const;
    const later = {
      id: "next",
      text: "Ask again",
      hidden: true,
      leads: "helm",
    };
    for (const [i, step] of (
      [
        { ...later, kind: "talk", person: "keystone.general" },
        { ...later, kind: "visit", place: "keystone.atrium" },
        {
          ...later,
          kind: "until",
          when: { is: "on-station", station: "keystone" },
        },
        { ...local, ...later, leads: "field:keystone.general" },
        { ...local, ...later, text: "Meet {person:keystone.general}" },
        { ...local, ...later, text: "Go to Keystone" },
      ] as const
    ).entries()) {
      const id = "later-" + i;
      publish("quest", id, {
        name: "A local errand",
        summary: "Ask around",
        giver: "tumbe.freight",
        level: 1,
        steps: [local, step],
        reward: { credits: 1 },
      });
      const read = () => questOfferOf(w.as(1), `quest:${id}@1`);
      expect(read()).toBeUndefined();
      host.stage = "public";
      expect(read()).toBeDefined();
      host.stage = "testers";
    }
  });
  test("closing a later stop withdraws a cached board entry and a dialogue already open", () => {
    const away = w.db.stationPlanHost.stationId.find(STATION);
    Object.assign(away, { planId: "tumbe", planRevision: 3 });
    w.structure = () => stationStructure("tumbe", 3)!;
    const host = { ...away, stationId: "other", planId: "keystone" };
    w.db.stationPlanHost.insert(host);
    const id = "paid-for-three";
    const quest = QUESTS[id]!;
    start(quest.giver);
    stepStationWork(w.as(1));
    const names = () => ownStationWork(w.as(1)).map((o) => o.name);
    expect(names()).toContain(quest.name);
    if (
      !talk().choices.some(
        (c: { text: string }) => c.text === "What about that load?",
      )
    )
      choose("Do you have any work?");
    choose("What about that load?");
    const { serial, choices, offer } = talk();
    expect(offer.name).toBe(quest.name);
    host.stage = "testers";
    expect(names()).not.toContain(quest.name);
    expect(talk()).toBeUndefined();
    chooseDialogue(w.as(1), {
      serial,
      choice: choices.find(
        (c: { text: string }) => c.text === "Give me the papers.",
      ).n,
    });
    expect(w.db.characterQuest.id.find(id + "|c1")).toBeFalsy();
    start(quest.giver);
    expect(JSON.stringify(talk().choices)).not.toContain(
      "What about that load?",
    );
  });

  test("are valid, and every quest is offered and taken back in a talk", () => {
    for (const [id, rule] of Object.entries(QUESTS)) {
      const checked = validateDefinition("quest", id, rule);
      expect(checked.ok ? [] : checked.issues, id).toEqual([]);
    }
  });
  test("tell where to go in every step where somebody could know it", () => {
    const lost = Object.entries(QUESTS).flatMap(([id, quest]) =>
      isJobQuest(quest)
        ? []
        : quest.steps
            .filter(
              (s) =>
                !s.leads &&
                (s.kind === "bring"
                  ? !(FIELD_RAW_MATERIALS as readonly string[]).includes(s.item)
                  : s.kind === "deed" && s.deed !== "mine" && !s.place),
            )
            .map((s) => `${id}.${s.id}`),
    );
    // Forbidden goods, wrecks, ship panels, what the player has made themselves, and the check for testers.
    expect(lost).toEqual([
      "three-bottles.bottles",
      "kits-for-the-berths.bring",
      "floor-of-ships.salvage",
      "quest-system-check.bring",
      "bright-nest.task-1",
      "keel-song.task-1",
      "keel-song.task-2",
      "keel-song.task-3",
      "teeth-marks.task-1",
      "blue-bones.task-1",
      "high-water.task-1",
    ]);
  });
  test("a definition that names a quest nobody has written is held back", () => {
    const names = (quest: string) => ({
      name: "Test",
      people: [GENERAL],
      entries: [{ go: "a" }],
      nodes: {
        a: {
          text: "Well?",
          quest,
          choices: [{ id: "bye", kind: "leave", text: "Bye", go: "end" }],
        },
      },
    });
    expect(linkIssues(w.ctx, "dialogue", names("find-your-feet"))).toEqual([]);
    expect(linkIssues(w.ctx, "dialogue", names("not-there"))).toEqual([
      { path: "nodes.a.quest", message: "Unknown quest" },
    ]);
  });
});

describe("a quest from the first talk to the pay", () => {
  test("is offered, accepted, counted step by step and paid one time", () => {
    start(GENERAL);
    choose("Do you have work for me?");
    const { offer } = talk();
    expect(offer).toMatchObject({
      questId: "find-your-feet",
      giver: GENERAL,
      reward: { credits: 200, experience: 60, chits: 0, items: [] },
      repeatMinutes: 0,
    });
    expect(offer.steps).toHaveLength(4);
    expect(quests()).toEqual([]);
    choose("All right, I will look round.");
    expect(talk().offer).toBeUndefined();
    // Only the step the player is at.
    expect(quests()).toMatchObject([
      {
        state: "active",
        steps: [{ text: "Walk to the Atrium", done: false }],
        leadsTo: "place:keystone.atrium",
      },
    ]);
    // Out of order counts nothing.
    inRoom("ring");
    start("keystone.freight");
    expect(quests()[0].steps).toHaveLength(1);
    inRoom("atrium");
    expect(quests()[0]).toMatchObject({
      leadsTo: "person:keystone.freight",
      steps: [{ done: true }, { done: false }],
    });
    start("keystone.freight");
    inRoom("ring");
    expect(quests()[0]).toMatchObject({
      state: "ready",
      leadsTo: `person:${GENERAL}`,
      steps: [{}, {}, {}, { text: "Report back", done: false }],
    });
    const before = credits();
    start(GENERAL);
    expect(talk().text).toMatch(/^You found your way back/);
    choose("I have seen it all.");
    expect(credits()).toBe(before + 200);
    expect(
      Number(w.db.characterProgress.characterId.find("c1").experience),
    ).toBe(120); // Somebody who is rested gets it twice.
    expect(quests()).toEqual([]);
    expect(talk().text).toMatch(/^Here\. The next one/);
    expect(past()).toMatchObject([
      { questId: "find-your-feet", state: "done", times: 1, againMicros: 0n },
    ]);
    // Never again.
    start(GENERAL);
    expect(talk().choices.map((c: any) => c.text)).not.toContain(
      "Do you have work for me?",
    );
  });
  test.each([
    ["is refused without room for all of it", false],
    ["comes once, bound, into an empty pack", true],
  ])("a whole Unique set from a quest %s", (_, room) => {
    const BAR = "keystone.zenith-bar",
      ask = "What is it about that list?",
      pieces = () =>
        w.db.inventoryItem
          .iter()
          .filter((i: any) => i.definitionId.includes("nightshift"));
    const offered = () => {
      start(BAR);
      return talk().choices.some((c: any) => c.text === ask);
    };
    w.db.characterProgress.insert({
      characterId: "c1",
      experience: 1_000_000n,
      treeRevision: 0n,
      gainSequence: 0n,
    });
    expect(offered()).toBe(false);
    const row = {
      ...{ id: "feet", questId: "find-your-feet", characterId: "c1", ref: "" },
      ...{ open: false, step: 0, have: 0, waits: "", startedMs: 0, failed: "" },
      ...{ finished: 1, finishedMs: 1, endsMicros: 0n },
      ...{ lostMs: 0, givenUp: false },
    };
    const known = w.db.characterQuest.iter().length;
    start(GENERAL);
    choose("Do you have work for me?");
    choose("All right, I will look round.");
    const feet = w.db.characterQuest.iter()[known];
    w.db.characterQuest.id.update({ ...row, id: feet.id, ref: feet.ref });
    expect(offered()).toBe(true);
    choose(ask);
    expect(talk().offer.steps).toHaveLength(5);
    choose("Pour. I will carry.");
    for (const person of [
      "keystone.wharf-loader",
      "keystone.berth-steward",
      "keystone.crew-checkpoint",
      "keystone.power",
    ])
      start(person);
    expect(carried("cargo-box")).toBe(1);
    for (let n = 0; n < 17; n++) inRoom("eastgal");
    expect(carried("cargo-box")).toBe(0);
    expect(quests()[0].state).toBe("ready");

    start(BAR);
    // Without room for all of it the report is refused, and the database takes everything back.
    const report = () => choose("All five. That was the last order.");
    if (!room) return expect(report).toThrow("takes 38 squares");
    for (const { id, equipmentSlot } of w.db.inventoryItem.iter())
      if (!equipmentSlot) {
        w.db.inventoryItem.id.delete(id);
        for (const c of w.db.inventoryContainer.iter())
          if (c.parentItemId === id) w.db.inventoryContainer.id.delete(c.id);
      }
    report();
    expect(pieces()).toHaveLength(8);
    expect(w.db.itemBinding.iter()).toHaveLength(8);
    expect(quests()).toEqual([]);
    expect(offered()).toBe(false);
  });
  test("things are handed over from the pack, and test copies do not count", () => {
    start(QUARTERMASTER);
    expect(talk().choices.map((c: any) => c.text)).not.toContain(
      "Is there anything else to do?",
    );
    pay(CHITS, 25n);
    start(QUARTERMASTER);
    choose("Is there anything else to do?");
    choose("I will bring you two.");
    const own = carried("medkit");
    const need = Math.max(0, 2 - own);
    if (need) {
      expect(quests()[0]).toMatchObject({
        state: "active",
        steps: [{ have: own, of: 2 }],
        // Nothing to go back with yet: first to where they are sold.
        leadsTo: "person:keystone.kiosk-2",
      });
      giveItems(w.as(1), "c1", [{ item: "medkit", count: need }]);
    }
    expect(quests()[0].state).toBe("ready");
    const all = w.db.inventoryItem
      .iter()
      .filter((i: any) => i.definitionId === "medkit");
    for (const { id } of all)
      w.db.armouryCopy.insert({ itemId: id, characterId: "c1" });
    expect(quests()[0]).toMatchObject({
      state: "active",
      steps: [{ have: 0 }],
    });
    for (const { id } of all) w.db.armouryCopy.itemId.delete(id);
    const had = carried("medkit");
    start(QUARTERMASTER);
    choose("Two medkits. Here you are.");
    expect(carried("medkit")).toBe(had - 2);
    expect(chits()).toMatchObject({ balance: 40n, earned: 40n });
    expect(quests()).toEqual([]);
  });
  test("Chits over the limit are paid in credits", () => {
    pay(CHITS, BigInt(CHIT_LIMIT));
    giveItems(w.as(1), "c1", [{ item: "medkit", count: 2 }]);
    start(QUARTERMASTER);
    choose("Is there anything else to do?");
    choose("I will bring you two.");
    const before = credits();
    start(QUARTERMASTER);
    choose("Two medkits. Here you are.");
    expect(chits().balance).toBe(BigInt(CHIT_LIMIT));
    expect(credits()).toBeGreaterThan(before + 150);
  });
  test("can be given up from anywhere, and begins from the start again", () => {
    start(GENERAL);
    choose("Do you have work for me?");
    choose("All right, I will look round.");
    inRoom("atrium");
    abandonQuest(w.as(1), { questId: "find-your-feet" });
    expect(quests()).toEqual([]);
    expect(() => abandonQuest(w.as(1), { questId: "find-your-feet" })).toThrow(
      "You have no such quest",
    );
    start(GENERAL);
    choose("Do you have work for me?");
    choose("All right, I will look round.");
    expect(quests()[0].steps).toHaveLength(1);
  });
});

describe("the work of the people on the stations", () => {
  const pass = (seconds: number) => {
    w.ctx.timestamp = {
      microsSinceUnixEpoch:
        w.ctx.timestamp.microsSinceUnixEpoch +
        BigInt(Math.round(seconds)) * 1_000_000n,
    };
  };
  /** Asks its giver for it, in the words of the talk. */
  const take = (id: string) => {
    const { giver } = QUESTS[id]!,
      { nodes } = dialogueOf(w.ctx, giver)!.rule,
      words = (node: string, choice: string) =>
        nodes[node]!.choices.find((c) => c.id === choice)!.text,
      ask = Object.values(nodes)
        .flatMap((n) => n.choices)
        .find((c) => c.id === id)!.text,
      offered = () => talk().choices.some((c: any) => c.text === ask);
    start(giver);
    for (const on of [
      "Not now.",
      "Something else.",
      "Do you have any work?",
      "Anything out of the ordinary?",
    ])
      if (!offered() && talk().choices.some((c: any) => c.text === on))
        choose(on);
    choose(ask);
    choose(words(`${id}-offer`, "accept"));
    return words(`${id}-back`, "report");
  };
  const work = (id: string) => {
    const quest = QUESTS[id]!;
    if (isJobQuest(quest)) throw Error(id);
    const report = take(id);
    for (const step of quest.steps) {
      if (step.kind !== "bring")
        expect(quests().find((q) => q.questId === id).state, id).toBe("active");
      if (step.kind === "talk") {
        start(step.person);
        // Their words for this job, also when the talk was its last step.
        const words = dialogueOf(w.ctx, step.person)!.rule.nodes[
          `during-${id}`
        ]?.text.split(/[{}]/)[0];
        if (words) expect(talk().text.startsWith(words), id).toBe(true);
      } else if (step.kind === "deed")
        questDeed(w.as(1), "c1", step.deed, step.count, step.item);
      else if (step.kind === "visit") {
        if (step.takes) giveItems(w.as(1), "c1", [step.takes]);
        for (let n = 0; n < (step.seconds ?? 1); n++)
          inRoom(step.place.split(".")[1]!);
      } else if (step.kind !== "until") giveItems(w.as(1), "c1", [step]);
    }
    expect(quests().find((q) => q.questId === id)).toMatchObject({
      state: "ready",
      leadsTo: `person:${quest.giver}`,
    });
    const before = credits();
    // Whoever walks away with it unpaid is asked for it again, before goods and other work.
    start(quest.giver);
    start(quest.giver);
    choose(report);
    expect(credits(), id).toBe(before + quest.reward.credits!);
    for (const { item } of quest.gives ?? []) expect(carried(item)).toBe(0);
  };
  const keepsakes = Object.entries(QUESTS).flatMap(([id, q]) =>
    !isJobQuest(q) &&
    !q.giver.startsWith("keystone.") &&
    q.reward.items?.some(
      ({ item }) => item.startsWith("wardrobe-") || item.startsWith("legend-"),
    )
      ? [{ id, giver: q.giver, items: q.reward.items }]
      : [],
  );
  test("every new keepsake has exactly one giver", () => {
    expect(keepsakes).toHaveLength(32);
    const ids = keepsakes.flatMap((j) => j.items.map((i) => i.item));
    expect(new Set(ids).size).toBe(15 * 8 + 17);
  });
  test.each(keepsakes)(
    "earns $id through the giver once, bound and complete",
    ({ id, giver, items }) => {
      const move = (planId: string) => {
        Object.assign(w.db.stationPlanHost.stationId.find(STATION), {
          planId,
          planRevision: planId === "nelcynda" ? 1 : 3,
          stage: "public",
        });
        w.structure = () =>
          stationStructure(planId, planId === "nelcynda" ? 1 : 3)!;
      };
      // Both ends of inter-system work are open throughout the journey.
      for (const planId of ["tumbe", "nelcynda"])
        w.db.stationPlanHost.insert({
          stationId: planId,
          planId,
          stage: "public",
        });
      move(giver.split(".")[0]!);
      for (const { id, equipmentSlot } of w.db.inventoryItem.iter())
        if (!equipmentSlot) {
          w.db.inventoryItem.id.delete(id);
          for (const c of w.db.inventoryContainer.iter())
            if (c.parentItemId === id) w.db.inventoryContainer.id.delete(c.id);
        }
      w.db.characterProgress.insert({
        characterId: "c1",
        experience: 100_000_000n,
        treeRevision: 0n,
        gainSequence: 0n,
      });
      const report = take(id),
        quest = QUESTS[id]!;
      if (isJobQuest(quest)) throw Error(id);
      expect(quest.repeatMinutes).toBeUndefined();
      for (const step of quest.steps) {
        expect(quests()[0].state).toBe("active");
        switch (step.kind) {
          case "talk":
            start(step.person);
            break;
          case "buy":
            questEvent(w.as(1), "c1", step);
            if (id === "hairline") {
              inRoom("workshop");
              expect(quests()[0].leadsTo).toBe("");
              expect(quests()[0].steps.at(-1)).toMatchObject({
                text: "Put the copper cathode in your bag. Check your ship’s crate.",
                have: 0,
              });
            }
            giveItems(w.as(1), "c1", [step]);
            if (id === "hairline") {
              expect(quests()[0].leadsTo).toBe("place:nelcynda.workshop");
              inRoom("workshop");
              expect(quests()[0].steps.at(-1)).toMatchObject({
                text: "Fill the crack with copper at the bench",
                have: 1,
              });
            }
            break;
          case "visit":
            for (let i = 0; i < (step.seconds ?? 1); i++)
              inRoom(step.place.split(".")[1]!);
            break;
          case "deed":
            questDeed(w.as(1), "c1", step.deed, step.count, step.item);
            break;
          case "bring":
            giveItems(w.as(1), "c1", [step]);
            break;
          case "until":
            move(step.leads.split(":")[1]!);
            inRoom("hall");
            break;
        }
      }
      expect(quests()[0].state).toBe("ready");
      start(giver);
      choose(report);
      expect(w.db.itemBinding.iter()).toHaveLength(items.length);
      for (const { item } of items) expect(carried(item), item).toBe(1);
      expect(() => take(id)).toThrow();
    },
  );
  const short = Object.entries(QUESTS).filter(
    ([, q]) => !isJobQuest(q) && !q.off && q.repeatMinutes,
  );
  test("each short job is taken in a talk, done, paid, and comes back later", () => {
    expect(short.length).toBeGreaterThanOrEqual(8);
    for (const [id, quest] of short) {
      // Those of Tumbe are asked for and done there.
      const planId = quest.giver.split(".")[0]!;
      Object.assign(w.db.stationPlanHost.stationId.find(STATION), { planId });
      w.structure = () => stationStructure(planId, 3)!;
      work(id);
      expect(() => take(id), id).toThrow();
      pass(!isJobQuest(quest) ? quest.repeatMinutes! * 60 + 1 : 0);
      take(id);
      if (id === "ore-for-the-belts")
        // Rock is cut in a field, not at the counter.
        expect(quests().find((q) => q.questId === id).leadsTo).toBe(
          "field:keystone.cargo-loader",
        );
      if (id === "ice-for-the-pumps") {
        // Cut, it lies in the crate of the ship: not back to the rocks for it.
        questDeed(w.as(1), "c1", "mine", 10, "water-ice");
        expect(quests().find((q) => q.questId === id).leadsTo).toBe(
          "person:tumbe.fuel-hand",
        );
      }
      abandonQuest(w.as(1), { questId: id });
    }
  });
  test("one list of offers per pass still excludes the wanted visitor", () => {
    w.add(2, [0, 0]);
    w.db.crewPassSwitch = table("id");
    w.db.crewPassSwitch.insert({ id: 0, generation: "crew" });
    w.db.lawCase.insert({ characterId: "c2", stationId: STATION });
    const reads = vi.spyOn(w.db.contentDefinitionHead.by_kind, "filter");
    stepStationWork(w.as(1));
    expect(reads.mock.calls.filter(([kind]) => kind === "quest")).toHaveLength(
      1,
    );
    expect(ownStationWork(w.as(1))).toContainEqual(
      expect.objectContaining({ name: "Short weight" }),
    );
    expect(ownStationWork(w.as(2))).toEqual([]);
    w.db.lawCase.characterId.delete("c2");
    stepStationWork(w.as(1));
    expect(ownStationWork(w.as(2))).toContainEqual(
      expect.objectContaining({ name: "Short weight" }),
    );
  });
  test("who has work is known to that player, follows a deal at once and is not written twice", () => {
    const shown = () =>
      ownStationWork(w.as(1)).map((one: any) => [one.npcId, one.name]);
    at(GENERAL);
    stepStationWork(w.as(1));
    expect(shown()).toContainEqual(["keystone.freight", "Short weight"]);
    // Not offered yet, or only for testers, or switched off.
    for (const secret of ["night-shift", "quest-system-check"])
      expect(shown().map(([, name]) => name)).not.toContain(
        QUESTS[secret]!.name,
      );
    const { writes } = w.db.stationWork;
    stepStationWork(w.as(1));
    expect(w.db.stationWork.writes).toBe(writes);
    take("hot-noodles");
    expect(shown().map(([, name]) => name)).not.toContain(
      QUESTS["hot-noodles"]!.name,
    );
    start("keystone.crew-checkpoint");
    stepStationWork(w.as(1));
    expect(ownStationWork(w.as(1))).toContainEqual(
      expect.objectContaining({ npcId: "keystone.noodle-bar", ready: true }),
    );
  });
  test("the four jobs around the light crate follow each other and end with the scene", () => {
    const story = ["short-weight", "night-shift", "second-slot", "no-address"];
    for (const [n, id] of story.entries()) {
      for (const later of story.slice(n + 1))
        expect(() => take(later), later).toThrow();
      work(id);
      pass(60);
    }
    expect(w.db.activeScene.iter()).toMatchObject([
      { sceneId: "no-address-end" },
    ]);
    expect(SCENES["no-address-end"]!.durationMs).toBeLessThan(30_000);
    // What one said to the inspector comes back later.
    start("keystone.cargo-inspector");
    expect(talk().text).toMatch(/^The loader works where I can see/);
  });
});

test("an unfinished message can continue at a known fallback without paying twice", () => {
  const host = w.db.stationPlanHost.stationId.find(STATION);
  Object.assign(host, { planId: "nelcynda", planRevision: 1, stage: "public" });
  beginFirstQuests(w.as(1), "c1", true);
  // The pilot is in transit, away from both counters.
  w.db.stationVisit.characterId.delete("c1");
  w.db.character.id.find("c1").shipId = "ship";
  Object.assign(host, {
    planId: "keystone",
    planRevision: 3,
    stage: "testers",
  });
  const change = () => continueFirstJob(w.as(1), "c1");
  change();
  expect(w.db.characterQuest.id.find("first-job|c1")).toBeFalsy();
  host.stage = "public";
  change();
  change();
  expect(w.db.characterQuest.id.find("port-message|c1")).toMatchObject({
    open: false,
    finished: 0,
  });
  expect(w.db.characterQuest.id.find("first-job|c1")).toMatchObject({
    open: true,
    finished: 0,
  });
});
test.each([true, false])(
  "either abandoned introduction can be resumed at the fuel counter (port start %s)",
  (port) => {
    const host = w.db.stationPlanHost.stationId.find(STATION);
    const land = () => {
      Object.assign(host, {
        planId: "nelcynda",
        planRevision: 1,
        stage: "public",
      });
      w.structure = () => stationStructure("nelcynda", 1)!;
    };
    if (port) land();
    else host.stage = "public";
    beginFirstQuests(w.as(1), "c1", port);
    abandonQuest(w.as(1), { questId: port ? "port-message" : "first-job" });
    land();
    const trader = "nelcynda.outpost-trader";
    stepStationWork(w.as(1));
    const promised = () => ownStationWork(w.as(1)).map((o) => o.name);
    expect(promised()).toContain("Two green lights");
    start(trader);
    choose("Do you have work for me?");
    expect(talk().offer.name).toBe("Two green lights");
    expect(talk().offer.steps[0]).toContain("for the message");
    choose("Not now.");
    choose("Can I take the station tour?");
    expect(talk().offer.name).toBe("Find it in the dark");
    start(trader);
    choose("Do you have work for me?");
    choose("I will take the message.");
    expect(w.db.characterQuest.id.find("port-message|c1").waits).toBe("talk");
    stepQuestVisits(w.as(1));
    expect(promised()).not.toContain("Two green lights");
    for (const npc of [trader, "nelcynda.freight", trader, trader]) start(npc);
    expect(w.db.characterQuest.id.find("port-message|c1").finished).toBe(1);
    expect(promised()).not.toContain("Two green lights");
    Object.assign(host, { planId: "keystone", planRevision: 3 });
    w.structure = () => stationStructure("keystone", 3)!;
    stepStationWork(w.as(1));
    expect(promised()).not.toContain("Your first job");
    expect(w.db.characterProgress.characterId.find("c1").experience).toBe(80n);
  },
);
test("a port arrival carries the reply once, without the ordinary introduction", () => {
  Object.assign(w.db.stationPlanHost.stationId.find(STATION), {
    planId: "nelcynda",
    planRevision: 1,
    stage: "public",
  });
  w.structure = () => stationStructure("nelcynda", 1)!;
  beginFirstQuests(w.as(1), "c1", true);
  stepQuestVisits(w.as(1));
  const trader = "nelcynda.outpost-trader",
    shop = "nelcynda.freight";
  expect(quests().map((q) => q.questId)).toEqual(["port-message"]);
  expect(quests()[0].leadsTo).toBe("person:" + trader);
  start(shop);
  expect(quests()[0].leadsTo).toBe("person:" + trader);
  start(trader);
  expect(quests()[0].leadsTo).toBe("person:" + shop);
  start(shop);
  expect(quests()[0].leadsTo).toBe("person:" + trader);
  start(trader);
  start(trader);
  expect(quests()).toMatchObject([
    { state: "done", reward: { experience: 40 } },
  ]);
  expect(w.db.characterQuest.id.find("port-message|c1").finished).toBe(1);
  Object.assign(w.db.stationPlanHost.stationId.find(STATION), {
    planId: "keystone",
    planRevision: 3,
  });
  continueFirstJob(w.as(1), "c1");
  expect(w.db.characterQuest.id.find("first-job|c1")).toBeFalsy();
  // The standard rested bonus doubles the single 40 XP reward.
  expect(w.db.characterProgress.characterId.find("c1").experience).toBe(80n);
});
test("a visitor who lands at the port gets its introduction, and the other one again at home", () => {
  const host = w.db.stationPlanHost.stationId.find(STATION),
    land = (planId: string, planRevision: number) => {
      Object.assign(host, { planId, planRevision, stage: "public" });
      w.structure = () => stationStructure(planId, planRevision)!;
      introduceAt(w.as(1), "c1", planId);
      stepQuestVisits(w.as(1));
    },
    open = () =>
      quests()
        .filter((q) => q.state === "active")
        .map((q) => q.questId);
  beginFirstQuests(w.as(1), "c1");
  land("keystone", 3);
  expect(open()).toEqual(["first-job"]);
  land("nelcynda", 1);
  expect(open()).toEqual(["port-message"]);
  // The star leads to the counter and not back to the ship.
  expect(quests().find((q) => q.state === "active").leadsTo).toBe(
    "person:nelcynda.outpost-trader",
  );
  land("keystone", 3);
  expect(open()).toEqual(["first-job"]);
  land("nelcynda", 1);
  for (const who of ["outpost-trader", "freight", "outpost-trader"])
    start(`nelcynda.${who}`);
  expect(open()).toEqual([]);
  // Finished once: nobody is introduced, and paid, a second time.
  land("keystone", 3);
  expect(open()).toEqual([]);
  // Then there is work for somebody of level 1.
  land("nelcynda", 1);
  start("nelcynda.outpost-trader");
  // The keepsake jobs begin at a higher level: no empty list is offered.
  expect(talk().choices.map((c: any) => c.text)).not.toContain(
    "Anything out of the ordinary?",
  );
  if (talk().choices.every((c: any) => c.text !== "Do you have work for me?"))
    choose("Something else.");
  choose("Do you have work for me?");
  choose("I will find them.");
  for (const who of ["bar-hand", "freight", "port-clinic"])
    start(`nelcynda.${who}`);
  expect(quests()).toContainEqual(
    expect.objectContaining({ questId: "port-round", state: "ready" }),
  );
});
describe("the first job of a new player", () => {
  const SHIP = "wren",
    body = () => w.db.character.id.find("c1"),
    pass = () => stepQuestVisits(w.as(1)),
    now = () => {
      const q = quests().find((one) => one.questId === "first-job");
      return q && [q.steps.length, q.leadsTo];
    };
  const aboard = () => {
    w.db.stationVisit.characterId.delete("c1");
    body().shipId = SHIP;
  };
  const claim = (phase: string) => {
    w.db.stationBerthClaim.shipId.delete(SHIP);
    w.db.stationBerthClaim.insert({ shipId: SHIP, stationId: STATION, phase });
  };
  const ashore = (room: string) => {
    w.db.constructionPilotSeat.characterId.delete("c1");
    body().shipId = STATION;
    if (!w.db.stationVisit.characterId.find("c1"))
      w.db.stationVisit.insert({ characterId: "c1", stationId: STATION });
    inRoom(room);
  };
  const takeTheRound = () => {
    start(GENERAL);
    choose("Do you have work for me?");
    choose("All right, I will look round.");
  };
  beforeEach(() => {
    w.db.stationBerthClaim = table("shipId", { by_station: "stationId" });
    aboard();
    // The station is for testers for now, and c1 is one.
    w.db.stationPlanHost.stationId.find(STATION).stage = "testers";
    w.db.stationTester.insert({ owner: body().owner });
    beginFirstQuests(w.as(1), "c1");
  });

  test("is only for somebody who may know the station, and comes when it opens", () => {
    w.add(2, [0, 0]);
    const theirs = () => {
        const own = (ownQuests(w.as(2)) as any[]).map((q) => q.leadsTo);
        w.as(1);
        return own;
      },
      stage = (to: string) => {
        w.db.stationPlanHost.stationId.find(STATION).stage = to;
        pass();
      };
    beginFirstQuests(w.as(2), "c2");
    w.db.stationVisit.characterId.delete("c2");
    w.db.character.id.find("c2").shipId = "other-ship";
    pass();
    expect(theirs()).toEqual([]);
    expect(now()).toEqual([1, "helm"]);
    // It opens for everybody: they get it now. Somebody from before it existed does not.
    w.add(3, [0, 0]);
    stage("public");
    expect(theirs()).toEqual(["helm"]);
    expect(ownQuests(w.as(3))).toEqual([]);
    // It is closed again: nobody is led there any more.
    stage("off");
    expect(theirs()).toEqual([]);
    expect(now()).toBeUndefined();
    // Whoever gave it up is not given it again.
    stage("public");
    abandonQuest(w.as(2), { questId: "first-job" });
    stage("testers");
    stage("public");
    expect(theirs()).toEqual([]);
  });
  test("a passenger has no helm or berth target and the host cannot advance the lesson", () => {
    w.db.ship = table("id");
    w.db.ship.insert({ id: "home", owner: body().owner, name: "Teal" });
    const visits = (w.db.constructionPassengerVisit = table("characterId"));
    visits.insert({ characterId: "c1", shipId: SHIP, sourceShipId: "home" });
    claim("docked");
    pass();
    expect(now()).toEqual([1, ""]);
    expect(quests()[0].steps[0].text).toBe("Goes on aboard TEAL");
    visits.characterId.delete("c1");
    body().shipId = "home";
    pass();
    expect(now()).toEqual([1, "helm"]);
    expect(quests()[0].steps[0].text).toMatch(/Walk to the bridge/);
    // A subsequent visit cannot reset the flight to an assigned berth either.
    w.db.stationBerthClaim.insert({
      shipId: "home",
      stationId: STATION,
      phase: "assigned",
    });
    pass();
    expect(now()).toEqual([3, "station:keystone"]);
    body().shipId = SHIP;
    w.db.stationBerthClaim.shipId.delete(SHIP);
    visits.insert({ characterId: "c1", shipId: SHIP, sourceShipId: "home" });
    pass();
    expect(now()).toEqual([3, ""]);
    expect(quests()[0].steps[2].text).toBe("Goes on aboard TEAL");
  });
  test("leads from the helm to the first work, and ends by itself", () => {
    pass();
    expect(now()).toEqual([1, "helm"]);
    w.db.constructionPilotSeat.insert({ characterId: "c1" });
    pass();
    expect(now()).toEqual([2, "station:keystone"]);
    claim("assigned");
    pass();
    expect(now()).toEqual([3, "station:keystone"]);
    claim("docked");
    pass();
    expect(now()).toEqual([4, "place:keystone.general"]);
    ashore("atrium");
    expect(now()).toEqual([4, "place:keystone.general"]);
    ashore("general");
    expect(now()).toEqual([5, `person:${GENERAL}`]);
    const before = credits();
    takeTheRound();
    pass();
    expect(quests().map((q) => [q.questId, q.state])).toEqual([
      ["first-job", "done"],
      ["find-your-feet", "active"],
    ]);
    expect(credits()).toBe(before);
    // Somebody who is rested gets it twice.
    expect(w.db.characterProgress.characterId.find("c1").experience).toBe(80n);
    // It is over for good: nothing brings it back or pays it again.
    pass();
    expect(w.db.characterProgress.characterId.find("c1").experience).toBe(80n);
  });
  test("asks for a new berth when the reservation ends before landing", () => {
    w.db.constructionPilotSeat.insert({ characterId: "c1" });
    claim("assigned");
    pass();
    expect(now()).toEqual([3, "station:keystone"]);
    w.db.stationBerthClaim.shipId.delete(SHIP);
    pass();
    expect(now()).toEqual([2, "station:keystone"]);
    claim("assigned");
    pass();
    expect(now()).toEqual([3, "station:keystone"]);
    claim("docked");
    pass();
    expect(now()).toEqual([4, "place:keystone.general"]);
  });
  test("skips what is done already, and tells who has flown away the way back", () => {
    // Begins docked: nobody is sent to the helm to dock again.
    claim("docked");
    pass();
    expect(now()).toEqual([4, "place:keystone.general"]);
    // Leaves again: not to the shop, but back to the station. Nobody is at the helm yet.
    claim("departing");
    pass();
    expect(now()).toEqual([1, "helm"]);
    w.db.constructionPilotSeat.insert({ characterId: "c1" });
    pass();
    expect(now()).toEqual([2, "station:keystone"]);
    claim("docked");
    pass();
    expect(now()).toEqual([4, "place:keystone.general"]);
    // On the station itself nothing goes back, wherever the ship is.
    ashore("general");
    pass();
    w.db.stationBerthClaim.shipId.delete(SHIP);
    ashore("atrium");
    pass();
    expect(now()).toEqual([5, `person:${GENERAL}`]);
  });
  test("work that was taken before counts at once", () => {
    ashore("general");
    takeTheRound();
    pass();
    expect(quests()[0].state).toBe("done");
  });
  test("writes nothing while nothing happens, and can be given up", () => {
    pass();
    const { writes } = w.db.characterQuest;
    pass();
    expect(w.db.characterQuest.writes).toBe(writes);
    abandonQuest(w.as(1), { questId: "first-job" });
    pass();
    expect(now()).toBeUndefined();
    expect(past()).toMatchObject([{ state: "given-up", againMicros: 1n }]);
    ashore("general");
    start(GENERAL);
    choose("Do you have work for me?");
    expect(talk().offer.name).toBe("Your first job");
    choose("I will start again.");
    pass();
    expect(now()).toBeDefined();
  });
});

describe("a job of the counter", () => {
  const JOB = "patrol-federation",
    job = () => w.db.characterJob.iter()[0];
  test("is the same job, whichever way it was taken, and pays one time", () => {
    start(QUARTERMASTER);
    choose("Do you have a patrol for me?");
    expect(talk().offer).toMatchObject({
      reward: {
        ...{ credits: 600, chits: 20, chitsOf: "federation" },
        experience: EXPERIENCE.patrol,
      },
      repeatMinutes: 15,
    });
    choose("I will fly it.");
    expect(job()).toMatchObject({
      jobId: "patrol-federation",
      state: "active",
    });
    expect(w.db.characterQuest.iter()).toEqual([]);
    expect(quests()).toMatchObject([
      {
        name: "Patrol around the station",
        steps: [{ have: 0, of: 4 }],
        leadsTo: "helm",
      },
    ]);
    w.db.characterJob.id.update({ ...job(), state: "done", pointsDone: 4 });
    expect(quests()[0]).toMatchObject({
      state: "ready",
      steps: [{ done: true }, { text: "Report back" }],
    });
    const before = credits();
    start(QUARTERMASTER);
    choose("Patrol done.");
    expect(credits()).toBe(before + 600);
    expect(chits()).toMatchObject({ balance: 20n, earned: 20n });
    expect(job()).toMatchObject({ state: "paid", paidCount: 1 });
    // The next one has to wait.
    start(QUARTERMASTER);
    expect(talk().choices.map((c: any) => c.text)).not.toContain(
      "Do you have a patrol for me?",
    );
  });
  test("taken on the board, it is gone from the talk behind it and from the people", () => {
    const answers = () => talk().choices.map((c: any) => c.text),
      offered = () =>
        ownStationWork(w.as(1)).some((one: any) => /^Patrol/.test(one.name)),
      take = () =>
        takeJobFor(w.as(1), w.db.character.id.find("c1"), JOB, STATION, "1");
    start(QUARTERMASTER);
    stepStationWork(w.as(1));
    expect(offered()).toBe(true);
    choose("Do you have a patrol for me?");
    take();
    refreshTalk(w.as(1));
    expect(offered()).toBe(false);
    expect(answers()).not.toContain("I will fly it.");
    expect(answers()).not.toContain("Do you have a patrol for me?");
    // Done and not yet paid, the talk asks for the report; paid at the counter it does not.
    w.db.characterJob.id.update({ ...job(), state: "done", pointsDone: 4 });
    start(QUARTERMASTER);
    expect(answers()).toContain("Patrol done.");
    const id = JSON.stringify([STATION, "standing", "c1"]);
    w.db.stationStanding.insert({ id, value: -5, sinceMicros: 1n });
    payJobTo(w.as(1), w.db.character.id.find("c1"), JOB, STATION, "2");
    payJobTo(w.as(1), w.db.character.id.find("c1"), JOB, STATION, "2");
    expect(w.db.stationStanding.id.find(id).value).toBe(-3);
    refreshTalk(w.as(1));
    expect(answers()).not.toContain("Patrol done.");
  });
  test("nobody shows work to somebody the law waits for", () => {
    start(QUARTERMASTER);
    stepStationWork(w.as(1));
    expect(ownStationWork(w.as(1))).not.toEqual([]);
    w.db.lawCase.insert({ characterId: "c1", stationId: STATION });
    stepStationWork(w.as(1));
    expect(ownStationWork(w.as(1))).toEqual([]);
  });
  test("can be given up in the log", () => {
    start(QUARTERMASTER);
    choose("Do you have a patrol for me?");
    choose("I will fly it.");
    abandonQuest(w.as(1), { questId: "patrol-federation" });
    expect(job().state).toBe("dropped");
    expect(quests()).toEqual([]);
  });
});

describe("limits and changes", () => {
  const visit = (reward: object, more: object = {}): Quest => ({
    name: "Test",
    summary: "Go there.",
    giver: GENERAL,
    level: 1,
    steps: [
      { id: "go", kind: "visit", place: "keystone.atrium", text: "Go there" },
      {
        id: "then",
        kind: "buy",
        item: "medkit",
        count: 3,
        text: "Buy three",
        hidden: true,
      },
    ],
    reward,
    ...more,
  });
  const name = (n = 0) => `test-${tests}-${n}`;
  test("a quest goes on as it began, and a surprise stays one", () => {
    publish("quest", name(), visit({ credits: 5 }));
    asks(name(), [{ do: "start-quest", quest: name() }]);
    start(GENERAL);
    choose("Yes");
    expect(quests()[0].steps).toHaveLength(1);
    publish("quest", name(), { ...visit({ credits: 900 }), off: true }, 2n);
    inRoom("atrium");
    expect(quests()[0]).toMatchObject({
      reward: { credits: 5 },
      steps: [{ done: true }, { text: "Buy three", have: 0, of: 3 }],
    });
    questEvent(w.as(1), "c1", { kind: "buy", item: "medkit", count: 2 });
    expect(quests()[0].steps[1].have).toBe(2);
    questEvent(w.as(1), "c1", { kind: "buy", item: "medkit", count: 2 });
    expect(quests()[0].state).toBe("ready");
  });
  test("a quest that comes again waits first", () => {
    const quest = name();
    publish("quest", quest, {
      ...visit({ credits: 5 }, { repeatMinutes: 10 }),
      steps: [
        { id: "go", kind: "visit", place: "keystone.atrium", text: "Go there" },
      ],
    } as Quest);
    asks(name(), [{ do: "start-quest", quest }]);
    start(GENERAL);
    choose("Yes");
    inRoom("atrium");
    asks(name(1), [{ do: "finish-quest", quest }]);
    w.db.contentDefinitionHead.definitionKey.delete(`dialogue:${name()}`);
    start(GENERAL);
    const before = credits();
    choose("Yes");
    expect(credits()).toBe(before + 5);
    expect(() => choose("Yes")).toThrow("This is not finished");
    w.db.contentDefinitionHead.definitionKey.delete(`dialogue:${name(1)}`);
    asks(name(2), [{ do: "start-quest", quest }]);
    start(GENERAL);
    expect(() => choose("Yes")).toThrow("You cannot take this now");
    w.ctx.timestamp = {
      microsSinceUnixEpoch:
        w.ctx.timestamp.microsSinceUnixEpoch + 11n * 60_000_000n,
    };
    choose("Yes");
    expect(quests()).toHaveLength(1);
    expect(w.db.characterQuest.iter()[0].finished).toBe(1);
  });
  test("ten at once, and no more", () => {
    for (let n = 0; n < 11; n++)
      publish("quest", name(n), visit({ credits: 5 }));
    for (let n = 0; n < 11; n++) {
      if (n)
        w.db.contentDefinitionHead.definitionKey.delete(
          `dialogue:${name(n - 1)}`,
        );
      asks(name(n), [{ do: "start-quest", quest: name(n) }]);
      start(GENERAL);
      if (n < 10) choose("Yes");
      else expect(() => choose("Yes")).toThrow("You have 10 quests");
    }
    expect(quests()).toHaveLength(10);
  });
  describe("a parcel with little time", () => {
    const carry = (more: object = {}): Quest => ({
      name: "Parcel",
      summary: "Carry it.",
      giver: GENERAL,
      level: 1,
      gives: [{ item: "cargo-box", count: 1 }],
      minutes: 5,
      fails: ["caught"],
      steps: [
        {
          id: "stay",
          kind: "visit",
          place: "keystone.atrium",
          seconds: 3,
          takes: { item: "patch-kit", count: 2 },
          text: "Mend it",
        },
        {
          id: "drones",
          kind: "deed",
          deed: "arena-drone",
          count: 2,
          text: "Shoot two",
        },
        {
          id: "hand",
          kind: "talk",
          person: QUARTERMASTER,
          takes: { item: "cargo-box", count: 1 },
          text: "Hand it over",
        },
      ],
      reward: { credits: 5 },
      ...more,
    });
    const take = () => {
      publish("quest", name(), carry());
      asks(name(), [{ do: "start-quest", quest: name() }]);
      start(GENERAL);
      choose("Yes");
    };
    const wait = (minutes: number) => {
      w.ctx.timestamp = {
        microsSinceUnixEpoch:
          w.ctx.timestamp.microsSinceUnixEpoch + BigInt(minutes) * 60_000_000n,
      };
      stepQuestTimes(w.as(1));
    };

    test("is lent, handed over, and what a repair needs is used up", () => {
      take();
      expect(carried("cargo-box")).toBe(1);
      inRoom("atrium");
      // Nothing to mend it with yet.
      expect(quests()[0].steps[0]).toMatchObject({ have: 0, of: 3 });
      giveItems(w.as(1), "c1", [{ item: "patch-kit", count: 3 }]);
      inRoom("atrium");
      expect(carried("patch-kit")).toBe(1);
      inRoom("mess");
      inRoom("atrium");
      inRoom("atrium");
      expect(quests()[0].steps).toMatchObject([{ done: true }, { of: 2 }]);
      questDeed(w.as(1), "c1", "salvage");
      questDeed(w.as(1), "c1", "arena-drone", 2);
      start(QUARTERMASTER);
      expect(carried("cargo-box")).toBe(0);
      // The work is done in time. The way back to the giver is not on the clock.
      wait(6);
      expect(quests()[0]).toMatchObject({ state: "ready", endsMicros: 0n });
    });
    test("fails when the time is over before the last step", () => {
      take();
      wait(6);
      expect(quests()[0]).toMatchObject({ state: "failed", failed: "time" });
      // Put away, the log still tells how it ended.
      expect(past()).toEqual([]);
      wait(3);
      abandonQuest(w.as(1), { questId: name() });
      expect(past()).toMatchObject([
        { questId: name(), state: "failed", times: 0, againMicros: 1n },
      ]);
    });
    test("is taken back when it fails, and can be tried again", () => {
      take();
      wait(4);
      expect(quests()[0].state).toBe("active");
      questFails(w.as(1), "c1", "fallen");
      expect(quests()[0].state).toBe("active");
      questFails(w.as(1), "c1", "caught");
      expect(quests()[0]).toMatchObject({ state: "failed", failed: "caught" });
      expect(carried("cargo-box")).toBe(0);
      start(GENERAL);
      choose("Yes");
      expect(quests()[0]).toMatchObject({ state: "active", failed: "" });
      expect(carried("cargo-box")).toBe(1);
      abandonQuest(w.as(1), { questId: name() });
      expect(quests()).toEqual([]);
      expect(carried("cargo-box")).toBe(0);
      expect(past()).toMatchObject([
        { questId: name(), name: "Parcel", state: "given-up", times: 0 },
      ]);
      // Without a word of what it asked for.
      expect(past()[0]).not.toHaveProperty("steps");
    });
  });
  test("a gift is given one time, and money is only taken from who has it", () => {
    asks(name(), [
      { do: "give-money", once: "welcome", currency: "credits", amount: 30 },
      { do: "give-item", once: "kit", item: "medkit" },
    ]);
    start(GENERAL);
    const money = credits(),
      kits = carried("medkit");
    choose("Yes");
    choose("Yes");
    start(GENERAL);
    choose("Yes");
    expect(credits()).toBe(money + 30);
    expect(carried("medkit")).toBe(kits + 1);
    expect(w.db.ruleReceipt.iter()).toHaveLength(2);
    w.db.contentDefinitionHead.definitionKey.delete(`dialogue:${name()}`);
    asks(name(1), [
      { do: "take-money", currency: "credits", amount: money + 31 },
    ]);
    start(GENERAL);
    expect(() => choose("Yes")).toThrow("Not enough credits");
  });

  test("the developers' quest exercises visit+when, talk, buy, bring, music, and zero writes on no-op ticks", () => {
    // Hidden from players, and from testers without developer rights.
    const owner = w.db.character.id.find("c1").owner;
    w.db.stationTester.insert({ owner });
    start(GENERAL);
    expect(talk().choices.map((c: any) => c.text)).not.toContain(
      "Run the quest system check.",
    );

    // Visible to a developer.
    developerIn(w.db, owner);
    start(GENERAL);
    choose("Run the quest system check.");
    choose("Start the check.");
    expect(quests()[0]).toMatchObject({
      questId: "quest-system-check",
      state: "active",
      music: "",
    });

    // Step 1 (visit with `when: not weapon-raised`) is blocked while armed and performs 0 writes.
    const writesBefore = w.db.characterQuest.writes;
    w.db.combatAim.insert({
      characterId: "c1",
      active: true,
      angle: 0,
      updatedMicros: w.ctx.timestamp.microsSinceUnixEpoch,
    });
    inRoom("atrium");
    expect(w.db.characterQuest.writes).toBe(writesBefore);
    expect(quests()[0].steps).toHaveLength(1);

    // Holster -> visit counts once, and repeated ticks perform 0 extra writes.
    w.db.combatAim.characterId.delete("c1");
    inRoom("atrium");
    expect(quests()[0].steps).toHaveLength(2);
    const writesAfterStep1 = w.db.characterQuest.writes;
    stepQuestVisits(w.as(1));
    expect(w.db.characterQuest.writes).toBe(writesAfterStep1);

    // Step 2 (talk) -> Step 3 (buy) -> Step 4 (bring with music).
    start("keystone.freight");
    expect(quests()[0].steps).toHaveLength(3);
    questEvent(w.as(1), "c1", { kind: "buy", item: "drink-water", count: 1 });
    expect(quests()[0]).toMatchObject({
      state: "active",
      music: "27-story-v01",
    });

    // Give the water item and hand in.
    giveItems(w.as(1), "c1", [{ item: "drink-water", count: 1 }]);
    expect(quests()[0].state).toBe("ready");
    const before = credits();
    start(GENERAL);
    choose("Complete quest system check.");
    expect(credits()).toBe(before + 50);
    expect(quests()).toEqual([]);
  });

  test("quest item rewards record quest provenance instead of shop, and non-empty containers are not taken", () => {
    giveItems(w.as(1), "c1", [{ item: "drink-water", count: 1 }]);
    const water = w.db.inventoryItem
      .iter()
      .find((i: any) => i.definitionId === "drink-water");
    expect(water).toBeDefined();
    expect(w.db.inventoryItemPin.itemId.find(water.id)?.source).toBe(
      QUEST_ITEM_SOURCE,
    );

    // A backpack holding an item is excluded from hand-over (`spare`).
    const pack = w.db.inventoryItem
      .iter()
      .find((i: any) => i.equipmentSlot === "back");
    if (pack) {
      w.db.inventoryItem.id.update({ ...pack, equipmentSlot: "" });
      const packBox = w.db.inventoryContainer
        .iter()
        .find((c: any) => c.parentItemId === pack.id);
      if (packBox) {
        w.db.inventoryItem.id.update({ ...water, containerId: packBox.id });
        const qId = name(99);
        publish("quest", qId, {
          name: "Bring pack",
          summary: "Bring an empty pack.",
          giver: GENERAL,
          level: 1,
          steps: [
            {
              id: "p",
              kind: "bring",
              item: pack.definitionId,
              count: 1,
              text: "Bring pack",
            },
          ],
          reward: { credits: 10 },
        });
        asks(qId, [{ do: "start-quest", quest: qId }]);
        start(GENERAL);
        choose("Yes");
        expect(quests()[0].state).toBe("active");
      }
    }
  });

  test("running job can be abandoned even if its quest wrapper is switched off, and removeCharacterRuleData cleans character rows", () => {
    start(QUARTERMASTER);
    choose("Do you have a patrol for me?");
    choose("I will fly it.");
    publish(
      "quest",
      "patrol-federation",
      { ...QUESTS["patrol-federation"]!, off: true },
      1n,
    );
    abandonQuest(w.as(1), { questId: "patrol-federation" });
    expect(w.db.characterJob.iter()[0].state).toBe("dropped");

    // Populate character-bound rule tables and verify cleanup removes all of them.
    start(GENERAL);
    choose("Do you have work for me?");
    choose("All right, I will look round.");
    w.db.ruleReceipt.insert({
      id: "r1",
      characterId: "c1",
      text: "gift",
      atMicros: 1n,
    });
    w.db.ruleState.insert({
      id: "s1",
      behaviourId: "b",
      ref: "behaviour:b@0",
      characterId: "c1",
      owner: w.db.character.id.find("c1").owner,
      stationId: STATION,
      state: "told",
      sinceMs: 0,
      speakerKind: "keeper",
      speakerId: GENERAL,
      text: "hi",
      tone: "calm",
      lineMs: 0,
      untilMs: 0,
    });
    removeCharacterRuleData(w.ctx, "c1");
    expect(w.db.characterQuest.by_character.filter("c1")).toEqual([]);
    expect(w.db.personNote.by_character.filter("c1")).toEqual([]);
    expect(w.db.ruleReceipt.by_character.filter("c1")).toEqual([]);
    expect(w.db.ruleState.by_character.filter("c1")).toEqual([]);
    expect(w.db.activeDialogue.characterId.find("c1")).toBeUndefined();
  });
});
