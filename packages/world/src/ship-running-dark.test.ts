/** Running dark on the real module: the switch, what it costs, what ends it and what others learn. */
import { RUNNING_DARK } from "@sidereal/sim/running-dark";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { newSystemMap } from "@sidereal/content/system-map";
import { newMapZone } from "@sidereal/content/zones";
import { expect, test } from "vitest";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import {
  FED_BASTION_PIN,
  FED_WREN_PIN,
  type PinnedPrefabShip,
} from "./prefab-ship-pins";
import { spawnMiningPiece } from "./salvage";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { endEmergencyPower } from "./ship-power";
import { publishZones } from "./zones";
import { VIEW_NAMES, answer } from "./view-scenario-test-support";

/** The module remembers compiled ships by id, across test worlds. */
let worlds = 0;
function world(pin: PinnedPrefabShip = FED_BASTION_PIN) {
  const w = createWorldTestContext({ rngSeed: 60_200 + ++worlds }),
    db = w.harness.db as any;
  w.configureStarterPrefab(pin);
  const session = w.connectDevPlayer("dark-pilot"),
    me = w.enterPlayer(session, "Nightjar");
  // The stranger has the ship with the larger scanner.
  w.configureStarterPrefab(FED_BASTION_PIN);
  const other = w.connectDevPlayer("dark-stranger"),
    stranger = w.enterPlayer(other, "Stranger");
  const S = me.shipId;
  /** Runs one reducer; gives its refusal, or "". */
  const call = (auth: TestSession["auth"], act: (ctx: any) => void) => {
    let refusal = "";
    try {
      w.harness.withReducerTx(auth, (ctx) => {
        try {
          act(ctx);
        } catch (error) {
          refusal = (error as Error).message;
          throw error;
        }
      });
    } catch (error) {
      return refusal || String(error);
    }
    return "";
  };
  const operator = (act: (ctx: any) => void) => {
    expect(call(w.operatorAuth, act)).toBe("");
  };
  const step = (ticks = 1) => w.stepWorldTicks(ticks);
  const seconds = (n: number) => step(Math.round(n * 20));
  const put = (shipId: string, x: number, y: number) =>
    operator((ctx) => {
      const at = {
        ...shipMotionOf<ShipMotionRow>(ctx.db, shipId)!,
        ...{ x, y, vx: 0, vy: 0, omega: 0, heading: 0 },
      };
      const { cellX, cellY } = spatialCell(at);
      saveShipMotion(ctx.db, {
        ...at,
        ...{ cellX: BigInt(cellX), cellY: BigInt(cellY) },
      });
    });
  let sequence = 0n;
  const fly = (ticks: number, throttle: number) => {
    for (let i = 0; i < ticks; i++) {
      call(session.auth, (ctx) =>
        worldModule.setIntent(ctx, {
          sequence: ++sequence,
          ...{ throttle, turn: 0, dx: 0, dy: 0, sprint: false },
        }),
      );
      step();
    }
  };
  let operations = 0;
  const helm = (sit: boolean) => {
    const [seat] = (
      worldModule.ownAuthoredFlights as unknown as (ctx: object) => any[]
    )(w.harness.viewContext(session.auth));
    return call(session.auth, (ctx) => {
      const args = {
        stationId: seat.stationId,
        expectedStationRevision: seat.stationRevision,
        operationId: `dark-helm-${++operations}`,
      };
      if (sit) worldModule.enterAuthoredPilot(ctx, args);
      else worldModule.leaveAuthoredPilot(ctx, args);
    });
  };
  const dark = (enabled: boolean, auth = session.auth) =>
    call(auth, (ctx) =>
      worldModule.setRunningDark(ctx, { shipId: S, enabled }),
    );
  const fire = () =>
    call(session.auth, (ctx) =>
      worldModule.fireShipMountAt(ctx, {
        shipId: S,
        mountId: gun,
        localHeading: 0,
        operationId: `dark-shot-${++operations}`,
      }),
    );
  const see = (name: string, who: TestSession) => {
    const shown = answer(name, w.harness.viewContext(who.auth));
    return shown ? shown.split("\n").map((row) => JSON.parse(row)) : [];
  };
  const row = () => db.shipRunningDark.shipId.find(S) ?? undefined;

  expect(
    call(session.auth, (ctx) => worldModule.claimInputControl(ctx, {})),
  ).toBe("");
  step(2);
  // The stranger looks along +y with the scanner; the pilot's ship is in front of it.
  put(stranger.shipId, 5_000, 5_000);
  const range = (metres: number) => put(S, 5_000, 5_000 + metres);
  range(1_200);
  const { doc, catalog } = shipPrefabBinding(db, S)!;
  const gun = doc.mounts.find((m: { component: string }) =>
    /^railgun/.test(m.component),
  )?.id as string;
  const [localX, localY] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  operator((ctx) =>
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(me.characterId)!,
      ...{ localX, localY },
    }),
  );
  step(2);
  expect(helm(true)).toBe("");
  fly(4, 0);
  return {
    ...{
      w,
      db,
      S,
      me,
      stranger,
      session,
      other,
      call,
      operator,
      step,
      seconds,
    },
    ...{ put, range, fly, helm, dark, fire, see, row, gun },
  };
}

