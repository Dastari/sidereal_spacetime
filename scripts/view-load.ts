/**
 * How often the server runs each view again while people walk and shoot (#498).
 * Judge by runs, not by milliseconds: runs do not depend on how busy the
 * machine is. Needs an isolated `-smoke` database that was just published:
 *   SIDEREAL_SMOKE_URL=... SIDEREAL_SMOKE_DATABASE=...-smoke tsx scripts/view-load.ts [out.json] [scene]
 * Scenes: crew (default) walks and shoots aboard one ship, flight flies one with passengers and
 * another player beside it, station visits Keystone, fleet stands on one of six own ships whose
 * air was let out and back in. Use a new database for each.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { DbConnection, tables } from "../packages/net/src/generated";
import { gameViewKeys } from "../packages/net/src/game-subscriptions";
import {
  STARTER_CATALOG,
  STARTER_PREFAB_ID,
  enterNativePilot,
  nextSequence,
} from "./native-starter-smoke";
import { placeKeystone, putAboard } from "./station-smoke";
import { operatorCall } from "./smoke-operator";

const host = process.env.SIDEREAL_SMOKE_URL!,
  database = process.env.SIDEREAL_SMOKE_DATABASE!;
if (!database?.endsWith("-smoke") || new URL(host).port === "3100")
  throw Error("The view load needs an isolated -smoke database");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function wait(fn: () => boolean, message: string) {
  const end = Date.now() + 40_000;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(25);
  }
  throw Error("Timeout: " + message);
}
const first = <T>(rows: Iterable<T>) => [...rows][0]!;

async function player(name: string) {
  let ready = false;
  const c = DbConnection.builder()
    .withUri(host)
    .withDatabaseName(database)
    .onConnect((c) =>
      c
        .subscriptionBuilder()
        .onApplied(() => (ready = true))
        .onError((e) => console.error(name, e.event))
        .subscribe([
          ...gameViewKeys().map((key) => tables[key]),
          // The shared-world part of a real client.
          tables.ownWorldAdmission,
          tables.visibleShipMotion,
          tables.visibleShipExhaust,
          tables.visibleShipDescriptions,
          tables.visibleBodyMotion,
          tables.visibleBodyDescriptions,
        ]),
    )
    .build();
  await wait(() => ready, name + " connected");
  await c.reducers.enterLab({ name });
  await c.reducers.claimInputControl({});
  await wait(() => c.db.ownWorldAdmission.count() === 1n, name + " aboard");
  await c.reducers.claimStarterKit({});
  const gun = () =>
    [...c.db.ownInventoryItems.iter()].find(
      (i) => i.definitionId === "carbine",
    );
  await wait(() => !!gun(), name + " has a carbine");
  await c.reducers.equipInventoryItem({
    itemId: gun()!.id,
    expectedRevision: first(c.db.ownInventoryState.iter()).revision,
    operationId: crypto.randomUUID(),
  });
  await wait(
    () => first(c.db.ownCombat.iter())?.weaponItemId === gun()!.id,
    name + " holds it",
  );
  let path = 0,
    shots = 0;
  const actor = () => first(c.db.ownCharacters.iter());
  c.db.ownCharacters.onUpdate((_e, a, b) => {
    path += Math.hypot(b.localX - a.localX, b.localY - a.localY);
  });
  const push = (dx: number, dy: number) =>
    c.reducers.setIntent({
      sequence: nextSequence(c),
      throttle: 0,
      turn: 0,
      dx,
      dy,
      sprint: false,
    });
  return {
    c,
    actor,
    push,
    walked: () => path,
    shots: () => shots,
    /** Steers a gentle curve and brakes again, as a pilot's client sends it. */
    async fly(until: () => boolean) {
      const steer = (throttle: number, turn: number) =>
        c.reducers
          .setIntent({
            sequence: nextSequence(c),
            throttle,
            turn,
            dx: 0,
            dy: 0,
            sprint: false,
          })
          .catch((error) => (refused.set(String(error), 1), undefined));
      while (!until()) {
        const phase = Math.floor(Date.now() / 1500) % 4;
        await steer(phase < 2 ? 0.5 : -0.5, phase % 2 ? 0.3 : -0.3);
        await sleep(100);
      }
      await steer(0, 0);
    },
    /** Walks to and fro, one intent every 100 ms as the client sends them. */
    async act(until: () => boolean, walk: boolean, shoot: boolean) {
      let next = 0;
      while (!until()) {
        if (walk) await push(0, Math.floor(Date.now() / 600) % 2 ? 0.7 : -0.7);
        const weapon = first(c.db.ownCombat.iter());
        if (shoot && weapon && Date.now() >= next) {
          const shot = {
            itemId: weapon.weaponItemId,
            expectedRevision: weapon.revision,
            operationId: crypto.randomUUID(),
          };
          try {
            await c.reducers.fireWeaponAt({
              ...shot,
              aimAngle: 1.5,
              aimDistance: 20,
              aimHeight: 1.3,
            });
            shots++;
            next = Date.now() + 130;
          } catch (error) {
            if (/Magazine empty|reload/i.test(String(error))) {
              await c.reducers.reloadWeapon(shot).catch(() => {});
              next = Date.now() + 1500;
            } else next = Date.now() + 60;
          }
        }
        await sleep(100);
      }
      if (walk) await push(0, 0);
    },
  };
}
const refused = new Map<string, number>();
type Player = Awaited<ReturnType<typeof player>>;

