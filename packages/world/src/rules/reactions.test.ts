import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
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
import { REACTIONS } from "@sidereal/content/stories/reactions";
import type { Behaviour } from "@sidereal/scripting/rules";
import { validateDefinition } from "@sidereal/sim/content-definitions";
import { readablePlaces } from "@sidereal/sim/station-readables";
import { damageCharacter } from "../combat-damage";
import { visibleDrones } from "../drones";
import { onStationLeave } from "../station-hooks";
import {
  HALL,
  knowledgeTables,
  MEDICAL,
  piratesIn,
  STATION,
  stationWorld,
  table,
} from "../station-test-world";
import { ALARM_MS, ownStationAlarm } from "../station-alarm";
import { bangAt } from "../station-hearing";
import { attackedPerson } from "../station-watch";
import { ownKnowledge, ownReading, readThing } from "./knowledge";
import {
  adminAuthoredRules,
  adminRuleTraces,
  explainRule,
  leaveOwner,
  ownReactions,
} from "./reactions";

const ID = "raised-weapon";
let w: ReturnType<typeof stationWorld>;
beforeEach(() => {
  w = stationWorld();
  Object.assign(w.db, knowledgeTables(), {
    ruleState: table("id", {
      by_owner: "owner",
      by_station: "stationId",
      by_character: "characterId",
    }),
    personNote: table("id", { by_character: "characterId" }),
    ruleHealth: table("definition"),
    ruleTrace: table("seq"),
    lawRecord: table("id"),
    constructionGrant: { by_principal: { filter: () => grants } },
  });
  grants = [];
  w.add(1, HALL);
  w.run(2_000);
});
let grants: object[] = [];
const aim = (n = 1, active = true) => {
  const row = {
    characterId: `c${n}`,
    active,
    angle: 0,
    get updatedMicros() {
      return w.ctx.timestamp.microsSinceUnixEpoch;
    },
  };
  if (w.db.combatAim.characterId.find(row.characterId))
    w.db.combatAim.characterId.update(row);
  else w.db.combatAim.insert(row);
};
const now = () => Number(w.ctx.timestamp.microsSinceUnixEpoch) / 1000;
const state = (n = 1) => w.db.ruleState.id.find(`${ID}|c${n}`)?.state;
const line = (n = 1) => (ownReactions(w.as(n)) as any[])[0];
const stage = (n = 1) =>
  w.db.watchPerson.characterId.find(`c${n}`)?.stage ?? "";
/** Run until a state is reached; how long it took, in milliseconds. */
const until = (want: string | undefined, n = 1, limit = 30_000) => {
  const from = now();
  while (state(n) !== want) {
    if (now() - from > limit) throw Error(`Still ${state(n)}, not ${want}`);
    w.run(50);
  }
  return now() - from;
};
const move = (n: number, [x, y]: readonly [number, number]) =>
  w.db.character.id.update({
    ...w.db.character.id.find(`c${n}`),
    localX: x,
    localY: y,
  });
let revision = 0n;
const publish = (payload: object, id = ID) => {
  revision++;
  const ref = `behaviour:${id}@${revision}`,
    key = `behaviour:${id}`,
    head = {
      definitionKey: key,
      kind: "behaviour",
      definitionId: id,
      currentRevision: revision,
    };
  w.db.contentDefinition.insert({
    definitionRef: ref,
    definitionKey: key,
    kind: "behaviour",
    payloadJson: JSON.stringify(payload),
  });
  if (w.db.contentDefinitionHead.definitionKey.find(key))
    w.db.contentDefinitionHead.definitionKey.update(head);
  else w.db.contentDefinitionHead.insert(head);
  return ref;
};
const small = (over: Partial<Behaviour> = {}): Behaviour => ({
  name: "Test",
  by: "station-watch",
  start: "calm",
  states: {
    calm: {
      rules: [
        {
          on: "weapon-seen",
          do: [{ do: "say", text: "Other words", tone: "calm" }],
          go: "told",
        },
      ],
    },
    told: { rules: [{ on: "weapon-lowered", go: "calm" }] },
  },
  ...over,
});

