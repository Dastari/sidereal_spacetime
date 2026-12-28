/**
 * Every question a rule can ask and every order it can give, against the module's own code (#879).
 * A new question without a line here does not compile.
 */
import { beforeEach, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("../spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("../auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
import { holds, type Action, type Condition } from "@sidereal/scripting/rules";
import { wingToStation } from "@sidereal/sim/station-structure";
import { issuePersonalKit } from "../personal-kit";
import { alarmOn, raiseAlarm } from "../station-alarm";
import {
  developerIn,
  knowledgeTables,
  piratesIn,
  STATION,
  stationWorld,
  table,
} from "../station-test-world";
import { changeMoney, moneyOf } from "../wallet";
import { runAction } from "./actions";
import { factsOf, noteKey } from "./facts";
import { giveItems } from "./quests";
import { bangOf } from "../station-hearing";

const PERSON = "keystone.general",
  CHITS = "chits:federation",
  KIT = "patch-kit";
let w: ReturnType<typeof stationWorld>;
const body = () => w.db.character.id.find("c1");
const place = (room: string) => {
  const { plan } = w.structure(),
    { rect, deck, wing } = plan.rooms.find(({ id }) => id === room)!;
  [body().localX, body().localY] = wingToStation(
    plan.wings.find(({ id }) => id === wing)!,
    [rect[0] + 1.5, rect[1] + 1.5],
  );
  w.db.stationVisit.characterId.find("c1").deck = deck;
};
const pay = (currency: "credits" | typeof CHITS, delta: bigint) =>
  changeMoney(w.as(1), body(), {
    currency: currency as "credits",
    delta,
    reason: "test",
    operationId: `test-${currency}`,
    ref: "",
  });
const carried = (item: string) =>
  factsOf(w.ctx, "c1", STATION, PERSON).itemCount(item);
const run = (action: Action) =>
  runAction(w.as(1), action, "c1", STATION, PERSON);

beforeEach(() => {
  w = stationWorld();
  w.db.stationPlanHost.stationId.find(STATION).stage = "public";
  const mine = { by_character: "characterId" };
  Object.assign(w.db, {
    ...knowledgeTables(),
    personNote: table("id", mine),
    characterQuest: table("id", { ...mine, by_waits: "waits" }),
    characterWallet: table("characterId"),
    characterCurrency: table("id", mine),
    currencyChange: table("id", mine),
    characterJob: table("id", { ...mine, by_state: "state" }),
    ruleReceipt: table("id", mine),
    factionStance: table("key"),
    stationTester: table("owner"),
    stationFound: table("key", { by_station: "stationId" }),
    stationBerthClaim: table("shipId", { by_station: "stationId" }),
    lawCase: table("characterId"),
    ruleHealth: table("definition"),
    ruleTrace: table("seq"),
    activeScene: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    inventoryContainer: table("id", {
      ...mine,
      by_ship: "shipId",
      by_parent_item: "parentItemId",
    }),
    inventoryItem: table("id", { ...mine, by_container: "containerId" }),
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
    inventoryContainerSlotPolicy: table("containerId"),
    shipCargoContainer: table("id", { by_ship: "shipId" }),
    constructionFlightBinding: table("shipId"),
    constructionLocation: table("characterId"),
  });
  w.add(1, [0, 0]);
  issuePersonalKit(w.as(1), "c1");
  place("atrium");
});

type Question = Extract<Condition, { is: string }>;
/** The question, and what makes its answer yes. */
const ASKED: {
  [K in Question["is"]]: [Extract<Question, { is: K }>, () => void];
} = {
  "weapon-raised": [
    { is: "weapon-raised" },
    () => {
      const { microsSinceUnixEpoch } = w.ctx.timestamp;
      w.db.combatAim.insert({
        characterId: "c1",
        active: true,
        updatedMicros: microsSinceUnixEpoch,
        updatedStep: 0n,
      });
    },
  ],
  "in-room": [{ is: "in-room", rooms: ["ring", "arena"] }, () => place("ring")],
  "on-station": [
    { is: "on-station", station: "keystone" },
    () =>
      w.db.stationVisit.insert({
        characterId: "c1",
        owner: body().owner,
        stationId: STATION,
        deck: 2,
        z: 0,
      }),
  ],
  "at-helm": [
    { is: "at-helm" },
    () => w.db.constructionPilotSeat.insert({ characterId: "c1" }),
  ],
  berth: [
    { is: "berth", station: "keystone", state: "held" },
    () => {
      body().shipId = "s1";
      w.db.stationBerthClaim.insert({
        shipId: "s1",
        stationId: STATION,
        phase: "docked",
      });
    },
  ],
  wanted: [
    { is: "wanted" },
    () => w.db.lawCase.insert({ characterId: "c1", stationId: STATION }),
  ],
  "has-item": [
    { is: "has-item", item: KIT, count: 3 },
    () => giveItems(w.as(1), "c1", [{ item: KIT, count: 3 }]),
  ],
  "has-money": [
    { is: "has-money", currency: "credits", atLeast: 1_000_000 },
    () => pay("credits", 1_000_000n),
  ],
  level: [
    { is: "level", atLeast: 2 },
    () =>
      w.db.characterProgress.insert({
        characterId: "c1",
        experience: 1_000_000n,
      }),
  ],
  standing: [
    { is: "standing", faction: "federation", atLeast: 10 },
    () => pay(CHITS, 10n),
  ],
  "at-war": [
    { is: "at-war", faction: "federation" },
    () =>
      w.db.factionStance.insert({
        key: "p:c1/f:federation",
        standing: 0,
        atWar: true,
      }),
  ],
  quest: [
    { is: "quest", quest: "find-your-feet", state: "active" },
    () => run({ do: "start-quest", quest: "find-your-feet" }),
  ],
  remembers: [
    { is: "remembers", key: "met", atLeast: 2, withinMinutes: 5 },
    () => run({ do: "remember", key: "met", add: 2 }),
  ],
  alarm: [
    { is: "alarm" },
    () => raiseAlarm(w.ctx, STATION, { deck: 2, x: 0, y: 0 }),
  ],
  "unknown-place": [
    { is: "unknown-place", place: "wild-gates" },
    () =>
      w.db.stationPlanHost.insert({
        ...w.db.stationPlanHost.stationId.find(STATION),
        ...{ stationId: "wild-gate-bise-1", stage: "found" },
      }),
  ],
  "can-learn": [
    { is: "can-learn", fact: "keystone-ice.seen" },
    () => piratesIn(w.db),
  ],
  knows: [
    { is: "knows", fact: "keystone-ice.seen" },
    () => {
      piratesIn(w.db);
      run({ do: "learn", fact: "keystone-ice.seen" });
    },
  ],
  tester: [
    { is: "tester" },
    () => w.db.stationTester.insert({ owner: body().owner }),
  ],
  developer: [{ is: "developer" }, () => developerIn(w.db, body().owner)],
};
test.each(Object.keys(ASKED) as Question["is"][])(
  "“%s” is no, and then yes",
  (is) => {
    const [question, make] = ASKED[is],
      answer = () => holds(question, factsOf(w.ctx, "c1", STATION, PERSON));
    if (is === "on-station") w.db.stationVisit.characterId.delete("c1");
    expect(answer()).toBe(false);
    make();
    expect(answer()).toBe(true);
  },
);

/** What the other tests of this folder do not play: they cover money, gifts, quests and scenes. */
test("a rule takes things, forgets, and raises the alarm where something was heard", () => {
  giveItems(w.as(1), "c1", [{ item: KIT, count: 3 }]);
  const had = carried(KIT);
  run({ do: "take-item", item: KIT, count: 2 });
  expect(carried(KIT)).toBe(had - 2);
  expect(() => run({ do: "take-item", item: KIT, count: 99 })).toThrow();
  expect(carried(KIT)).toBe(had - 2);
  pay("credits", 50n);
  const money = moneyOf(w.db, "c1", "credits").balance;
  run({ do: "take-money", currency: "credits", amount: 20 });
  expect(moneyOf(w.db, "c1", "credits").balance).toBe(money - 20n);
  run({ do: "remember", key: "met" });
  run({ do: "forget", key: "met" });
  expect(w.db.personNote.id.find(noteKey(PERSON, "c1", "met"))).toBeUndefined();
  // Nobody heard anything, so there is nothing to raise it for (#2197).
  run({ do: "raise-alarm" });
  expect(alarmOn(w.ctx, STATION)).toBeUndefined();
  bangOf(w.ctx, "c1", 20);
  run({ do: "raise-alarm" });
  expect(alarmOn(w.ctx, STATION)).toMatchObject({ room: "atrium" });
  // Whoever was told of a hidden place knows it, and is not told again.
  ASKED["unknown-place"][1]();
  run({ do: "tell-place", place: "wild-gates" });
  const { unknownPlace } = factsOf(w.ctx, "c1", STATION, PERSON);
  expect(unknownPlace!("wild-gates")).toBe(false);
});
