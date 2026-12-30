import { withTestModuleEnv } from "./module-test-harness";
import { writeFileSync } from "node:fs";
import { stationStructure } from "@sidereal/sim/station-structure";
import { shipBerths, motionInStation } from "@sidereal/sim/station-docking";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { describe, expect, test } from "vitest";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { currentShipPower } from "./ship-power";
import { hitDrone, spawnDrones } from "./drones";
import { saveShipMotion } from "./ship-place";
import { isWatch } from "./station-watch";
import { placeOnStation, stepStationActor } from "./station-plan-host";
import {
  callLift,
  noteStationFight,
  pressDoor,
  sendGoods,
} from "./station-ways";
import {
  allShipMotions,
  shipMotionOf,
  type ShipMotionRow,
} from "./ship-motion";
import { stepWindow } from "./world-clock";
import { coast } from "./world-drift";
import { updatePart } from "./ship-parts-kept";

/** Times between schedule calls in ms. Uneven, as on a busy server. */
const FIRES = [50, 100, 50, 200, 50, 50, 150, 50, 350, 50, 100, 50];
const FAR = 1_000_000;
const ALONE_MS = 20_000;

/** How time passes in a world, with somebody online or nobody. */
function timeOf(w: ReturnType<typeof createWorldTestContext>) {
  const observe = (present: boolean) =>
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      if (present)
        ctx.db.connectionPresence.insert({
          connectionId: "observer",
          owner: ctx.sender,
        });
      else ctx.db.connectionPresence.connectionId.delete("observer");
    });
  const pass = (ms: number, awake: boolean) => {
    for (let at = 0, i = 0; at < ms; i++) {
      const wait = awake ? 50 : Math.min(FIRES[i % FIRES.length], ms - at);
      w.stepWorldTicks(1, BigInt(wait) * 1000n);
      at += wait;
    }
  };
  return {
    pass,
    /** Nobody is online for `ms`. `awake` keeps the 50 ms steps of the old world. */
    alone(ms: number, awake: boolean, lateMs = 0) {
      if (awake) observe(true);
      pass(ms, awake);
      if (lateMs)
        w.stepWorldTicks(
          awake ? lateMs / 50 : 1,
          awake ? 50_000n : BigInt(lateMs) * 1000n,
        );
      if (awake) observe(false);
    },
  };
}
/** One Bastion that makes repair drones, recharges its shields and loads its battery, and
 * one unseen Bastion with loose rocks around it, two of them on their way to a contact. */
function busyWorld() {
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_BASTION_PIN);
  const { db } = w.harness;
  let bob = w.connectDevPlayer("sleep-bob");
  const far = w.enterPlayer(bob, "Bob").shipId;
  const first = w.connectDevPlayer("sleep-alice");
  const { shipId } = w.enterPlayer(first, "Alice");
  const refit = w.upgradeBastionToRepairBay(first, shipId, "sleep-refit");
  let alice = refit.session;
  const [idle, left, right] = [...db.systemBody.iter()]
    .filter((body) => body.kind === "asteroid")
    .map((body) => body.id)
    .sort();
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    withTestModuleEnv({ SIDEREAL_TEST_REPAIR_STOCK: "1" }, () =>
      worldModule.operatorSupplyRepairBay(ctx, {
        deviceId: refit.repairBayDeviceId,
        operationId: "sleep-supply-1",
      }),
    );
    const cell = (n: number) => BigInt(Math.floor(n / 512));
    const ship = shipMotionOf<ShipMotionRow>(ctx.db, far)!;
    ctx.db.shipWorldMotion.shipId.update({
      ...ship,
      motionId: 0,
      ...{ x: FAR, y: -FAR, vx: 3.3, vy: -1.7, omega: 0.011, heading: 0.4 },
      ...{ cellX: cell(FAR), cellY: cell(-FAR) },
    });
    const throwRock = (id: string, x: number, y: number, vx: number) =>
      ctx.db.bodyWorldMotion.bodyId.update({
        ...ctx.db.bodyWorldMotion.bodyId.find(id)!,
        ...{ x, y, vx, vy: 0, omega: -0.3 },
        ...{ cellX: cell(x), cellY: cell(y) },
      });
    throwRock(idle, -FAR, FAR, 7);
    throwRock(left, FAR, FAR, 4);
    throwRock(right, FAR + 90, FAR, -2);
    for (const device of [...ctx.db.shipPowerDevice.by_ship.filter(shipId)])
      if (device.energyJ > 0)
        updatePart(ctx.db, "shipPowerDevice", {
          ...device,
          energyJ: device.energyJ / 3,
        });
  });
  return {
    ...w,
    db,
    shipId,
    far,
    rocks: { idle, left, right },
    ...timeOf(w),
    logout() {
      w.disconnectPlayer(alice);
      w.disconnectPlayer(bob);
    },
    login() {
      alice = w.reconnectDevPlayer(alice);
      w.enterPlayer(alice, "Alice");
      bob = w.reconnectDevPlayer(bob);
      w.enterPlayer(bob, "Bob");
    },
    power: (id: string) => {
      return plain(
        w.harness.withReducerTx(w.operatorAuth, (ctx) =>
          currentShipPower(ctx, id),
        ),
      );
    },
  };
}
type World = Pick<ReturnType<typeof busyWorld>, "db">;

