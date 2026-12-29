/**
 * The Common Watch over real websockets (#490): two patrol drones fly their
 * round in the Arrivals hall, leave a person with a gun in hand alone, warn
 * after the first hit on one of them, and shoot back only after a second one.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readServerAnswer } from "@sidereal/sim/server-answer";
import { operatorSql } from "./smoke-operator";
import { onCameraShift } from "@sidereal/sim/station-posts";
import { DRONES } from "@sidereal/sim/drones";
import { bearing } from "@sidereal/sim/station-arena";
import { CAMERA_LENS_M, cameraEyes } from "@sidereal/sim/station-cameras";
import { stationStructure } from "@sidereal/sim/station-structure";
import { arm, subscribeArena } from "./drone-smoke";
import {
  leaveStationCleanly,
  placeKeystone,
  putAboard,
  stationPlayer,
} from "./station-smoke";
import { talkSmoke } from "./talk-smoke";
import { questSmoke } from "./quest-smoke";
import { stationMapSmoke } from "./station-map-smoke";
import { knowledgeSmoke } from "./knowledge-smoke";
import { tables } from "../packages/net/src/generated";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function watchSmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  put: (characterId: string, x: number, y: number) => void,
) {
  const p = await stationPlayer(client, wait, "Watch Check"),
    // Comes later, but a station moves only while nobody is on it.
    second = await stationPlayer(client, wait, "Camera Check");
  let patrol;
  try {
    // Earlier steps moved the station to their own ships.
    const ship = p.c.db.visibleShipMotion.shipId.find(p.actor().shipId)!;
    placeKeystone(operator, ship, ship.systemId, [
      p.actor().id,
      second.actor().id,
    ]);
    await wait(() => p.c.db.visibleStations.count() === 1n, "station seen");
    await subscribeArena(p, wait);
    await arm(p, "carbine", wait);
    const { stationId } = [...p.c.db.visibleStations.iter()][0]!;
    await putAboard(operator, p, wait, stationId);
    put(p.actor().id, 134, 115);
    const map = await stationMapSmoke(p, second, wait, put);
    put(p.actor().id, 134, 115);
    const drones = () => [...p.c.db.visibleDrones.iter()],
      health = () => [...p.c.db.ownCharacterVitals.iter()][0]?.health ?? 0,
      notice = () => drones()[0]?.notice;
    await wait(() => drones().length === 2, "two drones on patrol");
    for (const d of drones()) {
      assert.equal(d.paint, "security");
      assert.equal(d.signal, "patrol");
    }
    // By id: a busy computer steps the world late, so this waits for the way
    // flown and not for a time. The simulation test checks the speed.
    const from = new Map(drones().map((d) => [d.id, d] as const)),
      since = Date.now();
    await wait(
      () =>
        drones().some((d) => {
          const old = from.get(d.id);
          return old && Math.hypot(d.x - old.x, d.y - old.y) > 1;
        }),
      "the patrol moves",
    );
    const movedMs = Date.now() - since;
    await sleep(1_000);
    assert.equal(notice(), "", "a gun in hand is no attack");
    const full = health();

    /** Shoots at the nearest drone until this is so. */
    const shoot = async (until: () => boolean, what: string) => {
      const end = Date.now() + 15_000;
      while (!until()) {
        assert(Date.now() < end, what);
        const [x, y] = p.at(),
          away = (d: { x: number; y: number }) => Math.hypot(d.x - x, d.y - y),
          target = drones()
            .filter((d) => d.intent !== "dead")
            .sort((a, b) => away(a) - away(b))[0],
          weapon = [...p.c.db.ownCombat.iter()][0]!;
        if (target)
          await p.c.reducers
            .fireWeaponAt({
              itemId: weapon.weaponItemId,
              expectedRevision: weapon.revision,
              operationId: crypto.randomUUID(),
              aimAngle: bearing(target.x - x, target.y - y),
              aimDistance: away(target) + 1,
              aimHeight: DRONES[target.droneType as keyof typeof DRONES].hoverM,
            })
            // Too soon after the last shot, or an old revision: try again.
            .catch(() => {});
        // Leave time for a living witness to finish the call before shooting again.
        await sleep(3350);
      }
    };
    await shoot(() => notice() === "warned", "a warning after the first hit");
    const warnedAt = Date.now();
    await wait(
      () => drones().every((d) => d.signal === "alarm"),
      "both drones blink red and blue",
    );
    await sleep(3_000);
    assert.equal(notice(), "warned");
    assert.equal(health(), full, "nobody shoots after the first attack");
    await sleep(Math.max(0, 4_500 - (Date.now() - warnedAt)));
    await shoot(() => notice() === "answered", "an answer to the second hit");
    let red = false;
    await wait(() => {
      // While a drone aims or fires its lamps are steady blue.
      for (const d of drones())
        if (["aim", "lock", "fire"].includes(d.intent) && d.signal !== "aim")
          red = true;
      return health() < full;
    }, "the Watch shoots back");
    assert(!red, "no blinking red on a drone that aims");
    patrol = {
      warned: true,
      answered: true,
      movedMs,
      map,
      health: health(),
      parked: await parkSmoke(p, wait, operator, stationId),
    };
  } catch (error) {
    second.c.disconnect();
    throw error;
  } finally {
    await leaveStationCleanly(operator, p, wait);
    p.c.disconnect();
  }
  return { ...patrol, camera: await cameraSmoke(second, wait, operator, put) };
}

