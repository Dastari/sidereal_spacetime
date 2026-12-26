/** One measured minute after admission. Aggregate results only. */
import { crewSight } from "../packages/net/src/crew-sight";
import { shipSight } from "../packages/net/src/ship-sight";
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { DbConnection, tables } from "../packages/net/src/generated";
import { gameViewKeys } from "../packages/net/src/game-subscriptions";
import { bindSharedWorld } from "../packages/net/src/bind-shared-world";
import { createConnectionResources } from "../packages/net/src/connection-resources";
import { byteCounters } from "./capacity-metrics";
import { meteredWebSocket } from "./capacity-transport";
import {
  metricsEndpoint,
  parseServerMetrics,
  histogramDeltas,
} from "./capacity-server-metrics";
import {
  STARTER_CATALOG,
  STARTER_PREFAB_ID,
  STARTER_PILOT_POSE,
  acquireNativePilot,
  nextSequence,
} from "./native-starter-smoke";
import { placeKeystone, putAboard } from "./station-smoke";
import { operatorCall } from "./smoke-operator";

const host = process.env.SIDEREAL_SMOKE_URL!,
  database = process.env.SIDEREAL_SMOKE_DATABASE!,
  endpoint = metricsEndpoint(host),
  n = Number(process.argv[2]),
  scene = process.argv[3],
  shared = process.env.SHARED === "true";
if (
  process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
  database !== "crowd-smoke" ||
  ![50, 100, 200].includes(n) ||
  !["atrium", "mixed", "space"].includes(scene!)
)
  throw Error("Invalid runner or scene");
const operator = (name: string, ...args: string[]) =>
  operatorCall(host, database, name, ...args);