/** Tables and fields that only say when something was written. */
const BOOKKEEPING = new Set([
  "simulationWindow",
  "worldStep",
  // Read with the wide row.
  "shipMotion",
  "simulationSample",
  "worldDrift",
  "shipPowerClock",
  "connectionPresence",
  // Random in every world, so never the same in two (#559).
  "scannerMarkKey",
  "lastingSecretRow",
  // Counts how often something was written, which is less in a world that slept.
  "viewMark",
]);
const STAMPS: Record<string, string[]> = {
  worldSystem: ["lastSimulationTick"],
  shipSystemsClock: ["lastSweepMicros"],
  shipWorldMotion: ["serverTick"],
  bodyWorldMotion: ["serverTick"],
  shipPowerState: ["tick", "solvedMicros"],
  // The tick that an event names was the last one that physics happened to store.
  lifecycleEvent: ["authorityTick"],
};
function plain(value: unknown, skip: string[] = []) {
  return JSON.parse(
    JSON.stringify(value ?? null, (key, item) =>
      skip.includes(key)
        ? undefined
        : typeof item === "bigint"
          ? `${item}n`
          : item,
    ),
  );
}
/** Where an unseen rock is now. Its row may still hold where it started to coast. */
function rockNow(db: World["db"], id: string) {
  const row = db.bodyWorldMotion.bodyId.find(id)!,
    waits = db.worldDrift.id.find(id),
    steps = stepWindow(db)!.physicsSteps;
  const motion = waits ? coast({ ...row }, steps - waits.step) : row;
  return { ...motion, cellX: 0n, cellY: 0n };
}
/** Every other row of the whole database, in a stable order. */
function everything({ db }: World) {
  const all: Record<string, unknown[]> = {};
  for (const [name, table] of Object.entries(db)) {
    if (BOOKKEEPING.has(name)) continue;
    const stored = (table as { iter(): Iterable<object> }).iter();
    const rows = [
      ...(name === "shipWorldMotion"
        ? allShipMotions<ShipMotionRow>(db)
        : stored),
    ].map((row) =>
      plain(
        name === "bodyWorldMotion"
          ? rockNow(db, (row as { bodyId: string }).bodyId)
          : row,
        STAMPS[name],
      ),
    );
    if (rows.length)
      all[name] = rows.sort((a, b) =>
        JSON.stringify(Object.values(a)[0]) <
        JSON.stringify(Object.values(b)[0])
          ? -1
          : 1,
      );
  }
  return all;
}
/** Equal, apart from the last bits of a sum of many small steps. */
function expectSame(actual: unknown, wanted: unknown, path = "") {
  if (typeof actual === "number" && typeof wanted === "number")
    expect(
      Math.abs(actual - wanted) <= 1e-6 + Math.abs(wanted) * 1e-11,
      `${path}: ${actual} instead of ${wanted}`,
    ).toBe(true);
  else if (actual && wanted && typeof actual === "object") {
    const a = actual as Record<string, unknown>,
      b = wanted as Record<string, unknown>;
    expect(Object.keys(a), path).toEqual(Object.keys(b));
    for (const key of Object.keys(b))
      expectSame(a[key], b[key], `${path}.${key}`);
  } else expect(actual, path).toEqual(wanted);
}

