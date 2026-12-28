import { beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {} }));
// First: it must be the one that loads station-ways, or it gets the real one instead of the mock below.
import { onStationLeave } from "./station-hooks";
import { damageCharacter } from "./combat-damage";
import { droneInRay, dronesNear, hitDrone, visibleDrones } from "./drones";
import { investigate } from "./station-witness";
import { ownStationAlarm } from "./station-alarm";
import {
  attackedPerson,
  shotAtCamera,
  shotAtStationProperty,
} from "./station-watch";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { STATION_POSTS, stationPeople } from "@sidereal/content/station-posts";
import { stationBeats, type WatchBeat } from "@sidereal/content/station-watch";
import { shotCarriesM } from "@sidereal/content/weapon-noise";
import { bangOf, heardAt } from "./station-hearing";
import {
  cameraInShot,
  deckBeam,
  eyeLine,
  ownStationNotices,
  visibleBrokenCameras,
  visibleWatchingCameras,
} from "./station-sight";
import { LINE_DESIGNS } from "@sidereal/sim/factory-line-designs";
import { CROUCHED_M } from "@sidereal/sim/watch-sight";
import { cameraEyes } from "@sidereal/sim/station-cameras";
import {
  registerPublishedStationPlan,
  stationDeckId,
  stationStructure,
} from "@sidereal/sim/station-structure";
import {
  HALL,
  MEDICAL,
  STATION,
  stationWorld,
  table,
} from "./station-test-world";

vi.mock("./station-ways", async (original) => ({
  ...(await original<object>()),
  stepStationWaysFor: () => {},
}));
// All of it: the real file brings the real doors back in through the hooks.
let lamps = "mains";
vi.mock("./station-power", () => ({
  stepStationPower: () => {},
  stationPower: () => ({
    room: () => ({ level: lamps, sinceMicros: 0n }),
    door: () => ({ level: "mains", sinceMicros: 0n }),
    link: () => ({ level: "mains", sinceMicros: 0n }),
    supply: () => 1,
  }),
}));
vi.mock("./armoury", () => ({ eraseTestItems: () => {} }));

/** A corner of Medical that its camera does not reach. */
const UNSEEN: [number, number] = [85, 45];
let w: ReturnType<typeof stationWorld>;
beforeEach(() => {
  w = stationWorld();
  w.add(1, HALL);
  w.run(2_000);
});
const seen = (n = 1) => visibleDrones(w.as(n)) as any[];
const stage = (n = 1) =>
  w.db.watchPerson.characterId.find(`c${n}`)?.stage ?? "";
const shoot = (damage = 5, n = 1) =>
  hitDrone(w.ctx, {
    droneId: seen()[0].id,
    characterId: `c${n}`,
    from: { x: HALL[0], y: HALL[1] },
    damage,
    distanceM: 12,
    weaponId: "rifle",
    how: "shot",
  });
const health = (n = 1) =>
  w.db.characterVitals.characterId.find(`c${n}`)?.health ?? 100;
const hurt = (by: number, whom: number, damage = 5) => {
  damageCharacter(w.ctx, `c${whom}`, damage, {
    causationId: "test",
    actorId: `c${by}`,
  });
  attackedPerson(w.ctx, `c${by}`, `c${whom}`);
};