let failed = false;
async function wait(check: () => boolean, what: string) {
  const end = Date.now() + 180000;
  while (!check()) {
    if (failed || Date.now() > end) throw Error("Failed waiting for " + what);
    await sleep(25);
  }
}
const first = <T>(rows: Iterable<T>) => [...rows][0]!;
async function connect(index: number) {
  let ready = false;
  const bytes = byteCounters(),
    resources = createConnectionResources(),
    fail = () => {
      failed = true;
    };
  const c = DbConnection.builder()
    .withUri(host)
    .withDatabaseName(database)
    .withWSFn(meteredWebSocket(bytes))
    .onConnect(() => {
      ready = true;
    })
    .onConnectError(fail)
    .onDisconnect(fail)
    .build();
  await wait(() => ready, "connect");
  await c.reducers.enterLab({ name: "Load " + index });
  await c.reducers.claimInputControl({});
  const actor = () => first(c.db.ownCharacters.iter());
  const subscribe = async (name: string, keys: (keyof typeof tables)[]) => {
    let applied = false;
    const handle = c
      .subscriptionBuilder()
      .onApplied(() => {
        applied = resources.applied(handle);
      })
      .onError(fail)
      .subscribe(keys.map((k) => tables[k]));
    resources.retain(name, handle);
    await wait(() => applied, name);
  };
  // Finish all placements before the crowd subscribes, so setup does not
  // measure quadratic bursts of new arrivals or leave old scopes behind.
  await subscribe("setup", [
    "ownCharacters",
    "ownWorldAdmission",
    "ownStationVisit",
    "ownAuthoredFlights",
    "ownShipPower",
    "ownAuthoredFlightPhysics",
  ]);
  return {
    c,
    actor,
    bytes,
    resources,
    async play(pilot: boolean) {
      if (pilot) await acquireNativePilot(c);
      else await c.reducers.setWalkFloor({ floorId: actor().shipId });
      const world = bindSharedWorld({
        connection: c,
        resources,
        onError: fail,
      });
      await subscribe("game", gameViewKeys());
      resources.remove("setup");
      await wait(
        () =>
          world.readiness.getSnapshot() &&
          (pilot || !shared || crewSight(c)?.ready === true) &&
          (pilot
            ? shipSight(c).stats.ready &&
              !!c.db.visibleShipMotion.shipId.find(actor().shipId)
            : c.db.currentInteriorCrew.count() >= BigInt(walkers)),
        "scene coverage",
      );
    },
  };
}
type Player = Awaited<ReturnType<typeof connect>>;
const walkers = scene === "space" ? 0 : scene === "mixed" ? n / 2 : n;
async function setup() {
  operator(
    "operator_set_starter_prefab",
    '"crowd-starter"',
    JSON.stringify(STARTER_PREFAB_ID),
    JSON.stringify(STARTER_CATALOG.revision),
    "false",
  );
  const players: Player[] = [];
  for (let i = 0; i < n; i += 10)
    players.push(
      ...(await Promise.all(
        Array.from({ length: 10 }, (_, j) => connect(i + j)),
      )),
    );
  const ids = players.map((p) => p.actor().id);
  if (new Set(ids).size !== n) throw Error("Missing identities");
  if (walkers) {
    const system = first(players[0]!.c.db.ownWorldAdmission.iter()).systemId;
    placeKeystone(
      operator,
      { x: 50000, y: 50000 },
      system,
      ids.slice(0, walkers),
    );
    for (const p of players.slice(0, walkers))
      await putAboard(operator, p, wait, "keystone-test", "atrium");
  }
  if (walkers < n)
    operator(
      "crowd_prepare",
      JSON.stringify(ids.slice(walkers)),
      ...STARTER_PILOT_POSE.approach.map(String),
    );
  operator("operator_set_area_passes", '"crowd-areas"', "true");
  if (shared) operator("operator_set_crew_passes", '"crowd-rooms"', "true");
  for (let i = 0; i < n; i += 10) {
    await Promise.all(
      players.slice(i, i + 10).map((p, j) => p.play(i + j >= walkers)),
    );
    console.info("Ready", i + 10);
  }
  return players;
}
let printed=false; async function metrics() {
  const raw = await (await fetch(endpoint)).text();
  if (!printed) {
    printed = true;
    console.log("NAMES",raw.split("\n").filter(l=>l.startsWith("# HELP ")).map(l=>l.split(" ")[2]).filter(x=>/reduce|read|write|insert|row|update|delete|scan|send|transact|client|latency|duration|index|table|serial|satn|bsatn/.test(x)).join(" "))
  }
  const views = new Set([...raw.matchAll(/\bview="(\w+)"/g)].map((m) => m[1]!));
  return { ...parseServerMetrics(raw, views), at: performance.now(), views };
}
// The operator alone watches the private step clock. Use server timestamps,
// independent of scheduling and decoding delays on the simulated clients.
function clock() {
  const proc = spawn(".tools/spacetime/spacetime", [
    "--root-dir=.tools/spacetime",
    "subscribe",
    "--server",
    host,
    "--yes",
    "--no-config",
    "--print-initial-update",
    database,
    "SELECT * FROM world_step",
  ]);
  let text = "";
  proc.stdout.on("data", (chunk) => {
    text += String(chunk);
  });
  return () => {
    proc.kill();
    const times = [
      ...new Set(
        [...text.matchAll(/"last"\s*:\s*"?(\d+)/g)].map((m) => Number(m[1])),
      ),
    ].sort((a, b) => a - b);
    return Math.max(0, ...times.slice(1).map((t, i) => (t - times[i]!) / 1000));
  };
}
async function run() {
  const players = await setup(),
    probe = players[0]!;
  await sleep(2000);
  let worst = 0,
    oldestPending = 0,
    stalePower = 0,
    peak = 0,
    inputs = 0,
    refused = 0,
    replies = 0;
  probe.c.db.ownSimulationStats.onUpdate((_ctx, _old, row) => {
    peak = Math.max(peak, row.peakMs);
  });
  const stopClock = clock(),
    before = await metrics(),
    bytes = probe.bytes.incomingPayloadBytes;
  let done = false;
  const moving = players.map(async ({ c, actor }, i) => {
    const pilot = i >= walkers,
      ship = actor().shipId,
      mid = actor().localY;
    let sent = 0,
      accepted = false,
      moved = false;
    const seen = () => {
      if (done) return;
      moved = true;
      if (!accepted) return;
      worst = Math.max(worst, performance.now() - sent);
      replies++;
      sent = 0;
      accepted = false;
    };
    if (pilot)
      c.db.visibleShipMotion.onUpdate((_ctx, a, b) => {
        if (b.shipId === ship && (a.x !== b.x || a.y !== b.y)) seen();
      });
    else
      c.db.ownCharacters.onUpdate((_ctx, a, b) => {
        if (a.localY !== b.localY) seen();
      });
    await sleep(i % 100);
    let sign = 1;
    while (!done) {
      if (Math.abs(actor().localY - mid) > 1)
        sign = actor().localY > mid ? -1 : 1;
      const now = performance.now();
      if (!sent) sent = now;
      inputs++;
      try {
        await c.reducers.setIntent({
          sequence: nextSequence(c),
          throttle: pilot ? 0.45 : 0,
          turn: pilot ? 0.2 : 0,
          dx: 0,
          dy: pilot ? 0 : sign * 0.65,
          sprint: false,
        });
        // Only count a changed position after a reducer reply. One outstanding
        // probe per player, never reset its clock on a heartbeat.
        if (sent) accepted = true;
      } catch (error) {
        if (!accepted) sent = 0;
        if (String(error).includes("power state is stale")) stalePower++;
        refused++;
      }
      await sleep(Math.max(0, 100 - (performance.now() - now)));
    }
    if (sent) oldestPending = Math.max(oldestPending, end - sent);
    return moved;
  });
  await sleep(60000);
  const end = performance.now();
  done = true;
  const after = await metrics(),
    pause = stopClock(),
    rx = probe.bytes.incomingPayloadBytes - bytes;
  const movement = await Promise.all(moving),
    active = movement.filter(Boolean).length;
  const seconds = (after.at - before.at) / 1000,
    step = histogramDeltas(before, after)[
      "spacetime_reducer_plus_query_duration_sec:step_world"
    ] as {
      valid: boolean;
      count: number;
      mean: number;
      p95Bucket: { upper: number | null };
    };
  if (!step?.valid || !step.count) throw Error("No world steps");
  const delta = (key: string) =>
    (after.counters[key] ?? 0) - (before.counters[key] ?? 0);
  const views = [...after.views]
    .map((view) => ({
      view,
      runs: delta("view_calls:" + view),
      ms: delta("view_total_time_usec:" + view) / 1000,
    }))
    .filter((v) => v.runs)
    .sort((a, b) => b.ms - a.ms);
  console.info("PROFILE",JSON.stringify({step:step.count,counters:Object.fromEntries(Object.keys(after.counters).filter(k=>k.includes("step_world")||k.includes("set_intent")).map(k=>[k,delta(k)])),times:Object.fromEntries(Object.entries(after.histograms).filter(([k])=>/step_world|set_intent|serialize/.test(k)).map(([k,h])=>[k,[h.count-(before.histograms[k]?.count??0),h.sum-(before.histograms[k]?.sum??0)]]))}))
  const result = {
    scene,
    n,
    shared,
    seconds,
    hz: step.count / seconds,
    pause: pause || peak,
    stepMs: step.mean * 1000,
    p95UpperMs:
      step.p95Bucket.upper === null ? null : step.p95Bucket.upper * 1000,
    viewMsPerStep: views.reduce((s, v) => s + v.ms, 0) / step.count,
    bytesPerSecond: rx / seconds,
    worst: replies ? worst : null,
    oldestPending,
    active,
    walkersMoved: movement.slice(0, walkers).filter(Boolean).length,
    pilotsMoved: movement.slice(walkers).filter(Boolean).length,
    stalePower,
    inputs,
    replies,
    refused,
  };
  console.info(
    "CROWD",
    JSON.stringify(result),
    JSON.stringify(views.slice(0, 8)),
  );
  console.info(
    "CREW",
    scene,
    n,
    JSON.stringify(
      views.filter((v) => /crew|combat_actions|active_effects/.test(v.view)),
    ),
  );
  const table = (row: (number | string | null)[]) =>
    "| " +
    row
      .map((x) => (typeof x === "number" ? +x.toFixed(2) : (x ?? "—")))
      .join(" | ") +
    " |\n";
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY!,
    "Timed over one minute. Pause, step and input delays in ms. Worst is the longest completed input to first changed own position after acknowledgement. Pending is a lower bound at cutoff. Bytes are compressed WebSocket payloads to player one. View totals include all reducers.\n\n" +
      table(Object.keys(result)) +
      table(Object.keys(result).map(() => "---")) +
      table(Object.values({ ...result, shared: String(shared) })) +
      "\n| View | Calls | Total ms |\n|---|---:|---:|\n" +
      views.map((v) => table([v.view, v.runs, v.ms])).join(""),
  );
  if (failed || !views.length || !active || !replies || (!pause && !peak))
    throw Error("Incomplete measurement");
  for (const p of players) {
    p.resources.dispose();
    p.c.disconnect();
  }
}
await run();
process.exit(0);
