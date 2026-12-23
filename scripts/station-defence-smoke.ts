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
/** `volleys` rounds of every gun, straight ahead, as fast as the guns allow. */
async function fire(p: StationPlayer, volleys: number) {
  const shipId = p.actor().shipId;
  for (let i = 0; i < volleys; i++) {
    for (const mountId of GUNS)
      for (let tries = 0; ; tries++)
        try {
          await p.c.reducers.fireShipMountAt({
            shipId,
            mountId,
            operationId: `defence-smoke-${Date.now()}-${++serial}`,
            localHeading: 0,
          });
          break;
        } catch (error) {
          const waits =
            isStaleShipPowerError(error) || /cooling/.test(String(error));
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
  /** The station's fields. Nobody keeps count of them before the first hit. */
  const field = () =>
    rows("SELECT ship_id, charge_hp, capacity_hp FROM shield_sector")
      .filter(([id]) => id!.startsWith(`station:${STATION}/`))
      .reduce(
        ({ charge, capacity }, [, hp, full]) => ({
          charge: charge + Number(hp),
          capacity: capacity + Number(full),
        }),
        { charge: 0, capacity: 0 },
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
    // The nose points at the wall in front of the emitter.
    placeKeystone(
      operator,
      start,
      start.systemId,
      [one.actor().id],
      undefined,
      { at: [emitter.at[0], 170], heading: start.heading + Math.PI },
    );
    await Promise.all([one, stranger].map((p) => subscribeGuns(p, wait)));
    await wait(
      () => one.c.db.visibleStations.count() === 1n,
      "the station is known",
    );
    await Promise.all([one, stranger].map(takeSeat));

    await fire(stranger, 2);
    assert.equal(stranger.c.db.ownStationWarnings.count(), 0n);
    assert.deepEqual(field(), { charge: 0, capacity: 0 });

    await fire(one, 4);
    const [trace] = [...one.c.db.visibleShipMountTraces.iter()].filter(
      ({ shipId }) => shipId === one.actor().shipId,
    );
    assert(trace?.hit, "the shot met no wall");
    assert(
      trace.distanceM > 15 && trace.distanceM < 45,
      `hit after ${trace.distanceM} m`,
    );
    const { charge: left, capacity: full } = field();
    assert(full > 0, "the station has no field");
    if (left >= full) {
      const now = motion(one),
        other = motion(stranger);
      throw Error(
        `the field lost nothing: ${JSON.stringify({
          moved: [
            now.x - start.x,
            now.y - start.y,
            now.heading - start.heading,
          ],
          stranger: Math.hypot(other.x - now.x, other.y - now.y),
          traces: rows("SELECT * FROM ship_mount_trace"),
          sectors: rows("SELECT * FROM shield_sector"),
          damaged: rows("SELECT * FROM ship_component_damage"),
          now: Date.now(),
        })}`,
      );
    }
    assert.deepEqual(broken(), []);
    // The flash on the field, for those who know the station.
    const flashes = (p: StationPlayer) =>
      [...p.c.db.visibleShieldImpacts.iter()].filter(({ shipId }) =>
        shipId.startsWith(`station:${STATION}/`),
      );
    await wait(() => flashes(one).length > 0, "the field flashes");
    const [flash] = flashes(one);
    assert(Math.abs(flash!.localX - emitter.at[0]) < 8);
    assert.equal(flashes(stranger).length, 0);

    await wait(
      () => one.c.db.ownStationWarnings.count() === 1n,
      "the pilot is warned",
    );
    const [warning] = [...one.c.db.ownStationWarnings.iter()];
    assert.equal(warning!.stationId, STATION);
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
      await fire(one, 3);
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
      assert(tries < 40, "no gun of the station hits the attacker");
      await sleep(250);
    }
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
