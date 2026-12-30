/**
 * Exterior ship systems computer-authority sweep (#3185):
 * sensors/pings, rock-ahead, tactical abilities & EW, running dark,
 * exterior radio/flight-calls/station-alerts, mining laser continuation,
 * and NPC ship equivalents (pirate, patrol, freighter) + preserved human
 * eyesight, passive physical responses, and local safety abilities.
 */
import { expect, test } from "vitest";
import { DELIVERY_ROUTES } from "@sidereal/content/shop-economy";
import { MASTERS } from "@sidereal/content/npcs";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import * as world from "./index";
import {
  abilityKey,
  BREAK_LOCK,
  calledPart,
  CONVOY,
  OVERCHARGE,
  SCOOP,
  UMBRELLA,
} from "./ability-state";
import { armCrewShip } from "./crew-ship-rounds";
import { damageComponent } from "./combat-damage";
import type { ownFlightCalls } from "./flight-calls";
import { goOnWith } from "./mining";
import { reportStationAttack } from "./own-station-alerts";
import type { ownPatrolNotices } from "./patrol-ships";
import { pilotedShip } from "./pilot-test-support";
import {
  PIRATE_BASES,
  type ownPirateNotices,
} from "./pirate-ships";
import { installPrefabShip } from "./prefab-ship-authority";
import {
  FED_BASTION_PIN,
  FED_WREN_PLAN_PIN,
} from "./prefab-ship-pins";
import { firstRockAhead } from "./rock-ahead";
import { shipPrefabBinding } from "./ship-logic";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { createWorldTestContext } from "./module-test-harness";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { currentShipPower } from "./ship-power";
import { wakeShipPower } from "./ship-rest";
import { devicesOf } from "./ship-running";
import { shipIdentifies } from "./space-witness";
import { sitAtHelm, skilledWorld } from "./skilled-world-test-support";

type AnyCtx = Parameters<
  Parameters<ReturnType<typeof pilotedShip>["operator"]>[0]
>[0];

function destroyComputerCores(ctx: AnyCtx, shipId: string, tag = "core-kill") {
  const binding = shipPrefabBinding(ctx.db, shipId);
  expect(binding).toBeTruthy();
  const cores = binding!.doc.mounts.filter((m) =>
    m.component.startsWith("computer-core."),
  );
  expect(cores.length).toBeGreaterThan(0);
  for (const core of cores) {
    damageComponent(ctx, shipId, `mount:${core.id}`, 100_000, false, {
      causationId: `${tag}:${shipId}:${core.id}`,
    });
  }
}

function drainShipPower(ctx: AnyCtx, shipId: string) {
  const devices = devicesOf(ctx.db, shipId);
  for (const d of devices) {
    ctx.db.shipPowerDevice.id.update({ ...d, running: false, energyJ: 0 });
    if (d.definition.includes("reactor.")) {
      const old = ctx.db.shipDeviceSwitch.deviceId.find(d.id);
      if (old)
        ctx.db.shipDeviceSwitch.deviceId.update({
          ...old,
          enabled: false,
          revision: old.revision + 1n,
        });
      else
        ctx.db.shipDeviceSwitch.insert({
          deviceId: d.id,
          shipId,
          enabled: false,
          revision: 1n,
        });
    }
  }
  const kept = ctx.db.shipCharge.shipId.find(shipId);
  if (kept) {
    ctx.db.shipCharge.shipId.update({
      ...kept,
      energyJ: kept.energyJ.map(() => 0),
    });
  }
  wakeShipPower(ctx.db, shipId);
}

function restoreShipPower(ctx: AnyCtx, shipId: string) {
  for (const d of devicesOf(ctx.db, shipId)) {
    const sw = ctx.db.shipDeviceSwitch.deviceId.find(d.id);
    if (sw) ctx.db.shipDeviceSwitch.deviceId.delete(d.id);
    ctx.db.shipPowerDevice.id.update({
      ...d,
      running: d.definition.includes("reactor."),
      energyJ: 500_000,
    });
  }
  const kept = ctx.db.shipCharge.shipId.find(shipId);
  if (kept) {
    ctx.db.shipCharge.shipId.update({
      ...kept,
      energyJ: kept.energyJ.map(() => 500_000),
    });
  }
  wakeShipPower(ctx.db, shipId);
}