function story(awake: boolean) {
  const w = busyWorld(),
    seen: Record<string, unknown> = {};
  const look = (name: string) =>
    (seen[name] = {
      rows: everything(w),
      power: [w.power(w.shipId), w.power(w.far)],
    });
  w.pass(200, true);
  w.logout();
  w.alone(ALONE_MS, awake, 1_000);
  // One late call ends the sleep, so no time is owed when the server stops. Then the
  // world stands still, and takes one step when it is back.
  w.advanceMicros(3_600_000_000n);
  w.stepWorldTicks(1, 0n);
  // The login comes in the middle of a sleep.
  w.alone(5_350, awake);
  w.login();
  w.stepWorldTicks(1);
  look("login");
  // Online again, on a server that repeats a step, is late and catches up.
  for (const ms of [50, 0, 120, 10, 20, 150, 50, 50])
    w.stepWorldTicks(1, BigInt(ms) * 1000n);
  look("online");
  w.pass(1_500, true);
  look("later");
  return seen;
}

const STATION = "test-keystone";
/** Keystone with four people who log out in the middle of things: one rides a lift, one
 * has opened a blast door, one has left a sliding door and one has sent in drones. */
function stationWorld() {
  // Its own ids: the module remembers compiled ships by id, across test worlds.
  const w = createWorldTestContext({ rngSeed: 501 });
  w.configureStarterPrefab();
  const time = timeOf(w),
    { db } = w.harness;
  const people = ["Rider", "Guard", "Walker", "Fighter"].map((name) => {
    const session = w.connectDevPlayer(`station-${name.toLowerCase()}`);
    return { name, session, id: w.enterPlayer(session, name).characterId };
  });
  type Tx = Parameters<Parameters<typeof w.harness.withReducerTx>[1]>[0];
  const as = (n: number, act: (ctx: Tx) => unknown) =>
    w.harness.withReducerTx(people[n]!.session.auth, (ctx) => void act(ctx));
  const put = (n: number, x: number, y: number, deck = 2) =>
    as(n, (ctx) =>
      expect(placeOnStation(ctx, people[n]!.id, STATION, { deck, x, y })).toBe(
        true,
      ),
    );
  /** A small walk tells the server on which lift or stair somebody stands. */
  const walk = (n: number, dx: number, dy: number, steps: number) => {
    for (let i = 0; i < steps; i++)
      as(n, (ctx) =>
        stepStationActor(
          ctx,
          ctx.db.character.id.find(people[n]!.id)!,
          { dx, dy, sprint: false },
          0.05,
        ),
      );
  };
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    const { systemId } = [...allShipMotions<ShipMotionRow>(ctx.db)][0]!;
    ctx.db.stationPlanHost.insert({
      stationId: STATION,
      planId: "keystone",
      planRevision: 3,
      systemId,
      name: "Keystone",
      factionId: "",
      ...{ x: 5_000, y: 5_000, heading: 0, stage: "public" },
      ...{ revision: 1n, updatedMicros: 0n },
    });
    for (const { session } of people)
      ctx.db.stationTester.insert({
        owner: session.identity,
        addedMicros: 0n,
        visitor: false,
      });
  });
  return {
    ...w,
    ...time,
    db,
    people,
    as,
    put,
    walk,
    logout: () => people.forEach(({ session }) => w.disconnectPlayer(session)),
    /** Only the connection, which is when a sleeping world has to catch up. */
    connect() {
      for (const person of people)
        person.session = w.reconnectDevPlayer(person.session);
    },
    enter: () =>
      people.forEach(({ session, name }) => w.enterPlayer(session, name)),
  };
}
const LIFT = `${STATION}/l1-lift-2`,
  SLIDING = `${STATION}/atrium--lobby`;