describe("a raised weapon in the arrivals hall", () => {
  test("a guard says so once, and the player has eight seconds", () => {
    aim();
    until("told");
    const said = line();
    expect(said).toMatchObject({
      text: "No drawn weapons here. Put it away, please.",
      tone: "warning",
      untilMs: said.lineMs + 8_000,
    });
    expect(["patrol", "camera"]).toContain(said.speakerKind);
    const writes = w.db.ruleState.writes;
    w.run(7_000);
    expect(state()).toBe("told");
    expect(w.db.ruleState.writes).toBe(writes);
    expect(stage()).toBe("");
  });
  test("put away in time: thanked, nothing held against them, and then forgotten", () => {
    aim();
    until("told");
    aim(1, false);
    expect(until("watched")).toBeLessThanOrEqual(250);
    expect(line()).toMatchObject({ tone: "calm", untilMs: 0 });
    expect(stage()).toBe("");
    until("calm", 1, 61_000);
    until(undefined);
    expect(ownReactions(w.as(1))).toEqual([]);
  });
  test("ignored: a warning without a shot, and the patrol keeps looking until it is away", () => {
    aim();
    until("told");
    expect(until("reported")).toBeLessThanOrEqual(8_300);
    expect(line()).toMatchObject({ tone: "danger" });
    w.run(1_000);
    const notice = () => (visibleDrones(w.as(1)) as any[]).map((d) => d.notice);
    expect(notice()).toEqual(["wary", "wary"]);
    const shots = () =>
      w.db.stationDrone.iter().map((d: any) => d.shotSequence);
    const before = shots();
    w.run(40_000);
    expect(state()).toBe("reported");
    expect(stage()).toBe("warned");
    expect(shots()).toEqual(before);
    aim(1, false);
    until("watched");
    w.run(11_000);
    expect(stage()).toBe("");
    expect(notice()).toEqual(["", ""]);
  });
  test("a moment out of sight neither ends nor restarts the countdown", () => {
    aim();
    until("told");
    const said = line();
    // Behind walls, with the weapon still up.
    const visit = w.db.stationVisit.characterId.find("c1");
    move(1, [10, 10]);
    w.run(5_000);
    expect(state()).toBe("told");
    expect(line()).toEqual(said);
    w.db.stationVisit.characterId.update(visit);
    move(1, HALL);
    until("reported", 1, 12_000);
    // Gone for good: a guard lets it rest.
    move(1, [10, 10]);
    until(undefined, 1, 40_000);
  });
  test("the first shot after it is still a first attack", () => {
    w.add(2, [136, 114]);
    aim();
    until("reported");
    w.run(5_000);
    damageCharacter(w.ctx, "c2", 5, { causationId: "t", actorId: "c1" });
    attackedPerson(w.ctx, "c1", "c2");
    w.run(3200);
    expect(stage()).toBe("warned");
    expect(w.db.watchPerson.characterId.find("c1").harmMs).toBeGreaterThan(0);
    // From here on the Watch answers by its own rules, and nobody asks nicely.
    w.run(400);
    expect(state()).toBeUndefined();
  });
  test("told again within half an hour, a guard is shorter with them", () => {
    aim();
    until("told");
    aim(1, false);
    until("watched");
    aim();
    until("told");
    expect(line().text).toBe("Again? Put the weapon away, Tester 1.");
    expect(w.db.personNote.iter()).toMatchObject([
      { personId: "keystone.watch", key: "told-weapon", value: 2 },
    ]);
  });
  test("in the arena and the armoury a raised weapon is fine", () => {
    const { rooms } = w.structure();
    for (const id of ["arena", "armoury"]) {
      const [x0, y0, x1, y1] = rooms.get(id)!.rect;
      const c = w.db.stationVisit.characterId.find("c1");
      w.db.stationVisit.characterId.update({ ...c, deck: rooms.get(id)!.deck });
      move(1, [(x0 + x1) / 2, (y0 + y1) / 2]);
      aim();
      w.run(5_000);
      expect(state()).toBeUndefined();
    }
  });
  test("whoever defends themselves may keep the weapon up", () => {
    w.add(2, [136, 114]);
    damageCharacter(w.ctx, "c1", 5, { causationId: "t", actorId: "c2" });
    attackedPerson(w.ctx, "c2", "c1");
    aim();
    w.run(15_000);
    expect(state()).toBeUndefined();
    until("told");
  });
});

test("whoever is seen reading the duty terminal is told so, and has learned nothing from it (#1783)", () => {
  const piece = "security/top.monitor-1",
    { x, y } = readablePlaces(w.structure()).get(piece)!,
    page = () => (ownReading(w.as(1)) as any[])[0],
    ends: string[] = [];
  piratesIn(w.db);
  move(1, [x, y - 1.5]);
  for (let i = 0; i < 12 && !ends.includes("caught"); i++) {
    readThing(w.as(1), { piece });
    for (let t = 0; t < 8_000 && page()?.state === "reading"; t += 50)
      w.run(50);
    ends.push(page()?.state);
    if (ends.at(-1) !== "caught") continue;
    expect(page().text).toBe("");
    expect(line().text).toContain("not for visitors");
    expect(stage()).toBe("");
  }
  expect(ends).toContain("caught");
  if (ends.length === 1) expect(ownKnowledge(w.as(1))).toEqual([]);
});