test("sensor ping clears buffered returns on computer loss while keeping the physical wave in space", () => {
  const v = pilotedShip("ext-ping", FED_BASTION_PIN, 31851);
  const { x, y, systemId } = v.motion();
  const target = v.connectDevPlayer("ext-ping-target");
  const other = v.enterPlayer(target, "Target");
  v.operator((ctx) => {
    const pos = { x: x + 4_500, y, systemId };
    const { cellX, cellY } = spatialCell(pos);
    saveShipMotion(ctx.db, {
      ...shipMotionOf<ShipMotionRow>(ctx.db, other.shipId)!,
      ...pos,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
    });
  });
  v.stepWorldTicks(4);

  v.run(v.pilot.auth, (ctx) => world.sensorPing(ctx, { shipId: v.shipId }));
  expect(v.db.shipSensorPing.shipId.find(v.shipId)?.active).toBe(true);
  expect(v.db.shipSensorReturns.shipId.find(v.shipId)).toBeTruthy();
  expect(v.db.shipSensorWindow.shipId.find(v.shipId)).toBeTruthy();

  // Kill the onboard computer core and advance ticks.
  v.operator((ctx) => destroyComputerCores(ctx, v.shipId, "ping-core"));
  v.stepWorldTicks(3);
  expect(v.db.shipPowerState.shipId.find(v.shipId)?.corePowered).toBe(false);

  // Computer-buffered return window & returns are cleared, while the physical wave row stays in space.
  expect(v.db.shipSensorWindow.shipId.find(v.shipId)).toBeNull();
  expect(v.db.shipSensorReturns.shipId.find(v.shipId)).toBeNull();
  expect(v.db.shipSensorPing.shipId.find(v.shipId)).toBeTruthy();

  // A fresh ping is refused without a powered computer even after cooldown expires.
  v.advanceMicros(60_000_000n);
  v.stepWorldTicks(2);
  expect(() =>
    v.run(v.pilot.auth, (ctx) => world.sensorPing(ctx, { shipId: v.shipId })),
  ).toThrow(/power|pilot control/i);
});

test("rock-ahead telemetry clears on computer loss and firstRockAhead requires a powered computer", () => {
  const v = pilotedShip("ext-rock", FED_WREN_PLAN_PIN, 31852);
  const { x, y, systemId } = v.motion();
  const sees = () =>
    (
      world.ownRockAhead as unknown as (
        ctx: object,
      ) => { distanceM: number }[]
    )(v.harness.viewContext(v.pilot.auth));

  const seedRockAhead = () =>
    v.operator((ctx) => {
      const row = {
        shipId: v.shipId,
        systemId,
        x: x + 950,
        y,
        radius: 25,
        distanceM: 950,
      };
      if (ctx.db.shipRockAhead.shipId.find(v.shipId))
        ctx.db.shipRockAhead.shipId.update(row);
      else ctx.db.shipRockAhead.insert(row);
    });

  seedRockAhead();
  expect(sees()).toEqual([{ distanceM: 950 }]);

  // Destroy computer core -> ownRockAhead view refuses telemetry even if a row exists.
  v.operator((ctx) => destroyComputerCores(ctx, v.shipId, "rock-core"));
  v.stepWorldTicks(3);
  expect(v.db.shipPowerState.shipId.find(v.shipId)?.corePowered).toBe(false);
  seedRockAhead();
  expect(sees()).toEqual([]);

  // firstRockAhead helper also refuses to compute telemetry without a powered computer.
  const pose = v.motion();
  v.operator((ctx) => {
    const offlineDef = {
      status: "ready",
      computer: { installed: true, powered: false },
      actuators: [],
      envelope: { forward: 10, reverse: 10, left: 10, right: 10, angular: 1 },
    } as unknown as Parameters<typeof firstRockAhead>[2];
    expect(firstRockAhead(ctx.db, pose, offlineDef)).toBeUndefined();
  });
});

