/**
 * #3185 power & interior main-computer authority regression suite.
 *
 * Verifies authoritative ship core availability (`corePowered`, `prefabPowerReady`,
 * `shipComputerOnline`, `noteShipCoreChange`, `registerCoreLossHook`, `airPowerReady`,
 * `availableJumpDrivePowerKw`), local manual switches & black-start recovery, computer
 * screens, exterior lamps, local door/airlock egress vs airlock fields, life support,
 * factory line power gating, deck gravity, and EVA gear independence.
 */
import { expect, test } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import {
  prefabShipObjects,
  planRectToShip,
} from "@sidereal/sim/prefab-deck-objects";
import { shipCameras, shipScreens } from "@sidereal/sim/ship-cameras";
import { REACTOR_HAND_START_MS } from "@sidereal/sim/ship-power";
import * as worldModule from "./index";
import { airlockFieldPowered } from "./airlock-field";
import { saveInstance } from "./construction-instance-head";
import { saveCharacter } from "./character-place";
import { shipLinesPowered } from "./factory-power";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import {
  airPowerReady,
  availableJumpDrivePowerKw,
  currentShipPower,
  installPrefabPower,
  noteShipCoreChange,
  prefabPowerReady,
  registerCoreLossHook,
  shipComputerOnline,
} from "./ship-power";
import { updatePart } from "./ship-parts-kept";
import { wakeShipPower } from "./ship-rest";
import { resolveShipStrike } from "./ship-shields";
import {
  ownShipSwitches,
  setShipDeviceEnabled,
  setShipEngineEnabled,
  startReactorByHand,
} from "./ship-switches";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { shipDeckGravityOn } from "./eva";
import { answer } from "./view-scenario-test-support";

let seeds = 0;

