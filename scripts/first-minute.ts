/** One player signs in as the game does: see first_minute.py. Times end where the page has every row it
 * waits for. Files, models and drawing are not in them. */
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { bindSharedWorld } from "../packages/net/src/bind-shared-world";
import { createConnectionResources } from "../packages/net/src/connection-resources";
import { crewSight } from "../packages/net/src/crew-sight";
import { gameViewKeys } from "../packages/net/src/game-subscriptions";
import { DbConnection, tables } from "../packages/net/src/generated";
import { shipSight } from "../packages/net/src/ship-sight";
import { byteCounters } from "./capacity-metrics";
import { meteredWebSocket } from "./capacity-transport";
import { STARTER_CATALOG, STARTER_PREFAB_ID } from "./native-starter-smoke";
import { operatorCall } from "./smoke-operator";
import { placeKeystone, putAboard } from "./station-smoke";

const host = process.env.SIDEREAL_SMOKE_URL!,
  database = process.env.SIDEREAL_SMOKE_DATABASE!,
  file = process.env.TOKEN_FILE!,
  [what, after = ""] = process.argv.slice(2);
if (
  !database?.endsWith("-smoke") ||
  ["3100", "3200"].includes(new URL(host).port)
)
  throw Error("Needs a private server and a -smoke database");

/** Totals of the server so far: views and reducers (runs, ms) and what subscribing cost. */
async function totals() {
  const raw = await (await fetch(host + "/v1/metrics")).text(),
    out: Record<string, { runs: number; ms: number }> = {};
  const add = (key: string, part: "runs" | "ms", value: number) => {
    (out[key] ??= { runs: 0, ms: 0 })[part] += value;
  };
  for (const [, name, labels, value] of raw.matchAll(
    /^(\w+)\{(.*)\}\s+([\d.e+-]+)$/gm,
  )) {
    const label = (key: string) =>
      new RegExp(`\\b${key}="([^"]*)"`).exec(labels!)?.[1];
    if (name === "view_calls") add("view " + label("view"), "runs", +value!);
    if (name === "view_total_time_usec")
      add("view " + label("view"), "ms", +value! / 1000);
    if (name === "spacetime_reducer_plus_query_duration_sec_count")
      add("reducer " + label("reducer"), "runs", +value!);
    if (name === "spacetime_reducer_plus_query_duration_sec_sum")
      add("reducer " + label("reducer"), "ms", +value! * 1000);
    if (name === "spacetime_subscription_compile_time_sec_sum")
      add("compiling queries", "ms", +value! * 1000);
    if (name === "spacetime_subscription_compile_time_sec_count")
      add("compiling queries", "runs", +value!);
  }
  return out;
}
type Totals = Awaited<ReturnType<typeof totals>>;
const dearest = (now: Totals, then: Totals, kind: string) =>
  Object.entries(now)
    .filter(([key]) => key.startsWith(kind))
    .map(([key, t]) => ({
      key: key.slice(kind.length).trim(),
      runs: t.runs - (then[key]?.runs ?? 0),
      ms: +(t.ms - (then[key]?.ms ?? 0)).toFixed(1),
    }))
    .filter((t) => t.runs)
    .sort((a, b) => b.ms - a.ms);
const sum = (rows: { runs: number; ms: number }[]) => ({
  runs: rows.reduce((n, r) => n + r.runs, 0),
  ms: Math.round(rows.reduce((n, r) => n + r.ms, 0)),
});

async function until(check: () => boolean, message: string) {
  const end = Date.now() + 15_000;
  while (!check()) {
    if (Date.now() > end) throw Error("Timeout: " + message);
    await sleep(2);
  }
}
const operator = (name: string, ...args: string[]) =>
  operatorCall(host, database, name, ...args);
// As in the live game.
if (what === "new") {
  operator(
    "operator_set_starter_prefab",
    '"first-starter"',
    JSON.stringify(STARTER_PREFAB_ID),
    JSON.stringify(STARTER_CATALOG.revision),
    "false",
  );
}
const before = await totals(),
  bytes = byteCounters(),
  start = performance.now(),
  marks: Record<string, number> = {};