test("running dark refuses entry and ends immediately on computer loss", () => {
  const v = pilotedShip("ext-dark", FED_BASTION_PIN, 31853);
  v.run(v.pilot.auth, (ctx) =>
    world.setRunningDark(ctx, { shipId: v.shipId, enabled: true }),
  );
  expect(v.db.shipRunningDark.shipId.find(v.shipId)?.dark).toBe(true);

  v.operator((ctx) => destroyComputerCores(ctx, v.shipId, "dark-core"));
  v.stepWorldTicks(3);
  expect(v.db.shipRunningDark.shipId.find(v.shipId)).toMatchObject({
    dark: false,
    ended: "power",
  });

  expect(() =>
    v.run(v.pilot.auth, (ctx) =>
      world.setRunningDark(ctx, { shipId: v.shipId, enabled: true }),
    ),
  ).toThrow(/power|pilot control/i);
});

test("helm tactical abilities and pacts enforce computer authority, preserve overcharge lockout and foot safety skills, and do not replay stale state on recovery", () => {
  const p = skilledWorld(
    "shift-shields",
    CONVOY,
    "called-shot",
    OVERCHARGE,
    UMBRELLA,
    SCOOP,
    "emergency-restart",
    "brace",
  );
  const { db, me, shipId } = p;
  const buddy = p.wingman("Buddy", 180);
  p.w.stepWorldTicks(4);

  // Sit both pilots at their helms.
  sitAtHelm(p);
  sitAtHelm(p, buddy);
  p.w.stepWorldTicks(2);

  // Seed active helm cues, shield focus, convoy/umbrella pacts, scoop-ready, and overcharge fast phase.
  let seededNow = 0n;
  p.operator((ctx) => {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    seededNow = now;
    const until = now + 30_000_000n;
    ctx.db.abilityCue.insert({
      key: abilityKey(me, "called-shot"),
      characterId: me,
      ability: "called-shot",
      target: `${buddy.shipId}|mount:core`,
      startedMicros: now,
      untilMicros: until,
    });
    ctx.db.shieldFocus.insert({
      shipId,
      sector: 0,
      untilMicros: until,
    });
    ctx.db.skillPact.insert({
      key: JSON.stringify([CONVOY, shipId, buddy.shipId]),
      kind: CONVOY,
      shipId,
      otherShipId: buddy.shipId,
      characterId: me,
      otherId: buddy.id,
      note: "",
      used: false,
    });
    ctx.db.skillPact.insert({
      key: JSON.stringify([UMBRELLA, shipId, buddy.shipId]),
      kind: UMBRELLA,
      shipId,
      otherShipId: buddy.shipId,
      characterId: me,
      otherId: buddy.id,
      note: "",
      used: false,
    });
    ctx.db.abilityCue.insert({
      key: abilityKey(me, "scoop-ready"),
      characterId: me,
      ability: "scoop-ready",
      target: buddy.id,
      startedMicros: now,
      untilMicros: until,
    });
    ctx.db.gunOvercharge.insert({
      shipId,
      phase: "fast",
      startedMicros: now,
      untilMicros: until,
    });
  });

  // Verify calledPart is active while computer is online.
  expect(calledPart(db, shipId, buddy.shipId, seededNow)).toMatchObject({
    characterId: me,
    objectId: "mount:core",
  });

  // Cut ship power (unpowered computer core).
  p.operator((ctx) => drainShipPower(ctx, shipId));
  p.w.stepWorldTicks(4);
  expect(db.shipPowerState.shipId.find(shipId)?.corePowered).toBe(false);

  // Helm abilities are refused on command entry; joining a convoy pact with an offline computer is also refused.
  expect(p.use("shift-shields")).toMatch(/power/i);
  p.operator((ctx) => {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    ctx.db.abilityCue.insert({
      key: abilityKey(me, CONVOY),
      characterId: me,
      ability: CONVOY,
      target: "",
      startedMicros: now,
      untilMicros: now + 10_000_000n,
    });
  });
  expect(
    p.callAs(buddy.id, (ctx) =>
      world.acceptSkillOffer(ctx, { characterId: me, ability: CONVOY }),
    ),
  ).toMatch(/computer is offline/i);
  p.w.stepWorldTicks(2);

  // Active cues, shield focus, pacts, scoop-ready are cleared; calledPart returns undefined.
  expect(db.abilityCue.key.find(abilityKey(me, "called-shot"))).toBeNull();
  expect(db.abilityCue.key.find(abilityKey(me, "scoop-ready"))).toBeNull();
  expect(db.shieldFocus.shipId.find(shipId)).toBeNull();
  expect([...db.skillPact.by_ship.filter(shipId)]).toEqual([]);
  expect(calledPart(db, shipId, buddy.shipId, seededNow)).toBeUndefined();

  // Overcharge in "fast" phase transitions immediately to "locked" (preserving thermal lockout penalty).
  expect(db.gunOvercharge.shipId.find(shipId)?.phase).toBe("locked");

  // Foot / local safety ability (emergency-restart) still works off-helm without ship power!
  p.operator((ctx) => {
    const seat = ctx.db.station.shipId.find(shipId);
    if (seat) ctx.db.station.id.update({ ...seat, occupantId: "" });
  });
  expect(p.use("emergency-restart")).toBe("");
  p.w.stepWorldTicks(4);
  expect(db.shipPowerState.shipId.find(shipId)?.corePowered).toBe(true);

  // Recovering computer power never replays cleared cues, focus, or pacts.
  expect(db.abilityCue.key.find(abilityKey(me, "called-shot"))).toBeNull();
  expect(db.shieldFocus.shipId.find(shipId)).toBeNull();
  expect([...db.skillPact.by_ship.filter(shipId)]).toEqual([]);
});

