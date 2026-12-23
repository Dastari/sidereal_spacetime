/**
 * Weapons and a plan station (#490) over real websockets. One fires at the Wharf
 * from 32 m: the shield takes it, One is warned and marked; with the generators
 * off the emitter behind that wall breaks. The stranger, who knows of no station,
 * fires in the same system and changes nothing.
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
  GUNS = ["turret", "guns-a", "guns-b"] as const;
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
    assert(left < full, `the field lost nothing: ${left} of ${full}`);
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
    return {
      wallAtM: Math.round(trace.distanceM),
      fieldLost: Math.round(full - left),
      broken: broken(),
    };
  } finally {
    for (const p of [one, stranger]) p.c.disconnect();
  }
}