/** Test database only. */
function sql(statement: string) {
  execFileSync(".tools/spacetime/spacetime", [
    "--root-dir=.tools/spacetime",
    "sql",
    "--server",
    host,
    "--yes",
    "--no-config",
    database,
    statement,
  ]);
}
/** Puts a ship somewhere, at rest. */
function park(shipId: string, x: number, y: number) {
  sql(
    `UPDATE ship_world_motion SET x = ${x}, y = ${y}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${shipId}'`,
  );
}
const motionOf = (p: Player) =>
  [...p.c.db.visibleShipMotion.iter()].find(
    (m) => m.shipId === p.actor().shipId,
  )!;

/** The guest goes aboard the host's ship with an explicit invitation. */
async function board(owner: Player, guest: Player, corner: number) {
  const at0 = motionOf(owner);
  park(
    guest.actor().shipId,
    at0.x + (corner & 1 ? 30 : -30),
    at0.y + (corner & 2 ? 30 : -30),
  );
  const { shipId } = owner.actor(),
    grant = () =>
      [...guest.c.db.ownPassengerGrants.iter()].find(
        (g) => g.shipId === shipId,
      );
  await owner.c.reducers.grantShipPassenger({
    shipId,
    granteeId: guest.actor().id,
    expectedInstanceRevision: first(owner.c.db.ownConstructionInstances.iter())
      .revision,
    expectedFlightRevision: first(owner.c.db.ownAuthoredFlights.iter())
      .revision,
    durationSeconds: 3600,
    operationId: crypto.randomUUID(),
  });
  await wait(() => !!grant(), "invitation");
  const at = first(guest.c.db.ownConstructionLocation.iter());
  await guest.c.reducers.boardShipPassenger({
    grantId: grant()!.id,
    expectedGrantRevision: grant()!.revision,
    expectedVisitId: at.visitId,
    expectedLocationRevision: at.revision,
    expectedAdmissionRevision: first(guest.c.db.ownWorldAdmission.iter())
      .revision,
    operationId: crypto.randomUUID(),
  });
  await wait(() => guest.actor().shipId === shipId, "guest aboard");
}