const mark = (name: string) => {
  marks[name] = Math.round(performance.now() - start);
};
const resources = createConnectionResources();
let token = "",
  lineApplied = false,
  gameApplied = false;
const fail = (_: unknown, error?: unknown) => {
  if (error) throw error;
};
const c = DbConnection.builder()
  .withUri(host)
  .withDatabaseName(database)
  .withToken(what === "new" ? undefined : readFileSync(file, "utf8"))
  .withWSFn(meteredWebSocket(bytes))
  .onConnect((_c, _id, given) => {
    token = given;
  })
  .onConnectError(fail)
  .build();
await until(() => !!token, "connected");
mark("connected");
if (what === "new") writeFileSync(file, token, { mode: 0o600 });
const line = c
  .subscriptionBuilder()
  .onApplied(() => {
    lineApplied = true;
  })
  .subscribe(tables.ownPlayerPlace);
resources.retain("line", line);
await until(() => lineApplied, "line");
resources.applied(line);
mark("line");
resources.remove("line");
const world = bindSharedWorld({
  connection: c,
  resources,
  onError: (message) => {
    throw Error(message);
  },
});
const game = c
  .subscriptionBuilder()
  .onApplied(() => {
    gameApplied = resources.applied(game);
  })
  .onError(fail)
  .subscribe(gameViewKeys().map((key) => tables[key]));
resources.retain("game", game);
const roster = c
  .subscriptionBuilder()
  .onApplied(() => void resources.applied(roster))
  .subscribe(tables.ownRosterEquipment);
resources.retain("roster", roster);
await until(() => gameApplied, "game");
mark("lists");
const actor = () => [...c.db.ownCharacters.iter()][0]!;
if (!actor()?.connected) {
  await c.reducers.enterLab({ name: "First" });
  mark("entered");
}
await until(
  () => !!actor()?.connected && world.readiness.getSnapshot(),
  "world",
);
const claimed = c.reducers.claimInputControl({});
await until(() => {
  const { shipId } = actor();
  return c.db.ownStationVisit.count()
    ? !!c.db.currentInteriorCrew.characterId.find(actor().id)
    : !!c.db.visibleShipMotion.shipId.find(shipId);
}, "standing");
await claimed;
mark("standing");
// The world has its secret only after a step with somebody in the game.
if (what === "new") {
  await sleep(300);
  operator("operator_set_area_passes", '"first-areas"', "true");
}
const shared = () =>
  c.db.ownStationVisit.count()
    ? !!crewSight(c)?.ready
    : shipSight(c).stats.ready;
for (let i = 0; i < 500 && !shared(); i++) await sleep(10);
if (shared()) mark("shared lists");
const entered = await totals(),
  enteredBytes = bytes.incomingPayloadBytes;
if (what === "go-to-station") {
  placeKeystone(
    operator,
    { x: 50000, y: 50000 },
    [...c.db.ownWorldAdmission.iter()][0]!.systemId,
    [actor().id],
  );
  await putAboard(operator, { c, actor }, until, "keystone-test", "atrium");
} else {
  await sleep(+process.env.SECONDS! * 1000);
  const later = await totals();
  for (const [when, now, then] of [
    ["until standing", entered, before],
    [`the next ${process.env.SECONDS} s`, later, entered],
  ] as const) {
    const views = dearest(now, then, "view"),
      reducers = dearest(now, then, "reducer");
    console.info(
      `\n## ${what} ${after}: ${when}`,
      JSON.stringify({
        ...(then === before && { marks }),
        kB: Math.round(
          (then === before
            ? enteredBytes
            : bytes.incomingPayloadBytes - enteredBytes) / 1024,
        ),
        views: sum(views),
        compiling: dearest(now, then, "compiling")[0],
      }),
    );
    for (const { key, runs, ms } of [
      ...views.slice(0, 14),
      ...reducers.slice(0, 6),
    ])
      console.info(
        `${key.padEnd(34)} ${String(runs).padStart(6)} ${ms.toFixed(1).padStart(9)} ms`,
      );
  }
}
resources.dispose();
c.disconnect();
await sleep(300);
process.exit(0);