test("Break Lock is refused without an online computer and active cue clears on computer loss", () => {
  const p = skilledWorld(BREAK_LOCK);
  sitAtHelm(p);
  p.w.stepWorldTicks(3);
  p.operator((ctx) => {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    ctx.db.abilityCue.insert({
      key: abilityKey(p.me, BREAK_LOCK),
      characterId: p.me,
      ability: BREAK_LOCK,
      target: "1",
      startedMicros: now,
      untilMicros: now + 3_500_000n,
    });
    drainShipPower(ctx, p.shipId);
  });
  p.w.stepWorldTicks(4);
  expect(p.db.shipPowerState.shipId.find(p.shipId)?.corePowered).toBe(false);
  expect(p.db.abilityCue.key.find(abilityKey(p.me, BREAK_LOCK))).toBeNull();
  expect(p.use(BREAK_LOCK, Math.PI / 2)).toMatch(/power|pilot control/i);
});

test("exterior radio enforces solved current power on sender and recipient across missing, stale, disconnected, destroyed and unpowered cores while say/whisper/ship stay available", () => {
  // 1. Fresh prefab ships with NO solved power yet (no shipPowerClock) must NOT transmit or receive radio.
  const cold = createWorldTestContext({ rngSeed: 318540 });
  cold.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const coldA = cold.connectDevPlayer("cold-radio-a");
  const coldB = cold.connectDevPlayer("cold-radio-b");
  const fromCold = cold.enterPlayer(coldA, "ColdA");
  const toCold = cold.enterPlayer(coldB, "ColdB");
  cold.harness.withReducerTx(cold.operatorAuth, (ctx) => {
    const own = shipMotionOf<ShipMotionRow>(ctx.db, fromCold.shipId)!;
    const pos = { x: own.x + 400, y: own.y, systemId: own.systemId };
    const { cellX, cellY } = spatialCell(pos);
    saveShipMotion(ctx.db, {
      ...shipMotionOf<ShipMotionRow>(ctx.db, toCold.shipId)!,
      ...pos,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
    });
  });
  expect(cold.harness.db.shipPowerClock.id.find(0)).toBeNull();
  cold.harness.withReducerTx(coldA.auth, (ctx) =>
    world.sendChat(ctx, {
      channel: "radio",
      body: "before first solve",
      target: "",
      replyTo: "",
    }),
  );
  expect(
    [...cold.harness.db.chatLine.by_reader.filter(toCold.characterId)],
  ).toEqual([]);
  expect(
    [...cold.harness.db.chatLine.by_reader.filter(fromCold.characterId)].map(
      (l) => l.body,
    ),
  ).toContain("Ship radio offline without a powered computer.");

  // Manual local channels (say, ship, whisper) remain available even before first power solve.
  cold.advanceMicros(600_000n);
  cold.harness.withReducerTx(coldA.auth, (ctx) =>
    world.sendChat(ctx, {
      channel: "say",
      body: "local voice",
      target: "",
      replyTo: "",
    }),
  );
  expect(
    [...cold.harness.db.chatLine.by_reader.filter(fromCold.characterId)]
      .filter((l) => l.channel === "say")
      .map((l) => l.body),
  ).toContain("local voice");

  // 2. Real solved ships in space: test online, stale, unpowered, disconnected route, and destroyed core on both sender & recipient.
  const v = pilotedShip("ext-radio-a", FED_WREN_PLAN_PIN, 31854);
  const b = v.connectDevPlayer("ext-radio-b");
  const peer = v.enterPlayer(b, "Peer");
  const { x, y, systemId } = v.motion();
  v.operator((ctx) => {
    const pos = { x: x + 500, y, systemId };
    const { cellX, cellY } = spatialCell(pos);
    saveShipMotion(ctx.db, {
      ...shipMotionOf<ShipMotionRow>(ctx.db, peer.shipId)!,
      ...pos,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
    });
  });
  v.stepWorldTicks(4);

  const sendFresh = (
    auth: typeof v.pilot.auth,
    channel: string,
    body: string,
    target = "",
  ) => {
    v.stepWorldTicks(11);
    v.run(auth, (ctx) =>
      world.sendChat(ctx, { channel, body, target, replyTo: "" }),
    );
  };
  const sendStale = (
    auth: typeof v.pilot.auth,
    channel: string,
    body: string,
    target = "",
  ) => {
    v.advanceMicros(600_000n);
    v.run(auth, (ctx) =>
      world.sendChat(ctx, { channel, body, target, replyTo: "" }),
    );
  };
  const peerBodies = (channel?: string) =>
    [...v.db.chatLine.by_reader.filter(peer.characterId)]
      .filter((l) => !channel || l.channel === channel)
      .map((l) => l.body);
  const ownBodies = (channel?: string) =>
    [...v.db.chatLine.by_reader.filter(v.characterId)]
      .filter((l) => !channel || l.channel === channel)
      .map((l) => l.body);

  // Both online with fresh solved power -> radio delivers.
  sendFresh(v.pilot.auth, "radio", "loud and clear");
  expect(peerBodies("radio")).toEqual(["loud and clear"]);

  // Stale power solve (> 100 ms without a step) -> radio refused on sender; manual local chat still works.
  sendStale(v.pilot.auth, "radio", "stale solve");
  expect(peerBodies("radio")).toEqual(["loud and clear"]);
  expect(ownBodies("system")).toContain(
    "Ship radio offline without a powered computer.",
  );
  sendStale(v.pilot.auth, "say", "vocal while stale");
  expect(ownBodies("say")).toContain("vocal while stale");

  // Unpowered sender core -> radio blocked; ship & whisper still work.
  v.operator((ctx) => drainShipPower(ctx, v.shipId));
  v.stepWorldTicks(3);
  sendFresh(v.pilot.auth, "radio", "dead transmitter");
  expect(peerBodies("radio")).toEqual(["loud and clear"]);
  sendFresh(v.pilot.auth, "ship", "internal intercom");
  expect(ownBodies("ship")).toContain("internal intercom");
  sendFresh(v.pilot.auth, "whisper", "personal channel", "Peer");
  expect(peerBodies("whisper")).toContain("personal channel");

  // Restore sender, unpower recipient -> sender transmits locally, unpowered recipient does not receive.
  v.operator((ctx) => {
    restoreShipPower(ctx, v.shipId);
    drainShipPower(ctx, peer.shipId);
  });
  v.stepWorldTicks(4);
  sendFresh(v.pilot.auth, "radio", "unheard by unpowered receiver");
  expect(peerBodies("radio")).toEqual(["loud and clear"]);

  // Restore recipient, then disconnect recipient's core via power service route (only reactor->battery routed, core disconnected).
  v.operator((ctx) => {
    restoreShipPower(ctx, peer.shipId);
    const binding = shipPrefabBinding(ctx.db, peer.shipId)!;
    const reactor = binding.doc.mounts.find((m) =>
      m.component.startsWith("reactor."),
    )!;
    const battery = binding.doc.mounts.find((m) =>
      m.component.startsWith("battery."),
    )!;
    ctx.db.shipServiceRoute.insert({
      key: `${peer.shipId}/pwr-no-core`,
      shipId: peer.shipId,
      routeId: "pwr-no-core",
      deckId: `deck-${binding.doc.decks[0]?.index ?? 0}`,
      networkKind: "power",
      fromNodeId: `mount:${reactor.id}`,
      toNodeId: `mount:${battery.id}`,
      waypointsJson: JSON.stringify([
        [0, 0],
        [1, 0],
      ]),
      severed: false,
      severedByCellJson: "",
      revision: 1n,
    });
    markShipSystemsDirty(ctx, peer.shipId, "refit");
  });
  v.stepWorldTicks(4);
  expect(v.db.shipPowerState.shipId.find(peer.shipId)?.corePowered).toBe(false);
  sendFresh(v.pilot.auth, "radio", "unheard by disconnected core");
  expect(peerBodies("radio")).toEqual(["loud and clear"]);

  // Destroy sender's core -> sender radio blocked while peer with restored route cannot receive from it.
  v.operator((ctx) => {
    ctx.db.shipServiceRoute.key.delete(`${peer.shipId}/pwr-no-core`);
    markShipSystemsDirty(ctx, peer.shipId, "refit");
    destroyComputerCores(ctx, v.shipId, "radio-sender-core");
  });
  v.stepWorldTicks(4);
  expect(v.db.shipPowerState.shipId.find(peer.shipId)?.corePowered).toBe(true);
  expect(v.db.shipPowerState.shipId.find(v.shipId)?.corePowered).toBe(false);
  sendFresh(v.pilot.auth, "radio", "destroyed sender core");
  expect(peerBodies("radio")).toEqual(["loud and clear"]);

  // Missing recipient solve (dropped solve / dirty) -> recipient does not receive.
  v.operator((ctx) => {
    markShipSystemsDirty(ctx, peer.shipId, "damage");
  });
  v.advanceMicros(600_000n);
  // Restore sender via fresh world tick? No, sender core is destroyed; have peer try to send while dirty!
  v.run(b.auth, (ctx) =>
    world.sendChat(ctx, {
      channel: "radio",
      body: "dirty sender",
      target: "",
      replyTo: "",
    }),
  );
  expect(
    [...v.db.chatLine.by_reader.filter(peer.characterId)]
      .filter((l) => l.channel === "system")
      .map((l) => l.body),
  ).toContain("Ship radio offline without a powered computer.");
});