const inArena = (row: { arenaId: string }) => !isWatch(row.arenaId);
function stationStory(awake: boolean) {
  const w = stationWorld(),
    { db } = w,
    seen: Record<string, unknown> = {};
  const look = (name: string) => (seen[name] = everything(w));
  const ways = stationWaysOf(stationStructure("keystone", 3)!);
  const blast = [...ways.doorways.values()].find(
    ({ timing }) => timing.mode === "button",
  )!;
  const hoist = [...ways.shafts.values()].find(
    ({ link, spec }) => link.kind === "hoist" && spec.decks.includes(2),
  )!;
  const blastId = `${STATION}/${blast.door.id}`,
    hoistId = `${STATION}/${hoist.link.id}`,
    middle = [0, 1].map((i) => (blast.a[i]! + blast.b[i]!) / 2);
  middle[blast.axis === 0 ? 1 : 0]! += 1.2;

  w.put(0, 118, 92);
  w.walk(0, 0.5, 0, 1);
  w.put(1, middle[0]!, middle[1]!, blast.door.deck);
  w.put(2, 134, 62);
  w.put(3, 110, 47);
  w.as(3, (ctx) =>
    spawnDrones(ctx, {
      droneType: "trooper",
      count: 4,
      level: 1,
      behaviour: "cover",
      armourId: "none",
      fire: "full",
      returns: "never",
    }),
  );
  w.pass(1_500, true);
  w.as(3, (ctx) =>
    hitDrone(ctx, {
      droneId: [...ctx.db.stationDrone.iter()]
        .filter(inArena)
        .map(({ id }) => id)
        .sort()[0]!,
      characterId: w.people[3]!.id,
      from: { x: 110, y: 47 },
      damage: 10_000,
      distanceM: 12,
      weaponId: "rifle",
      how: "shot",
    }),
  );
  // Everything is under way when the last one logs out.
  w.as(2, (ctx) => noteStationFight(ctx, w.people[2]!.id));
  w.as(3, (ctx) => sendGoods(ctx, STATION, hoist.link.id, 2, 1));
  w.as(1, (ctx) => pressDoor(ctx, { doorId: blast.door.id }));
  w.as(0, (ctx) => callLift(ctx, { liftId: "l1-lift-2", deck: 3 }));
  w.put(2, 117.5, 66);
  w.walk(2, 0, 1, 8);
  w.pass(100, true);
  expect(db.stationDoorState.id.find(SLIDING)?.open).toBe(true);
  expect(db.stationDoorState.id.find(blastId)?.open).toBe(true);
  expect(db.stationLiftState.id.find(hoistId)).toBeTruthy();
  expect(db.stationVisit.characterId.find(w.people[2]!.id)?.linkId).not.toBe(
    "",
  );
  w.logout();

  // They come back in the middle of a second, while the lift is still on its way.
  w.alone(3_350, awake);
  expect(db.stationLiftState.id.find(LIFT)?.phase).toBe("moving");
  w.connect();
  look("connected in a ride");
  w.enter();
  w.pass(150, true);
  look("back in a ride");
  w.logout();
  w.alone(12_550, awake);
  w.connect();
  look("connected after the ride");
  expect(db.stationVisit.characterId.find(w.people[0]!.id)?.deck).toBe(3);
  expect(db.stationDoorState.id.find(SLIDING)).toBeFalsy();
  expect(db.stationDoorState.id.find(blastId)).toBeFalsy();
  expect(db.stationRoomFight.count()).toBe(0n);
  // Three of the arena, the two that the Watch keeps in Arrivals, and one in each restricted and three private rooms.
  expect(db.stationDrone.count()).toBe(3n + 2n + 4n + 3n);
  w.logout();
  w.alone(61_200, awake);
  w.connect();
  look("connected after the drones went home");
  expect([...db.stationDrone.iter()].filter(inArena)).toEqual([]);
  expect([...db.droneArena.iter()].filter(inArena)).toEqual([]);
  w.enter();
  w.pass(500, true);
  look("in the game");
  return seen;
}

