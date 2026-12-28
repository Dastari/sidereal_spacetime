/** One measured minute after admission. Aggregate results only. */
import { crewSight } from "../packages/net/src/crew-sight";
import { shipSight } from "../packages/net/src/ship-sight";
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { DbConnection, tables } from "../packages/net/src/generated";
import { gameViewKeys } from "../packages/net/src/game-subscriptions";
import { bindSharedWorld } from "../packages/net/src/bind-shared-world";
import { createConnectionResources } from "../packages/net/src/connection-resources";
import { byteCounters, distribution } from "./capacity-metrics";
import { movementGaps, serverProcess } from "./crowd-motion";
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
import { operatorCall, operatorSql } from "./smoke-operator";
import {
  FIGHT_PREFAB_ID,
  FIGHT_POSE,
  fightAboard,
  fightAshore,
  hitDelays,
} from "./crowd-fight";

const host = process.env.SIDEREAL_SMOKE_URL!,
  database = process.env.SIDEREAL_SMOKE_DATABASE!,
  endpoint = metricsEndpoint(host),
  n = Number(process.argv[2]),
  scene = process.argv[3],
  shared = process.env.SHARED === "true";
if (
  process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
  database !== "crowd-smoke" ||
  ![2, 12, 20, 40, 50, 60, 100, 200].includes(n) ||
  !["atrium", "door", "mixed", "space", "hall", "battle", "traffic"].includes(scene!)
)
  throw Error("Invalid runner or scene");
const operator = (name: string, ...args: string[]) =>
  operatorCall(host, database, name, ...args);
