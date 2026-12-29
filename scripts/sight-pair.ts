/** Run only from sight_pair.py. One uninterrupted subscription across the scene. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { DbConnection, tables } from "../packages/net/src/generated";
import { STARTER_CATALOG, STARTER_PREFAB_ID } from "./native-starter-smoke";
import { checkRoom } from "./crew-pair";
import { operatorCall } from "./smoke-operator";
import { placeKeystone, putAboard } from "./station-smoke";

const [host, database, report] = process.argv.slice(2) as [
  string,
  string,
  string,
];
assert(
  /^http:\/\/127\.0\.0\.\d+:\d+$/.test(host) && database === "sight-pair-smoke",
);
const operator = (name: string, ...args: string[]) =>
  operatorCall(host, database, name, ...args);
const sockets: DbConnection[] = [];
async function wait(ok: () => boolean, what: string) {
  const end = Date.now() + 10000;
  while (!ok()) {
    if (Date.now() >= end) throw Error("Timed out: " + what);
    await sleep(5);
  }
}
async function subscribe(c: DbConnection, keys: (keyof typeof tables)[]) {
  let applied = false;
  const handle = c
    .subscriptionBuilder()
    .onApplied(() => {
      applied = true;
    })
    .onError(() => {
      throw Error("subscription failed");
    })
    .subscribe(keys.map((k) => tables[k]));
  await wait(() => applied, "subscription");
  return handle;
}
async function connect(i: number) {
  let ready = false;
  const c = DbConnection.builder()
    .withUri(host)
    .withDatabaseName(database)
    .onConnect(() => {
      ready = true;
    })
    .build();
  sockets.push(c);
  await wait(() => ready, "connection");
  await c.reducers.enterLab({ name: "Sight " + i });
  const setup = await subscribe(c, [
    "ownCharacters",
    "ownStationVisit",
    "ownWorldAdmission",
  ]);
  const actor = () => [...c.db.ownCharacters.iter()][0]!;
  const { shipId, systemId } = [...c.db.ownWorldAdmission.iter()][0]!;
  return { c, actor, shipId, systemId, setup };
}
async function run() {
  operator(
    "operator_set_starter_prefab",
    '"sight-starter"',
    JSON.stringify(STARTER_PREFAB_ID),
    JSON.stringify(STARTER_CATALOG.revision),
    "false",
  );
  if (process.argv[5] === "rooms") {
    // Thirteen readers in one room cross the former pass boundary. One
    // more person stands on the other side of a door.
    const players = [];
    for (let i = 0; i < 14; i++) players.push(await connect(i));
    const ids = players.map((p) => p.actor().id);
    placeKeystone(operator, { x: 50000, y: 50000 }, players[0]!.systemId, ids);
    for (const [i, p] of players.entries())
      await putAboard(
        operator,
        p,
        wait,
        "keystone-test",
        i === 13 ? "lobby" : "atrium",
      );
    const probe = (phase: string) =>
      operator("crew_probe", JSON.stringify(ids), JSON.stringify(phase));
    probe("start");
    const reader = players[0]!.c;
    await subscribe(reader, [
      "ownCrewPass",
      "ownCharacterWallet",
      "currentInteriorCrew",
    ]);
    const frames = await checkRoom(reader, players[3]!.c, ids, probe, wait);
    writeFileSync(report, JSON.stringify(frames));
    return;
  }
  const visitor = await connect(0),
    players = [visitor, await connect(1), await connect(2)],
    { c, systemId } = visitor;
  placeKeystone(
    operator,
    { x: 50000, y: 49760 },
    systemId,
    [visitor.actor().id],
    undefined,
    { at: [0, 0], heading: 0 },
  );
  await putAboard(operator, visitor, wait, "keystone-test");
  const actors = JSON.stringify(players.map((p) => p.actor().id));
  const probe = (phase: string) =>
    operator("sight_probe", actors, JSON.stringify(phase));
  probe("empty");
  const views = await subscribe(c, [
    "nearShipMotion",
    "visibleShipMotion",
    "nearShipExhaust",
    "visibleShipExhaust",
    "ownCharacterWallet",
  ]);
  const rows = <T extends { shipId: string }>(source: Iterable<T>) =>
    [...source]
      .map((row) => {
        const shipId = players.findIndex((p) => p.shipId === row.shipId);
        assert(shipId >= 0, "unrelated ship");
        return { ...row, shipId };
      })
      .sort((a, b) => a.shipId - b.shipId);
  function snapshot() {
    const motion = rows(c.db.nearShipMotion.iter()),
      exhaust = rows(c.db.nearShipExhaust.iter());
    assert.deepEqual(motion, rows(c.db.visibleShipMotion.iter()));
    assert.deepEqual(exhaust, rows(c.db.visibleShipExhaust.iter()));
    return { motion, exhaust };
  }
  const frames = [snapshot()];
  // The SDK applies all table changes in a transaction before any callback.
  // The independent revision lets us test the exact commit even for an empty result.
  const record = () => {
    frames.push(snapshot());
  };
  c.db.ownCharacterWallet.onUpdate(record);
  const scene: [string, number[], number[]][] = [
    ["empty", [0], []],
    ["start", [0], [0]],
    ["stop", [0], []],
    ["first", [0, 1], [1]],
    ["leave", [0], []],
    ["pair", [0, 1, 2], [1]],
    ["cross", [0, 1], [1]],
    ["away", [0], []],
    ["below", [0], []],
    ["grant", [0, 1], [1]],
    ["revoke", [0], []],
  ];
  for (const [i, [phase, ships, jets]] of scene.entries()) {
    const start = performance.now();
    if (i) probe(phase);
    await wait(() => frames.length > i, phase);
    const { motion, exhaust } = frames[i]!;
    console.log(
      phase,
      Math.round(performance.now() - start),
      "ms including CLI",
      motion.map((r) => r.shipId),
      exhaust.map((r) => r.shipId),
    );
    assert.deepEqual(
      motion.map((r) => r.shipId),
      ships,
      phase,
    );
    assert.deepEqual(
      exhaust.map((r) => r.shipId),
      jets,
      phase,
    );
    if (phase === "cross") {
      assert.equal(motion[1]?.y, 50020);
      assert.notEqual(motion[1]?.cellY, frames[i - 1]!.motion[1]?.cellY);
    }
  }
  assert.equal(frames.length, scene.length);
  writeFileSync(
    report,
    JSON.stringify(frames, (_, v) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  );
  c.db.ownCharacterWallet.removeOnUpdate(record);
  views.unsubscribe();
  for (const p of players) p.setup.unsubscribe();
}
try {
  await run();
} finally {
  for (const c of sockets) c.disconnect();
}