test("flight calls, own-station alerts, and mining goOnWith enforce computer authority while preserving wreck sight", () => {
  const v = pilotedShip("ext-comms", FED_WREN_PLAN_PIN, 31855);
  const { x, y, systemId } = v.motion();
  const id = MASTERS[0]!.id;
  const calls = () =>
    (world.ownFlightCalls as unknown as typeof ownFlightCalls)(
      v.harness.viewContext(v.pilot.auth),
    );
  let freighterId = "";
  v.operator((ctx) => {
    const { shipId: hull } = installPrefabShip(
      ctx,
      undefined,
      {
        prefabId: DELIVERY_ROUTES.supply.ship,
        name: "Freighter",
        pose: { kind: "at", x: x + 120, y, systemId, heading: 0 },
      },
      { boardActor: false, unowned: true },
    );
    freighterId = hull;
    armCrewShip(ctx, hull, false);
    const now = ctx.timestamp.microsSinceUnixEpoch;
    const due = now + 300_000_000n;
    ctx.db.merchantCaptain.insert({
      id,
      home: "",
      stationId: "",
      from: "",
      stage: "flight",
      since: now,
      due,
      credits: 250n,
      small: false,
      item: "iron-ore",
      quantity: 1,
      damage: "",
      escort: "",
      fee: 12n,
      alongside: 0n,
      covered: false,
      called: false,
    });
    ctx.db.freighter.insert({
      shipId: hull,
      deliveryId: id,
      stationId: "",
      arrivesMicros: due,
      stage: "hauling",
      stageMicros: now,
      threatShipId: "",
      stuckMicros: 0n,
      aloneMicros: 0n,
    });
  });
  v.stepWorldTicks(6);
  expect(
    calls().some((c) => c.shipId === freighterId && c.kind === "escort"),
  ).toBe(true);

  // Player computer offline -> active radio flight calls disappear.
  v.operator((ctx) => drainShipPower(ctx, v.shipId));
  v.stepWorldTicks(3);
  expect(calls()).toEqual([]);

  // Restore player computer, kill freighter computer -> freighter stops transmitting active calls.
  v.operator((ctx) => {
    restoreShipPower(ctx, v.shipId);
    destroyComputerCores(ctx, freighterId, "freighter-core");
  });
  v.stepWorldTicks(4);
  expect(calls()).toEqual([]);

  // Wreck status (passive visual sight) is still shown even with offline computer.
  v.operator((ctx) => {
    const row = ctx.db.freighter.shipId.find(freighterId)!;
    ctx.db.freighter.shipId.update({ ...row, stage: "beaten" });
  });
  expect(
    calls().some((c) => c.shipId === freighterId && c.kind === "wreck"),
  ).toBe(true);

  // Own-station remote attack alert requires online station computer.
  v.operator((ctx) => {
    ctx.db.ownStation.insert({
      shipId: v.shipId,
      characterId: v.characterId,
      ownerName: "Pilot",
      soldBy: "",
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
      padReserveSpent: false,
    });
    drainShipPower(ctx, v.shipId);
  });
  v.stepWorldTicks(3);
  v.operator((ctx) => reportStationAttack(ctx, v.shipId));
  expect([...v.db.stationAttackReport.iter()]).toEqual([]);

  v.operator((ctx) => restoreShipPower(ctx, v.shipId));
  v.stepWorldTicks(4);
  v.operator((ctx) => reportStationAttack(ctx, v.shipId));
  expect([...v.db.stationAttackReport.iter()].length).toBe(1);

  // Mining goOnWith ends beam instead of auto-acquiring broken rock pieces when computer is offline.
  v.operator((ctx) => {
    drainShipPower(ctx, v.shipId);
    ctx.db.shipMiningBeam.insert({
      mountKey: `${v.shipId}|mining-laser`,
      shipId: v.shipId,
      mountId: "mining-laser",
      characterId: v.characterId,
      systemId,
      rockId: "fake-rock",
      fieldId: "fake-field",
      cellX: 0n,
      cellY: 0n,
      veinIndex: 0,
      materialId: "iron-ore",
      rockX: x + 20,
      rockY: y,
      rockRadius: 5,
      cell: -1,
      aimX: 0,
      aimY: 0,
      startMicros: ctx.timestamp.microsSinceUnixEpoch,
      nextChunkMicros: ctx.timestamp.microsSinceUnixEpoch + 1_000_000n,
      chunksCut: 0,
      owedKg: 0,
    });
  });
  v.stepWorldTicks(3);
  v.operator((ctx) => {
    const beam = ctx.db.shipMiningBeam.mountKey.find(
      `${v.shipId}|mining-laser`,
    );
    if (beam)
      goOnWith(ctx, beam, ["fake-rock~1"], ctx.timestamp.microsSinceUnixEpoch);
  });
  expect(
    v.db.shipMiningBeam.mountKey.find(`${v.shipId}|mining-laser`),
  ).toBeNull();
});

