import { savedCode } from "../station-lock-rights";
import { beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("../spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("../auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
/** A test may let people stand somewhere else. */
const moved = vi.hoisted(() => new Map<string, { x: number; y: number }>());
vi.mock("@sidereal/sim/npc-places", async (original) => {
  const real = await original<typeof import("@sidereal/sim/npc-places")>();
  return {
    ...real,
    npcPlaces: (...of: Parameters<typeof real.npcPlaces>) =>
      new Map(
        [...real.npcPlaces(...of)].map(([id, at]) => [
          id,
          { ...at, ...moved.get(id) },
        ]),
      ),
  };
});
import { briefingFaults } from "@sidereal/content/screen-briefings";
import { npcProfile } from "@sidereal/content/npcs";
import {
  readableKey,
  STATION_READABLES,
} from "@sidereal/content/station-readables";
import { HEARD, READINGS, TOPICS } from "@sidereal/content/stories/knowledge";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import {
  heardTalkIssues,
  readFactRef,
  readingIssues,
  topicIssues,
} from "@sidereal/scripting/rules";
import { npcPlaces } from "@sidereal/sim/npc-places";
import { readablePlaces } from "@sidereal/sim/station-readables";
import {
  knowledgeTables,
  piratesIn,
  STATION,
  stationWorld,
  table,
} from "../station-test-world";
import * as knowledge from "./knowledge";

const NOTE = "eva/top.tablet-1",
  SCREEN = "ready/screen.wall.1-1",
  TERMINAL = "security/top.monitor-1",
  ICE = "keystone-ice",
  /** Where the base is: pirate-ships.ts. */
  BASE = { x: Math.cos(2.375) * 4600, y: Math.sin(2.375) * 4600 };
let w: ReturnType<typeof stationWorld>;
/** The talks remember when they look next, and the clock of a world never goes back. */
let clock = 1_000_000_000n;
beforeEach(() => {
  w = stationWorld();
  moved.clear();
  Object.assign(w.db, knowledgeTables(), {
    stationDoorState: table("id", { by_station: "stationId" }),
    accessPass: table("id"),
    personNote: table("id", { by_character: "characterId" }),
    shipMotion: table("shipId"),
  });
  w.ctx.timestamp = { microsSinceUnixEpoch: (clock += 3_600_000_000n) };
  w.db.lastingSecretRow.insert({ id: 0, value: "5e".repeat(32) });
  piratesIn(w.db);
  w.add(1, [0, 0]);
  w.add(2, [0, 0]);
});
const goTo = (n: number, at: { x: number; y: number; deck: number }) => {
  Object.assign(w.db.character.id.find(`c${n}`), {
    localX: at.x,
    localY: at.y,
  });
  w.db.stationVisit.characterId.find(`c${n}`).deck = at.deck;
};
const standAt = (n: number, piece: string) =>
  goTo(n, readablePlaces(w.structure()).get(piece)!);
const wait = (ms: number) => {
  for (let t = 0; t < ms; t += 250) {
    w.ctx.timestamp = {
      microsSinceUnixEpoch: w.ctx.timestamp.microsSinceUnixEpoch + 250_000n,
    };
    knowledge.stepReadings(w.ctx, STATION);
    knowledge.stepHearing(w.ctx, STATION);
  }
};
const read = (n: number, piece: string) => {
  standAt(n, piece);
  knowledge.readThing(w.as(n), { piece });
  wait(8_000);
};
const facts = (n: number) =>
  (knowledge.ownKnowledge(w.as(n)) as any[]).map((f) => f.fact).sort();
const lead = (n: number) => (knowledge.ownLeads(w.as(n)) as any[])[0];
const page = (n: number) => (knowledge.ownReading(w.as(n)) as any[])[0];

test("what can be learned holds together, and every thing to read stands on the station", () => {
  const known = (ref: string) => {
      const { topicId, factId } = readFactRef(ref);
      return !!TOPICS[topicId]?.facts[factId];
    },
    topic = (id: string) => Object.hasOwn(TOPICS, id);
  for (const [id, one] of Object.entries(TOPICS))
    expect([id, topicIssues(one)]).toEqual([id, []]);
  for (const [id, pages] of Object.entries(READINGS)) {
    expect([id, readingIssues(pages, known, topic)]).toEqual([id, []]);
    for (const { briefing } of pages)
      if (briefing)
        expect(
          briefingFaults({ ...briefing, id: "x", kind: "pirates" }),
        ).toEqual([]);
  }
  for (const [id, talk] of Object.entries(HEARD))
    expect([
      id,
      heardTalkIssues(talk, known, (_, person) => !!npcProfile(person)),
    ]).toEqual([id, []]);
  const { structure } = w;
  expect(Object.keys(READINGS).sort()).toEqual(
    STATION_READABLES.map(readableKey).sort(),
  );
  expect([...readablePlaces(structure()).keys()].sort()).toEqual(
    STATION_READABLES.map(({ piece }) => piece).sort(),
  );
});

describe("reading", () => {
  test("the text is sent only when it is read, only to whoever read it, and leaves with them", () => {
    standAt(1, NOTE);
    knowledge.readThing(w.as(1), { piece: NOTE });
    expect(page(1)).toMatchObject({ state: "reading", text: "", facts: [] });
    wait(1_000);
    expect(page(1).text).toBe("");
    wait(1_500);
    expect(page(1).text).toContain("middle of the ice");
    expect(facts(1)).toEqual([`${ICE}.middle`]);
    standAt(2, NOTE);
    expect([page(2), facts(2)]).toEqual([undefined, []]);
    goTo(1, { x: 0, y: 0, deck: 2 });
    wait(250);
    expect(page(1)).toBeUndefined();
    // They keep what they know, and nothing is written again for the same.
    const { learnedMicros } = w.db.characterFact.iter()[0];
    read(1, NOTE);
    expect(w.db.characterFact.iter()[0].learnedMicros).toBe(learnedMicros);
  });
  test("not from the next room, and another text while there are no pirates", () => {
    goTo(1, { x: 0, y: 0, deck: 2 });
    expect(() => knowledge.readThing(w.as(1), { piece: NOTE })).toThrow();
    piratesIn(w.db, false);
    read(1, NOTE);
    expect(page(1).text).toContain("soap");
    expect(facts(1)).toEqual([]);
  });
  test("a wall screen shows what the server knows at that moment", () => {
    read(1, SCREEN);
    expect(JSON.parse(page(1).briefing).facts[0].value).toBe("3");
    expect(facts(1)).toEqual([`${ICE}.beginners`, `${ICE}.seen`]);
  });
  test("whoever is seen at a screen for staff learns nothing", () => {
    standAt(1, TERMINAL);
    knowledge.readThing(w.as(1), { piece: TERMINAL });
    wait(1_000);
    expect(knowledge.readsSecretly(w.ctx, "c1")).toBe(true);
    knowledge.catchReading(w.ctx, "c1");
    wait(10_000);
    expect(page(1)).toMatchObject({ state: "caught", text: "" });
    expect(facts(1)).toEqual([]);
  });
});

describe("a lead", () => {
  test("two facts give an area, more make it smaller inside the first, the same for everybody", () => {
    read(1, NOTE);
    expect(lead(1)).toBeUndefined();
    read(1, SCREEN);
    // Three facts: one more than it needs.
    const second = lead(1);
    expect(second).toMatchObject({ state: "open", radiusM: 2_200 });
    read(2, SCREEN);
    const first = lead(2);
    expect(first.radiusM).toBe(4_000);
    const away = (a: any, b: any) => Math.hypot(a.x - b.x, a.y - b.y);
    expect(away(first, second)).toBeLessThanOrEqual(4_000 - 2_200 + 1);
    for (const area of [first, second]) {
      expect(away(area, BASE)).toBeLessThan(area.radiusM);
      expect(away(area, BASE)).toBeGreaterThan(20);
    }
    read(2, NOTE);
    expect([lead(2).x, lead(2).y]).toEqual([second.x, second.y]);
  });
  test("it opens nothing before the server has its secret", () => {
    w.db.lastingSecretRow.id.delete(0);
    read(1, SCREEN);
    expect(facts(1)).toHaveLength(2);
    expect(lead(1)).toBeUndefined();
  });
  test("it stays as it was learned until they see the place, or see that nothing is there", () => {
    read(1, SCREEN);
    read(2, SCREEN);
    const before = lead(1);
    const fly = (n: number, x: number, y: number) => {
      w.db.evaBody.characterId.delete(`c${n}`);
      w.db.evaBody.insert({
        characterId: `c${n}`,
        systemId: HOME_SYSTEM,
        x,
        y,
      });
      knowledge.stepLeads(w.ctx, w.db.character.iter());
    };
    fly(1, BASE.x + 500, BASE.y);
    expect(lead(1)).toEqual(before);
    fly(1, BASE.x + 300, BASE.y);
    expect(lead(1).state).toBe("found");
    piratesIn(w.db, false);
    knowledge.stepLeads(w.ctx, w.db.character.iter());
    expect(lead(2).state).toBe("open");
    fly(2, lead(2).x, lead(2).y);
    expect(lead(2).state).toBe("gone");
  });
  test("it can be crossed off and taken up again", () => {
    read(1, SCREEN);
    knowledge.crossLead(w.as(1), { topic: ICE, crossed: true });
    expect(lead(1).state).toBe("crossed");
    knowledge.crossLead(w.as(1), { topic: ICE, crossed: false });
    expect(lead(1).state).toBe("open");
    expect(() =>
      knowledge.crossLead(w.as(2), { topic: ICE, crossed: true }),
    ).toThrow();
  });
});

describe("overhearing", () => {
  const beside = (person: string) => {
    const at = npcPlaces(w.structure()).get(person)!;
    return { x: at.x, y: at.y, deck: at.deck };
  };
  const line = (n: number) => (knowledge.ownHearing(w.as(n)) as any[])[0];
  test("one line at a time, and the fact only for whoever heard it from the beginning", () => {
    const { lines, people, tells } = HEARD["wharf-ice"]!;
    goTo(1, beside(people[0]!));
    wait(1_000);
    expect(line(1)).toMatchObject({ text: lines[0], npcId: people[0] });
    expect(line(2)).toBeUndefined();
    wait(4_000);
    // Somebody comes in the middle of it.
    goTo(2, beside(people[1]!));
    wait(6_000);
    expect(line(2).text).toBe(line(1).text);
    expect(line(1).line).toBeGreaterThan(0);
    expect(facts(1)).toEqual([]);
    wait(20_000);
    expect(facts(1)).toEqual([...tells]);
    expect(facts(2)).toEqual([]);
  });
  test("a note and a complete guard conversation teach the same terminal code privately", () => {
    const code = (who: string) =>
      savedCode(w.ctx, who, STATION, {
        kind: "computer",
        target: "test",
        room: "counter",
      });
    read(1, "mess/top.tablet-1");
    expect(code("c1")).toMatch(/^\d{6}$/);
    expect(code("c2")).toBeFalsy();
    goTo(2, beside(HEARD["gate-ice"]!.people[0]!));
    wait(65000);
    expect(code("c2")).toBe(code("c1"));
    expect(facts(2)).toContain("keystone-terminals.counter");
  });
  test("it is over when they walk away", () => {
    goTo(1, beside(HEARD["wharf-ice"]!.people[0]!));
    wait(1_000);
    goTo(1, { x: 0, y: 0, deck: 2 });
    wait(6_000);
    expect(line(1)).toBeUndefined();
    expect(facts(1)).toEqual([]);
  });
  test("not through a wall or a shut door, but through an open one", () => {
    // Both stand on the wharf at the door to arrivals, which is 130..138, 128.
    const { lines, people } = HEARD["wharf-ice"]!,
      door = (open: boolean) => {
        const id = `${STATION}/arrivals--wharf--2`,
          { stationDoorState: doors } = w.db;
        doors.id.delete(id);
        doors.insert({
          ...{ id, stationId: STATION, wayId: "arrivals--wharf--2", open },
          ...{ fromOpen: open ? 1 : 0, sinceMicros: 0n, clearedMicros: 0n },
          ...{ locked: false, refused: false },
        });
      };
    for (const [i, person] of people.entries())
      moved.set(person, { x: 133 + i * 2, y: 130 });
    goTo(1, { x: 134, y: 131, deck: 2 });
    goTo(2, { x: 134, y: 126.5, deck: 2 });
    wait(3_000);
    expect([line(1)?.text, line(2)]).toEqual([lines[0], undefined]);
    door(true);
    wait(4_000);
    expect(line(2)?.text).toBe(lines[1]);
    door(false);
    wait(4_000);
    expect(line(1)).toBeDefined();
    expect(line(2)).toBeUndefined();
    expect(facts(2)).toEqual([]);
  });
  test("the talk looks who is there with each line, not at every step, and the views do not follow the walk", () => {
    const { lines, people } = HEARD["wharf-ice"]!;
    goTo(1, beside(people[0]!));
    const present = vi.spyOn(w.db.stationVisit.by_station, "filter"),
      own = vi.spyOn(w.db.character.by_owner, "filter");
    wait(12_000);
    expect(present.mock.calls.length).toBeLessThanOrEqual(
      lines.length + 6 * Object.keys(HEARD).length,
    );
    const me = w.as(1);
    w.db.activeCharacterSession.insert({
      owner: me.sender,
      characterId: "c1",
    });
    own.mockClear();
    knowledge.ownKnowledge(me);
    knowledge.ownLeads(me);
    knowledge.ownReading(me);
    knowledge.ownHearing(me);
    expect(own).not.toHaveBeenCalled();
  });
});