let failed = false;
function fail() {
  failed = true;
}
async function wait(check: () => boolean, what: string) {
  const end = Date.now() + 180000;
  while (!check()) {
    if (failed || Date.now() > end) throw Error("Failed waiting for " + what);
    await sleep(25);
  }
}
const first = <T>(rows: Iterable<T>) => [...rows][0]!;
async function socket() {
  let ready = false;
  const bytes = byteCounters(),
    resources = createConnectionResources();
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
  return { c, resources, bytes, subscribe };
}
async function connect(index: number) {
  const { c, resources, bytes, subscribe } = await socket();
  await c.reducers.enterLab({ name: "Load " + index });
  await c.reducers.claimInputControl({});
  const actor = () => first(c.db.ownCharacters.iter());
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
/** In the scene "door" the last four keep walking between the atrium and the lobby, so both rooms
 * have somebody arriving or leaving about once a second. */
const throughDoor = scene === "door" ? [129, 131, 134, 135] : [];
const battle = scene === "battle";
const traffic = scene === "traffic";
const walkers = scene === "space" || battle ? 0 : scene === "mixed" || traffic ? n / 2 : n;
const fighters = battle ? n : traffic ? 2 * Math.round(n / 12) : 0;
const firstFighter = n - fighters;
async function setup() {
  // The capacity scenes deliberately run above the public default.
  if (n > 40) operator("operator_set_player_limit", '"crowd-limit"', String(n));
  const players: Player[] = [];
  async function joinUntil(end: number, plan: string) {
    if (players.length === end) return;
    operator("operator_set_starter_prefab", JSON.stringify("crowd-starter-"+end),
             JSON.stringify(plan),JSON.stringify(STARTER_CATALOG.revision),"false");
    while(players.length < end){
      const i=players.length;
      players.push(...await Promise.all(Array.from({length:Math.min(10,end-i)},(_,j)=>connect(i+j))));
    }
  }
  await joinUntil(firstFighter,STARTER_PREFAB_ID);
  await joinUntil(n,FIGHT_PREFAB_ID);
  const ids = players.map((p) => p.actor().id);
  if (new Set(ids).size !== n) throw Error("Missing identities");
  if (walkers || fighters) {
    const station = fighters ? "keystone" : "keystone-test";
    const system = first(players[0]!.c.db.ownWorldAdmission.iter()).systemId;
    placeKeystone(
      operator,
      battle ? { x: 0, y: 0 } : { x: 50000, y: 50000 },
      system,
      ids.slice(0, walkers), undefined, undefined, undefined, station,
    );
    for (const p of players.slice(0, walkers))
      await putAboard(operator, p, wait, station, "atrium");
    for (const [i, x] of throughDoor.entries())
      operatorSql(
        host,
        database,
        `UPDATE character SET local_x = ${x}.0, local_y = 64.0 WHERE id = '${ids[n - throughDoor.length + i]}'`,
      );
  }
  if (scene === "hall") operator("crowd_arm", JSON.stringify(ids), '"carbine"');
  if (fighters)
    operator("crowd_ring", JSON.stringify(ids.slice(firstFighter)), ...FIGHT_POSE.map(String));
  if (walkers < firstFighter)
    operator("crowd_prepare", JSON.stringify(ids.slice(walkers, firstFighter)),
      ...STARTER_PILOT_POSE.approach.map(String),
    );
  operator("operator_set_area_passes", '"crowd-areas"', "true");
  // Rooms are shared by themselves; without them only on request.
  operator("operator_set_crew_passes", '"crowd-rooms"', String(shared));
  for (let i = 0; i < n; i += 10) {
    await Promise.all(
      players.slice(i, i + 10).map((p, j) => p.play(i + j >= walkers)),
    );
    console.info("Ready", i + 10);
  }
  return players;
}
/** Calls and time of every reducer with all it sets off, and the time of its own code (ms). */
function reducerTimes(raw: string) {
  const times: Record<string, { runs: number; ms: number; ownMs: number }> = {};
  for (const [, what, labels, value] of raw.matchAll(
    /^(spacetime_reducer_plus_query_duration_sec_count|spacetime_reducer_plus_query_duration_sec_sum|reducer_wasm_time_usec)\{(.*)\}\s+(\S+)/gm,
  )) {
    const name = /\breducer="(\w*)"/.exec(labels!)?.[1];
    if (!name) continue;
    const row = (times[name] ??= { runs: 0, ms: 0, ownMs: 0 });
    if (what!.endsWith("_count")) row.runs += Number(value);
    else if (what!.endsWith("_sum")) row.ms += Number(value) * 1000;
    else row.ownMs += Number(value) / 1000;
  }
  return times;
}
/** Where the time of the database goes, by its own counters: rows written by table, and what each command sets off. */
const LEDGER =
  /^(spacetime_num_rows_inserted_total|spacetime_num_rows_deleted_total|spacetime_txn_elapsed_time_sec_sum|spacetime_num_bytes_sent_to_clients_total|spacetime_num_delta_queries_evaluated|spacetime_num_delta_queries_matched|view_calls_triggered_by_reducer)\{(.*)\}\s+(\S+)/gm;
function ledger(raw: string) {
  const sums: Record<string, number> = {};
  for (const [, what, labels, value] of raw.matchAll(LEDGER)) {
    const label = (name: string) =>
      new RegExp(`\\b${name}="(\\w*)"`).exec(labels!)?.[1] ?? "";
    const key = [what, label("table_name"), label("reducer"), label("txn_type")]
      .filter(Boolean)
      .join(":");
    sums[key] = (sums[key] ?? 0) + Number(value);
  }
  return sums;
}
async function metrics() {
  const raw = await (await fetch(endpoint)).text();
  const times:Record<string,number>={};
  for (const [,name,fields,val] of raw.matchAll(/^([a-z0-9_]+)(?:\{(.*)\})?\s+([\d.e+\-]+)/gm)) {
    if (!/(_sum|_usec|_seconds_total|_time_micros|_time_ns|_index_rows_inserted_total|_index_rows_deleted_total|_rows_inserted_total|_rows_deleted_total)$/.test(name!) || /^(process|go)_/.test(name!))continue;
    const reducer=/\breducer="(\w*)"/.exec(fields??"")?.[1]??"";
    const txn=/\btxn_type="(\w*)"/.exec(fields??"")?.[1]??"";
    if (reducer && !["step_world","set_intent"].includes(reducer))continue;
    const abi=/\b(?:abi|abi_call|syscall|function_name|call)="(\w*)"/.exec(fields??"")?.[1]??"";
    const k=[name,reducer,txn,abi].filter(Boolean).join("/");
    times[k]=(times[k]??0)+Number(val);
  }
  const views = new Set([...raw.matchAll(/\bview="(\w+)"/g)].map((m) => m[1]!));
  // This server holds just the measured world. Count all queries and
  // mutations, including those made outside step_world.
  const rows = { scanned: 0, inserted: 0, deleted: 0 };
  for (const [, action, count] of raw.matchAll(
    /^spacetime_num_rows_(scanned|inserted|deleted)_total(?:\{.*\})?\s+([\d.e+\-]+)/gm,
  ))
    rows[action as keyof typeof rows] += Number(count);
  return {
    ...parseServerMetrics(raw, views),
    ...serverProcess(
      readFileSync(`/proc/${process.env.CROWD_SERVER_PID}/stat`, "utf8"),
      readFileSync(`/proc/${process.env.CROWD_SERVER_PID}/status`, "utf8"),
      Number(process.env.CROWD_CLOCK_HZ),
    ),
    at: performance.now(),times, client: process.cpuUsage(),
    reducers: reducerTimes(raw),
    ledger: ledger(raw),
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
    const gaps = times
      .slice(1)
      .map((t, i) => (t - times[i]!) / 1000)
      .sort((a, b) => a - b);
    const at = (part: number) => gaps[Math.floor(gaps.length * part)] ?? 0;
    return { median: at(0.5), late: at(0.95), longest: gaps.at(-1) ?? 0, times };
  };
}
async function run(players: Player[], waiting = 0) {
  const probe = players[0]!;
  await sleep(2000);
  let worst = 0,
    oldestPending = 0,
    stalePower = 0,
    peak = 0,
    inputs = 0,
    refused = 0,
    replies = 0,ack=0,grouped=0,repeats=0,changes=0,pending=0,refusedWalk=0,refusedFly=0;
  const latencies:number[]=[],walkLatencies:number[]=[],flyLatencies:number[]=[];
  probe.c.db.ownSimulationStats.onUpdate((_ctx, _old, row) => {
    peak = Math.max(peak, row.peakMs);
  });
  let done = false;
  // What one client is told, by table. A changed row comes as one update.
  const told = new Map<string, number>();
  for (const key of gameViewKeys()) {
    const heard = () => {
      if (!done) told.set(key, (told.get(key) ?? 0) + 1);
    };
    const table = probe.c.db[key] as unknown as Record<
      "onInsert" | "onDelete" | "onUpdate",
      ((listener: () => void) => void) | undefined
    >;
    table.onInsert?.(heard);
    table.onDelete?.(heard);
    table.onUpdate?.(heard);
  }
  const windows = process.env.CROWD_WINDOWS;
  const sway = () => (Math.floor(performance.now() / 1500) % 2 ? 0.15 : -0.15);
  const ring = players.slice(firstFighter).map((p)=>p.c);
  const fight =
    scene === "hall"
      ? fightAshore(players.map((p) => p.c))
      : fighters
        ? fightAboard(ring)
        : undefined;
  const hits = fighters ? hitDelays(ring) : undefined;
  if (fight) await sleep(3000);
  const stopClock = clock(),
    before = await metrics(),
    bytes = probe.bytes.incomingPayloadBytes,
    everybody = () =>
      players.reduce((sum, p) => sum + p.bytes.incomingPayloadBytes, 0),
    allBytes = everybody();
  told.clear();
  const motion = movementGaps(),
    responseMs: number[] = [];
  const sys = "/proc/" + process.env.CROWD_SERVER_PID + "/";
  let walks = 0, flights = 0;
  const samples: number[][] = [];
  let crewLost = 0, actorLost = 0;
  players.forEach(({c},i)=>{
    c.db.ownCharacters.onDelete(()=>{if(!done)actorLost++;});
    if(i<walkers)c.db.currentInteriorCrew.onDelete(()=>{if(!done)crewLost++;});
  });
  function sampleProcess() {
    const {cpuMs,rssMiB} = serverProcess(readFileSync(sys+"stat","utf8"),
      readFileSync(sys+"status","utf8"),Number(process.env.CROWD_CLOCK_HZ));
    const io = readFileSync(sys+"io","utf8");
    const written = Number(/^write_bytes:\s*(\d+)/m.exec(io)?.[1] ?? 0);
    samples.push([Math.round((performance.timeOrigin+performance.now())*1000),
      Math.round(cpuMs),Math.round(rssMiB),Math.round(written/1024), inputs,ack,refused,walks,flights]);
  }
  sampleProcess();
  const ticker = setInterval(sampleProcess,100);
  const last = players.map(()=>0), max = players.map(()=>0);
  const moving = players.map(async ({ c, actor }, i) => {
    const pilot = i >= walkers,
      ship = actor().shipId,
      crossing = i >= n - throughDoor.length,
      mid = crossing ? 60 : actor().localY,
      reachM = crossing ? 5 : 1;
    let sent = 0,
      accepted = false,
      moved = false;
    const sample = motion.player();
    const seen = () => {
      if (done) return;
      if(pilot) flights++; else walks++;
      const at = performance.now();
      if(last[i]) max[i] = Math.max(max[i]!,at-last[i]!);
      last[i] = at;
      moved = true;
      if (!accepted) return;
      const delay = performance.now() - sent;
      responseMs.push(delay);
      worst = Math.max(worst, delay);
      replies++;
      sent = 0;
      accepted = false;
    };
    if (pilot) {
      c.db.visibleShipMotion.onDelete((_ctx, row) => {
        if (!done && row.shipId === ship) motion.lost++;
      });
      c.db.visibleShipMotion.onUpdate((_ctx, a, b) => {
        if (done || b.shipId !== ship || (a.x === b.x && a.y === b.y)) return;
        sample.flight(performance.now(), a, b);
        seen();
      });
    } else
      c.db.ownCharacters.onUpdate((_ctx, a, b) => {
        if (!done && a.localY !== b.localY) {
          sample.walk(performance.now());
          seen();
        }
      });
    await sleep(i % 100);
    let sign = 1, previous=0;
    while (!done) {
      if (Math.abs(actor().localY - mid) > reachM)
        sign = actor().localY > mid ? -1 : 1;
      const now = performance.now();
      if (!sent) sent = now;
      inputs++;
      try {
        await c.reducers.setIntent({
          sequence: nextSequence(c),
          // In a fight to and fro, so that the ring keeps its shape.
          throttle: i >= firstFighter ? sway() : pilot ? 0.45 : 0,
          turn: pilot && i < firstFighter ? 0.2 : 0,
          dx: 0,
          dy: pilot ? 0 : sign * 0.65,
          sprint: false,
        });
        // Only count a changed position after a reducer reply. One outstanding
        // probe per player, never reset its clock on a heartbeat.
        const cost=performance.now()-now;
        latencies.push(cost);(pilot?flyLatencies:walkLatencies).push(cost);
        ack++;
        if(accepted){grouped++; if(previous===sign)repeats++;else changes++}
        previous=sign;
        if (sent) accepted = true;
      } catch (error) {
        if (!accepted) sent = 0;
        if (String(error).includes("power state is stale")) stalePower++;
        refused++; if(pilot)refusedFly++;else refusedWalk++;
      }
      await sleep(Math.max(0, 100 - (performance.now() - now)));
    }
    if(accepted) pending++;
    if (sent) oldestPending = Math.max(oldestPending, end - sent);
    return moved;
  });
  await sleep(180000);
  const end = performance.now();
  done = true;
  const shots = fight?.stop();
  const after = await metrics(),
    gaps = stopClock(),
    rx = probe.bytes.incomingPayloadBytes - bytes,
    allRx = everybody() - allBytes;
  clearInterval(ticker);
  sampleProcess();
  writeFileSync(process.env.TRACE_FILE!,JSON.stringify(samples));
  const passViews = ["own_area_passes","area_ship_motion","area_ship_exhaust","area_ship_wounds","area_ship_shots"];
  const byName = (name:string) => {
    const calls = "view_calls:"+name, cost = "view_total_time_usec:"+name;
    return [(after.counters[calls]??0)-(before.counters[calls]??0),
            Math.round(((after.counters[cost]??0)-(before.counters[cost]??0))/1000)];
  }
  console.info("PASSVIEWS",JSON.stringify(Object.fromEntries(passViews.map(name=>[name,byName(name)]))));
  const tails:Record<string,unknown>={};
  for(const [k,v] of Object.entries(after.histograms)){
    if (!/^(spacetime_reducer|spacetime_scheduled|spacetime_request)/.test(k))continue;
    const prior = before.histograms[k], num = v.count-(prior?.count??0);
    tails[k]=Object.fromEntries(Object.entries(v.buckets).filter(([b])=>Number(b)>=0.25).map(([b,c])=>[b,num-c+(prior?.buckets[b]??0)]));
  }
  const first = performance.timeOrigin + before.at;
  const top = gaps.times.slice(1).map((t,i)=>[Math.round(gaps.times[i]!/1000-first),
    Math.round((t-gaps.times[i]!)/1000)]).sort((a,b)=>b[1]!-a[1]!).slice(0,5);
  const byRole=(from:number,to:number)=>({
    slow:max.slice(from,to).filter(t=>t>1500).length,
    silent:last.slice(from,to).filter(t=>end-t>5000).length,
    peak:Math.round(Math.max(0,...max.slice(from,to)))
  });
  console.info("CLOCK",JSON.stringify({peak,count:gaps.times.length,top,crewLost,actorLost,walk:byRole(0,walkers),fly:byRole(walkers,n),tails}));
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
    serverCpuMs: (after.cpuMs - before.cpuMs) / step.count,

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
  const callers=availableParallelism();
  const clientCpuSeconds=((after.client.user-before.client.user)+(after.client.system-before.client.system))/1e6;
  console.info("TIMING",JSON.stringify(Object.fromEntries(Object.keys(after.times).map(k=>[k,after.times[k]-(before.times[k]??0)]).filter(([,v])=>v))));
  console.info("PLAYER",JSON.stringify({callers,clientCpuSeconds,clientShare:clientCpuSeconds/(seconds*callers),serverShare:(after.cpuMs-before.cpuMs)/1000/(seconds*callers),ack,grouped,repeats,changes,pending,refusedWalk,refusedFly,rate:inputs/n/seconds,ackP95:distribution(latencies).p95,walkP95:distribution(walkLatencies).p95,flyP95:distribution(flyLatencies).p95}));
  const cpu =
    cpus()[0]?.model + " (" + availableParallelism() + " logical CPUs)";
  console.info("PROFILE", cpu, JSON.stringify(perStep));
  const result = {
    scene,
    waiting,
    lineCalls: delta("view_calls:own_player_place"),
    n,
    shared,
    seconds,
    serverRssMiB: after.rssMiB,
    activeQueries: after.gauges.spacetime_active_queries ?? null,
    hz: step.count / seconds,
    pause: gaps.longest || peak,
    stepMs: step.mean * 1000,
    p95UpperMs:
      step.p95Bucket.upper === null ? null : step.p95Bucket.upper * 1000,
    viewMsPerStep: views.reduce((s, v) => s + v.ms, 0) / step.count,
    bytesPerSecond: rx / seconds,
    meanBytesPerSecond: allRx / seconds / players.length,
    rowsPerSecond: [...told.values()].reduce((a, b) => a + b, 0) / seconds,
    inputP95Ms: distribution(responseMs).p95,
    worst: replies ? worst : null,
    ...motion.summary(),
    oldestPending,
    active,
    walkers, fighters, solo:firstFighter-walkers, fightersMoved:movement.slice(firstFighter).filter(Boolean).length,
    walkersMoved: movement.slice(0, walkers).filter(Boolean).length,
    pilotsMoved: movement.slice(walkers).filter(Boolean).length,
    stalePower,
    inputs,
    replies,
    refused,
  };
  if (windows) {
    const inputKey = "spacetime_reducer_plus_query_duration_sec:set_intent";
    appendFileSync(
      windows,
      JSON.stringify({
        start: Math.round((performance.timeOrigin + before.at) * 1000),
        end: Math.round((performance.timeOrigin + after.at) * 1000),
        n,
        scene,
        waiting,
        pilots: n - walkers,
        steps: step.count,
        inputs:
          (after.histograms[inputKey]?.count ?? 0) -
          (before.histograms[inputKey]?.count ?? 0),
        views: views.reduce((sum, v) => sum + v.runs, 0),
        inputMs: perStep.inputReducerMs,
        viewMs: result.viewMsPerStep,
        // What a pair of runs is judged by (crowd.py).
        hz: result.hz,
        medianGapMs: gaps.median,
        lateGapMs: gaps.late,
        pauseMs: result.pause,
        inputP95Ms: result.inputP95Ms ?? 0,
        stepMs: result.stepMs,
        stepOwnMs: perStep.stepReducerMs,
        serverCpuMs: perStep.serverCpuMs,
      }) + "\n",
    );
  }
  console.info(
    "CROWD",
    JSON.stringify(result),
    JSON.stringify(views.slice(0, 16)),
  );
  console.info(
    "CREW",
    scene,
    n,
    JSON.stringify(
      views.filter((v) => /crew|combat_actions|active_effects/.test(v.view)),
    ),
  );
  const reducers = Object.entries(after.reducers)
    .map(([reducer, t]) => {
      const old = before.reducers[reducer];
      return {
        reducer,
        runs: t.runs - (old?.runs ?? 0),
        ms: t.ms - (old?.ms ?? 0),
        ownMs: t.ownMs - (old?.ownMs ?? 0),
      };
    })
    .filter((t) => t.runs)
    .sort((a, b) => b.ms - a.ms);
  if (hits) console.info("HITS", fighters, JSON.stringify(hits()));
  console.info("REDUCERS", JSON.stringify(reducers.slice(0, 12)));
  const written = (key: string) =>
    (after.ledger[key] ?? 0) - (before.ledger[key] ?? 0);
  const tables: Record<string, number> = {},
    other: Record<string, number> = {};
  for (const key of Object.keys(after.ledger)) {
    const amount = written(key);
    if (!amount) continue;
    const table = /^spacetime_num_rows_\w+:(\w+)/.exec(key)?.[1];
    if (table) tables[table] = (tables[table] ?? 0) + amount;
    else other[key] = amount;
  }
  console.info(
    "TABLES",
    step.count,
    JSON.stringify(
      Object.entries(tables)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 40),
    ),
  );
  console.info("LEDGER", JSON.stringify(other));
  console.info(
    "VIEWS",
    JSON.stringify(
      views.slice(0, 40).map((v) => ({
        ...v,
        ownMs: delta("view_call_time_usec:" + v.view) / 1000,
        written: tables[v.view] ?? 0,
      })),
    ),
  );
  if (shots) console.info("SHOTS", JSON.stringify(shots));
  const table = (row: (number | string | null)[]) =>
    "| " +
    row
      .map((x) => (typeof x === "number" ? +x.toFixed(2) : (x ?? "—")))
      .join(" | ") +
    " |\n";
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY!,
    "Timed over three minutes. Pause, step and input delays in ms. Worst is the longest completed input to first changed own position after acknowledgement. Pending is a lower bound at cutoff. Motion gaps are wall time between successive changed own positions on each client. Border gaps end on a change of 200 m ship area. Lost counts own ship deletions. Bytes are compressed WebSocket payloads to player one. View totals include all reducers.\n\n" +
      table(Object.keys(result)) +
      table(Object.keys(result).map(() => "---")) +
      table(Object.values({ ...result, shared: String(shared) })) +
      "\n" +
      cpu +
      ". Per completed step. CPU sums user and system time on all server threads, excluding clients. RSS is server memory at cutoff. Reducer time is module execution. Input totals include every command in the interval. Serialization and row counts cover the whole server. Times may overlap and exclude network transit.\n\n" +
      table(Object.keys(perStep)) +
      table(Object.keys(perStep).map(() => "---")) +
      table(Object.values(perStep)) +
      "\n| View | Calls | Total ms |\n|---|---:|---:|\n" +
      views.map((v) => table([v.view, v.runs, v.ms])).join("") +
      "\n| Reducer | Calls | Total ms | Own code ms |\n|---|---:|---:|---:|\n" +
      reducers.map((v) => table([v.reducer, v.runs, v.ms, v.ownMs])).join("") +
      "\n| Rows player one was told of | Per step |\n|---|---:|\n" +
      [...told]
        .sort((a, b) => b[1] - a[1])
        .map(([key, rows]) => table([key, rows / step.count]))
        .join(""),
  );
  if (
    failed ||
    !views.length ||
    !active || (traffic && (!shots?.shots || !result.fightersMoved || !result.walkersMoved || result.pilotsMoved<=result.fightersMoved)) ||
    !replies ||
    (!gaps.longest && !peak)
  )
    throw Error("Incomplete measurement");
  return result;
}
const players = await setup();
await run(players);
const line: Awaited<ReturnType<typeof socket>>[] = [];
// A pair compares the minute above. The line of waiting people has its own run.
if (n === 40 && !process.env.CROWD_BASE) {
  // Same process, accounts, subscriptions and server, only the line changes.
  for (let i = 0; i < 20; i++) {
    const waiter = await socket();
    await waiter.subscribe("line", ["ownPlayerPlace"]);
    line.push(waiter);
  }
  const position = (index: number) =>
    line[index]!.c.db.ownPlayerPlace.id.find("own");
  await wait(
    () =>
      line.every(
        (_, i) => position(i)?.place === i + 1 && position(i)?.total === 20,
      ),
    "private FIFO",
  );
  const after = await run(players, line.length);
  if (after.lineCalls) throw Error("Idle waiting view ran during play");
  await players[0]!.c.reducers.signOutGame({});
  await wait(
    () => !position(0) && position(1)?.place === 1 && position(1)?.total === 19,
    "automatic promotion",
  );
  await line[0]!.c.reducers.enterLab({ name: "New player" });
  console.info("Promoted the first waiting player on sign-out");
}
for (const p of [...players, ...line]) {
  p.resources.dispose();
  p.c.disconnect();
}
process.exit(0);