function createShipHarness(pin = FED_WREN_PLAN_PIN) {
  const w = createWorldTestContext({ rngSeed: 93_185 + ++seeds });
  const db = w.harness.db as any;
  w.configureStarterPrefab(pin);
  const owner = w.connectDevPlayer("owner-3185");
  const me = w.enterPlayer(owner, "Captain");
  const other = w.connectDevPlayer("other-3185");
  w.enterPlayer(other, "Watcher");
  const shipId = me.shipId;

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
  const ownerAct = (act: (ctx: any) => void) => call(owner.auth, act);
  const operator = (act: (ctx: any) => void) =>
    expect(call(w.operatorAuth, act)).toBe("");

  expect(ownerAct((ctx) => worldModule.claimInputControl(ctx, {}))).toBe("");
  w.stepWorldTicks(4);

  const stand = (
    localX: number,
    localY: number,
    characterId = me.characterId,
  ) =>
    operator((ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId),
        localX,
        localY,
      }),
    );

  const standAtMount = (mountId: string) => {
    const binding = shipPrefabBinding(db, shipId)!;
    const obj = prefabShipObjects(binding.doc, binding.catalog).find(
      (o) => o.id === `mount:${mountId}`,
    );
    if (!obj) throw Error(`Mount ${mountId} not found`);
    const [min, , max] = planRectToShip(binding.doc, [
      obj.min[0],
      obj.min[1],
      obj.max[0],
      obj.max[1],
    ]);
    const cx = (min[0] + max[0]) / 2;
    const cy = (min[1] + max[1]) / 2;
    // Try candidate spots around the mount's bounding box until ownShipSwitches reports reachable.
    const candidates: [number, number][] = [];
    for (const pad of [0.45, 0.75, 1.05, 1.35]) {
      candidates.push(
        [max[0] + pad, cy],
        [min[0] - pad, cy],
        [cx, max[1] + pad],
        [cx, min[1] - pad],
        [max[0] + pad, max[1] + pad],
        [max[0] + pad, min[1] - pad],
        [min[0] - pad, max[1] + pad],
        [min[0] - pad, min[1] - pad],
        [max[0] + pad, min[1] + 0.3],
        [max[0] + pad, max[1] - 0.3],
        [min[0] - pad, min[1] + 0.3],
        [min[0] - pad, max[1] - 0.3],
        [min[0] + 0.3, max[1] + pad],
        [max[0] - 0.3, max[1] + pad],
        [min[0] + 0.3, min[1] - pad],
        [max[0] - 0.3, min[1] - pad],
      );
    }
    for (const [x, y] of candidates) {
      stand(x, y);
      const sw = ownShipSwitches(w.harness.viewContext(owner.auth) as any).find(
        (s) => s.mountId === mountId,
      );
      if (sw?.reachable) return sw;
    }
    throw Error(`Could not find reachable stance near mount:${mountId}`);
  };

  const deviceByMount = (mountId: string) =>
    [...db.shipPowerDevice.by_ship.filter(shipId)].find(
      (d: any) => d.mountId === `mount:${mountId}`,
    );

  const switchRow = (mountId: string) =>
    ownShipSwitches(w.harness.viewContext(owner.auth) as any).find(
      (s) => s.mountId === mountId,
    );

  const toggleLocal = (mountId: string, enabled: boolean) => {
    const sw = standAtMount(mountId);
    return ownerAct((ctx) =>
      setShipDeviceEnabled(ctx, {
        shipId,
        mountId,
        deviceId: sw.deviceId,
        enabled,
        expectedRevision: sw.revision,
      }),
    );
  };

  const seatAtHelm = () => {
    const { doc, catalog } = shipPrefabBinding(db, shipId)!;
    const [localX, localY] = prefabPilotPose(
      prefabFlightModel(doc, catalog).station!,
    ).approach;
    stand(localX, localY);
    w.stepWorldTicks(2);
    const [seat] = (
      worldModule.ownAuthoredFlights as unknown as (ctx: object) => any[]
    )(w.harness.viewContext(owner.auth));
    expect(
      ownerAct((ctx) =>
        worldModule.enterAuthoredPilot(ctx, {
          stationId: seat.stationId,
          expectedStationRevision: seat.stationRevision,
          operationId: "seat-helm-" + ++seeds,
        }),
      ),
    ).toBe("");
    w.stepWorldTicks(2);
  };

  const leaveHelm = () => {
    operator((ctx) => {
      const seat = ctx.db.station.shipId.find(shipId);
      if (seat) ctx.db.station.id.update({ ...seat, occupantId: undefined });
      ctx.db.constructionPilotSeat.characterId.delete(me.characterId);
    });
  };

  return {
    w,
    db,
    owner,
    other,
    me,
    shipId,
    call,
    ownerAct,
    operator,
    stand,
    standAtMount,
    deviceByMount,
    switchRow,
    toggleLocal,
    seatAtHelm,
    leaveHelm,
  };
}