async function counters() {
  const text = await (await fetch(host + "/v1/metrics")).text(),
    lines = text.split("\n"),
    value = (l: string) => Number(l.slice(l.lastIndexOf(" ") + 1)),
    pick = (name: string, label = "") =>
      lines
        .filter((l) => l.startsWith(name + "{") && l.includes(label))
        .reduce((n, l) => n + value(l), 0),
    each = (name: string) =>
      new Map(
        lines
          .filter((l) => l.startsWith(name + "{"))
          .map((l) => [/view="([^"]*)"/.exec(l)![1]!, value(l)]),
      );
  return {
    at: performance.now(),
    steps: pick(
      "spacetime_reducer_plus_query_duration_sec_count",
      'reducer="step_world"',
    ),
    total: pick(
      "spacetime_reducer_plus_query_duration_sec_sum",
      'reducer="step_world"',
    ),
    step: pick("reducer_wasm_time_usec", 'reducer="step_world"'),
    views: pick("view_total_time_usec"),
    calls: each("view_calls"),
    micros: each("view_total_time_usec"),
  };
}
const results: Record<string, unknown>[] = [];
async function measure(name: string, players: Player[], seconds = 10) {
  const walked = players.reduce((n, p) => n + p.walked(), 0),
    shots = players.reduce((n, p) => n + p.shots(), 0),
    a = await counters();
  await sleep(seconds * 1000);
  const b = await counters(),
    s = (b.at - a.at) / 1000,
    n = b.steps - a.steps,
    runs = Object.fromEntries(
      [...b.calls]
        .map(
          ([view, count]) => [view, count - (a.calls.get(view) ?? 0)] as const,
        )
        .filter(([, count]) => count > 0)
        .sort((p, q) => q[1] - p[1]),
    ),
    all = Object.values(runs).reduce((x, y) => x + y, 0);
  const row = {
    name,
    seconds: s,
    steps: n,
    stepsPerSecond: n / s,
    stepMs: (b.step - a.step) / 1000 / n,
    stepWithUpdatesMs: ((b.total - a.total) * 1000) / n,
    viewMsPerStep: (b.views - a.views) / 1000 / n,
    viewRuns: all,
    viewRunsPerStep: all / n,
    walkedM: players.reduce((n, p) => n + p.walked(), 0) - walked,
    shots: players.reduce((n, p) => n + p.shots(), 0) - shots,
    load: loadavg()[0],
    runs,
  };
  results.push(row);
  console.log(
    `${name}: ${row.stepsPerSecond.toFixed(1)} steps/s, step ${row.stepMs.toFixed(1)} ms, with updates ${row.stepWithUpdatesMs.toFixed(1)} ms, views ${row.viewMsPerStep.toFixed(1)} ms/step, ${row.viewRunsPerStep.toFixed(1)} view runs/step, walked ${row.walkedM.toFixed(1)} m, ${row.shots} shots, load ${row.load!.toFixed(0)}`,
  );
  console.log(
    Object.entries(runs)
      .slice(0, 60)
      .map(
        ([view, count]) =>
          `    ${view.padEnd(36)} ${(count / n).toFixed(2).padStart(6)} /step ${(count / s).toFixed(1).padStart(7)} /s ${((b.micros.get(view)! - (a.micros.get(view) ?? 0)) / 1000 / count).toFixed(2).padStart(6)} ms`,
      )
      .join("\n"),
  );
}
async function during(
  name: string,
  acting: Player[],
  all: Player[],
  walk: boolean,
  shoot: boolean,
) {
  let stop = false;
  const work = acting.map((p) => p.act(() => stop, walk, shoot));
  await sleep(1000);
  try {
    await measure(name, all);
  } finally {
    stop = true;
    await Promise.all(work);
  }
  await sleep(500);
}

const operator = (reducer: string, ...args: string[]) =>
  operatorCall(host, database, reducer, ...args);
/** Runs `measure` while the given players act. */
async function whileActing(
  acts: ((until: () => boolean) => Promise<void>)[],
  name: string,
  players: Player[],
) {
  let stop = false;
  const work = acts.map((act) => act(() => stop));
  await sleep(1000);
  try {
    await measure(name, players);
  } finally {
    stop = true;
    await Promise.all(work);
  }
  await sleep(500);
}

