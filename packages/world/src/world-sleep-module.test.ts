import { writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { currentShipPower } from "./ship-power";
import { coast } from "./world-drift";

/** Times between schedule calls in ms. Uneven, as on a busy server. */
const FIRES = [50, 100, 50, 200, 50, 50, 150, 50, 350, 50, 100, 50];
const FAR = 1_000_000;
const ALONE_MS = 20_000;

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
    worldModule.operatorSupplyRepairBay(ctx, {
      deviceId: refit.repairBayDeviceId,
      operationId: "sleep-supply-1",
    });
    const cell = (n: number) => BigInt(Math.floor(n / 512));
    const ship = ctx.db.shipWorldMotion.shipId.find(far)!;
    ctx.db.shipWorldMotion.shipId.update({
      ...ship,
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
        ctx.db.shipPowerDevice.id.update({
          ...device,
          energyJ: device.energyJ / 3,
        });
  });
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
    ...w,
    db,
    shipId,
    far,
    rocks: { idle, left, right },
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
type World = ReturnType<typeof busyWorld>;

/** Tables and fields that only say when something was written. */
const BOOKKEEPING = new Set([
  "simulationWindow",
  "simulationSample",
  "worldDrift",
  "shipPowerClock",
  "connectionPresence",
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
    steps = db.simulationWindow.id.find(0)!.physicsSteps;
  const motion = waits ? coast({ ...row }, steps - waits.step) : row;
  return { ...motion, cellX: 0n, cellY: 0n };
}
/** Every other row of the whole database, in a stable order. */
function everything({ db }: World) {
  const all: Record<string, unknown[]> = {};
  for (const [name, table] of Object.entries(db)) {
    if (BOOKKEEPING.has(name)) continue;
    const rows = [...(table as { iter(): Iterable<object> }).iter()].map(
      (row) =>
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

describe("a world with nobody online (#501)", () => {
  test("shows exact motion around a guest's own ship and around a station with people aboard", () => {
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
    const row = () => ({ ...w.db.shipWorldMotion.shipId.find(w.far)! });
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
        ctx.db.worldAdmission.characterId.update({ ...row, shipId: w.shipId });
    });
    w.pass(100, true);
    const waiting = row();
    w.pass(300, true);
    expect(row()).toEqual(waiting);
    w.harness.withReducerTx(w.operatorAuth, (ctx) =>
      ctx.db.stationPlanHost.insert({
        stationId: "test-station",
        planId: "none",
        planRevision: 1,
        systemId: waiting.systemId,
        name: "Test",
        factionId: "",
        ...{ x: FAR + 3_000, y: -FAR, heading: 0, stage: "off" },
        ...{ revision: 1n, updatedMicros: 0n },
      }),
    );
    move("Bob", "test-station");
    isExact();
  });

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
});