test("only the pilot goes dark; shields and weapons lose power and the engines push less", () => {
  const t = world();
  const { S, session, other, see, row } = t;
  const shields = () =>
    [...t.db.shieldSector.by_ship.filter(S)].filter((s: any) => s.powered);
  t.fly(40, 0);
  expect(shields().length).toBeGreaterThan(0);
  expect(t.dark(true, other.auth)).toMatch(/pilot/i);
  expect(row()).toBeUndefined();

  expect(t.dark(true)).toBe("");
  const written = { ...row() };
  expect(written).toMatchObject({ dark: true, heat: 0, ended: "" });
  t.fly(40, 1);
  expect(shields()).toEqual([]);
  const flames = see("visibleActuatorExhaust", session).filter(
    (jet) => jet.shipId === S,
  );
  const strongest = Math.max(...flames.map((jet) => jet.throttle));
  expect(strongest).toBeGreaterThan(0.2);
  expect(strongest).toBeLessThanOrEqual(RUNNING_DARK.engine + 1 / 16);
  // Nothing is written while the store fills.
  expect(row()).toEqual(written);
  expect(see("ownShipRunningDark", session)).toMatchObject([
    { shipId: S, dark: true, heat: 0 },
  ]);
  expect(see("ownShipRunningDark", other)).toEqual([]);

  expect(t.dark(false)).toBe("");
  expect(row()).toMatchObject({ dark: false, ended: "switch" });
  expect(row().heat).toBeCloseTo(2 / RUNNING_DARK.fillS, 2);
  expect(t.dark(true)).toMatch(/just run dark/);
}, 120_000);

test("the fire key lights the ship up and shoots only after the warning", () => {
  const t = world();
  t.fly(40, 0);
  /** The Bastion has rail guns: their shot begins with a charge. */
  const shots = () =>
    t.db.shipRailCharge.key.find(`${t.S}/${t.gun}`) ?? undefined;
  expect(t.dark(true)).toBe("");
  t.fly(4, 0);
  expect(t.fire()).toBe("");
  expect(shots()).toBeUndefined();
  expect(t.row()).toMatchObject({ dark: false, ended: "fire" });
  t.fly(20, 0);
  expect(t.fire()).toBe("Weapons are cold");
  t.fly(RUNNING_DARK.coldS * 20, 0);
  // The cold lock is over, but the first pulse was interrupted by running dark.
  expect(t.fire()).toBe("Rail charging");
  expect(shots()).toBeUndefined();
  t.fly(200, 0);
  expect(t.fire()).toBe("");
  expect(shots()).toMatchObject({ active: true });
}, 120_000);

