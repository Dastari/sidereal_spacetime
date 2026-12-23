/**
 * Weapons and a plan station (#490) over real websockets. One fires at the Wharf
 * from 32 m: the shield takes it, One is warned and marked; with the generators
 * off the emitter behind that wall breaks. The stranger, who knows of no station,
 * fires in the same system and changes nothing. The station's guns stay silent
 * until they are switched on; then they hit One and nobody else.
 */
import assert from "node:assert/strict";
import { KEYSTONE_SERVICES } from "../packages/content/src/station-services";
import { tables } from "../packages/net/src/generated";
import { STATION_DEFENCE } from "../packages/sim/src/station-defence";
import { takeSeat } from "./station-dock-smoke";
import { isStaleShipPowerError } from "./smoke-phase";
import {
  placeKeystone,
  stationPlayer,
  type StationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];
const STATION = "keystone-test",
  TARGET = "emitter-13",
  GUNS = ["turret", "guns-a", "guns-b"] as const,
  /** On the arm that looks along the wall where One lies. */
  GUNS_IN_REACH = ["gun-4-laser", "gun-4-cannon", "gun-4-defence"];
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let serial = 0;

async function subscribeGuns(p: StationPlayer, wait: Wait) {
  let applied = false;
  p.c
    .subscriptionBuilder()
    .onApplied(() => (applied = true))
    .subscribe([
      tables.ownAuthoredFlights,
      tables.ownShipPower,
      tables.ownAuthoredFlightPhysics,
      tables.visibleShipMountTraces,
      tables.ownStationWarnings,
      tables.visibleShieldImpacts,
    ]);
  await wait(() => applied, "gun rows");
}
/** Ahead, and a little to the side if a rock lies in the way. A Wren's fixed
 * guns turn 12 degrees. */
function clearHeading(
  { x, y, heading }: { x: number; y: number; heading: number },
  rocks: readonly { x: number; y: number; radius: number }[],
) {
  const clear = [0, 0.18, -0.18].find((turn) => {
    const a = heading + turn,
      [dx, dy] = [-Math.sin(a), Math.cos(a)];
    return rocks.every((r) => {
      const ahead = (r.x - x) * dx + (r.y - y) * dy,
        aside = Math.abs((r.x - x) * dy - (r.y - y) * dx);
      return ahead < 0 || ahead > 60 || aside > r.radius + 2;
    });
  });
  assert(clear !== undefined, "rocks in every line of fire");
  return clear;
}
/** `volleys` rounds of every gun, as fast as the guns allow. */
async function fire(p: StationPlayer, volleys: number, localHeading = 0) {
  const shipId = p.actor().shipId;
  for (let i = 0; i < volleys; i++) {
    for (const mountId of GUNS)
      for (let tries = 0; ; tries++)
        try {
          await p.c.reducers.fireShipMountAt({
            shipId,
            mountId,
            operationId: `defence-smoke-${Date.now()}-${++serial}`,
            localHeading,
          });
          break;
        } catch (error) {
          // A late world step leaves the power of the ship stale for a moment. Firing
          // then answers with the general refusal of the helm.
          const waits =
            isStaleShipPowerError(error) ||
            /cooling|Current pilot control required/.test(String(error));
          if (!waits || tries > 40) throw error;
          await sleep(60);
        }
    await sleep(260);
  }
}

