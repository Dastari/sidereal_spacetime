
import { ServerMessage } from "../node_modules/spacetimedb/src/sdk/client_api/types.ts";
import BinaryReader from "../node_modules/spacetimedb/src/lib/binary_reader.ts";
const wire = new Map(), reader=new BinaryReader(new Uint8Array());
let trackWire=false, frames=0,badFrames=0,wireBytes=0;
globalThis.__diagWire=(data,compressed)=>{
 if(!trackWire)return;
 ++frames; wireBytes+=compressed;
 try{
  reader.reset(data);
  while(reader.remaining>0){
   const msg=ServerMessage.deserialize(reader);
   const tx=msg.tag==='TransactionUpdate'?msg.value:msg.tag==='ReducerResult'&&msg.value.result.tag==='Ok'?msg.value.result.value.transactionUpdate:null;
   if(!tx) continue;
   let step=false;
   for(const q of tx.querySets)for(const t of q.tables) if(t.tableName==='crowd_frame'||t.tableName==='crowdFrame')step=true;
   for(const q of tx.querySets) for(const tab of q.tables){
    const k=(step?'W':'I')+'_'+tab.tableName;
    let v=wire.get(k);
    if(!v){v=[0,0,0,0];wire.set(k,v)}
    v[0]++;
    for(const r of tab.rows) if(r.tag==='PersistentTable'){
      for(const [i,rows] of [[1,r.value.inserts],[2,r.value.deletes]]){
        v[i]+=rows.sizeHint.tag==='RowOffsets'?rows.sizeHint.value.length:rows.rowsData.length/rows.sizeHint.value;
        v[3]+=rows.rowsData.byteLength;
      }
    }
   }
  }
 }catch{badFrames++}
};
function extra(raw) {
 const m=new Map(), names=new Map();
 for(const line of raw.split('\n')){
  const a=line.match(/^([a-z_0-9]+)(?:\{(.*)\})?\s+([\d.\-+eE]+)$/);
  if(!a)continue;
  const [,name,labels='',v]=a;
  if(!/^(view_|spacetime_(subscription|num_rows|num_bytes|websocket|reducer|.*query|.*view|.*transaction))/.test(name)||name.endsWith('_bucket')) continue;
  const tags=[...labels.matchAll(/(\w+)="([^"]*)"/g)];
  const dim=tags.filter(([,tag,value])=>/^(view|table|reducer|workload|module_function|operation|function|reducer_symbol)$/.test(tag)&&/^[a-zA-Z_]\w{0,76}$/.test(value)).map(([,tag,value])=>tag+':'+value).join(',');
  names.set(name,tags.map(x=>x[1]).join(','));
  const key=name+'/'+dim;
  m.set(key,(m.get(key)??0)+Number(v));
 }
 return {m,names};
}

/** One measured minute after admission. Aggregate results only. */
import { crewSight } from "../packages/net/src/crew-sight";
import { shipSight } from "../packages/net/src/ship-sight";
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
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
      await subscribe("game", [...gameViewKeys(),"crowdFrame"]);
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
async function metrics() {
  const raw = await (await fetch(endpoint)).text();
  const views = new Set([...raw.matchAll(/\bview="(\w+)"/g)].map((m) => m[1]!));
  // This server holds just the measured world. Count all queries and
  // mutations, including those made outside step_world.
  const rows = { scanned: 0, inserted: 0, deleted: 0 };
  for (const [, action, count] of raw.matchAll(
    /^spacetime_num_rows_(scanned|inserted|deleted)_total(?:\{.*\})?\s+([\d.e+\-]+)/gm,
  ))
    rows[action as keyof typeof rows] += Number(count);
  return {
    other:extra(raw), ...parseServerMetrics(raw, views),
    at: performance.now(),
    views,
    rows,
  };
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
  trackWire=true;let done = false;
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
  trackWire=false; const movement = await Promise.all(moving),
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
  const secondsSpent = (key: string) =>
    (after.histograms[key]?.sum ?? 0) - (before.histograms[key]?.sum ?? 0);
  const views = [...after.views]
    .map((view) => ({
      view,
      runs: delta("view_calls:" + view),
      ms: delta("view_total_time_usec:" + view) / 1000,
    }))
    .filter((v) => v.runs)
    .sort((a, b) => b.ms - a.ms);
  const perStep = {
    stepReducerMs:
      delta("reducer_wasm_time_usec:step_world") / 1000 / step.count,
    inputReducerMs:
      delta("reducer_wasm_time_usec:set_intent") / 1000 / step.count,
    inputWithQueriesMs:
      (secondsSpent("spacetime_reducer_plus_query_duration_sec:set_intent") *
        1000) /
      step.count,
    serializeMs:
      (secondsSpent("spacetime_websocket_serialize_secs:all") * 1000) /
      step.count,
    scanned: (after.rows.scanned - before.rows.scanned) / step.count,
    inserted: (after.rows.inserted - before.rows.inserted) / step.count,
    deleted: (after.rows.deleted - before.rows.deleted) / step.count,
  };
  const cpu =
    cpus()[0]?.model + " (" + availableParallelism() + " logical CPUs)";
  console.log("FRAMES",frames,badFrames,wireBytes,"steps",step.count,"window",before.at,after.at);
  console.log("EXTRAS",JSON.stringify(Object.fromEntries(after.other.names)));
  for (const [k,v] of after.other.m) {
    const dif=v-(before.other.m.get(k)??0);
    if(dif) console.log('DELTA',k,dif)
  }
  for(const [k,v] of wire)console.log('ROWS',k,JSON.stringify(v));
  console.info("PROFILE", cpu, JSON.stringify(perStep));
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
      "\n" +
      cpu +
      ". Per completed step. Reducer time is module execution. Input totals include every command in the interval. Serialization and row counts cover the whole server. Times may overlap and exclude network transit.\n\n" +
      table(Object.keys(perStep)) +
      table(Object.keys(perStep).map(() => "---")) +
      table(Object.values(perStep)) +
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