test("Run Cold fills the store at half the speed, and mastered it has the guns ready at once", () => {
  const t = world();
  const learn = (node: string) =>
    t.operator((ctx) =>
      ctx.db.characterTalent.insert({
        key: JSON.stringify([t.me.characterId, node]),
        ...{ characterId: t.me.characterId, node, learnedMicros: 0n },
      }),
    );
  learn("run-cold");
  t.fly(40, 0);
  expect(t.dark(true)).toBe("");
  t.fly(200, 0);
  expect(t.dark(false)).toBe("");
  expect(t.row().heat).toBeCloseTo(10 / RUNNING_DARK.fillS / 2, 2);
  t.fly(4, 0);
  expect(t.fire()).toBe("Weapons are cold");

  learn("run-cold+");
  t.fly(RUNNING_DARK.restS * 20, 0);
  expect(t.dark(true)).toBe("");
  t.fly(4, 0);
  // The fire key only lights the ship up; the shot comes with the next step.
  expect(t.fire()).toBe("");
  expect(t.row()).toMatchObject({ dark: false, ended: "fire" });
  t.fly(2, 0);
  expect(t.fire()).toBe("");
  expect(t.db.shipRailCharge.key.find(`${t.S}/${t.gun}`)).toBeTruthy();
}, 120_000);

test("a full store, the burner, a jump, a dock, an empty helm or a lost connection end it", () => {
  const t = world();
  const { row } = t;
  /** As if the ship had never run dark. */
  const fresh = () => {
    t.operator((ctx) => ctx.db.shipRunningDark.shipId.delete(t.S));
    t.fly(2, 0);
    expect(t.dark(true)).toBe("");
    t.fly(1, 0);
    expect(row().dark).toBe(true);
  };
  fresh();
  const nearlyFull = { ...row(), heat: 0.99 };
  t.operator((ctx) => ctx.db.shipRunningDark.shipId.update(nearlyFull));
  t.fly(25, 0);
  expect(row()).toMatchObject({ dark: false, ended: "heat", heat: 1 });
  t.fly(RUNNING_DARK.restS * 20 + 1, 0);
  expect(t.dark(true)).toMatch(/heat/);

  fresh();
  t.operator((ctx) =>
    ctx.db.shipAfterburner.insert({
      ...{ shipId: t.S, characterId: t.me.characterId, connectionId: "x" },
      ...{ requested: true, mode: "", brakeMode: "", heat: 0, locked: false },
    }),
  );
  t.fly(1, 0);
  expect(row().ended).toBe("burner");
  t.operator((ctx) => ctx.db.shipAfterburner.shipId.delete(t.S));

  fresh();
  const dock = () =>
    t.operator((ctx) =>
      ctx.db.shipDockingLink.insert({
        ...{ id: "dark-link", collarAKey: "a", collarBKey: "b" },
        ...{ shipAId: t.S, entryAId: "a", state: "docked" },
        // The other ship is not there, so nothing moves this one.
        ...{ shipBId: "gone", entryBId: "b", systemId: "nowhere" },
        ...{ requestedBy: ctx.sender, requestedByCharacterId: "" },
        ...{ sealPressurized: false, revision: 1n },
        ...{ createdMicros: 0n, updatedMicros: 0n },
      }),
    );
  dock();
  t.fly(1, 0);
  expect(row().ended).toBe("docked");
  t.operator((ctx) => ctx.db.shipRunningDark.shipId.delete(t.S));
  // The step has removed the link to a ship that is not there.
  dock();
  expect(t.dark(true)).toMatch(/Undock/);
  expect(
    t.call(t.session.auth, (ctx) =>
      worldModule.sensorPing(ctx, { shipId: t.S }),
    ),
  ).toMatch(/Undock/);
  t.operator((ctx) => ctx.db.shipDockingLink.id.delete("dark-link"));

  fresh();
  // A late step of a busy server is no empty helm.
  t.w.advanceMicros(150_000n);
  t.step();
  expect(row().dark).toBe(true);
  expect(t.helm(false)).toBe("");
  t.step();
  expect(row().ended).toBe("helm");
  expect(t.dark(true)).toMatch(/pilot/i);
  expect(t.helm(true)).toBe("");

  fresh();
  t.w.disconnectPlayer(t.session);
  t.step();
  expect(row().ended).toBe("helm");
}, 240_000);