/**
 * Somebody with a raised weapon is noticed (#728): the player reads who looks,
 * and a camera on the wall can be shot to pieces.
 */
async function cameraSmoke(
  p: Awaited<ReturnType<typeof stationPlayer>>,
  wait: Wait,
  operator: Operator,
  put: (characterId: string, x: number, y: number) => void,
) {
  try {
    await wait(() => p.c.db.visibleStations.count() === 1n, "station seen");
    await subscribeArena(p, wait);
    await arm(p, "carbine", wait);
    const { stationId } = [...p.c.db.visibleStations.iter()][0]!;
    await putAboard(operator, p, wait, stationId);
    let ready = false;
    p.c
      .subscriptionBuilder()
      .onApplied(() => (ready = true))
      .subscribe([
        tables.ownStationNotices,
        tables.visibleBrokenCameras,
        tables.visibleWatchingCameras,
        tables.ownCombatImpact,
        tables.ownReactions,
      ]);
    await wait(() => ready, "notices read");
    const notices = () => [...p.c.db.ownStationNotices.iter()],
      broken = () =>
        [...p.c.db.visibleBrokenCameras.iter()].map(({ cameraId }) => cameraId);
    assert.deepEqual(broken(), []);
    const eye = cameraEyes(stationStructure("keystone", 3)!).get(
      "cam-arrivals-3",
    )!;
    // First, because nobody talks to somebody whom the Watch is after.
    const talk = await talkSmoke(p, wait, put, eye.deck);
    const quest = await questSmoke(operator, p, wait, put);
    const knowledge = await knowledgeSmoke(operator, p, wait, put);
    await putAboard(operator, p, wait, stationId);
    // In front of the lens, so that its swing comes past.
    const spot = [
      eye.x + Math.sin(eye.yaw) * 6,
      eye.y + Math.cos(eye.yaw) * 6,
    ] as const;
    put(p.actor().id, ...spot);
    await wait(
      () => Math.hypot(p.at()[0] - spot[0], p.at()[1] - spot[1]) < 0.5,
      "in view of a camera",
    );
    // A scheduled break is a valid blind interval. Begin with a staffed desk.
    const opens = Date.now() + 75000;
    while (!onCameraShift(Date.now()) || !onCameraShift(Date.now() + 24000)) {
      assert(Date.now() < opens, "desk did not reopen");
      await sleep(500);
    }
    const angle = () => bearing(eye.x - p.at()[0], eye.y - p.at()[1]),
      end = Date.now() + 25_000;
    while (!notices().some((n) => n.alerted)) {
      assert(Date.now() < end, "a raised weapon is noticed");
      await p.c.reducers.setCombatAim({ active: true, angle: angle() });
      await sleep(150);
    }
    // It left its swing and follows (#949).
    const following = () =>
      [...p.c.db.visibleWatchingCameras.iter()].find(
        ({ cameraId }) => cameraId === eye.id,
      );
    // The weapon stays up meanwhile: a busy computer takes longer than one raised weapon lasts.
    for (const end = Date.now() + 25_000; !following()?.seen;) {
      assert(Date.now() < end, "the camera follows");
      await p.c.reducers.setCombatAim({ active: true, angle: angle() });
      await sleep(150);
    }
    assert.equal(following()!.characterId, p.actor().id);
    const [seen] = notices();
    assert.equal(seen!.group, "security");
    assert(["armed", "reported"].includes(seen!.reason));
    // A guard says so and gives eight seconds; lowered in time, that is all (#879).
    const line = () => [...p.c.db.ownReactions.iter()][0],
      told = Date.now() + 10_000;
    while (line()?.tone !== "warning") {
      assert(Date.now() < told, "a guard says something");
      await p.c.reducers.setCombatAim({ active: true, angle: angle() });
      await sleep(150);
    }
    const asked = line()!;
    assert.equal(asked.untilMs - asked.lineMs, 8_000);
    await p.c.reducers.setCombatAim({ active: false, angle: 0 });
    await wait(() => line()?.tone === "calm", "the guard is content");
    assert.equal(line()!.untilMs, 0);
    await wait(() => !following()?.seen, "the camera lost its reason");
    // A level shot passes below it. One that goes up to the lens breaks it.
    let shots = 0;
    while (!broken().length) {
      assert(Date.now() < end + 30_000, "the camera breaks");
      const up = shots > 1;
      const weapon = [...p.c.db.ownCombat.iter()][0]!;
      await p.c.reducers
        .fireWeaponAt({
          itemId: weapon.weaponItemId,
          expectedRevision: weapon.revision,
          operationId: crypto.randomUUID(),
          aimAngle: angle(),
          aimDistance: 6,
          aimHeight: up ? CAMERA_LENS_M : 1.3,
        })
        .then(
          () => shots++,
          () => {},
        );
      await sleep(120);
      if (!up) assert.deepEqual(broken(), []);
    }
    assert.deepEqual(broken(), [eye.id]);
    const impact = [...p.c.db.ownCombatImpact.iter()][0];
    assert.equal(impact?.kind, "camera");
    assert.equal(impact?.targetState, "destroyed");
    await p.c.reducers.setCombatAim({ active: false, angle: 0 });
    return {
      noticedBy: seen!.watcherKind,
      asked: asked.text,
      broken: broken(),
      talk,
      quest,
      knowledge,
    };
  } finally {
    await leaveStationCleanly(operator, p, wait);
    p.c.disconnect();
  }
}