export async function stationDefenceSmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  sql: (query: string) => string,
) {
  const rows = (query: string) =>
    sql(query)
      .split("\n")
      .slice(2)
      .filter((line) => line.includes("|") || line.trim())
      .map((line) => line.split("|").map((v) => v.trim().replace(/"/g, "")));
  /** The station's fields. Nobody keeps count of them before the first visit or hit.
   * `growsAtMs`: when the sector hit last starts to charge again. */
  const field = () =>
    rows(
      "SELECT ship_id, charge_hp, capacity_hp, recharge_at_micros FROM shield_sector",
    )
      .filter(([id]) => id!.startsWith(`station:${STATION}/`))
      .reduce(
        ({ charge, capacity, growsAtMs }, [, hp, full, grows]) => ({
          charge: charge + Number(hp),
          capacity: capacity + Number(full),
          growsAtMs: Math.max(growsAtMs, Number(grows) / 1e3),
        }),
        { charge: 0, capacity: 0, growsAtMs: 0 },
      );
  const broken = () =>
    rows("SELECT station_id, kind, target_id FROM station_power_fault")
      .filter(([id, kind]) => id === STATION && kind === "broken")
      .map(([, , target]) => target);
  const fault = (targetId: string, present: boolean) =>
    operator(
      "operator_set_station_fault",
      ...[
        `defence-${Date.now()}-${++serial}`,
        STATION,
        "off",
        targetId,
        present,
      ].map((v) => JSON.stringify(v)),
    );

  const one = await stationPlayer(client, wait, "Guns One"),
    stranger = await stationPlayer(client, wait, "Guns Stranger");
  try {
    const motion = (p: StationPlayer) =>
      p.c.db.visibleShipMotion.shipId.find(p.actor().shipId)!;
    const start = motion(one),
      emitter = KEYSTONE_SERVICES.equipment.find(({ id }) => id === TARGET)!;
    const sizes = new Map(
        rows("SELECT id, radius FROM system_body WHERE kind = 'asteroid'").map(
          ([id, radius]) => [id, Number(radius)],
        ),
      ),
      aim = clearHeading(
        start,
        rows("SELECT body_id, x, y FROM body_world_motion").flatMap(
          ([id, x, y]) =>
            sizes.has(id)
              ? [{ x: Number(x), y: Number(y), radius: sizes.get(id)! }]
              : [],
        ),
      );
    // The guns point at the wall in front of the emitter, 32 m away.
    placeKeystone(
      operator,
      start,
      start.systemId,
      [one.actor().id],
      undefined,
      {
        at: [emitter.at[0] - 32 * Math.tan(aim), 170],
        heading: start.heading + Math.PI,
      },
    );
    await Promise.all([one, stranger].map((p) => subscribeGuns(p, wait)));
    await wait(
      () => one.c.db.visibleStations.count() === 1n,
      "the station is known",
    );
    await Promise.all([one, stranger].map(takeSeat));

    await fire(stranger, 2);
    assert.equal(stranger.c.db.ownStationWarnings.count(), 0n);
    // Untouched: full, or never counted yet when nobody has been aboard.
    const untouched = field();
    assert.equal(untouched.charge, untouched.capacity);

    await fire(one, 4, aim);
    const [trace] = [...one.c.db.visibleShipMountTraces.iter()].filter(
      ({ shipId }) => shipId === one.actor().shipId,
    );
    assert(trace?.hit, "the shot met no wall");
    assert(
      trace.distanceM > 28 && trace.distanceM < 36,
      `hit after ${trace.distanceM} m`,
    );
    const { charge: left, capacity: full, growsAtMs } = field(),
      late = Date.now() - growsAtMs;
    assert(full > 0, "the station has no field");
    // A hit always moves this time, however late the field is read.
    assert(
      growsAtMs > untouched.growsAtMs,
      `the field took no hit: ${left} of ${full}, shot at ${trace.distanceM} m`,
    );
    // On a busy computer the field may have charged again before it is read.
    assert(
      left < full || late > 0,
      `the field lost nothing: ${left} of ${full}, ${late} ms`,
    );
    assert.deepEqual(broken(), []);
    // The flash on the field, for those who know the station.
    const flashes = (p: StationPlayer) =>
      [...p.c.db.visibleShieldImpacts.iter()].filter(({ shipId }) =>
        shipId.startsWith(`station:${STATION}/`),
      );
    await wait(() => flashes(one).length > 0, "the field flashes");
    const [flash] = flashes(one);
    assert(Math.abs(flash!.localX - emitter.at[0]) < 4);
    assert.equal(flashes(stranger).length, 0);

    await wait(
      () => one.c.db.ownStationWarnings.count() === 1n,
      "the pilot is warned",
    );
    const [warning] = [...one.c.db.ownStationWarnings.iter()];
    assert.equal(warning!.stationId, STATION);
    // Nobody is told to fear guns that are switched off.
    assert.equal(warning!.armed, false);
    assert.equal(
      Number(warning!.untilMicros - warning!.markMicros) / 1e6,
      STATION_DEFENCE.attackerS,
    );
    assert.equal(stranger.c.db.ownStationWarnings.count(), 0n);

    const generators = KEYSTONE_SERVICES.equipment.filter(
      ({ component }) => component === "shield-generator.lg",
    );
    for (const { id } of generators) fault(id, true);
    assert.equal(field().charge, 0);
    for (let tries = 0; !broken().length; tries++) {
      assert(tries < 10, "nothing behind the wall breaks");
      await fire(one, 3, aim);
    }
    const [first] = [...one.c.db.ownStationWarnings.iter()];
    assert.equal(first!.hostileMicros, warning!.hostileMicros);
    for (const { id } of generators) fault(id, false);

    // One has been an attacker for longer than the warning, yet no gun has fired.
    const shots = () =>
        rows(
          "SELECT ship_id, mount_id, next_fire_micros FROM ship_weapon_cycle",
        ).filter(([id]) => id === `station:${STATION}`),
      hits = () =>
        ["shield_impact", "ship_component_damage"].flatMap((name) =>
          rows(`SELECT ship_id FROM ${name}`)
            .map(([id]) => id!)
            .filter((id) => !id.startsWith("station:")),
        );
    // Ships that an earlier part of the smoke test damaged.
    const before = new Set(hits()),
      victims = () => [...new Set(hits())].filter((id) => !before.has(id));
    await sleep(STATION_DEFENCE.warningS * 1000);
    assert.deepEqual(shots(), []);
    for (const id of GUNS_IN_REACH) fault(id, false);
    for (let tries = 0; !victims().length; tries++) {
      assert(tries < 60, "no gun of the station hits the attacker");
      await sleep(250);
    }
    // Waking the guns warned One again, and gave them the full time.
    const [last] = [...one.c.db.ownStationWarnings.iter()];
    assert.equal(last!.armed, true);
    assert(last!.hostileMicros > first!.hostileMicros);
    for (const id of GUNS_IN_REACH) fault(id, true);
    await sleep(300);
    const fired = JSON.stringify(shots());
    assert.deepEqual(victims(), [one.actor().shipId]);
    // Those who know the station see its shots.
    const seen = (p: StationPlayer) =>
      [...p.c.db.visibleShipMountTraces.iter()].filter(
        ({ shipId, hit }) => hit && shipId === `station:${STATION}`,
      ).length;
    await wait(() => seen(one) > 0, "the shots of the station are seen");
    assert.equal(seen(stranger), 0);
    await sleep(3000);
    assert.equal(JSON.stringify(shots()), fired, "a gun that is off fires");
    return {
      wallAtM: Math.round(trace.distanceM),
      fieldLost: Math.round(full - left),
      broken: broken(),
      stationShots: JSON.parse(fired).length,
    };
  } finally {
    for (const p of [one, stranger]) p.c.disconnect();
  }
}
