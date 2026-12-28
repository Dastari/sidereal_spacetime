/**
 * Weapons and a plan station (#490) over real websockets. One fires at the Wharf
 * from 32 m: the shield takes it, One is told three times to stop and then marked; with the generators
 * off the emitter behind that wall breaks. The stranger, who knows of no station,
 * fires in the same system and changes nothing. The station's guns stay silent
 * until they are switched on; then they hit One and nobody else.
 */
import assert from "node:assert/strict";
import { KEYSTONE_SERVICES } from "../packages/content/src/station-services";
import { tables } from "../packages/net/src/generated";
import { spatialCell } from "../packages/sim/src/spatial-cells";
import { STATION_DEFENCE } from "../packages/sim/src/station-defence";
import { stationGunVisibility } from "./visibility-leak-smoke";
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
      tables.ownShipShots,
      tables.visibleShipBarrels,
      tables.ownStationWarnings,
      tables.ownStationCautions,
      tables.visibleShieldImpacts,
    ]);
  await wait(() => applied, "gun rows");
}
/**
 * A place with nothing in 600 m. An earlier part of the smoke test rams a rock,
 * which then drifts for minutes, and a new station pushes rocks out of its walls:
 * among the ships that start together, a rock may lie before the wall, or before
 * the guns, and how far it has come depends on how busy the computer is.
 */
function openSpace(things: readonly (readonly [number, number])[]) {
  for (let y = -1000; ; y -= 600)
    if (things.every(([tx, ty]) => Math.hypot(tx, ty - y) > 600))
      return { x: 0, y };
}
/** `volleys` rounds of every gun, as fast as the guns allow. */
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
   * The stored charge grows only with the next hit or change of power. */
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
    const emitter = KEYSTONE_SERVICES.equipment.find(
      ({ id }) => id === TARGET,
    )!;
    const space = openSpace(
      ["body_world_motion", "ship_world_motion"].flatMap((name) =>
        rows(`SELECT x, y FROM ${name}`).map(
          ([x, y]) => [Number(x), Number(y)] as const,
        ),
      ),
    );
    // The stranger lies beside One, away from the station's guns.
    for (const [p, x] of [
      [one, space.x],
      [stranger, space.x + 50],
    ] as const) {
      const cell = spatialCell({ x, y: space.y });
      sql(
        `UPDATE ship_world_motion SET x = ${x}, y = ${space.y}, cell_x = ${cell.cellX}, cell_y = ${cell.cellY}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${p.actor().shipId}'`,
      );
      await wait(
        () => motion(p)?.x === x && motion(p).y === space.y,
        `${p.name} in open space`,
      );
    }
    const start = motion(one);
    // The guns point at the wall in front of the emitter, 32 m away.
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
    // Untouched: full, or never counted yet when nobody has been aboard.
    const untouched = field();
    assert.equal(untouched.charge, untouched.capacity);

    await fire(one, 4);
    // The own shots at once, and nobody else's.
    for (const p of [one, stranger])
      assert(
        [...p.c.db.ownShipShots.iter()].every(
          ({ shipId }) => shipId === p.actor().shipId,
        ),
        "the list of own shots tells of another ship",
      );
    const [trace] = [...one.c.db.ownShipShots.iter()];
    assert(trace?.hit, "the shot met no wall");
    assert(
      trace.distanceM > 28 && trace.distanceM < 36,
      `hit after ${trace.distanceM} m`,
    );
    const { charge: left, capacity: full } = field();
    assert(full > 0, "the station has no field");
    // Also a rock counts as a hit in the trace, so this says what the shots met.
    assert(
      left < full,
      `the field took no hit: ${left} of ${full}, shot at ${trace.distanceM} m`,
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
      () => one.c.db.ownStationCautions.count() === 1n,
      "the station has said a word",
    );
    // A real attack: One goes on through every warning.
    const said: number[] = [];
    for (let tries = 0; one.c.db.ownStationWarnings.count() === 0n; tries++) {
      assert(tries < 100, "an attack that goes on is not answered");
      const [word] = [...one.c.db.ownStationCautions.iter()];
      if (said.at(-1) !== word!.step) said.push(word!.step);
      await fire(one, 1);
    }
    assert.deepEqual(said, [1, 2, 3]);
    assert.equal(stranger.c.db.ownStationCautions.count(), 0n);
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
    await stationGunVisibility(
      stranger.actor().shipId,
      STATION,
      one.c,
      stranger.c,
      (allowed) =>
        operator(
          "operator_set_station_tester",
          JSON.stringify(crypto.randomUUID()),
          JSON.stringify(stranger.actor().id),
          String(allowed),
        ),
      sql,
      wait,
    );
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
