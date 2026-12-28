/**
 * A flight on the real module with everything that uses fuel, heat and power, told twice: once with
 * the small rows of ship-running.ts, and once with the figures put back in the wide rows and copied
 * again all the time, as at the first step after the release that added the small rows (#558).
 */
import { writeFileSync } from "node:fs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { fitBerth, stationToWorld } from "@sidereal/sim/station-docking";
import { expect, test } from "vitest";
import { damageComponent } from "./combat-damage";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { FED_WREN_PIN, type PinnedPrefabShip } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import {
  allShipMotions,
  shipMotionOf,
  type ShipMotionRow,
} from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { currentShipPower } from "./ship-power";
import { forgetShips } from "./ship-ammo-stores";
import { forgetStationGuns } from "./station-gun-stores";
import * as figures from "./ship-running";
import { shipDockingProfile } from "./station-berths";
import { VIEW_NAMES, answer } from "./view-scenario-test-support";

/** Rows that say when something was written, or that hold the same figures in another form. */
const LEFT_OUT = new Set([
  // Counts how often something was written.
  "viewMark",
  "simulationWindow",
  "worldStep",
  "shipMotion",
  "simulationSample",
  "worldDrift",
  "shipPowerClock",
  "shipPowerLevel",
  "scannerMarkKey",
  "lastingSecretRow",
  "shipPowerState",
  // Only a reminder of what may be skipped (#943); all that follows from it is compared.
  "shipRest",
  "shipRun",
  "shipRunning",
  "shipCharge",
  "shipRunningOrder",
  "shipJetsShown",
  "shipEnginesShown",
  "shipPlumes",
  "actuatorOutput",
  "constructionFlightConsumption",
  "explorationCursor",
  "input",
  "inputControl",
  "inputControlCursor",
  "shipSystemsClock",
]);
/** The accounting of the last solve is only kept when the grid itself changes. The id of a scanner
 * mark is random, and a stamp of a reach names containers in the order of their random ids. */
const UNSEEN = [
  ...["networksJson", "solvedMicros", "lastSolvedTick", "contactId"],
  "stamp",
];
const plain = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value ?? null, (key, item) =>
      UNSEEN.includes(key)
        ? undefined
        : typeof item === "bigint"
          ? `${item}n`
          : item,
    ),
  );
const byText = (a: unknown, b: unknown) =>
  JSON.stringify(plain(a)) < JSON.stringify(plain(b)) ? -1 : 1;
const cellOf = (x: number, y: number) => {
  const { cellX, cellY } = spatialCell({ x, y });
  return { cellX: BigInt(cellX), cellY: BigInt(cellY) };
};