describe("several players", () => {
  test("each has their own countdown and reads only their own line", () => {
    w.add(2, [136, 114]);
    aim(1);
    until("told", 1);
    w.run(4_000);
    aim(2);
    until("told", 2);
    expect(line(1).lineMs).toBeLessThan(line(2).lineMs);
    expect(ownReactions(w.as(1))).toHaveLength(1);
    until("reported", 1);
    expect(state(2)).toBe("told");
    expect(ownReactions(w.as(3))).toEqual([]);
  });
  test("the view holds no state, no rule and no other person", () => {
    aim();
    until("told");
    expect(Object.keys(line()).sort()).toEqual([
      "id",
      "lineMs",
      "speakerId",
      "speakerKind",
      "text",
      "tone",
      "untilMs",
    ]);
  });
});

describe("shots that are heard (#879)", () => {
  const lines = (n: number) =>
    (ownReactions(w.as(n)) as any[]).map(({ text }) => text);
  const bang = (metres = 30) =>
    bangAt(w.ctx, STATION, { deck: 2, x: HALL[0], y: HALL[1] }, metres);
  test("are a word first, then a plea, and are forgotten in a quiet half minute", () => {
    bang();
    w.run(3_000);
    expect(lines(1)).toEqual([expect.stringMatching(/^Careful/)]);
    bang();
    w.run(600);
    expect(lines(1)).toEqual([expect.stringMatching(/^Stop shooting/)]);
    w.run(40_000);
    bang();
    w.run(600);
    expect(lines(1)).toEqual([expect.stringMatching(/^Careful/)]);
    expect(ownStationAlarm(w.as(1))).toEqual([]);
  });
  test("raise the alarm when they go on: who hears them is told, and nobody learns who fired", () => {
    w.add(2, [HALL[0] - 4, HALL[1]]);
    // Too far off to hear it.
    w.add(3, MEDICAL);
    // A trigger that is held.
    for (let s = 0; s < 8; s++) {
      bang();
      w.run(1_000);
    }
    for (const n of [1, 2]) {
      expect(lines(n)).toEqual([
        expect.stringMatching(/^Shots on the station/),
      ]);
      expect(ownStationAlarm(w.as(n))).toMatchObject([
        { deck: 2, room: "arrivals", x: HALL[0], y: HALL[1] },
      ]);
    }
    expect(lines(3)).toEqual([]);
    expect(JSON.stringify(ownStationAlarm(w.as(2)))).not.toMatch(/c1|owner/);
    expect(stage(1)).toBe("");
    // One that goes on is written now and then, not in every step.
    const { writes } = w.db.stationAlarm;
    w.run(2_000);
    expect(w.db.stationAlarm.writes).toBe(writes);
    w.run(ALARM_MS);
    expect(ownStationAlarm(w.as(1))).toEqual([]);
    expect(lines(1)).toEqual([expect.stringMatching(/^The alarm is over/)]);
    w.run(8_000);
    expect(w.db.ruleState.iter()).toEqual([]);
  });
  test("a silenced shot that only the player hears raises nothing", () => {
    bang(2);
    w.run(600);
    expect(lines(1)).toEqual([]);
    expect(ownStationAlarm(w.as(1))).toEqual([]);
  });
  test("an attack that a guard saw raises it for those near by, without a sound", () => {
    w.add(2, [HALL[0] - 4, HALL[1]]);
    w.add(4, [HALL[0] - 5, HALL[1]]);
    attackedPerson(w.ctx, "c1", "c4", true);
    w.run(3600);
    expect(lines(2)).toEqual([expect.stringMatching(/^Security alarm near/)]);
  });
});
describe("it ends cleanly", () => {
  beforeEach(() => {
    aim();
    until("told");
  });
  test("when they leave the station", () => {
    onStationLeave(w.ctx, "c1", STATION);
    expect(w.db.ruleState.iter()).toEqual([]);
  });
  test("when they go offline, and it begins anew when they are back", () => {
    const body = w.db.character.id.find("c1");
    leaveOwner(w.ctx, body.owner);
    w.db.character.id.update({ ...body, connected: false });
    w.run(20_000);
    expect(state()).toBeUndefined();
    expect(stage()).toBe("");
    w.db.character.id.update(body);
    until("told");
  });
  test("when they die", () => {
    w.db.characterVitals.insert({
      characterId: "c1",
      health: 0,
      state: "dead",
      hitSequence: 0n,
      lastHitDamage: 0,
      lastDamageMicros: 0n,
      checkpointMicros: 0n,
    });
    w.run(400);
    expect(state()).toBeUndefined();
  });
});