describe("the patrol at the checkpoint", () => {
  test("two drones in the colours of the Watch, seen from the hall and not from Medical", () => {
    w.add(2, MEDICAL);
    w.run(1_000);
    expect(seen()).toHaveLength(2);
    expect(seen()[0]).toMatchObject({
      paint: "security",
      signal: "patrol",
      notice: "",
      deck: 2,
    });
    expect(seen(2)).toHaveLength(0);
  });
  test("one that is in a room out of sight is not told (#1786)", () => {
    const [drone] = seen();
    w.db.stationDrone.id.update({
      ...w.db.stationDrone.id.find(drone.id),
      ...{ x: MEDICAL[0], y: MEDICAL[1] },
    });
    expect(seen().map((d) => d.id)).not.toContain(drone.id);
    expect(seen()).toHaveLength(1);
  });
  test("neither one out of sight nor the beat itself makes the view run (#2524)", () => {
    const { droneArena, stationDrone } = w.db,
      asked: string[] = [];
    const shown = seen();
    for (const { id, deck, x, y } of shown)
      expect(stationDrone.id.find(id).room).toBe(
        stationStructure("keystone", 3)!.roomAt(deck, x, y)!.id,
      );
    expect(shown.length).toBeGreaterThan(0);
    w.db.droneArena = undefined;
    w.db.stationDrone = {
      by_room: {
        filter: (key: [string, string]) => {
          asked.push(key[1]);
          return stationDrone.by_room.filter(key);
        },
      },
    };
    expect(seen()).toEqual(shown);
    Object.assign(w.db, { droneArena, stationDrone });
    expect(asked).toContain("arrivals");
    expect(asked).not.toContain("medical");
  });
  test("they keep going round and leave a person alone", () => {
    const before = seen().map((d) => [d.x, d.y]);
    w.run(20_000);
    seen().forEach((d, i) =>
      expect(
        Math.hypot(d.x - before[i]![0], d.y - before[i]![1]),
      ).toBeGreaterThan(5),
    );
    expect(health()).toBe(100);
    expect(stage()).toBe("");
  });
  test("warn first, answer a second attack, stop after ten quiet seconds", () => {
    const signals = table("stationId");
    Object.assign(w.db, {
      watchSignalState: signals,
      crewPassSwitch: { id: { find: () => ({}) } },
    });
    w.run(100);
    expect(signals.stationId.find(STATION)?.alarm).toBe(false);
    shoot();
    expect(stage()).toBe("");
    w.run(3200);
    expect(signals.stationId.find(STATION)?.alarm).toBe(true);
    expect(stage()).toBe("warned");
    w.run(4_100);
    expect(seen()[0]).toMatchObject({ signal: "alarm", notice: "warned" });
    expect(health()).toBe(100);
    shoot();
    w.run(3200);
    expect(stage()).toBe("answered");
    // Heal as they fire, so that the ten seconds run out before the person does.
    const heal = () => w.db.characterVitals.characterId.delete("c1");
    let aimed = false,
      wounded = false;
    w.run(6_000, () => {
      wounded ||= health() < 100;
      heal();
      if (!wounded)
        aimed ||= seen().some((d) => d.intent === "aim" && d.signal === "aim");
    });
    expect(aimed).toBe(true);
    expect(wounded).toBe(true);
    w.run(4_500, heal);
    expect(stage()).toBe("warned");
    w.run(11_000);
    expect(health()).toBe(100);
    expect(stage()).toBe("");
    expect(signals.stationId.find(STATION)?.alarm).toBe(false);
    expect(seen()[0].signal).toBe("patrol");
  });
  test("they never shoot somebody who is down", () => {
    shoot();
    w.run(4_100);
    shoot();
    w.db.characterVitals.insert({
      characterId: "c1",
      health: 0,
      state: "dead",
      hitSequence: 0n,
      lastHitDamage: 0,
      lastDamageMicros: 0n,
      checkpointMicros: 0n,
    });
    const shots = seen().map((d) => d.shotSequence);
    w.run(5_000);
    expect(seen().map((d) => d.shotSequence)).toEqual(shots);
    expect(stage()).toBe("");
  });
  test("a destroyed drone is replaced after a while", () => {
    const { id } = seen()[0];
    shoot(1_000);
    expect(seen().find((d) => d.id === id)).toMatchObject({
      intent: "dead",
      signal: "off",
    });
    w.run(40_000);
    expect(seen().some((d) => d.id === id)).toBe(true);
    w.run(6_000);
    expect(seen()).toHaveLength(2);
    expect(seen().every((d) => d.intent !== "dead")).toBe(true);
  });
  test("shots and blasts of players find them", () => {
    const d = seen()[0],
      from = { id: "c1", shipId: STATION, localX: d.x, localY: d.y - 6 };
    expect(droneInRay(w.ctx, from, 0, 30, 0)?.droneId).toBe(d.id);
    expect(
      dronesNear(w.ctx, { shipId: STATION, deckId: stationDeckId(STATION, 2) }),
    ).toHaveLength(3);
    expect(
      dronesNear(w.ctx, { shipId: STATION, deckId: stationDeckId(STATION, 1) }),
    ).toHaveLength(2);
  });
});