const scenes: Record<string, () => Promise<void>> = {
  async crew() {
    const owner = await player("Load Host");
    await sleep(3000);
    await measure("1 player standing", [owner]);
    await during("1 player walking", [owner], [owner], true, false);
    const guests: Player[] = [];
    for (let i = 1; i < 5; i++) {
      const guest = await player(`Load Guest ${i}`);
      await board(owner, guest, i);
      guests.push(guest);
    }
    const all = [owner, ...guests];
    await sleep(2000);
    await measure("5 players standing", all);
    await during("5 players, owner walking", [owner], all, true, false);
    await during("5 players walking", all, all, true, false);
    await during("5 players shooting", all, all, false, true);
    await during("5 players walking and shooting", all, all, true, true);
  },
  async flight() {
    const pilot = await player("Load Pilot");
    await sleep(2000);
    await enterNativePilot(pilot.c);
    await sleep(1000);
    await measure("1 pilot at rest", [pilot]);
    const berth = motionOf(pilot);
    await whileActing([pilot.fly], "1 pilot flying", [pilot]);
    park(berth.shipId, berth.x, berth.y);
    await sleep(500);
    const guests: Player[] = [];
    for (let i = 1; i < 4; i++) {
      const guest = await player(`Load Guest ${i}`);
      await board(pilot, guest, i);
      guests.push(guest);
    }
    // Stays in their own ship close by and watches.
    const watcher = await player("Load Watcher");
    park(watcher.actor().shipId, berth.x + 90, berth.y + 90);
    await sleep(2000);
    const all = [pilot, ...guests, watcher];
    await measure("pilot at rest, 3 guests, 1 ship watching", all);
    await whileActing(
      [pilot.fly],
      "pilot flying, 3 guests, 1 ship watching",
      all,
    );
    await whileActing(
      [
        pilot.fly,
        ...guests.map(
          (g) => (until: () => boolean) => g.act(until, true, false),
        ),
      ],
      "pilot flying, 3 guests walking, 1 ship watching",
      all,
    );
  },
  async fleet() {
    const others: Player[] = [];
    for (let i = 1; i < 6; i++) others.push(await player(`Load Lender ${i}`));
    const ships = others.map((p) => p.actor().shipId);
    for (const { c } of others) c.disconnect();
    const owner = await player("Load Owner"),
      me = `0x${owner.c.identity!.toHexString()}`;
    for (const id of ships) {
      sql(`UPDATE ship SET owner = ${me} WHERE id = '${id}'`);
      sql(`UPDATE construction_instance SET owner = ${me} WHERE id = '${id}'`);
    }
    const { shipId } = owner.actor(),
      room = () =>
        [...owner.c.db.ownShipAtmosphere.iter()]
          .filter((r) => r.shipId === shipId)
          .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    await wait(() => !!room(), "rooms");
    const vent = async (vented: boolean) => {
      const { compartmentId, revision } = room()!;
      await owner.c.reducers.cycleShipVent({
        shipId,
        compartmentId,
        vented,
        expectedRevision: revision,
        operationId: crypto.randomUUID(),
      });
      await wait(() => room()!.revision > revision, "vent");
    };
    await vent(true);
    await measure("6 own ships, air goes out of one room", [owner], 3);
    await vent(false);
    await measure("6 own ships, air comes back", [owner], 4);
    await wait(() => room()!.pressureKpa > 101, "air is back");
    await sleep(1000);
    let changes = 0;
    owner.c.db.ownShipAtmosphere.onUpdate(() => changes++);
    // Nothing should happen here. Pause the server for moments to see what late steps do.
    await measure("6 own ships, air at rest", [owner], 12);
    console.log(`air rows changed at rest: ${changes}`);
  },
  async station() {
    const [a, b] = [await player("Keystone One"), await player("Keystone Two")];
    const home = motionOf(a);
    park(b.actor().shipId, home.x + 60, home.y);
    await sleep(1500);
    await measure("2 players at home, no station", [a, b]);
    placeKeystone(operator, home, home.systemId, [a.actor().id, b.actor().id], {
      x: home.x + 60,
      y: home.y,
    });
    await wait(() => a.c.db.visibleStations.count() === 1n, "station");
    await sleep(1500);
    await measure("2 players at home beside Keystone", [a, b]);
    const { stationId } = first(a.c.db.visibleStations.iter());
    const visit = async (p: Player) => {
      await putAboard(operator, p, wait, stationId);
      await sleep(1000);
    };
    await visit(a);
    await measure("1 standing in Keystone, 1 at home", [a, b]);
    await visit(b);
    await measure("2 standing in Keystone", [a, b]);
    await during("2 in Keystone, 1 walking", [a], [a, b], true, false);
    await during("2 walking in Keystone", [a, b], [a, b], true, false);
  },
};
const scene = scenes[process.argv[3] ?? "crew"];
if (!scene) throw Error("Unknown scene");
operator(
  "operator_set_starter_prefab",
  JSON.stringify(`view-load-${Date.now()}`),
  JSON.stringify(STARTER_PREFAB_ID),
  JSON.stringify(STARTER_CATALOG.revision),
  "false",
);
await scene();
if (refused.size) console.log("refused:", [...refused.keys()].join("; "));
if (process.argv[2])
  writeFileSync(process.argv[2], JSON.stringify(results, null, 1));
process.exit(0);
