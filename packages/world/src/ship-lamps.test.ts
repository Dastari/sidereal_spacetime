/** Front lights and the spot light on the real module: who switches them, when they are dark, who sees it. */
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { shipLampPlaces } from "@sidereal/sim/ship-lamps";
import { expect, test } from "vitest";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { updatePart } from "./ship-parts-kept";
import { wakeShipPower } from "./ship-rest";
import { markShipSystemsDirty } from "./ship-systems";
import { answer } from "./view-scenario-test-support";

let worlds = 0;
function world() {
  const w = createWorldTestContext({ rngSeed: 71_700 + ++worlds }),
    db = w.harness.db as any;
  w.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const pilot = w.connectDevPlayer("lamps-pilot"),
    me = w.enterPlayer(pilot, "Lampyris"),
    other = w.connectDevPlayer("lamps-other");
  w.enterPlayer(other, "Stranger");
  const S = me.shipId;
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
  const operator = (act: (ctx: any) => void) =>
    expect(call(w.operatorAuth, act)).toBe("");
  const step = (ticks = 4) => w.stepWorldTicks(ticks);
  expect(
    call(pilot.auth, (ctx) => worldModule.claimInputControl(ctx, {})),
  ).toBe("");
  step();
  const { doc, catalog } = shipPrefabBinding(db, S)!,
    [localX, localY] = prefabPilotPose(
      prefabFlightModel(doc, catalog).station!,
    ).approach;
  operator((ctx) =>
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(me.characterId)!,
      ...{ localX, localY },
    }),
  );
  step();
  const [seat] = (
    worldModule.ownAuthoredFlights as unknown as (ctx: object) => any[]
  )(w.harness.viewContext(pilot.auth));
  expect(
    call(pilot.auth, (ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: seat.stationId,
        expectedStationRevision: seat.stationRevision,
        operationId: "lamps-helm",
      }),
    ),
  ).toBe("");
  const lamps = shipLampPlaces(doc, catalog),
    see = (view: "visibleShipLamps" | "visibleShipLampAims") =>
      answer(view, w.harness.viewContext(other.auth))
        .split("\n")
        .filter(Boolean)
        .map((row) => JSON.parse(row))
        .find((row) => row.shipId === S);
  return {
    ...{ db, S, pilot, other, operator, step },
    front: lamps.filter((l) => l.spec.kind === "front").map((l) => l.mountId),
    spots: lamps.filter((l) => l.spec.kind === "spot").map((l) => l.mountId),
    set: (kind: string, on: boolean, who = pilot) =>
      call(who.auth, (ctx) =>
        worldModule.setShipLamps(ctx, { shipId: S, kind, on }),
      ),
    aim: (heading: number, who = pilot) =>
      call(who.auth, (ctx) =>
        worldModule.aimShipSpot(ctx, { shipId: S, heading }),
      ),
    row: () => db.shipLamps.shipId.find(S) ?? undefined,
    leaveHelm: () =>
      operator((ctx) => {
        const seat = ctx.db.station.shipId.find(S);
        ctx.db.station.id.update({ ...seat, occupantId: undefined });
      }),
    seen: () => see("visibleShipLamps"),
    /** Where others see the spot light point. */
    points: () => see("visibleShipLampAims")?.heading,
  };
}

test("only the pilot switches the lamps, and others see them and where the spot light points", () => {
  const t = world();
  expect(t.front.length).toBeGreaterThan(1);
  expect(t.spots.length).toBeGreaterThan(0);
  // As every ship starts: front lights on, spot light off, and nothing is written for that.
  t.step(20);
  expect(t.row()).toBeUndefined();

  expect(t.set("front", false, t.other)).toMatch(/pilot/i);
  expect(t.set("front", false)).toBe("");
  expect(t.seen()).toMatchObject({ front: false, spot: false });
  const written = t.row();
  t.step(20);
  expect(t.row()).toEqual(written);

  // A spot light that is off does not turn.
  expect(t.aim(1)).toBe("");
  t.step();
  expect(t.set("spot", true)).toBe("");
  t.step(20); // Until the power is shared out again the lamp has none.
  expect(t.seen()).toMatchObject({ spot: true, out: "" });
  expect(t.points()).toBeUndefined();
  // Noted at once, shown with the next look of the world step: the last direction, and the note is gone.
  const switches = t.row();
  expect(t.aim(0.5)).toBe("");
  expect(t.aim(1)).toBe("");
  expect(t.points()).toBeUndefined();
  t.step();
  expect(t.points()).toBeCloseTo(1);
  expect(t.db.shipLampWish.count()).toBe(0n);
  // A trembling hand writes nothing, and a turn leaves the switches alone.
  const aimed = t.db.shipLampAim.shipId.find(t.S);
  expect(t.aim(1.01)).toBe("");
  t.step();
  expect(t.db.shipLampAim.shipId.find(t.S)).toEqual(aimed);
  expect(t.row()).toEqual(switches);
  expect(t.aim(2, t.other)).toMatch(/pilot/i);
  // Whoever stands up before that look turns nothing any more.
  expect(t.aim(2)).toBe("");
  t.leaveHelm();
  t.step();
  expect(t.points()).toBeCloseTo(1);
}, 120_000);