describe("people against people", () => {
  beforeEach(() => w.add(2, [136, 114]));
  test("the attacker is warned and then answered, the victim may hit back", () => {
    hurt(1, 2);
    w.run(500);
    hurt(2, 1);
    w.run(2800);
    expect([stage(1), stage(2)]).toEqual(["warned", ""]);
    w.run(600);
    hurt(1, 2);
    w.run(3200);
    expect([stage(1), stage(2)]).toEqual(["answered", ""]);
    const own = health(2);
    w.run(6_000);
    expect(health(1)).toBeLessThan(95);
    expect(health(2)).toBeGreaterThanOrEqual(own);
  });
  const both = ([x, y]: [number, number]) => {
    for (const [i, id] of ["c1", "c2"].entries())
      w.db.character.id.update({
        ...w.db.character.id.find(id),
        localX: x + i,
        localY: y,
      });
  };
  test("a fight that nobody of the station sees is not theirs", () => {
    both(UNSEEN);
    hurt(1, 2);
    w.run(3500);
    expect(w.db.witnessReport.iter()).toEqual([]);
    expect(stage(1)).toBe("");
  });
  test("a guard whom the plan gave eyes sees it, one with ears hears it", () => {
    const guard = (
      revision: number,
      watches: { seesM: number; angleDeg: number; hearsM: number },
    ) => {
      const [post] = STATION_POSTS;
      registerPublishedStationPlan({
        ...{ ...KEYSTONE_PLAN, revision },
        people: {
          posts: [
            {
              ...post!,
              mate: undefined,
              // Their back to the corner.
              place: { deck: 2, at: [86.5, 48], faceDeg: -37 },
              watches,
            },
          ],
          keepers: [],
        },
      });
      w.db.stationPlanHost.stationId.update({
        ...w.db.stationPlanHost.stationId.find(STATION),
        planRevision: revision,
      });
      both(UNSEEN);
      hurt(1, 2);
      w.run(3200);
      return stage(1);
    };
    expect(guard(1_900_001, { seesM: 10, angleDeg: 90, hearsM: 0 })).toBe("");
    expect(guard(1_900_002, { seesM: 10, angleDeg: 90, hearsM: 10 })).toBe("");
    w.db.watchPerson.characterId.delete("c1");
    expect(guard(1_900_003, { seesM: 10, angleDeg: 360, hearsM: 0 })).toBe(
      "warned",
    );
  });
  test("a camera sees it where no patrol goes, unless its section is dark", () => {
    both(MEDICAL);
    lamps = "emergency";
    hurt(1, 2);
    expect(stage(1)).toBe("");
    lamps = "mains";
    hurt(1, 2);
    w.run(3200);
    expect(stage(1)).toBe("warned");
  });
  test("even a loud blow behind the patrol does not name the attacker", () => {
    const [a, b] = w.db.stationDrone.iter();
    for (const d of [a, b])
      w.db.stationDrone.id.update({ ...d, x: 130, y: 112, yaw: Math.PI / 2 });
    // Behind both drones and out of every camera's view.
    both([112.5, 109]);
    attackedPerson(w.ctx, "c1", "c2", true);
    expect(stage(1)).toBe("");
    attackedPerson(w.ctx, "c1", "c2", false);
    w.run(3200);
    expect(stage(1)).toBe("");
  });
});

