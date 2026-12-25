/**
 * Six ships shoot at each other on a private server (#422): what the hits cost the server and what
 * they do to the ships. Not a test. `python3 scripts/ship_fight_measure.py` starts a throw-away
 * server and runs this; it refuses the live one.
 */
import { DbConnection, tables } from "../packages/net/src/generated";
import { spatialCell } from "../packages/sim/src/spatial-cells";
import { STARTER_CATALOG, STARTER_PREFAB_ID } from "./native-starter-smoke";
import { operatorCall, operatorSql } from "./smoke-operator";
import { takeSeat } from "./station-dock-smoke";
import { stationPlayer, type StationPlayer } from "./station-smoke";

const host = process.env.SIDEREAL_SMOKE_URL!,
  database = process.env.SIDEREAL_SMOKE_DATABASE!;
if (
  !database?.endsWith("-smoke") ||
  ["3100", "3200"].includes(new URL(host).port)
)
  throw Error("Needs a private server and a -smoke database");
const SHIPS = 6,
  SECONDS = Number(process.env.FIGHT_SECONDS ?? 40),
  /** Of the circle in which the ships lie, each with its guns to the one across. */
  RING_M = 45,
  GUNS = ["turret", "guns-a", "guns-b"];
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function wait(fn: () => boolean, message: string) {
  const end = Date.now() + 60_000;
  while (!fn()) {
    if (Date.now() > end) throw Error("Timeout: " + message);
    await sleep(25);
  }
}
async function client() {
  let token = "",
    ready = false;
  const connection = DbConnection.builder()
    .withUri(host)
    .withDatabaseName(database)
    .onConnect((c, _i, t) => {
      token = t;
      c.subscriptionBuilder()
        .onApplied(() => (ready = true))
        .subscribe([
          tables.ownCharacters,
          tables.ownShips,
          tables.ownStations,
          tables.ownAuthoredFlights,
          tables.ownAuthoredFlightPhysics,
          tables.ownShipPower,
          tables.ownConstructionLocation,
          tables.ownWorldAdmission,
          tables.ownGameShipAccess,
          tables.ownInteractions,
          tables.ownSimulationStats,
          tables.visibleShipMotion,
          tables.visibleShipMountTraces,
          tables.ownShipVoxelDamage,
        ]);
    })
    .build();
  await wait(() => ready, "connected");
  return { connection, token };
}
const sql = (query: string) => operatorSql(host, database, query);
const rows = (query: string) =>
  sql(query)
    .split("\n")
    .slice(2)
    .filter((line) => line.trim())
    .map((line) => line.split("|").map((v) => v.trim().replace(/"/g, "")));

/** Counters of this server, summed over their labels where the line matches. */
async function counters() {
  const text = await (await fetch(host + "/v1/metrics")).text();
  const sum = (name: string, label?: RegExp) =>
    text
      .split("\n")
      .filter(
        (l) =>
          l.startsWith(name) &&
          (l[name.length] === "{" || l[name.length] === " ") &&
          (!label || label.test(l)),
      )
      .reduce((n, l) => n + Number(l.slice(l.lastIndexOf(" ") + 1)), 0);
  /** The eight labels with the most rows, e.g. which table takes the writes. */
  const by = (name: string, label: string) => {
    const totals: Record<string, number> = {};
    for (const l of text.split("\n"))
      if (l.startsWith(name + "{")) {
        const key = new RegExp(`${label}="([^"]*)"`).exec(l)?.[1] ?? "?";
        totals[key] =
          (totals[key] ?? 0) + Number(l.slice(l.lastIndexOf(" ") + 1));
      }
    return totals;
  };
  const step = /"step_?world"/i,
    fire = /"fire_?ship_?mount_?at"/i,
    time = "spacetime_reducer_plus_query_duration_sec";
  return {
    steps: sum(time + "_count", step),
    stepS: sum(time + "_sum", step),
    shots: sum(time + "_count", fire),
    shotS: sum(time + "_sum", fire),
    inserted: sum("spacetime_num_rows_inserted_total"),
    deleted: sum("spacetime_num_rows_deleted_total"),
    logBytes: sum("spacetime_message_log_size_bytes"),
    tables: by("spacetime_num_rows_inserted_total", "table_name"),
    reducers: by("spacetime_num_rows_inserted_total", "reducer"),
  };
}

operatorCall(
  host,
  database,
  "operator_set_starter_prefab",
  JSON.stringify(`fight-${Date.now()}`),
  JSON.stringify(STARTER_PREFAB_ID),
  JSON.stringify(STARTER_CATALOG.revision),
  "false",
);
const players: StationPlayer[] = [];
for (let i = 0; i < SHIPS; i++)
  players.push(await stationPlayer(client, wait, `Fight ${i + 1}`));
for (const [i, p] of players.entries()) {
  const a = (i / SHIPS) * 2 * Math.PI,
    x = RING_M * Math.cos(a),
    y = -3000 + RING_M * Math.sin(a),
    heading = Math.atan2(Math.cos(a), -Math.sin(a)),
    cell = spatialCell({ x, y });
  sql(
    `UPDATE ship_world_motion SET x = ${x}, y = ${y}, heading = ${heading}, cell_x = ${cell.cellX}, cell_y = ${cell.cellY}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${p.actor().shipId}'`,
  );
}
await sleep(1500);
for (const p of players) await takeSeat(p);

const most = (
  now: Record<string, number>,
  then: Record<string, number>,
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(now)
      .map(([k, n]) => [k, n - (then[k] ?? 0)] as const)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12),
  );
/** When each ship fired its last accepted shot, seconds into the fight. */
const lastShotS = players.map(() => 0);
const refused = new Map<string, number>();
let shots = 0,
  serial = 0;
const before = await counters(),
  start = Date.now(),
  end = start + SECONDS * 1000;
await Promise.all(
  players.flatMap((p, i) =>
    GUNS.map(async (mountId, g) => {
      const shipId = p.actor().shipId;
      for (let n = 0; Date.now() < end; n++) {
        try {
          await p.c.reducers.fireShipMountAt({
            shipId,
            mountId,
            operationId: `fight-${start}-${++serial}`,
            // Not always on the same spot: a few metres to and fro along the other hull.
            localHeading: 0.04 * Math.sin(n * 0.7 + i + g),
          });
          shots++;
          lastShotS[i] = Math.round((Date.now() - start) / 1000);
        } catch (error) {
          const why = String((error as Error).message ?? error).slice(0, 60);
          refused.set(why, (refused.get(why) ?? 0) + 1);
        }
        await sleep(110);
      }
    }),
  ),
);
const after = await counters(),
  seconds = (Date.now() - start) / 1000;
const d: Record<string, number> = {};
for (const [k, v] of Object.entries(after))
  if (typeof v === "number") d[k] = v - (before[k as "steps"] ?? 0);
const cells = rows("SELECT ship_id, integrity FROM ship_voxel_damage"),
  parts = rows("SELECT ship_id, object_id, hp FROM ship_component_damage"),
  air = rows(
    "SELECT ship_id, compartment_id, pressure_kpa FROM prefab_compartment_atmosphere",
  );
console.log(
  JSON.stringify(
    {
      seconds: Math.round(seconds),
      shots,
      stepsPerSecond: +(d.steps! / seconds).toFixed(1),
      stepMs: +((1000 * d.stepS!) / d.steps!).toFixed(2),
      shotMs: +((1000 * d.shotS!) / d.shots!).toFixed(2),
      rowsInserted: d.inserted,
      rowsDeleted: d.deleted,
      logKB: Math.round(d.logBytes! / 1024),
      insertedByTable: most(after.tables, before.tables),
      insertedByReducer: most(after.reducers, before.reducers),
      lastShotS,
      hullRows: cells.length,
      hullHoles: cells.filter(([, n]) => Number(n) === 0).length,
      partsHit: parts.length,
      partsDestroyed: parts.filter(([, , hp]) => Number(hp) <= 0).length,
      roomsBelow60kPa: air.filter(([, , kpa]) => Number(kpa) < 60).length,
      refused: Object.fromEntries(refused),
    },
    null,
    1,
  ),
);
for (const p of players) p.c.disconnect();
process.exit(0);
