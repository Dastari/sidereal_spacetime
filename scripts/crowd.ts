/** One measured minute after admission. Aggregate results only. */
import {
  createIntentTransmitter,
  type MovementIntent,
} from "../apps/client/src/intent-transmitter";
import { movementProbe } from "./crowd-input";
import { atriumLanes, trafficPlan } from "./crowd-traffic";
import { crewSight } from "../packages/net/src/crew-sight";
import { shipSight } from "../packages/net/src/ship-sight";
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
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
  ![
    "atrium",
    "door",
    "mixed",
    "space",
    "hall",
    "battle",
    "port",
    "routes",
  ].includes(scene!)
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
    async play(pilot: boolean, nearby: number) {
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
            : c.db.currentInteriorCrew.count() >= BigInt(nearby)),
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
const traffic = trafficPlan(scene!, n);
const heartbeat = process.env.CROWD_HEARTBEAT === "true" && !!traffic;
const walkers =
  traffic?.walkers ??
  (scene === "space" || battle ? 0 : scene === "mixed" ? n / 2 : n);
async function setup() {
  // The capacity scenes deliberately run above the public default.
  if (n > 40) operator("operator_set_player_limit", '"crowd-limit"', String(n));
  operator(
    "operator_set_starter_prefab",
    '"crowd-starter"',
    JSON.stringify(scene === "battle" ? FIGHT_PREFAB_ID : STARTER_PREFAB_ID),
    JSON.stringify(STARTER_CATALOG.revision),
    "false",
  );
  const players: Player[] = [];
  for (let i = 0; i < n; i += 10)
    players.push(
      ...(await Promise.all(
        Array.from({ length: Math.min(10, n - i) }, (_, j) => connect(i + j)),
      )),
    );
  const ids = players.map((p) => p.actor().id);
  if (new Set(ids).size !== n) throw Error("Missing identities");
  if (traffic) {
    const system = first(players[0]!.c.db.ownWorldAdmission.iter()).systemId;
    const lanes = atriumLanes();
    for (const site of traffic.sites) {
      placeKeystone(
        operator,
        site,
        system,
        ids.slice(site.start, site.end),
        undefined,
        undefined,
        undefined,
        site.id,
      );
      const group = players.slice(site.start, site.end);
      for (const p of group)
        await putAboard(operator, p, wait, site.id, "atrium");
      // Give bystanders the same health so stray rounds cannot retire walkers.
      if (group.length > lanes.length) throw Error("Too few clear lanes");
      operator(
        "crowd_arm",
        JSON.stringify(ids.slice(site.start, site.end)),
        '"carbine"',
        JSON.stringify(lanes.slice(0, group.length).flat()),
      );
      await wait(
        () =>
          group.every(
            (p, i) =>
              p.actor().localX === lanes[i]![0] &&
              p.actor().localY === lanes[i]![1],
          ),
        "atrium lanes",
      );
    }
  } else if (walkers) {
    const system = first(players[0]!.c.db.ownWorldAdmission.iter()).systemId;
    placeKeystone(
      operator,
      { x: 50000, y: 50000 },
      system,
      ids.slice(0, walkers),
    );
    for (const p of players.slice(0, walkers))
      await putAboard(operator, p, wait, "keystone-test", "atrium");
    for (const [i, x] of throughDoor.entries())
      operatorSql(
        host,
        database,
        `UPDATE character SET local_x = ${x}.0, local_y = 64.0 WHERE id = '${ids[n - throughDoor.length + i]}'`,
      );
  }
  if (scene === "hall")
    operator("crowd_arm", JSON.stringify(ids), '"carbine"', "[]");
  if (battle) {
    // The rock field belongs to a station of this name.
    const system = first(players[0]!.c.db.ownWorldAdmission.iter()).systemId;
    placeKeystone(
      operator,
      { x: 0, y: 0 },
      system,
      [],
      undefined,
      undefined,
      undefined,
      "keystone",
    );
    operator("crowd_ring", JSON.stringify(ids), ...FIGHT_POSE.map(String));
  } else if (walkers < n)
    operator(
      "crowd_prepare",
      JSON.stringify(ids.slice(walkers)),
      ...STARTER_PILOT_POSE.approach.map(String),
      JSON.stringify(traffic?.positions.flat() ?? []),
    );
  operator("operator_set_area_passes", '"crowd-areas"', "true");
  // Rooms are shared by themselves; without them only on request.
  operator("operator_set_crew_passes", '"crowd-rooms"', String(shared));
  for (let i = 0; i < n; i += 10) {
    await Promise.all(
      players.slice(i, i + 10).map((p, j) => {
        const site = traffic?.sites.find(
          ({ start, end }) => i + j >= start && i + j < end,
        );
        return p.play(i + j >= walkers, site ? site.end - site.start : walkers);
      }),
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
    at: performance.now(),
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
    return { median: at(0.5), late: at(0.95), longest: gaps.at(-1) ?? 0 };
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
    replies = 0;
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
  const fight =
    scene === "hall"
      ? fightAshore(players.map((p) => p.c))
      : battle
        ? fightAboard(players.map((p) => p.c))
        : undefined;
  const hits = battle ? hitDelays(players.map((p) => p.c)) : undefined;
  if (fight) await sleep(3000);
  const stopClock = clock(),
    before = await metrics(),
    bytes = probe.bytes.incomingPayloadBytes,
    everybody = () =>
      players.reduce((sum, p) => sum + p.bytes.incomingPayloadBytes, 0),
    allBytes = everybody();
  const fights = traffic?.sites
    .filter((site) => site.shooting)
    .map(({ start, shooting }) =>
      fightAshore(players.slice(start, start + shooting).map((p) => p.c)),
    );
  told.clear();
  const motion = movementGaps(),
    responseMs: number[] = [];
  const periods = new Uint8Array(players.length);
  const helm = {
    sent: 0,
    accepted: 0,
    stalePower: 0,
    otherRefusals: 0,
    replies: 0,
  };
  let maxPending = 0,
    pendingAtCutoff = 0,
    stalledClients = 0;
  const acceptedPilots = new Set<number>();
  const start = performance.now();
  const moving = players.map(async ({ c, actor }, i) => {
    const pilot = i >= walkers,
      ship = actor().shipId,
      crossing = i >= n - throughDoor.length,
      mid = crossing ? 60 : actor().localY,
      reachM = crossing ? 5 : traffic ? 0.7 : 1;
    let moved = false,
      pending = 0;
    const response = movementProbe();
    const sample = motion.player();
    const seen = () => {
      if (done) return;
      moved = true;
      if (traffic)
        periods[i] =
          periods[i]! |
          (1 << Math.min(3, Math.floor((performance.now() - start) / 15000)));
      const delay = response.movement(performance.now());
      if (delay === undefined) return;
      responseMs.push(delay);
      worst = Math.max(worst, delay);
      if (pilot) helm.replies++;
      replies++;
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
    const send = async (intent: MovementIntent) => {
      if (done) return;
      const settle = response.sent(performance.now());
      maxPending = Math.max(maxPending, ++pending);
      if (pilot) helm.sent++;
      inputs++;
      try {
        await c.reducers.setIntent({ ...intent, sequence: nextSequence(c) });
        if (done) return;
        settle(true);
        if (pilot) {
          helm.accepted++;
          acceptedPilots.add(i);
        }
      } catch (error) {
        if (done) return;
        settle(false);
        if (String(error).includes("power state is stale")) {
          stalePower++;
          if (pilot) helm.stalePower++;
        } else if (pilot) helm.otherRefusals++;
        refused++;
        // Preserve the transmitter's own stale-power retry and backoff.
        if (heartbeat) throw error;
      } finally {
        if (!done) pending--;
      }
    };
    const transmitter = heartbeat
      ? createIntentTransmitter<DbConnection>({
          now: () => performance.now(),
          send: (_, intent) => send(intent),
          onError: () => {}, // Refusals are counted at the reducer boundary above.
          onStalled: () => {
            stalledClients++;
          },
        })
      : undefined;
    let sign = 1;
    while (!done) {
      if (Math.abs(actor().localY - mid) > reachM)
        sign = actor().localY > mid ? -1 : 1;
      const now = performance.now();
      const intent = {
        // In a fight to and fro, so that the ring keeps its shape.
        throttle: battle ? sway() : pilot ? 0.45 : 0,
        turn: pilot && !battle ? 0.2 : 0,
        dx: 0,
        dy: pilot ? 0 : sign * 0.65,
        sprint: false,
      };
      if (transmitter) {
        // App.tsx samples held controls every 50 ms. The production
        // transmitter decides whether to send, retry or defer this offer.
        transmitter.offer(c, intent, pilot);
        await sleep(50);
      } else {
        await send(intent);
        await sleep(Math.max(0, 100 - (performance.now() - now)));
      }
    }
    transmitter?.dispose();
    pendingAtCutoff += pending;
    oldestPending = Math.max(oldestPending, response.age(end));
    return moved;
  });
  await sleep(60000);
  const end = performance.now();
  done = true;
  const shots = fight?.stop();
  const firefights = fights?.map((f) => ({ ...f.stop() }));
  const after = await metrics(),
    gaps = stopClock(),
    rx = probe.bytes.incomingPayloadBytes - bytes,
    allRx = everybody() - allBytes;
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
  const cpu =
    cpus()[0]?.model + " (" + availableParallelism() + " logical CPUs)";
  console.info("PROFILE", cpu, JSON.stringify(perStep));
  const sustained = periods.reduce(
    (count, mask) => count + Number(mask === 15),
    0,
  );
  const result = {
    scene,
    waiting,
    ...(traffic && {
      inputMode: heartbeat ? "client" : "serial",
      maxPending,
      pendingAtCutoff,
      stalledClients,
      ports: traffic.sites.length,
      helmSent: helm.sent,
      helmAccepted: helm.accepted,
      helmStalePower: helm.stalePower,
      helmOtherRefusals: helm.otherRefusals,
      helmReplies: helm.replies,
      pilotsAccepted: acceptedPilots.size,
      pilotsSustained: periods.slice(walkers).filter((mask) => mask === 15)
        .length,
      sustained,
      shooters: traffic.fighters,
      shots: firefights!.reduce((sum, f) => sum + f.shots, 0),
    }),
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
    walkersMoved: movement.slice(0, walkers).filter(Boolean).length,
    pilotsMoved: movement.slice(walkers).filter(Boolean).length,
    stalePower,
    inputs,
    replies,
    refused,
  };
  const incomplete =
    failed ||
    (traffic &&
      (stalledClients > 0 ||
        sustained !== n ||
        !firefights?.length ||
        firefights.reduce((sum, f) => sum + f.shooters, 0) !==
          traffic.fighters)) ||
    !views.length ||
    !active ||
    !replies ||
    (!gaps.longest && !peak);
  if (windows) {
    const inputKey = "spacetime_reducer_plus_query_duration_sec:set_intent";
    appendFileSync(
      windows,
      JSON.stringify({
        incomplete,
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
  if (hits) console.info("HITS", n, JSON.stringify(hits()));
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
  if (firefights) console.info("TRAFFIC", JSON.stringify(firefights));
  const table = (row: (number | string | null)[]) =>
    "| " +
    row
      .map((x) => (typeof x === "number" ? +x.toFixed(2) : (x ?? "—")))
      .join(" | ") +
    " |\n";
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY!,
    "Timed over one minute. Pause, step and input delays in ms. Worst is the longest completed input to first changed own position after acknowledgement. Pending is a lower bound at cutoff. Motion gaps are wall time between successive changed own positions on each client. Border gaps end on a change of 200 m ship area. Lost counts own ship deletions. Bytes are compressed WebSocket payloads to player one. View totals include all reducers.\n\n" +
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
  if (!traffic && incomplete) throw Error("Incomplete measurement");
  return { ...result, incomplete };
}
const players = await setup();
const trial = await run(players);
const line: Awaited<ReturnType<typeof socket>>[] = [];
// A pair compares the minute above. The line of waiting people has its own run.
if (!traffic && n === 40 && !process.env.CROWD_BASE) {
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
if (traffic) {
  // Let disconnect reducers and outstanding calls settle before checking whether
  // personal views still wake up after everyone has left.
  await sleep(5000);
  const before = await metrics();
  await sleep(5000);
  const after = await metrics();
  const calls = [...after.views].flatMap((view) => {
    const key = "view_calls:" + view;
    const count = (after.counters[key] ?? 0) - (before.counters[key] ?? 0);
    return count > 0 ? [{ view, count }] : [];
  });
  const stepKey = "spacetime_reducer_plus_query_duration_sec:step_world";
  console.info(
    "AFTER_DISCONNECT",
    JSON.stringify({
      elapsedMs: after.at - before.at,
      steps:
        (after.histograms[stepKey]?.count ?? 0) -
        (before.histograms[stepKey]?.count ?? 0),
      queries: after.gauges.spacetime_active_queries ?? null,
      calls,
    }),
  );
}
// Keep disconnect evidence even if the world was too slow to sustain movement.
// Paired runs check every window together after both revisions have run twice.
if (trial.incomplete && !(process.env.CROWD_BASE && process.env.CROWD_WINDOWS))
  throw Error("Incomplete measurement");
process.exit(0);