describe("cameras (#728)", () => {
  const camera = () =>
    [...cameraEyes(stationStructure("keystone", 3)!).values()].find(
      ({ room }) => room === "medical",
    )!;
  const stand = (away: number) => {
    const c = camera(),
      x = c.x + Math.sin(c.wallYaw) * away,
      y = c.y + Math.cos(c.wallYaw) * away;
    w.db.character.id.update({
      ...w.db.character.id.find("c1"),
      localX: x,
      localY: y,
    });
    return { id: "c1", shipId: STATION, localX: x, localY: y };
  };
  const fire = (away: number, damage = 40, slope = 1.4 / away) => {
    const hit = cameraInShot(
      w.ctx,
      stand(away),
      camera().wallYaw + Math.PI,
      away + 0.4,
      slope,
    );
    return hit && shotAtCamera(w.ctx, "c1", hit.cameraId, damage);
  };
  const aim = () =>
    w.db.combatAim.insert({
      characterId: "c1",
      active: true,
      angle: 0,
      get updatedMicros() {
        return w.ctx.timestamp.microsSinceUnixEpoch;
      },
    });
  test("a powered picture alone sees nothing while the camera desk is empty", () => {
    stand(5);
    aim();
    w.ctx.timestamp = { microsSinceUnixEpoch: 1_180_000_000n };
    w.run(12000);
    expect(ownStationNotices(w.as(1))).toEqual([]);
    expect(shotAtStationProperty(w.ctx, "c1")).toBe(false);
    expect(ownStationAlarm(w.as(1))).toEqual([]);
    w.ctx.timestamp = { microsSinceUnixEpoch: 1_216_000_000n };
    w.run(12000);
    expect(ownStationNotices(w.as(1))).toMatchObject([
      { watcherKind: "camera" },
    ]);
  });
  test("the only witness loses power mid-call", () => {
    stand(5);

    expect(shotAtStationProperty(w.ctx, "c1")).toBe(true);
    expect(w.db.witnessReport.iter()).toHaveLength(1);
    lamps = "emergency";
    w.run(1000);
    lamps = "mains";
    w.run(3000);
    expect(w.db.witnessReport.iter()).toEqual([]);
    expect(stage()).toBe("");
    expect(ownStationAlarm(w.as(1))).toEqual([]);
  });
  test("only somebody with a reason is watched, and a raised weapon is one", () => {
    stand(5);
    w.run(4_000);
    expect(w.db.stationNotice.iter()).toEqual([]);
    aim();
    w.run(12_000);
    expect(ownStationNotices(w.as(1))).toMatchObject([
      { group: "security", watcherKind: "camera", reason: "reported" },
    ]);
    // Being noticed is no crime.
    expect(stage(1)).toBe("");
  });
  test("so is somebody who sneaks, until they stand up to aim", () => {
    const crouch = () => {
      w.db.crewStance.insert({
        characterId: "c1",
        shipId: STATION,
        crouched: true,
        vaultMicros: 0n,
        fromX: 0,
        fromY: 0,
        toX: 0,
        toY: 0,
        nearM: 0,
        farM: 0,
        heightM: 0,
        highNearM: 0,
        highFarM: 0,
        quick: false,
      });
    };
    stand(5);
    crouch();
    w.run(12_000);
    expect(ownStationNotices(w.as(1))).toMatchObject([{ reason: "sneaking" }]);
    // Whoever aims stands up for it, and is seen as somebody who aims.
    aim();
    w.run(1_000);
    expect(ownStationNotices(w.as(1))).toMatchObject([{ reason: "armed" }]);
  });
  test("one that noticed somebody turns after them and later back (#949)", () => {
    stand(6);
    aim();
    const watching = () => visibleWatchingCameras(w.as(1)) as any[];
    // It has them in view for a while before it is sure enough.
    for (let i = 0; i < 40 && !watching().length; i++) w.run(500);
    expect(watching()).toMatchObject([
      { cameraId: camera().id, characterId: "c1", seen: true },
    ]);
    // Longer than a whole swing, and with no more than that one write.
    const writes = w.db.stationCameraWatch.writes;
    w.run(20_000);
    expect(watching()).toMatchObject([{ seen: true }]);
    expect(w.db.stationCameraWatch.writes).toBe(writes);
    w.db.combatAim.characterId.delete("c1");
    w.run(1_000);
    expect(watching()).toMatchObject([{ seen: false }]);
    w.run(8_000);
    expect(watching()).toEqual([]);
  });
  test("one breaks from shots, sees nothing then, and is replaced later", () => {
    // Level shots pass far below it.
    expect(fire(5, 40, 0)).toBeUndefined();
    expect(fire(5, 10)).toMatchObject({ health: 20, broken: false });
    expect(visibleBrokenCameras(w.as(1))).toEqual([]);
    fire(5);
    expect(visibleBrokenCameras(w.as(1))).toEqual([{ cameraId: camera().id }]);
    // Glass and sparks are heard, and the seen shot has raised the alarm.
    expect(
      w.db.stationNotice.iter().filter((n: any) => n.reason === "shot"),
    ).toHaveLength(1);
    expect(ownStationAlarm(w.as(1))).toEqual([]);
    w.run(3200);
    expect(ownStationAlarm(w.as(1))).toMatchObject([{ deck: 2 }]);
    // Further damage has nothing left to break.
    expect(fire(5)).toBeUndefined();
    w.db.watchPerson.characterId.delete("c1");
    for (const n of w.db.stationNotice.iter())
      w.db.stationNotice.id.delete(n.id);
    aim();
    w.run(12_000);
    expect(w.db.stationNotice.iter()).toEqual([]);
    w.ctx.timestamp = {
      microsSinceUnixEpoch: w.ctx.timestamp.microsSinceUnixEpoch + 630_000_000n,
    };
    w.run(12_000);
    expect(visibleBrokenCameras(w.as(1))).toEqual([]);
    expect(w.db.stationNotice.iter()).toHaveLength(1);
  });
  test("shooting a public station machine seen by security triggers the same Watch charge (#700)", () => {
    stand(5);
    expect(shotAtStationProperty(w.ctx, "c1")).toBe(true);
    // One stray round is a warning; the siren is for whoever goes on after it.
    expect(ownStationAlarm(w.as(1))).toEqual([]);
    w.run(5_000);
    // The lens can be pointing away during the second shot.
    for (let i = 0; i < 25 && !shotAtStationProperty(w.ctx, "c1"); i++)
      w.run(200);
    w.run(3200);
    expect(ownStationAlarm(w.as(1))).toHaveLength(1);
    const wanted = w.db.watchPerson.characterId.find("c1");
    expect(wanted).toBeDefined();
    expect(wanted.harmMs).toBeGreaterThan(0);
  });
});