describe("a world with nobody online (#501)", () => {
  test(
    "shows exact motion around a guest's own ship and around a station with people aboard",
    { timeout: 60_000 },
    () => {
      const w = busyWorld();
      w.logout();
      w.login();
      // Bob goes elsewhere, but still sees space around their own drifting ship.
      const move = (name: string, shipId: string) =>
        w.harness.withReducerTx(w.operatorAuth, (ctx) => {
          const actor = [...ctx.db.character.iter()].find(
            (c) => c.name === name,
          )!;
          ctx.db.character.id.update({ ...actor, shipId });
        });
      // Without power: with it the ship would come to rest by itself.
      w.harness.withReducerTx(w.operatorAuth, (ctx) => {
        for (const { id } of [
          ...ctx.db.shipPowerDevice.by_ship.filter(w.far),
        ]) {
          updatePart(ctx.db, "shipPowerDevice", {
            ...ctx.db.shipPowerDevice.id.find(id)!,
            energyJ: 0,
          });
          ctx.db.shipDeviceSwitch.insert({
            ...{ deviceId: id, shipId: w.far, enabled: false, revision: 1n },
          });
        }
      });
      const row = () => ({ ...shipMotionOf<ShipMotionRow>(w.db, w.far)! });
      const isExact = () => {
        for (let i = 0; i < 3; i++) {
          const before = row();
          w.stepWorldTicks(1);
          expect(row().serverTick).toBeGreaterThan(before.serverTick);
          expect(row().x).toBeGreaterThan(before.x);
        }
      };
      move("Bob", w.shipId);
      isExact();
      // Admitted with the near ship as well: nobody can see the far one.
      w.harness.withReducerTx(w.operatorAuth, (ctx) => {
        for (const row of [...ctx.db.worldAdmission.iter()])
          ctx.db.worldAdmission.characterId.update({
            ...row,
            shipId: w.shipId,
          });
      });
      w.pass(100, true);
      const waiting = row();
      w.pass(300, true);
      expect(row()).toEqual(waiting);
      w.harness.withReducerTx(w.operatorAuth, (ctx) =>
        ctx.db.stationPlanHost.insert({
          stationId: "test-station",
          planId: "none",
          planRevision: 3,
          systemId: waiting.systemId,
          name: "Test",
          factionId: "",
          ...{ x: FAR + 3_000, y: -FAR, heading: 0, stage: "off" },
          ...{ revision: 1n, updatedMicros: 0n },
        }),
      );
      move("Bob", "test-station");
      isExact();
    },
  );

  test(
    "sleeps, wakes and restarts with exactly the state of a world that stepped all along",
    { timeout: 120_000 },
    () => {
      const kept = story(true);
      if (process.env.SIDEREAL_STORY)
        writeFileSync(process.env.SIDEREAL_STORY, JSON.stringify(kept));
      expectSame(story(false), kept);
    },
  );

  test(
    "people who stand still on a station, or are offline there, cause no writes",
    { timeout: 60_000 },
    () => {
      const w = stationWorld();
      // In a cabin, in front of a sliding door, on a stair and at the drone console.
      w.put(0, 118, 92);
      w.walk(0, 0.5, 0, 1);
      w.put(1, 134, 62);
      w.put(2, 117.5, 66);
      w.walk(2, 0, 1, 8);
      w.put(3, 110, 47);
      const station = () => {
        const all = everything(w);
        return Object.fromEntries(
          Object.entries(all).filter(([name]) =>
            /^(station|drone|arena|character|watch)/.test(name),
          ),
        );
      };
      const quiet = () => {
        w.pass(8_000, true);
        // Some of them can see into Arrivals, where the Watch flies its round.
        const still = () => {
          const all: Record<string, unknown> = station();
          for (const name of ["stationDrone", "droneArena"])
            all[name] = (all[name] as { arenaId: string }[]).filter(inArena);
          // One stands before a briefing screen, which goes on to its next camera by itself.
          delete all.stationScreenWatch;
          delete all.stationScreenRoom;
          return all;
        };
        const before = still();
        for (let i = 0; i < 12; i++) {
          w.stepWorldTicks(1);
          expect(still()).toEqual(before);
        }
        return before;
      };
      expect(quiet()).toHaveProperty("stationDoorState");
      w.logout();
      w.alone(8_000, false);
      const before = station();
      w.alone(8_000, false);
      expect(station()).toEqual(before);
    },
  );

  test(
    "a berth takes over and lets go of unseen ships at the same step as in an awake world",
    { timeout: 60_000 },
    () => {
      const dock = (awake: boolean) => {
        const w = stationWorld(),
          { db } = w;
        const [leaving, coming] = w.people.map(
          ({ id }) => db.character.id.find(id)!.shipId,
        );
        w.logout();
        const berths = shipBerths(stationStructure("keystone", 3)!.plan);
        w.harness.withReducerTx(w.operatorAuth, (ctx) => {
          const claim = (shipId: string, n: number, phase: string) => {
            const at = { x: 5_000 + n * 200, y: 5_300, vx: 10, vy: 3 };
            saveShipMotion(ctx.db, {
              ...shipMotionOf<ShipMotionRow>(ctx.db, shipId)!,
              ...at,
              ...{ heading: 0.2, omega: 0 },
              ...{ cellX: BigInt(Math.floor(at.x / 512)), cellY: 10n },
            });
            const from = motionInStation(
              ctx.db.stationPlanHost.stationId.find(STATION)!,
              shipMotionOf<ShipMotionRow>(ctx.db, shipId)!,
            );
            ctx.db.stationBerthClaim.insert({
              ...{ shipId, stationId: STATION, wantedBerthId: "", phase },
              ...{ berthKey: `${STATION}/${berths[n]!.id}` },
              ...{ berthId: berths[n]!.id, entryId: "", kind: "cargo" },
              ...{ characterId: "", collarM: 0, shiftM: 0 },
              ...{ fromX: from.x, fromY: from.y, fromHeading: from.heading },
              ...{ fromVx: from.vx, fromVy: from.vy, fromOmega: from.omega },
              ...{ toX: from.x + 20, toY: from.y, toHeading: 0 },
              ...{ moveSeconds: 6, collarOut: false, doorOpened: false },
              ...{ queuedMicros: 0n, expiresMicros: 0n, revision: 1n },
              phaseMicros: ctx.timestamp.microsSinceUnixEpoch,
            });
          };
          claim(leaving!, 0, "departing");
          claim(coming!, 1, "clamping");
        });
        const seen = [];
        // 60 m at 10.4 m/s: the first ship is clear of its berth after 6 s.
        for (const ms of [2_000, 1_000, 1_000, 2_000]) {
          // The late call at the end leaves no time owed.
          w.alone(ms, awake, 1_000);
          const claims = [...db.stationBerthClaim.iter()].map((claim) => ({
            claim: plain(claim),
            // Without a claim the ship coasts on, and its row may wait again.
            motion: plain(
              shipMotionOf<ShipMotionRow>(db, claim.shipId),
              STAMPS.shipWorldMotion,
            ),
          }));
          seen.push(claims);
        }
        return { seen, leaving };
      };
      const kept = dock(true),
        slept = dock(false);
      expectSame(slept, kept);
      const claims = kept.seen.map((rows) =>
        rows.map(({ claim }) => [claim.shipId === kept.leaving, claim.phase]),
      );
      expect(claims[1]).toHaveLength(2);
      expect(claims[3]).toEqual([[false, "docked"]]);
    },
  );

  test(
    "a station's doors, lifts, stairs and drones sleep and wake like those of an awake world",
    { timeout: 120_000 },
    () => {
      const kept = stationStory(true);
      if (process.env.SIDEREAL_STATION_STORY)
        writeFileSync(process.env.SIDEREAL_STATION_STORY, JSON.stringify(kept));
      expectSame(stationStory(false), kept);
    },
  );
});