/** A patrol ship lies at a collar with its doors shut, and can be taken away. */
async function parkSmoke(
  p: Awaited<ReturnType<typeof stationPlayer>>,
  wait: Wait,
  operator: Operator,
  stationId: string,
) {
  let ready = false;
  p.c
    .subscriptionBuilder()
    .onApplied(() => (ready = true))
    .subscribe([
      tables.visibleShipDescriptions,
      tables.visibleShipMotion,
      tables.visibleStationBerths,
    ]);
  await wait(() => ready, "berths read");
  const op = Date.now(),
    park = (suffix: string, berthId: string) =>
      operator(
        "operator_park_watch_ship",
        ...[
          `watch-park-${suffix}-${op}`,
          "cw.s.patrol-plan",
          stationId,
          berthId,
        ].map((v) => JSON.stringify(v)),
      ),
    ship = () =>
      [...p.c.db.visibleShipDescriptions.iter()].find(
        (d) => d.publishedExteriorAssetId === "prefab:cw.s.patrol-plan",
      );
  park("a", "N3");
  await wait(() => !!ship(), "the patrol ship is seen");
  const { shipId } = ship()!,
    motion = () =>
      [...p.c.db.visibleShipMotion.iter()].find((m) => m.shipId === shipId),
    berth = () =>
      [...p.c.db.visibleStationBerths.iter()].find((b) => b.shipId === shipId);
  await wait(() => berth()?.state === "docked", "it is at its berth");
  assert.equal(berth()!.berthId, "N3");
  await wait(() => !!motion(), "it has a place in space");
  const { x, y } = motion()!;
  await sleep(2_000);
  assert(Math.hypot(motion()!.x - x, motion()!.y - y) < 0.01, "it is held");
  assert.throws(
    () => park("b", "N3"),
    /Command failed/,
    "a berth holds one ship",
  );
  const host = process.env.SIDEREAL_SMOKE_URL!,
    database = process.env.SIDEREAL_SMOKE_DATABASE!;
  const sql = (query: string) => operatorSql(host, database, query);
  const state = () =>
    sql(
      `SELECT ship_id FROM ship_last_shot WHERE ship_id = '${shipId}'`,
    ).includes(shipId);
  const add = () =>
    sql(
      `INSERT INTO ship_last_shot (ship_id,last_damage,shots_left) VALUES ('${shipId}',1,2)`,
    );
  const tag = () =>
    sql(
      `SELECT ship_id FROM ship_ordnance_owner WHERE id = 'removed-${op}'`,
    ).includes(shipId);
  const addTag = () =>
    sql(
      `INSERT INTO ship_ordnance_owner (id,ship_id,operator) VALUES ('removed-${op}','${shipId}','')`,
    );
  if (!state()) add();
  addTag();
  assert.ok(tag());
  const refused = await p.c.procedures.operatorSweepShipState({
    operationId: "",
    dryRun: true,
    expectedRows: 0,
  });
  assert.throws(() => readServerAnswer(refused), /Deployment operator/);
  operator(
    "operator_remove_watch_ship",
    JSON.stringify(`watch-gone-${op}`),
    JSON.stringify(shipId),
  );
  await wait(() => !ship() && !berth(), "it is gone");
  assert.ok(
    !state() && !tag(),
    "removal includes the gun state and ownership tag",
  );
  // Put back a row as an older world left it. Preview, apply, then replay the same operation.
  add();
  addTag();
  const sweep = (...extra: string[]) =>
    JSON.parse(
      execFileSync(
        "python3",
        [
          "scripts/ship_wipe.py",
          "sweep-state",
          "--server",
          host,
          "--database",
          database,
          ...extra,
        ],
        { encoding: "utf8" },
      ),
    );
  const preview = sweep();
  assert.ok(preview.tables.shipLastShot >= 1 && state());
  assert.ok(preview.tables.shipOrdnanceOwner >= 1 && tag());
  assert.ok(!JSON.stringify(preview).includes(shipId));
  const apply = [
    "--apply",
    "--operation-id",
    `sweep-watch-${op}`,
    "--expected-rows",
    String(preview.total),
    "--confirm-database",
    database,
  ];
  assert.deepEqual(sweep(...apply), preview);
  assert.ok(!state() && !tag());
  assert.deepEqual(sweep(...apply), preview);
  return true;
}