test("NPC ships (pirate, patrol) and shipIdentifies require online computer while preserving human viewport sight", () => {
  const v = pilotedShip("ext-npc", FED_WREN_PLAN_PIN, 31856);
  const { x, y, systemId } = v.motion();
  const base = PIRATE_BASES[0]!;

  let pirateId = "";
  let patrolId = "";
  v.operator((ctx) => {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    const p = installPrefabShip(
      ctx,
      undefined,
      {
        prefabId: base.prefabId,
        name: "Raider",
        pose: { kind: "at", x: x + 300, y, systemId, heading: 0 },
      },
      { boardActor: false, unowned: true },
    );
    pirateId = p.shipId;
    armCrewShip(ctx, pirateId, true);
    ctx.db.pirateBase.insert({
      id: base.id,
      on: true,
      ships: 1,
      stock: 1,
      stockMicros: now,
      restMicros: 0n,
      loot: 0,
      gearMisses: 0,
    });
    ctx.db.pirateShip.insert({
      shipId: pirateId,
      baseId: base.id,
      stage: "warning",
      stageMicros: now,
      targetShipId: v.shipId,
      aimAt: "mount:core",
      warningS: 15,
      stuckMicros: 0n,
      aloneMicros: 0n,
      laneShooters: [],
    });

    const w = installPrefabShip(
      ctx,
      undefined,
      {
        prefabId: base.prefabId,
        name: "Watch",
        pose: { kind: "at", x: x + 150, y: y + 150, systemId, heading: 0 },
      },
      { boardActor: false, unowned: true },
    );
    patrolId = w.shipId;
    armCrewShip(ctx, patrolId, false);
    ctx.db.patrolShip.insert({
      shipId: patrolId,
      stationId: "keystone",
      stage: "coming",
      stageMicros: now,
      pirateShipId: pirateId,
      helpedShipId: v.shipId,
      aimAt: "",
      stuckMicros: 0n,
      aloneMicros: 0n,
    });
  });
  // Step 3 ticks (< 200 ms pirate LOOK) so both NPCs compile & solve power while staying in warning/coming.
  v.stepWorldTicks(3);

  const pirateNotices = () =>
    (world.ownPirateNotices as unknown as typeof ownPirateNotices)(
      v.harness.viewContext(v.pilot.auth),
    );
  const patrolNotices = () =>
    (world.ownPatrolNotices as unknown as typeof ownPatrolNotices)(
      v.harness.viewContext(v.pilot.auth),
    );

  // While all computers are online, NPCs identify the player and notices appear.
  expect(v.db.pirateShip.shipId.find(pirateId)?.stage).toBe("warning");
  v.operator((ctx) => {
    expect(currentShipPower(ctx, pirateId)?.corePowered).toBe(true);
    expect(shipIdentifies(ctx, pirateId, v.shipId)).toBe(true);
    expect(shipIdentifies(ctx, patrolId, pirateId)).toBe(true);
  });
  expect(pirateNotices().some((n) => n.shipId === pirateId)).toBe(true);
  expect(patrolNotices().some((n) => n.shipId === patrolId)).toBe(true);

  // Destroy pirate and patrol computer cores.
  v.operator((ctx) => {
    destroyComputerCores(ctx, pirateId, "pirate-core");
    destroyComputerCores(ctx, patrolId, "patrol-core");
  });
  v.stepWorldTicks(4);

  // NPC ships without computer cannot identify targets or steer (stuckMicros set by flownEnvelope -> undefined).
  v.operator((ctx) => {
    expect(shipIdentifies(ctx, pirateId, v.shipId)).toBe(false);
    expect(shipIdentifies(ctx, patrolId, pirateId)).toBe(false);
  });
  expect(v.db.pirateShip.shipId.find(pirateId)?.stuckMicros).toBeGreaterThan(0n);

  // Active pirate/patrol radio notices disappear once their computers are offline.
  expect(pirateNotices()).toEqual([]);
  expect(patrolNotices()).toEqual([]);

  // Human pilot viewport eyesight within EYES (3 km) is preserved even if player's own computer is offline!
  v.operator((ctx) => destroyComputerCores(ctx, v.shipId, "player-core"));
  v.stepWorldTicks(3);
  v.operator((ctx) => {
    expect(currentShipPower(ctx, v.shipId)?.corePowered).toBe(false);
    expect(shipIdentifies(ctx, v.shipId, pirateId)).toBe(true);
  });

  // Passive wreck ("beaten") notice still shows visually to the player even without computer.
  v.operator((ctx) => {
    const pRow = ctx.db.pirateShip.shipId.find(pirateId)!;
    ctx.db.pirateShip.shipId.update({ ...pRow, stage: "beaten" });
  });
  expect(
    pirateNotices().some((n) => n.shipId === pirateId && n.stage === "beaten"),
  ).toBe(true);
});
