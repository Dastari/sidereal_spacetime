import { writeSync } from "node:fs";
import { it, expect } from "vitest";
import { createIntentTransmitter as before } from "./many81-intent-old";
import { createIntentTransmitter as after } from "../apps/client/src/intent-transmitter";
import * as world from "../packages/world/src/index";
import { createWorldTestContext } from "../packages/world/src/module-test-harness";
import { shipPrefabBinding } from "../packages/world/src/ship-logic";
import {
  shipMotionOf,
  type ShipMotionRow,
} from "../packages/world/src/ship-motion";
import { saveShipMotion } from "../packages/world/src/ship-place";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
let worlds = 0;
type Stop = "release" | "disconnect" | "seat";
async function trial(make: typeof before, what: Stop, lost: boolean) {
  const w = createWorldTestContext({ rngSeed: 56200 + ++worlds }),
    db = w.harness.db as any;
  w.configureStarterPrefab();
  const session = w.connectDevPlayer("test-pilot"),
    me = w.enterPlayer(session, "Pilot");
  const other = w.connectDevPlayer("test-lookout");
  w.enterPlayer(other, "Lookout");
  const act = (fn: (ctx: any) => void) =>
    w.harness.withReducerTx(session.auth, fn);
  act((ctx) => world.claimInputControl(ctx, {}));
  w.stepWorldTicks(2);
  const S = me.shipId,
    { doc, catalog } = shipPrefabBinding(db, S)!;
  const [localX, localY] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  const read = () => shipMotionOf<ShipMotionRow>(db, S)!;
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    const at = {
      ...shipMotionOf<ShipMotionRow>(ctx.db, S)!,
      x: 55000,
      y: 70000,
      vx: 0,
      vy: 0,
      omega: 0,
      heading: 0,
    };
    const { cellX, cellY } = spatialCell(at);
    saveShipMotion(ctx.db, {
      ...at,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
    });
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(me.characterId)!,
      localX,
      localY,
    });
  });
  w.stepWorldTicks(2);
  const seat = (enter: boolean) => {
    const [f] = (world.ownAuthoredFlights as unknown as (ctx: any) => any[])(
      w.harness.viewContext(session.auth),
    );
    act((ctx) =>
      (enter ? world.enterAuthoredPilot : world.leaveAuthoredPilot)(ctx, {
        stationId: f.stationId,
        expectedStationRevision: f.stationRevision,
        operationId: enter ? "test-enter" : "test-leave",
      }),
    );
  };
  seat(true);
  w.stepWorldTicks(3);
  let seq = 0n,
    t = 0,
    lostPackets = 0,
    sent = 0,
    errors: unknown[] = [];
  const socket = {};
  const tx = make({
    now: () => t,
    send: async (_, intent) => {
      sent++;
      seq++;
      if (lost && t === (what === "release" ? 650 : 600)) {
        lostPackets++;
        await new Promise<void>(() => {});
      }
      act((ctx) => world.setIntent(ctx, { sequence: seq, ...intent }));
    },
    onError: (e) => errors.push(String(e)),
    onStalled: () => errors.push("stalled"),
  });
  const offer = async (throttle: number) => {
    tx.offer(socket, { throttle, turn: 0, dx: 0, dy: 0, sprint: false }, true);
    for (let j = 0; j < 8; j++) await Promise.resolve();
    expect(errors).toEqual([]);
  };
  const speed = () => Math.hypot(read().vx, read().vy);
  for (; t < 650; t += 50) {
    await offer(0.65);
    w.stepWorldTicks(1);
  }
  const initial = speed(),
    startY = read().y;
  expect(initial).toBeGreaterThan(0.1);
  if (what === "seat") seat(false);
  if (what === "disconnect") w.disconnectPlayer(session);
  let clear = -1,
    brake = -1,
    rest = -1;
  const path: number[][] = [];
  for (; t < 12650; t += 50) {
    if (what === "release") await offer(0);
    if (!db.input.characterId.find(me.characterId)?.throttle && clear < 0)
      clear = t - 650;
    const prior = speed();
    w.stepWorldTicks(1);
    const { x, y, vx, vy, heading, omega } = read();
    path.push([x, y, vx, vy, heading, omega]);
    if (speed() < prior && brake < 0) brake = t - 650 + 50;
    if (speed() === 0 && omega === 0) {
      rest = t - 650 + 50;
      break;
    }
  }
  tx.dispose();
  const result = {
    version: make === before ? "old" : "new",
    what,
    lost,
    lostPackets,
    sent,
    initial,
    clear,
    brake,
    rest,
    travel: read().y - startY,
    final: speed(),
  };
  writeSync(1, "STOPRESULT " + JSON.stringify(result) + "\n");
  expect(lostPackets).toBe(Number(lost));
  expect(rest).toBeGreaterThan(0);
  expect(brake).toBeGreaterThan(0);
  expect(clear).toBe(what === "release" && lost ? 100 : 0);
  return { path, clear, brake, rest, initial, startY };
}
for (const what of ["release", "disconnect", "seat"] as const)
  for (const lost of [false, true]) {
    it(
      what + " " + (lost ? "one missing send" : "normal"),
      async () => {
        const a = await trial(before, what, lost),
          b = await trial(after, what, lost);
        expect(b).toStrictEqual(a);
      },
      180000,
    );
  }