describe("definitions", () => {
  test("the authored reactions pass the check of the editor", () => {
    for (const [id, payload] of Object.entries(REACTIONS))
      expect(validateDefinition("behaviour", id, payload)).toMatchObject({
        ok: true,
      });
  });
  test("a published one takes over, and a talk of the old one begins anew", () => {
    aim();
    until("told");
    publish(small());
    w.run(250);
    expect(line().text).toBe("Other words");
    publish(small({ off: true }));
    w.run(250);
    expect(state()).toBeUndefined();
    w.run(5_000);
    expect(state()).toBeUndefined();
    // Retired: the authored one is back.
    w.db.contentDefinitionHead.definitionKey.update({
      ...w.db.contentDefinitionHead.definitionKey.find(`behaviour:${ID}`),
      currentRevision: 0n,
    });
    until("told");
    expect(line().text).toBe("Again? Put the weapon away, Tester 1.");
  });
  test("a broken one stops after three tries, and everything else goes on", () => {
    publish({ ...small(), states: { calm: {} } }, "broken");
    aim();
    until("told");
    w.run(2_000);
    expect(w.db.ruleHealth.iter()).toMatchObject([
      { definition: "behaviour:broken", failures: 3, stopped: true },
    ]);
    const writes = w.db.ruleHealth.writes;
    w.run(2_000);
    expect(w.db.ruleHealth.writes).toBe(writes);
    until("reported");
  });
  test("one whose rule fails for a player is counted and leaves the others alone", () => {
    publish(
      small({
        states: {
          calm: {
            rules: [
              { on: "weapon-seen", when: { is: "level", atLeast: 2 }, go: "x" },
            ],
          },
          x: { rules: [] },
        },
      }),
      "asks-level",
    );
    w.db.characterProgress.characterId.find = () => {
      throw Error("no table");
    };
    aim();
    until("told");
    w.run(2_000);
    expect(w.db.ruleHealth.iter()).toMatchObject([
      { definition: "behaviour:asks-level", stopped: true, error: "no table" },
    ]);
  });
  test("why it fired is written down for editors only, and never without an end", () => {
    aim();
    until("told");
    expect(adminRuleTraces(w.as(1))).toEqual([]);
    expect(adminAuthoredRules(w.as(1))).toEqual([]);
    expect(() =>
      explainRule(w.as(1), { behaviourId: ID, characterId: "c1" }),
    ).toThrow(/grant/);
    grants = [
      {
        workspaceId: "definitions:behaviour",
        capability: "definition.read",
        revoked: false,
        expiresMicros: 18446744073709551615n,
      },
    ];
    expect(adminAuthoredRules(w.as(1)).map(({ id }: any) => id)).toContain(
      `behaviour:${ID}`,
    );
    explainRule(w.as(1), { behaviourId: ID, characterId: "c1" });
    const [fired, asked] = adminRuleTraces(w.as(1)) as any[];
    expect(fired).toMatchObject({ kind: "fired", state: "calm", next: "told" });
    expect(fired.text).toContain("yes: Signal weapon-seen is here");
    expect(fired.text).toContain("No note told-weapon");
    expect(asked.text).toMatch(/In this state for [\d.]+ s, needs 8 s/);
    for (let i = 0; i < 230; i++)
      explainRule(w.as(1), { behaviourId: ID, characterId: "c1" });
    const seqs = () =>
      w.db.ruleTrace
        .iter()
        .map(({ seq }: any) => Number(seq))
        .sort((x: number, y: number) => x - y);
    expect(seqs()).toEqual(Array.from({ length: 200 }, (_, i) => 33 + i));
    // Another instance of the module wrote in between.
    w.db.ruleTrace.insert({ ...w.db.ruleTrace.iter()[0], seq: 233n });
    explainRule(w.as(1), { behaviourId: ID, characterId: "c1" });
    expect(seqs().at(-1)).toBe(234);
  });
});

test("a person who walks by costs no row and no write", () => {
  w.run(10_000);
  expect(w.db.ruleState.iter()).toEqual([]);
  expect(w.db.ruleTrace.iter()).toEqual([]);
});

test("the browser never gets the stories, only the line that is said", () => {
  const root = resolve(import.meta.dirname, "../../../.."),
    folders = [
      "apps/client/src",
      ...["canvas-ui", "net", "render", "sim", "ui"].map(
        (p) => `packages/${p}/src`,
      ),
    ].map((f) => join(root, f)),
    files: string[] = [];
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/(?<!\.test)\.tsx?$/.test(name)) files.push(path);
    }
  };
  folders.forEach(walk);
  expect(files.length).toBeGreaterThan(400);
  expect(
    files.filter((path) => readFileSync(path, "utf8").includes("/stories/")),
  ).toEqual([]);
}, 60_000);