function flight(pin: PinnedPrefabShip, settled: boolean, seed: number) {
  forgetShips();
  forgetStationGuns();
  // Its own ids: the module remembers compiled ships by id, across test worlds.
  const w = createWorldTestContext({ rngSeed: seed }),
    db = w.harness.db as any;
  w.configureStarterPrefab(pin);
  let pilot = w.connectDevPlayer("run-pilot");
  const me = w.enterPlayer(pilot, "Pilot"),
    S = me.shipId;
  const other = w.connectDevPlayer("run-watcher"),
    watcher = w.enterPlayer(other, "Watcher");
  const trace: Record<string, unknown> = {},
    told: Record<string, unknown> = {};
  let moment = 0;
  const run = (auth: TestSession["auth"], what: string, act: any) => {
    // The test database hides an error thrown while it is in use; keep the real one.
    let reason = "";
    try {
      w.harness.withReducerTx(auth, (ctx) => {
        try {
          act(ctx);
        } catch (error) {
          reason = String((error as Error).stack);
          throw error;
        }
      });
    } catch (error) {
      throw Error(`${what}: ${reason || String(error)}`);
    }
  };
  const operator = (what: string, act: (ctx: any) => void) =>
    run(w.operatorAuth, what, act);
  /** The rows as the release before the small ones left them, with the last burn by engine. */
  const settle = () =>
    operator("settle", (ctx) => {
      const burn = figures.burnsOf(ctx.db, S);
      figures.settleShip(ctx.db, S);
      figures.settleShip(ctx.db, watcher.shipId);
      if (!burn) return;
      const engines = [...ctx.db.constructionFlightFitting.by_ship.filter(S)];
      const row = {
        shipId: S,
        sampleTick: burn.tick,
        compiledRevision: 0n,
        inputHash: "",
        actuatorsJson: JSON.stringify(
          [...burn.burns].map(([key, newtonSeconds]) => ({
            id: engines.find(({ sourceDeviceId }) => {
              const [mount, nozzle = ""] = sourceDeviceId.split("#"),
                side = nozzle === "port" || nozzle === "starboard";
              return (
                key ===
                mount.replace("mount-", "mount:") + (side ? figures.SIDE : "")
              );
            })!.id,
            newtonSeconds,
          })),
        ),
      };
      ctx.db.constructionFlightConsumption.insert(row);
    });
  const now = () => {
    let power: unknown;
    operator("read", (ctx) => (power = currentShipPower(ctx, S)));
    return plain({
      motion: shipMotionOf<ShipMotionRow>(db, S),
      tanks: figures.tanksOf(db, S),
      devices: figures.devicesOf(db, S).sort(byText),
      burner: figures.burnerOf(db, S),
      power,
      engines: answer("ownActuatorOutputs", w.harness.viewContext(pilot.auth)),
      plumes: answer(
        "visibleActuatorExhaust",
        w.harness.viewContext(other.auth),
      ),
      echoes: answer("ownScannerPlot", w.harness.viewContext(other.auth)),
    });
  };
  const step = (ticks = 1) => {
    for (let i = 0; i < ticks; i++) {
      if (settled && moment % 3 === 0) settle();
      w.stepWorldTicks(1);
      // Every fifth step is right after a copy, one and two steps later in turn.
      if (moment % 5 === 0) trace[moment] = now();
      moment++;
    }
  };
  /** Rounds that become items and what a hit leaves behind (scrap and its crate) get random ids,
   * other ones in each telling. */
  const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
  const known = new Set<string>();
  const everyId = (see: (id: string) => void) => {
    for (const table of Object.values(db) as any[])
      if (table?.iter)
        for (const row of table.iter())
          for (const id of JSON.stringify(plain(row)).match(UUID) ?? [])
            see(id);
  };
  const sameIds = (value: unknown) =>
    JSON.parse(
      JSON.stringify(plain(value)).replace(UUID, (id) =>
        !known.size || known.has(id) ? id : "new",
      ),
    );
  /** The whole database and every view of both players. */
  const look = (what: string) => {
    const rows: Record<string, unknown> = {};
    for (const name of Object.keys(db)) {
      if (LEFT_OUT.has(name) || !db[name]?.iter) continue;
      let list = [...db[name].iter()] as any[];
      // Compare remembered fixes with the same contact ID masking as live echoes.
      if (name === "scannerMemory")
        list = list.map((row) => ({ ...row, log: JSON.parse(row.log) }));
      if (name === "scannerReception")
        list = list.map((row) => ({ ...row, sample: JSON.parse(row.sample) }));
      if (name === "shipWorldMotion")
        list = [...allShipMotions<ShipMotionRow>(db)];
      if (name === "shipPropellant")
        list = [S, watcher.shipId].flatMap((id) => figures.tanksOf(db, id));
      if (name === "shipPowerDevice")
        list = [S, watcher.shipId].flatMap((id) => figures.devicesOf(db, id));
      if (name === "shipAfterburner")
        list = list.map((row) => figures.burnerOf(db, row.shipId));
      if (list.length) rows[name] = list.map(sameIds).sort(byText);
    }
    const views: Record<string, unknown> = {};
    for (const [who, session] of [
      ["pilot", pilot],
      ["watcher", other],
    ] as const)
      for (const name of VIEW_NAMES)
        views[`${who} ${name}`] = answer(
          name,
          w.harness.viewContext(session.auth),
        )
          .split("\n")
          .map((row) => (/^[[{]/.test(row) ? sameIds(JSON.parse(row)) : row))
          .sort(byText);
    told[what] = { rows, views };
  };
  let sequence = 0n;
  const refused: string[] = [];
  const intent = (throttle: number, turn: number) =>
    run(pilot.auth, "fly", (ctx: any) =>
      worldModule.setIntent(ctx, {
        sequence: ++sequence,
        ...{ throttle, turn, dx: 0, dy: 0, sprint: false },
      }),
    );
  const fly = (ticks: number, throttle: number, turn = 0) => {
    for (let i = 0; i < ticks; i++) {
      try {
        intent(throttle, turn);
      } catch (error) {
        // Refused for a moment after a hit, while the ship is compiled again.
        refused.push(`${moment} ${String(error).split("\n")[0]}`);
      }
      step();
    }
  };
  const burner = (enabled: boolean) =>
    run(pilot.auth, "burner", (ctx: any) =>
      worldModule.setAfterburner(ctx, { enabled, sequence: ++sequence }),
    );
  let helms = 0;
  const helm = (sit: boolean) => {
    const [seat] = (
      worldModule.ownAuthoredFlights as unknown as (ctx: object) => any[]
    )(w.harness.viewContext(pilot.auth));
    run(pilot.auth, "helm", (ctx: any) => {
      const args = {
        stationId: seat.stationId,
        expectedStationRevision: seat.stationRevision,
        operationId: `run-helm-${++helms}`,
      };
      if (sit) worldModule.enterAuthoredPilot(ctx, args);
      else worldModule.leaveAuthoredPilot(ctx, args);
    });
  };
  /** Up and down again, whatever a berth did to the pilot. */
  const seated = () => {
    if (db.constructionPilotSeat.characterId.find(me.characterId)) helm(false);
    helm(true);
    step(2);
  };
  const move = (change: object) =>
    operator("move", (ctx) => {
      const at = { ...shipMotionOf<ShipMotionRow>(ctx.db, S)!, ...change };
      saveShipMotion(ctx.db, { ...at, ...cellOf(at.x, at.y) });
    });
  const controls = () => {
    sequence = 0n;
    run(pilot.auth, "claim", (ctx: any) =>
      worldModule.claimInputControl(ctx, {}),
    );
  };

  controls();
  everyId((id) => known.add(id));
  step(2);
  const berth = shipMotionOf<ShipMotionRow>(db, watcher.shipId)!;
  // Away from the depot at the berths, which fills the tanks.
  move({ x: berth.x + 3_000, y: berth.y + 3_000 });
  operator("the watcher is near", (ctx) => {
    const at = {
      ...shipMotionOf<ShipMotionRow>(ctx.db, watcher.shipId)!,
      ...{ x: berth.x + 3_090, y: berth.y + 3_000 },
    };
    saveShipMotion(ctx.db, { ...at, ...cellOf(at.x, at.y) });
  });
  const { doc, catalog } = shipPrefabBinding(db, S)!;
  const [localX, localY] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  operator("to the helm", (ctx) =>
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(me.characterId)!,
      ...{ localX, localY },
    }),
  );
  step(2);
  helm(true);
  step(4);
  look("at the helm");

  fly(25, 0.8, 0.4);
  fly(15, -0.6, -1);
  look("turning");
  burner(true);
  fly(40, 1, 0.1);
  look("burning");
  burner(false);
  fly(15, 0, 0);
  step(10);
  look("braked");

  const rock = [...db.systemBody.iter()].find((b: any) => !b.charted)!,
    at = db.bodyWorldMotion.bodyId.find(rock.id)!;
  move({ x: at.x - rock.radius - 45, y: at.y, vx: 25, vy: 0, heading: -1.57 });
  fly(50, 0.3, 0);
  look("struck a rock");

  const engine = shipPrefabBinding(db, S)!.doc.mounts.filter(
    (m: { component: string }) => /^(thrust|ion|rcs)/.test(m.component),
  );
  operator("a hit", (ctx) => {
    damageComponent(ctx, S, `mount:${engine[0]!.id}`, 90, true);
    damageComponent(ctx, S, `mount:${engine.at(-1)!.id}`, 9_000, true);
  });
  fly(25, 0.7, -0.4);
  look("hit");

  helm(false);
  step(8);
  helm(true);
  fly(8, 0.4, 0);
  look("back at the helm");
  w.disconnectPlayer(pilot);
  step(8);
  pilot = w.reconnectDevPlayer(pilot);
  w.enterPlayer(pilot, "Pilot");
  controls();
  step(3);
  look("reconnected");

  // Keystone comes to the ship, which takes a berth and leaves it.
  move({ vx: 0, vy: 0, omega: 0 });
  const here = shipMotionOf<ShipMotionRow>(db, S)!,
    host = { x: here.x - 700, y: here.y, heading: 0.4 };
  operator("a station", (ctx) => {
    worldModule.operatorPlaceStation(ctx, {
      ...{ operationId: "run-station", stationId: "run-keystone" },
      ...{ planId: "keystone", planRevision: 3, systemId: here.systemId },
      ...{ name: "Keystone", factionId: "federation", stage: "testers" },
      ...host,
    });
    worldModule.operatorSetStationTester(ctx, {
      operationId: "run-tester",
      characterId: me.characterId,
      allowed: true,
    });
  });
  seated();
  step(2);
  const claim = () => db.stationBerthClaim.shipId.find(S);
  run(pilot.auth, "berth", (ctx: any) =>
    worldModule.requestStationBerth(ctx, {
      ...{ stationId: "run-keystone", berthId: "N1", operationId: "run-berth" },
    }),
  );
  step(2);
  const fit = fitBerth(
    KEYSTONE_PLAN,
    claim().berthId,
    shipDockingProfile(shipPrefabBinding(db, S)!),
  );
  if (!fit.ok) throw Error("no berth");
  const [x, y] = stationToWorld(host, [fit.fit.pose.x, fit.fit.pose.y]);
  move({ x, y, heading: host.heading + fit.fit.pose.heading });
  step(70);
  told.phase = claim().phase;
  look("at a berth");
  run(pilot.auth, "leave", (ctx: any) =>
    worldModule.leaveStationBerth(ctx, { operationId: "run-leave" }),
  );
  // Doors, clamps and the push away take under 10 s.
  step(200);
  look("left the berth");

  // Fuel from the depot at the shared berths, and then none at all.
  move({ x: 60, y: 60, vx: 0, vy: 0, omega: 0 });
  step(45);
  look("fuelled");
  move({ x: berth.x + 3_000, y: berth.y + 3_000 });
  told.refused = refused.length;
  operator("nearly dry", (ctx) => {
    figures.settleShip(ctx.db, S);
    for (const tank of [...ctx.db.shipPropellant.by_ship.filter(S)])
      ctx.db.shipPropellant.id.update({ ...tank, remainingL: 0.4 });
  });
  seated();
  step();
  fly(30, 1, 0.5);
  look("dry");
  w.advanceMicros(3_600_000_000n);
  step(5);
  look("after a stop of the server");
  return { trace, told, refused };
}