test("a smelter hides who crouches behind it from a patrol and a camera, a plain belt does not", () => {
  // In the hall, with nothing else between these places.
  const [x, y] = [HALL[0] - 9.5, HALL[1] - 4.5];
  const sees = (kind: "patrol" | "camera", eye: number[], person: number[]) =>
    eyeLine(deckBeam(w.ctx, STATION, w.structure(), 2)!)(
      { id: kind, kind, x: x + eye[0]!, y: y + eye[1]!, yaw: 0 },
      { x: x + person[0]!, y: y + person[1]!, heightM: CROUCHED_M, shows: 1 },
    );
  const smelter: [number[], number[]] = [
      [9.5, 8.5],
      [9.5, 2.3],
    ],
    belt: [number[], number[]] = [
      [14.5, 6.5],
      [14.5, 1.5],
    ];
  expect(sees("patrol", ...smelter)).toBe(true);
  w.db.factoryLine.insert({
    id: "line",
    instanceId: STATION,
    deckId: stationDeckId(STATION, 2),
    x,
    y,
    layoutJson: JSON.stringify(
      LINE_DESIGNS.find(({ id }) => id === "keystone-iron")!.layout,
    ),
  });
  for (const kind of ["patrol", "camera"] as const) {
    expect(sees(kind, ...smelter)).toBe(false);
    expect(sees(kind, ...belt)).toBe(true);
  }
  w.db.factoryLine.id.delete("line");
  expect(sees("patrol", ...smelter)).toBe(true);
});
test("a silent lock needs a staffed receiver and the alert names nobody", () => {
  const point = { deck: 2, x: UNSEEN[0], y: UNSEEN[1] };
  const ring = () =>
    investigate(w.ctx, STATION, w.structure(), point, "lock", 0);
  lamps = "emergency";
  expect(ring()).toBe(false);
  expect(w.db.witnessReport.iter()).toHaveLength(0);
  lamps = "mains";
  expect(ring()).toBe(true);
  expect(w.db.witnessReport.iter()).toMatchObject([
    { sent: true, characterId: "", room: "medical" },
  ]);
  expect(stage()).toBe("");
});
describe("shots that are heard (#951)", () => {
  const PISTOL = shotCarriesM("compact-pistol", false);
  const put = (x: number, y: number, deck = 2) => {
    w.db.character.id.update({
      ...w.db.character.id.find("c1"),
      localX: x,
      localY: y,
    });
    w.db.stationVisit.characterId.update({
      ...w.db.stationVisit.characterId.find("c1"),
      deck,
    });
  };
  const watching = () => visibleWatchingCameras(w.as(1)) as any[];
  test("a patrol flies there and cameras look, and nobody knows who it was", () => {
    // Beside the lens of the camera at the west end, out of its view.
    put(109, 119.5);
    w.run(1_000);
    const from = seen().map(({ id, x, y }) => ({ id, x, y }));
    bangOf(w.ctx, "c1", PISTOL);
    w.run(1_500);
    expect(watching().length).toBeGreaterThan(0);
    for (const c of watching()) expect(c).toMatchObject({ characterId: "" });
    expect(ownStationNotices(w.as(1))).toEqual([]);
    expect(stage()).toBe("");
    const away = (d: { x: number; y: number }) =>
      Math.hypot(d.x - 109, d.y - 119.5);
    w.run(3_000);
    expect(Math.min(...seen().map(away))).toBeLessThan(
      Math.min(...from.map(away)) - 2,
    );
    // Then it is over by itself.
    w.run(14_000);
    expect(watching()).toEqual([]);
    expect(heardAt(w.ctx, STATION, { deck: 2, x: 111, y: 119 })).toBe(
      undefined,
    );
  });
  test("a silencer, a floor and the range hold it back", () => {
    const near = { deck: 2, x: HALL[0] + 3, y: HALL[1] },
      far = { deck: 2, x: HALL[0] + 15, y: HALL[1] };
    bangOf(w.ctx, "c1", shotCarriesM("compact-pistol", true));
    expect(heardAt(w.ctx, STATION, near)).toBeDefined();
    expect(heardAt(w.ctx, STATION, far)).toBeUndefined();
    w.run(1_050);
    bangOf(w.ctx, "c1", PISTOL);
    expect(heardAt(w.ctx, STATION, far)).toBeDefined();
    expect(heardAt(w.ctx, STATION, { ...near, deck: 1 })).toBeUndefined();
    w.run(9_000);
    const range = w.structure().rooms.get("range")!,
      [x, y] = [
        (range.rect[0] + range.rect[2]) / 2,
        (range.rect[1] + range.rect[3]) / 2,
      ];
    put(x, y, range.deck);
    bangOf(w.ctx, "c1", PISTOL);
    expect(heardAt(w.ctx, STATION, { deck: range.deck, x, y })).toBe(undefined);
  });
});
test("whoever leaves the station is forgotten, and an empty hall costs nothing", () => {
  shoot();
  onStationLeave(w.ctx, "c1", STATION);
  expect(w.db.watchPerson.iter()).toHaveLength(0);
  w.db.stationVisit.characterId.delete("c1");
  w.run(1_000);
  const count = () => [
    w.db.stationDrone.writes,
    w.db.droneArena.writes,
    w.db.watchPerson.writes,
  ];
  const writes = count();
  w.run(5_000);
  expect(count()).toEqual(writes);
});