test("nobody learns where a spot light points that is off", () => {
  const t = world();
  expect(t.set("spot", true)).toBe("");
  expect(t.aim(1)).toBe("");
  t.step();
  expect(t.points()).toBeCloseTo(1);
  expect(t.set("spot", false)).toBe("");
  expect(t.seen()).toMatchObject({ spot: false });
  expect(t.points()).toBeUndefined();
}, 120_000);

test("a lamp is dark while it is broken or has no power, and the key lights lamps that were switched off", () => {
  const t = world(),
    { db, S, front } = t,
    out = () => t.row()?.out ?? "";
  t.step(20);
  expect(out()).toBe("");
  const device = (mountId: string) =>
    [...db.shipPowerDevice.by_ship.filter(S)].find(
      (d: any) => d.mountId === `mount:${mountId}`,
    ) as any;
  const switchOff = (ctx: any, deviceId: string) => {
    const old = ctx.db.shipDeviceSwitch.deviceId.find(deviceId),
      row = { shipId: S, deviceId, enabled: false, revision: 1n };
    if (old) ctx.db.shipDeviceSwitch.deviceId.update({ ...old, ...row });
    else ctx.db.shipDeviceSwitch.insert(row);
  };
  const broken = (performance: number) =>
    t.operator((ctx) => {
      const objectId = `mount:${front[0]}`,
        id = `${S}|${objectId}`;
      ctx.db.shipComponentDamage.id.delete(id);
      if (performance < 1)
        ctx.db.shipComponentDamage.insert({
          ...{ id, shipId: S, objectId, performance, hp: 0, maxHp: 40 },
          ...{ state: "destroyed", componentId: "front-light.sm" },
          ...{ catalog: "ship-components-v1@4", revision: 0n },
          ...{ updatedMicros: 0n, vitalMicros: 0n },
        });
      markShipSystemsDirty(ctx, S, "damage");
    });
  broken(0);
  t.step(20);
  expect(out()).toBe(front[0]);
  broken(1);
  t.step(20);
  expect(out()).toBe("");

  // Each lamp has its own switch as well; the key turns all of them on again.
  const lampDevices = front.map((id) => device(id).id as string);
  t.operator((ctx) => {
    for (const id of lampDevices) switchOff(ctx, id);
    wakeShipPower(ctx.db, S);
  });
  t.step(20);
  expect(out()).toBe([...front].sort().join());
  expect(t.set("front", false)).toBe("");
  expect(t.set("front", true)).toBe("");
  t.step(20);
  expect(out()).toBe("");

  t.operator((ctx) => {
    for (const d of [...ctx.db.shipPowerDevice.by_ship.filter(S)]) {
      updatePart(ctx.db, "shipPowerDevice", {
        ...d,
        ...{ running: false, energyJ: 0 },
      });
      // Nothing gives power any more.
      if (/\/(reactor|aux-generator|solar-array)\./.test(d.definition))
        switchOff(ctx, d.id);
    }
    const kept = ctx.db.shipCharge.shipId.find(S);
    if (kept)
      ctx.db.shipCharge.shipId.update({
        ...kept,
        energyJ: kept.energyJ.map(() => 0),
      });
    wakeShipPower(ctx.db, S);
  });
  t.step(20);
  expect(out()).toBe([...front].sort().join());
}, 120_000);