let largest = 0;
function differences(a: any, b: any, path = ""): string[] {
  if (typeof a === "number" && typeof b === "number") {
    const off = Math.abs(a - b),
      allowed = 1e-6 + Math.abs(b) * 1e-9;
    largest = Math.max(largest, off);
    return off <= allowed ? [] : [`${path}: ${a} instead of ${b}`];
  }
  if (a && b && typeof a === "object" && typeof b === "object")
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
      differences(a[key], b[key], `${path}.${key}`),
    );
  return a === b
    ? []
    : [`${path}: ${String(a).slice(0, 200)} not ${String(b).slice(0, 200)}`];
}

/** One ship: a larger one goes through the same code. */
test("copying the figures out of the wide rows changes nothing in a flight", () => {
  const small = flight(FED_WREN_PIN, false, 5581);
  const out = process.env.SIDEREAL_FLIGHT_STORY;
  if (out) writeFileSync(`${out}-Wren.json`, JSON.stringify(small));
  if (out) return;
  expect(small.told.phase).toBe("docked");
  // Without fuel the pilot is refused; before that only for a moment after the hit.
  expect(small.told.refused).toBeLessThan(5);
  const copied = flight(FED_WREN_PIN, true, 5581);
  expect(differences(copied, small).slice(0, 20)).toEqual([]);
}, 300_000);