test("disabled computer core invalidates power immediately, gates remote console/engine switching, and recovers via local switch", () => {
  const h = createShipHarness();
  const lostEvents: string[] = [];
  const unregister = registerCoreLossHook((_ctx, id) => lostEvents.push(id));
  try {
    expect(
      prefabPowerReady(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
    ).toBe(true);
    expect(
      shipComputerOnline(
        h.w.harness.viewContext(h.owner.auth) as any,
        h.shipId,
      ),
    ).toBe(true);

    // Switch off the main computer core physically at its casing.
    expect(h.toggleLocal("core", false)).toBe("");

    // Immediate fail-closed BEFORE the next 50 ms world tick!
    expect(lostEvents).toEqual([h.shipId]);
    expect(
      prefabPowerReady(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
    ).toBe(false);
    expect(
      shipComputerOnline(
        h.w.harness.viewContext(h.owner.auth) as any,
        h.shipId,
      ),
    ).toBe(false);

    // After stepping, reactor still runs, batteries hold charge, yet corePowered stays false.
    h.w.stepWorldTicks(4);
    const power = currentShipPower(
      h.w.harness.viewContext(h.owner.auth) as any,
      h.shipId,
    );
    expect(power?.corePowered).toBe(false);
    expect(power?.generationW).toBeGreaterThan(0);

    // Remote switching from the helm/console is blocked while the computer is offline.
    // Stand right beside the bridge helm console (out of hand reach of the aft reactor).
    const { doc, catalog } = shipPrefabBinding(h.db, h.shipId)!;
    const [hx, hy] = prefabPilotPose(
      prefabFlightModel(doc, catalog).station!,
    ).approach;
    h.stand(hx, hy);
    const reactorSw = h.switchRow("reactor")!;
    expect(reactorSw.reachable).toBe(false);
    expect(reactorSw.atConsole).toBe(false);
    expect(
      h.ownerAct((ctx) =>
        setShipDeviceEnabled(ctx, {
          shipId: h.shipId,
          mountId: "reactor",
          deviceId: reactorSw.deviceId,
          enabled: false,
          expectedRevision: reactorSw.revision,
        }),
      ),
    ).toMatch(/offline|within reach/i);

    // Remote ship-systems engine toggle is also blocked while computer is offline.
    expect(
      h.ownerAct((ctx) =>
        setShipEngineEnabled(ctx, {
          shipId: h.shipId,
          mountId: "main-s",
          enabled: false,
        }),
      ),
    ).toMatch(/offline/i);

    // Walking back to the computer core lets the player switch it back ON manually.
    expect(h.toggleLocal("core", true)).toBe("");
    h.w.stepWorldTicks(4);
    expect(
      shipComputerOnline(
        h.w.harness.viewContext(h.owner.auth) as any,
        h.shipId,
      ),
    ).toBe(true);
    expect(
      h.ownerAct((ctx) =>
        setShipEngineEnabled(ctx, {
          shipId: h.shipId,
          mountId: "main-s",
          enabled: false,
        }),
      ),
    ).toBe("");
  } finally {
    unregister();
  }
}, 120_000);

test("EMP disruption on computer core immediately invalidates, wakes resting ship, and recovers on expiry", () => {
  const h = createShipHarness();
  const lostEvents: string[] = [];
  const unregister = registerCoreLossHook((_ctx, id) => lostEvents.push(id));
  try {
    // Let ship enter power rest first so we prove EMP wakes a resting ship.
    h.w.stepWorldTicks(60);
    expect(
      shipComputerOnline(
        h.w.harness.viewContext(h.owner.auth) as any,
        h.shipId,
      ),
    ).toBe(true);

    // Drop shields on that sector and strike the computer core with an EMP hit (1.5 s disruption).
    h.operator((ctx) => {
      for (const bank of [...ctx.db.shieldSector.by_ship.filter(h.shipId)]) {
        ctx.db.shieldSector.key.update({ ...bank, chargeHp: 0 });
      }
      const res = resolveShipStrike(
        ctx,
        h.shipId,
        [0, 0],
        10,
        "emp",
        "mount:core",
      );
      expect(res.disabled).toBe(true);
    });
    expect(lostEvents).toEqual([h.shipId]);
    expect(
      shipComputerOnline(
        h.w.harness.viewContext(h.owner.auth) as any,
        h.shipId,
      ),
    ).toBe(false);

    h.w.stepWorldTicks(2);
    expect(
      currentShipPower(h.w.harness.viewContext(h.owner.auth) as any, h.shipId)
        ?.corePowered,
    ).toBe(false);

    // Once EMP expires (> 1.5 s), core recovers automatically.
    h.w.advanceMicros(2_000_000n);
    h.w.stepWorldTicks(4);
    expect(
      currentShipPower(h.w.harness.viewContext(h.owner.auth) as any, h.shipId)
        ?.corePowered,
    ).toBe(true);
  } finally {
    unregister();
  }
}, 120_000);

test("redundant cores keep ship online with zero flicker when one core fails, and drop when both fail", () => {
  const h = createShipHarness();
  const lostEvents: string[] = [];
  const unregister = registerCoreLossHook((_ctx, id) => lostEvents.push(id));
  try {
    // Refit the ship document with a second redundant computer core mount ("core-2").
    h.operator((ctx) => {
      const inst = ctx.db.constructionInstance.id.find(h.shipId)!;
      const baseDoc = shipPrefabBinding(ctx.db, h.shipId)!.doc;
      const primaryCore = baseDoc.mounts.find((m) =>
        m.component.startsWith("computer-core."),
      )!;
      const docWithTwoCores = {
        ...baseDoc,
        mounts: [
          ...baseDoc.mounts,
          {
            ...primaryCore,
            id: "core-2",
            at: [primaryCore.at[0], primaryCore.at[1] + 1] as [number, number],
          },
        ],
      };
      const built = prefabConstructionDocument(
        docWithTwoCores,
        defaultPrefabComponentCatalog(),
      );
      const snapshot = compileConstruction(JSON.stringify(built));
      saveInstance(ctx, {
        ...inst,
        revision: inst.revision + 1n,
        blueprintSha256: snapshot.sha256,
        documentJson: snapshot.canonical,
      });
      const flight = ctx.db.constructionFlightBinding?.shipId.find(h.shipId);
      if (flight?.lifecycle === "active")
        updatePart(ctx.db, "constructionFlightBinding", {
          ...flight,
          lifecycle: "refitted",
        });
      installPrefabPower(ctx, h.shipId, "refit");
      markShipSystemsDirty(ctx, h.shipId, "refit");
      wakeShipPower(ctx.db, h.shipId);
    });
    h.w.stepWorldTicks(6);
    expect(
      shipComputerOnline(
        h.w.harness.viewContext(h.owner.auth) as any,
        h.shipId,
      ),
    ).toBe(true);

    // Disable primary core: redundant core-2 keeps corePowered === true with ZERO invalidation/flicker!
    const core1 = h.deviceByMount("core")!;
    const core2 = h.deviceByMount("core-2")!;
    expect(core1).toBeTruthy();
    expect(core2).toBeTruthy();
    h.operator((ctx) => {
      ctx.db.shipDeviceSwitch.insert({
        deviceId: core1.id,
        shipId: h.shipId,
        enabled: false,
        revision: 1n,
      });
      noteShipCoreChange(ctx, h.shipId);
    });
    expect(lostEvents).toEqual([]);
    expect(
      shipComputerOnline(
        h.w.harness.viewContext(h.owner.auth) as any,
        h.shipId,
      ),
    ).toBe(true);
    h.w.stepWorldTicks(4);
    expect(
      currentShipPower(h.w.harness.viewContext(h.owner.auth) as any, h.shipId)
        ?.corePowered,
    ).toBe(true);

    // Now EMP-disrupt core-2 as well -> last online core is gone -> immediate invalidation!
    h.operator((ctx) => {
      ctx.db.shipDisruption.insert({
        key: `${h.shipId}|core-2`,
        shipId: h.shipId,
        mountId: "core-2",
        untilMicros: ctx.timestamp.microsSinceUnixEpoch + 500_000n,
      });
      noteShipCoreChange(ctx, h.shipId);
    });
    expect(lostEvents).toEqual([h.shipId]);
    expect(
      shipComputerOnline(
        h.w.harness.viewContext(h.owner.auth) as any,
        h.shipId,
      ),
    ).toBe(false);
  } finally {
    unregister();
  }
}, 120_000);

test("missing computer core solves corePowered false even with running reactor", () => {
  const h = createShipHarness();
  h.operator((ctx) => {
    const inst = ctx.db.constructionInstance.id.find(h.shipId)!;
    const baseDoc = shipPrefabBinding(ctx.db, h.shipId)!.doc;
    const docWithoutCore = {
      ...baseDoc,
      mounts: baseDoc.mounts.filter(
        (m) => !m.component.startsWith("computer-core."),
      ),
    };
    const built = prefabConstructionDocument(
      docWithoutCore,
      defaultPrefabComponentCatalog(),
    );
    const snapshot = compileConstruction(JSON.stringify(built));
    saveInstance(ctx, {
      ...inst,
      revision: inst.revision + 1n,
      blueprintSha256: snapshot.sha256,
      documentJson: snapshot.canonical,
    });
    const flight = ctx.db.constructionFlightBinding?.shipId.find(h.shipId);
    if (flight?.lifecycle === "active")
      updatePart(ctx.db, "constructionFlightBinding", {
        ...flight,
        lifecycle: "refitted",
      });
    installPrefabPower(ctx, h.shipId, "refit");
    markShipSystemsDirty(ctx, h.shipId, "refit");
    wakeShipPower(ctx.db, h.shipId);
  });
  h.w.stepWorldTicks(6);
  const power = currentShipPower(
    h.w.harness.viewContext(h.owner.auth) as any,
    h.shipId,
  );
  expect(power?.generationW).toBeGreaterThan(0);
  expect(power?.corePowered).toBe(false);
  expect(
    shipComputerOnline(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
  ).toBe(false);
}, 120_000);

test("computer screens, exterior lamps, spot aim, airlock field, gravity, life support, factory lines, and jump power enforce core availability while preserving manual egress and EVA suit controls", () => {
  const h = createShipHarness();
  const { doc } = shipPrefabBinding(h.db, h.shipId)!;

  // Enable spot light and aim it while computer is online.
  h.seatAtHelm();
  expect(
    h.ownerAct((ctx) =>
      worldModule.setShipLamps(ctx, {
        shipId: h.shipId,
        kind: "spot",
        on: true,
      }),
    ),
  ).toBe("");
  h.w.stepWorldTicks(6);
  expect(
    h.ownerAct((ctx) =>
      worldModule.aimShipSpot(ctx, { shipId: h.shipId, heading: 1.0 }),
    ),
  ).toBe("");
  h.w.stepWorldTicks(5);

  const seeOther = (view: "visibleShipLamps" | "visibleShipLampAims") =>
    answer(view, h.w.harness.viewContext(h.other.auth))
      .split("\n")
      .filter(Boolean)
      .map((row) => JSON.parse(row))
      .find((row) => row.shipId === h.shipId);
  expect(seeOther("visibleShipLampAims")?.heading).toBeCloseTo(1.0);

  // Confirm airlock field, gravity, and life support are active online.
  const binding = shipPrefabBinding(h.db, h.shipId)!;
  const airlockEntry = binding.eva.entries.find((e) => e.airlock)!;
  expect(
    airlockFieldPowered(
      h.w.harness.viewContext(h.owner.auth) as any,
      binding,
      airlockEntry.id,
    ),
  ).toBe(true);
  expect(
    shipDeckGravityOn(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
  ).toBe(true);
  expect(
    airPowerReady(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
  ).toBe(true);

  // Switch off life support while ship has plenty of power (no brownout): airPowerReady must be false!
  h.leaveHelm();
  const lifeSupportMount = doc.mounts.find((m) =>
    m.component.startsWith("life-support."),
  );
  if (lifeSupportMount) {
    expect(h.toggleLocal(lifeSupportMount.id, false)).toBe("");
    h.w.stepWorldTicks(4);
    const power = currentShipPower(
      h.w.harness.viewContext(h.owner.auth) as any,
      h.shipId,
    )!;
    expect(power.corePowered).toBe(true);
    expect(power.brownout).toBe(false);
    expect(
      airPowerReady(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
    ).toBe(false);
    expect(h.toggleLocal(lifeSupportMount.id, true)).toBe("");
    h.w.stepWorldTicks(4);
    expect(
      airPowerReady(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
    ).toBe(true);
  }

  // Now disable the computer core while the reactor stays running!
  expect(h.toggleLocal("core", false)).toBe("");
  h.w.stepWorldTicks(4);

  // 1. Exterior lamps & spot light go dark and ignore new aim commands.
  expect(seeOther("visibleShipLamps")).toMatchObject({
    front: false,
    spot: false,
  });
  expect(seeOther("visibleShipLampAims")).toBeUndefined();
  // Seat pilot directly (as if already seated when the core went offline) and verify helm lamp controls fail/ignore.
  h.operator((ctx) => {
    const seat = ctx.db.station.shipId.find(h.shipId);
    if (seat)
      ctx.db.station.id.update({ ...seat, occupantId: h.me.characterId });
  });
  expect(
    h.ownerAct((ctx) =>
      worldModule.setShipLamps(ctx, {
        shipId: h.shipId,
        kind: "front",
        on: false,
      }),
    ),
  ).not.toBe("");
  expect(
    h.ownerAct((ctx) =>
      worldModule.aimShipSpot(ctx, { shipId: h.shipId, heading: 2.2 }),
    ),
  ).toBe("");
  expect(h.db.shipLampWish.count()).toBe(0n);
  h.leaveHelm();

  // 2. Computer screens refuse owner camera selection & wiring, and mark outside cameras out.
  const wallScreen = shipScreens(doc).find((s) => s.page === "cameras");
  const deskScreen = shipScreens(doc).find((s) => s.id.endsWith("/main"));
  const cameras = shipCameras(doc);
  if (deskScreen && cameras.length) {
    const way = (deskScreen.facingDeg * Math.PI) / 180;
    h.stand(
      deskScreen.at[0] + Math.sin(way) * 0.9,
      deskScreen.at[1] + Math.cos(way) * 0.9,
    );
    expect(
      h.ownerAct((ctx) =>
        worldModule.chooseShipScreen(ctx, {
          shipId: h.shipId,
          screenId: deskScreen.id,
          cameraId: cameras[0]!.id,
        }),
      ),
    ).toMatch(/does not show/i);
  }
  if (wallScreen && cameras.length) {
    const way = (wallScreen.facingDeg * Math.PI) / 180;
    h.stand(
      wallScreen.at[0] + Math.sin(way) * 0.8,
      wallScreen.at[1] + Math.cos(way) * 0.8,
    );
    expect(
      h.ownerAct((ctx) =>
        worldModule.wireShipScreen(ctx, {
          shipId: h.shipId,
          screenId: wallScreen.id,
          cameraId: cameras[0]!.id,
          wired: true,
        }),
      ),
    ).toMatch(/no power/i);
  }

  // 3. Airlock field drops, deck gravity turns off, life support renewal stops, factory lines stop, jump drive gets 0 kW.
  expect(
    airlockFieldPowered(
      h.w.harness.viewContext(h.owner.auth) as any,
      binding,
      airlockEntry.id,
    ),
  ).toBe(false);
  expect(
    shipDeckGravityOn(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
  ).toBe(false);
  expect(
    airPowerReady(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
  ).toBe(false);
  expect(shipLinesPowered({ db: h.db }, h.shipId)).toBe(false);
  expect(
    availableJumpDrivePowerKw(
      h.w.harness.viewContext(h.owner.auth) as any,
      h.shipId,
    ),
  ).toBe(0);

  // 4. Local door / airlock wall button STILL works without computer power (no artificial egress lockout!).
  const panel = binding.logic!.panels.find((p) => p.side === "interior")!;
  h.stand(panel.front[0], panel.front[1]);
  expect(
    h.ownerAct((ctx) =>
      worldModule.pressShipButton(ctx, {
        shipId: h.shipId,
        deviceId: panel.deviceId,
      }),
    ),
  ).toBe("");

  // 5. Personal EVA suit controls remain independent of ship computer!
  expect(
    h.ownerAct((ctx) =>
      worldModule.evaSetHelmetSeal(ctx, {
        sealed: false,
        expectedRevision: 0n,
        operationId: "eva-independent-1",
      }),
    ),
  ).toBe("");
}, 120_000);

test("startReactorByHand reports destroyed reactor accurately and rejects disrupted reactor", () => {
  const h = createShipHarness();
  const sw = h.standAtMount("reactor");
  // Turn reactor off first.
  expect(
    h.ownerAct((ctx) =>
      setShipDeviceEnabled(ctx, {
        shipId: h.shipId,
        mountId: "reactor",
        deviceId: sw.deviceId,
        enabled: false,
        expectedRevision: sw.revision,
      }),
    ),
  ).toBe("");
  h.w.stepWorldTicks(4);

  // Destroy the reactor: verify the double-mount: bug fix returns the destroyed message!
  h.operator((ctx) => {
    ctx.db.shipComponentDamage.insert({
      id: `${h.shipId}|mount:reactor`,
      shipId: h.shipId,
      objectId: "mount:reactor",
      componentId: "reactor.sm",
      catalog: "ship-components-v1@4",
      hp: 0,
      maxHp: 100,
      state: "destroyed",
      performance: 0,
      revision: 1n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      vitalMicros: 0n,
    });
    markShipSystemsDirty(ctx, h.shipId, "damage");
  });
  h.w.stepWorldTicks(4);
  expect(
    h.ownerAct((ctx) =>
      startReactorByHand(ctx, {
        shipId: h.shipId,
        mountId: "reactor",
        deviceId: sw.deviceId,
        step: "begin",
      }),
    ),
  ).toMatch(/destroyed/i);

  // Restore reactor, apply EMP disruption: hand-start refuses while disrupted!
  h.operator((ctx) => {
    ctx.db.shipComponentDamage.id.delete(`${h.shipId}|mount:reactor`);
    ctx.db.shipDisruption.insert({
      key: `${h.shipId}|reactor`,
      shipId: h.shipId,
      mountId: "reactor",
      untilMicros: ctx.timestamp.microsSinceUnixEpoch + 10_000_000n,
    });
    markShipSystemsDirty(ctx, h.shipId, "damage");
  });
  h.w.stepWorldTicks(4);
  expect(
    h.ownerAct((ctx) =>
      startReactorByHand(ctx, {
        shipId: h.shipId,
        mountId: "reactor",
        deviceId: sw.deviceId,
        step: "begin",
      }),
    ),
  ).toMatch(/disrupted/i);

  // Clear disruption: 4-second hand-start succeeds even with empty battery / offline core.
  h.operator((ctx) => {
    ctx.db.shipDisruption.key.delete(`${h.shipId}|reactor`);
    const kept = ctx.db.shipCharge.shipId.find(h.shipId);
    if (kept)
      ctx.db.shipCharge.shipId.update({
        ...kept,
        energyJ: kept.energyJ.map(() => 0),
      });
    for (const d of [...ctx.db.shipPowerDevice.by_ship.filter(h.shipId)]) {
      updatePart(ctx.db, "shipPowerDevice", {
        ...d,
        energyJ: 0,
        running: false,
      });
    }
    wakeShipPower(ctx.db, h.shipId);
  });
  h.w.stepWorldTicks(4);
  expect(
    shipComputerOnline(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
  ).toBe(false);
  expect(
    h.ownerAct((ctx) =>
      startReactorByHand(ctx, {
        shipId: h.shipId,
        mountId: "reactor",
        deviceId: sw.deviceId,
        step: "begin",
      }),
    ),
  ).toBe("");
  h.w.advanceMicros(BigInt(REACTOR_HAND_START_MS) * 1000n);
  expect(
    h.ownerAct((ctx) =>
      startReactorByHand(ctx, {
        shipId: h.shipId,
        mountId: "reactor",
        deviceId: sw.deviceId,
        step: "finish",
      }),
    ),
  ).toBe("");
  h.w.stepWorldTicks(4);
  expect(
    shipComputerOnline(h.w.harness.viewContext(h.owner.auth) as any, h.shipId),
  ).toBe(true);
}, 120_000);