test("a stranger finds a dark ship later, and learns neither whose it is nor its id", () => {
  const t = world(FED_WREN_PIN);
  const { S, other, see } = t;
  t.fly(60, 0);
  const echoes = () => see("ownScannerPlot", other)[0]?.echoes ?? [];
  /** The farthest of these distances at which the stranger's scanner has a mark. */
  const found = () => {
    let last = 0;
    for (let metres = 500; metres <= 6_000; metres += 250) {
      t.range(metres);
      if (echoes().length) last = metres;
    }
    return last;
  };
  const normal = found();
  t.range(1_200);
  t.fly(1, 0);
  expect(echoes()).toMatchObject([{ faction: "Independent" }]);
  expect(t.dark(true)).toBe("");
  t.fly(4, 0);
  const hidden = found();
  expect(hidden).toBeGreaterThan(400);
  expect(hidden).toBeLessThan(normal * 0.8);

  t.range(1_200);
  t.fly(1, 0);
  expect(echoes()).toMatchObject([
    { faction: "Unknown", hostile: false, atWar: false, platform: false },
  ]);
  // Nothing that any view tells the stranger names the ship or its pilot.
  const secrets = [S, t.me.characterId, "Nightjar"];
  const leaks = () =>
    VIEW_NAMES.filter((name) => {
      const shown = answer(name, t.w.harness.viewContext(other.auth));
      return secrets.some((secret) => shown.includes(secret));
    });
  expect(leaks()).toEqual([]);
  expect(see("visibleShipsRunningDark", other)).toEqual([]);

  // Near by, a ship is always seen, and its look says that it is dark. Nothing else does.
  t.range(300);
  t.fly(3, 0);
  expect(see("visibleShipMotion", other).map((m) => m.shipId)).toContain(S);
  expect(see("visibleShipsRunningDark", other)).toEqual([{ shipId: S }]);
  expect(see("ownShipRunningDark", other)).toEqual([]);

  // Afterwards the store empties, and the ship is easier to find than before.
  expect(t.dark(false)).toBe("");
  expect(see("visibleShipsRunningDark", other)).toEqual([]);
}, 240_000);

test("a pulse costs one charge, ends darkness and gives only brief, anonymous fixes", () => {
  const t = world(FED_WREN_PIN);
  const { db, S, see, session, other } = t;
  const ping = (auth = session.auth) =>
    t.call(auth, (ctx) => worldModule.sensorPing(ctx, { shipId: S }));
  const events = (who: TestSession) => see("visibleSensorPings", who);
  const charge = () =>
    db.shipCharge.shipId
      .find(S)
      .energyJ.reduce((a: number, b: number) => a + b, 0);
  const contacts = (who: TestSession) =>
    see("ownScannerPlot", who)[0]?.echoes ?? [];
  const hit = () =>
    contacts(session).find((r: { channel: string }) => r.channel === "Pulse");
  expect(ping(other.auth)).toMatch(/pilot/i);
  expect(see("ownSensorPing", other)).toEqual([]);
  expect(see("ownSensorPing", session)).toMatchObject([
    { shipId: S, reason: "" },
  ]);
  expect(t.dark(true)).toBe("");
  t.fly(2, 0);
  const energy = charge();
  expect(ping()).toBe("");
  expect(t.row()).toMatchObject({ dark: false, ended: "ping" });
  expect(energy - charge()).toBeCloseTo(50000, 2);
  expect(ping()).toMatch(/recharging/i);
  expect(energy - charge()).toBeCloseTo(50000, 2);
  expect(t.dark(true)).toMatch(/emitting/i);
  expect(events(session)).toMatchObject([
    { shipId: S, rangeM: 3000, x: 5000, y: 6200 },
  ]);
  expect(events(other)).toEqual([]);
  expect(hit()).toBeUndefined();
  t.fly(21, 0);
  expect(hit()).toMatchObject({
    x: 5000,
    y: 5000,
    faction: "Unknown",
    pingedUntilMs: expect.any(Number),
  });
  expect(JSON.stringify(hit())).not.toContain(t.stranger.shipId);
  t.put(t.stranger.shipId, 5000, 6100);
  t.fly(2, 0);
  expect(events(other)).toHaveLength(1);
  t.put(t.stranger.shipId, 5000, 10500);
  t.fly(2, 0);
  expect(events(other)).toEqual([]);
  expect(contacts(other)).toContainEqual(
    expect.objectContaining({ channel: "EM", x: 5000, y: 6200 }),
  );
  expect(hit()).toMatchObject({ x: 5000, y: 5000 });
  t.seconds(5);
  expect(events(session)).toEqual([]);
  expect(hit()).toBeUndefined();
  expect(contacts(other)).toEqual([]);
  expect(db.shipSensorReturns.count()).toBe(0n);
  expect(db.shipSensorWindow.count()).toBe(0n);
  t.seconds(6);
  expect(db.shipSensorPing.count()).toBe(0n);
  t.operator((ctx) => endEmergencyPower(ctx, S));
  expect(ping()).toMatch(/charge/i);
  expect(db.shipSensorPing.count()).toBe(0n);
}, 120000);