describe("a plan with other patrols", () => {
  const with_ = (beats: readonly WatchBeat[], revision: number) => {
    registerPublishedStationPlan({
      ...KEYSTONE_PLAN,
      revision,
      baseRevision: KEYSTONE_PLAN.revision,
      people: { ...stationPeople(KEYSTONE_PLAN), beats },
    });
    const host = w.db.stationPlanHost.stationId.find(STATION)!;
    w.db.stationPlanHost.stationId.update({ ...host, planRevision: revision });
    w.run(1_500);
  };
  test("comes with its own drones, and the old ones are gone", () => {
    const [arrivals] = stationBeats(KEYSTONE_PLAN),
      old = seen().map(({ id }) => id);
    with_([{ ...arrivals!, drones: ["trooper", "scout", "scout"] }], 1_000_501);
    expect(seen().map((d) => d.droneType)).toEqual([
      "trooper",
      "scout",
      "scout",
    ]);
    // The one that still fits stays where it is.
    expect(seen().filter(({ id }) => old.includes(id))).toHaveLength(1);
    with_([], 1_000_502);
    expect(seen()).toHaveLength(0);
    expect([...w.db.stationDrone.iter()]).toHaveLength(0);
    expect(w.db.watchPerson.characterId.find("c1")?.sees ?? "").toBe("");
  });
});
test.each([false, true])(
  "a red line needs a witness and a target, and ceases fire when they leave (visiting tester %s)",
  (testing) => {
    const db = w.db;
    db.areaWarning = table("characterId", { by_station: "stationId" });
    db.stationTester = table("owner");
    db.lockSession = table("characterId", { by_station: "stationId" });
    db.lockWork = table("characterId", { by_station: "stationId" });
    db.stationShopState = table("shopKey");
    const move = (localX: number, localY: number) =>
      db.character.id.update({ ...db.character.id.find("c1"), localX, localY });
    db.characterProgress.insert({ characterId: "c1", experience: 1000000n });
    db.stationVisit.characterId.update({
      ...db.stationVisit.characterId.find("c1"),
      deck: 3,
      z: 5,
    });
    move(134, 129);
    w.run(1000);
    expect(db.areaWarning.characterId.find("c1")?.stage).not.toBe("attack");
    move(117, 131.5);
    if (testing) {
      const owner = db.character.id.find("c1").owner;
      db.stationTester.insert({ owner, visitor: false });
      w.run(1500);
      expect(db.areaWarning.characterId.find("c1")?.stage).not.toBe("attack");
      db.stationTester.owner.update({ owner, visitor: true });
    }
    let attacked = false;
    w.run(9000, () => {
      if (db.areaWarning.characterId.find("c1")?.stage === "attack")
        attacked = true;
    });
    expect(attacked).toBe(true);
    expect(
      [...db.stationDrone.iter()].some(
        (d) => d.arenaId.endsWith(":traffic") && d.shotSequence > 0,
      ),
    ).toBe(true);
    move(134, 127);
    w.run(750);
    expect(db.areaWarning.characterId.find("c1")?.stage).not.toBe("attack");
  },
);

test("a call brings a patrol to the sighting, and a late patrol cannot escort", () => {
  const db = w.db;
  db.areaWarning = table("characterId", { by_station: "stationId" });
  db.stationTester = table("owner");
  db.stationStanding = table("id");
  db.lockSession = table("characterId", { by_station: "stationId" });
  db.lockWork = table("characterId", { by_station: "stationId" });
  db.stationShopState = table("shopKey");
  const move = (localX: number, localY: number) =>
    db.character.id.update({ ...db.character.id.find("c1"), localX, localY });
  const drone = () =>
    db.stationDrone.iter().find((d: any) => d.arenaId.endsWith(":vault"));
  move(73, 64);
  w.run(6000);
  expect(
    db.witnessReport.iter().some((r: any) => r.sent && r.room === "vault"),
  ).toBe(true);
  const range = () => Math.hypot(drone().x - 73, drone().y - 64);
  expect(range()).toBeLessThan(7);
  move(...HALL);
  w.run(25000);
  expect(db.character.id.find("c1")).toMatchObject({
    localX: HALL[0],
    localY: HALL[1],
  });
  expect(db.stationStanding.iter()).toEqual([]);
  expect(db.witnessReport.iter()).toEqual([]);
});