test("disruption blocks a pulse and a dark ship beyond its reduced range leaves no pulse return", () => {
  const t = world(FED_WREN_PIN);
  const { db, S, session, me, stranger } = t;
  const send = () =>
    t.call(session.auth, (ctx) => worldModule.sensorPing(ctx, { shipId: S }));
  const { doc } = shipPrefabBinding(db, S)!;
  const mountId = doc.mounts.find((m: { component: string }) =>
    m.component.startsWith("sensor-"),
  )!.id;
  const key = S + "|" + mountId;
  t.operator((ctx) =>
    ctx.db.shipDisruption.insert({
      key,
      shipId: S,
      mountId,
      untilMicros: ctx.timestamp.microsSinceUnixEpoch + 10000000n,
    }),
  );
  expect(send()).toMatch(/scanner/i);
  expect(db.shipSensorPing.count()).toBe(0n);
  t.operator((ctx) => {
    const systemId = ctx.db.worldAdmission.characterId.find(
      me.characterId,
    ).systemId;
    ctx.db.shipDisruption.key.delete(key);
    const fog = {
      ...newMapZone("ping-fog", 5000, 6200),
      width: 500,
      length: 500,
      ambience: { rules: { sensorShare: 0.5 } },
    };
    publishZones(ctx, { ...newSystemMap(systemId), zones: [fog] }, 2n);
    ctx.db.shipRunningDark.insert({
      shipId: stranger.shipId,
      characterId: stranger.characterId,
      dark: true,
      sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
      heat: 0,
      skill: 0,
      ended: "",
    });
    ctx.db.fieldAsteroid.insert({
      id: "ping-rock",
      fieldId: "test-field",
      systemId,
      x: 5756,
      y: 6200,
      radius: 10,
      height: 0,
      seed: 42,
      cellX: 14n,
      cellY: 15n,
      resourcesJson: "[]",
    });
    expect(
      spawnMiningPiece(ctx, {
        systemId,
        x: 4222,
        y: 6200,
        rockId: "ping-rock",
        materialId: "iron-ore",
        materialName: "Iron",
        theme: "",
        units: 1,
        ttlMicros: 60000000n,
      }),
    ).toBeDefined();
  });
  expect(send()).toBe("");
  expect(db.shipSensorPing.shipId.find(S).rangeM).toBe(1500);
  t.fly(26, 0);
  const echoes = t.see("ownScannerPlot", session)[0].echoes;
  expect(echoes).toContainEqual(
    expect.objectContaining({ channel: "Rock", x: 5800, y: 6200 }),
  );
  expect(echoes).toContainEqual(
    expect.objectContaining({ channel: "Cargo", x: 4200, y: 6200 }),
  );
  expect(JSON.stringify(echoes)).not.toMatch(/iron-ore|ping-rock|Pulse/);
  expect(t.see("visibleSalvageItems", session)).toEqual([]);
}, 120000);
