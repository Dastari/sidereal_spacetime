/**
 * A real fight with the arena's drones (#490) over websockets: ask for three
 * Troopers at the console, walk in, be shot at from cover, beat them and read
 * the board. `tsx scripts/drone-smoke.ts load` measures 20 drones, 5 players.
 */
import { loadavg } from "node:os";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { DRONES } from "@sidereal/sim/drones";
import {
  arenaSight,
  bearing,
  compileArena,
  distanceField,
  downhill,
} from "@sidereal/sim/station-arena";
import { fixtureSide } from "@sidereal/sim/station-armoury";
import {
  rackContainerId,
  type StationRack,
  stationRacks,
} from "@sidereal/sim/station-racks";
import { stationStructure } from "@sidereal/sim/station-structure";
import { DbConnection, tables } from "../packages/net/src/generated";
import { waitForServerTicks } from "./smoke-runner";
import { factorySmoke, shipFactorySmoke } from "./factory-smoke";
import { STARTER_CATALOG, STARTER_PREFAB_ID } from "./native-starter-smoke";
import { operatorCall, operatorSql } from "./smoke-operator";
import {
  SHUTTLE_STOP,
  leaveStationCleanly,
  placeKeystone,
  putAboard,
  stationPlayer,
  stationSmoke,
  type StationPlayer,
} from "./station-smoke";

type Put = (characterId: string, x: number, y: number) => void;
type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = Parameters<typeof placeKeystone>[0];
const arena = compileArena(KEYSTONE_PLAN, "arena");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const order = {
  droneType: "trooper",
  count: 3,
  level: 0,
  behaviour: "cover",
  armourId: "none",
  fire: "full",
  returns: "never",
  side: "",
};

export async function subscribeArena(p: StationPlayer, wait: Wait) {
  let ready = false;
  p.c
    .subscriptionBuilder()
    .onApplied(() => (ready = true))
    .subscribe([
      tables.visibleDrones,
      tables.arenaBoard,
      tables.ownCharacterVitals,
      tables.ownStruck,
      tables.ownCombat,
      tables.visibleCombatActions,
      tables.ownInventoryState,
      tables.ownInventoryItems,
      tables.ownInventoryContainers,
      tables.ownTestItems,
      tables.ownReachableCargoContainers,
      tables.ownReachableCargoItems,
      tables.visibleRackSlots,
      tables.ownSimulationStats,
    ]);
  await wait(() => ready, p.name + " reads the arena");
}
export async function arm(p: StationPlayer, definitionId: string, wait: Wait) {
  await p.c.reducers.claimStarterKit({});
  const item = () =>
    [...p.c.db.ownInventoryItems.iter()].find(
      (i) => i.definitionId === definitionId,
    );
  await wait(() => !!item(), definitionId + " in the starter kit");
  await p.c.reducers.equipInventoryItem({
    itemId: item()!.id,
    expectedRevision: [...p.c.db.ownInventoryState.iter()][0]!.revision,
    operationId: crypto.randomUUID(),
  });
  await wait(
    () => [...p.c.db.ownCombat.iter()][0]?.weaponItemId === item()!.id,
    definitionId + " in hand",
  );
}

/** A plain fighter: goes where it sees a drone, stands off, shoots, reloads. */
export async function fight(
  p: StationPlayer,
  until: () => boolean,
  limitMs: number,
  look?: () => void,
  /** Shoot at nothing, to measure what shooting alone costs. */
  air = () => false,
) {
  const end = Date.now() + limitMs;
  let next = 0,
    refused = 0;
  while (!until() && Date.now() < end) {
    const [x, y] = p.at();
    const seen = [...p.c.db.visibleDrones.iter()]
      .filter((d) => d.intent !== "dead")
      .map((d) => ({
        d,
        range: Math.hypot(d.x - x, d.y - y),
        clear: arenaSight(
          arena,
          x,
          y,
          1.3,
          d.x,
          d.y,
          DRONES[d.droneType as keyof typeof DRONES].hoverM *
            (d.ducked ? 0.45 : 1),
        ),
      }))
      .sort((a, b) => +b.clear - +a.clear || a.range - b.range);
    const target = seen[0];
    let dx = 0,
      dy = 0;
    if (target && (!target.clear || target.range > 14)) {
      const way = downhill(
        arena,
        distanceField(arena, target.d.x, target.d.y, false),
        x,
        y,
      ) ?? [target.d.x, target.d.y];
      const d = Math.hypot(way[0] - x, way[1] - y) || 1;
      dx = (way[0] - x) / d;
      dy = (way[1] - y) / d;
    } else if (target) {
      // Side-step while shooting.
      const side = Math.floor(Date.now() / 900) % 2 ? 1 : -1;
      dx = ((target.d.y - y) / target.range) * side * 0.8;
      dy = (-(target.d.x - x) / target.range) * side * 0.8;
    }
    if (!target && air()) dy = Math.floor(Date.now() / 900) % 2 ? 0.8 : -0.8;
    await p.push(dx, dy);
    const weapon = [...p.c.db.ownCombat.iter()][0];
    if ((target?.clear || air()) && weapon && Date.now() >= next) {
      const shot = {
        itemId: weapon.weaponItemId,
        expectedRevision: weapon.revision,
        operationId: crypto.randomUUID(),
      };
      try {
        await p.c.reducers.fireWeaponAt({
          ...shot,
          aimAngle: target ? bearing(target.d.x - x, target.d.y - y) : 1.5,
          aimDistance: target ? target.range + 1 : 20,
          aimHeight: target
            ? DRONES[target.d.droneType as keyof typeof DRONES].hoverM
            : 1.3,
        });
        next = Date.now() + 130;
      } catch (error) {
        refused++;
        if (/Magazine empty|reload/i.test(String(error))) {
          await p.c.reducers.reloadWeapon(shot).catch(() => {});
          next = Date.now() + 1500;
        } else next = Date.now() + 60;
      }
    }
    look?.();
    await sleep(50);
  }
  await p.push(0, 0);
  return { done: until(), refused };
}
/** What the player sees, twenty times a second, to play the fight again. */
function recorder(p: StationPlayer) {
  const { db } = p.c,
    started = Date.now(),
    frames: unknown[] = [],
    worn = [...db.ownInventoryItems.iter()]
      .filter((i) => i.equipmentSlot)
      .map(({ definitionId, equipmentSlot }) => ({
        definitionId,
        equipmentSlot,
      }));
  const timer = setInterval(() => {
    frames.push({
      t: Date.now() - started,
      at: p.at(),
      health: [...db.ownCharacterVitals.iter()][0]?.health,
      combat: [...db.ownCombat.iter()][0],
      drones: [...db.visibleDrones.iter()],
      actions: [...db.visibleCombatActions.iter()],
      board: [...db.arenaBoard.iter()][0],
    });
  }, 50);
  return (file: string, about: object) => {
    clearInterval(timer);
    writeFileSync(
      file,
      JSON.stringify({ ...about, self: p.actor().id, worn, frames }, (_k, v) =>
        typeof v === "bigint" ? { big: String(v) } : v,
      ),
    );
  };
}

const boardOf = (p: StationPlayer) => [...p.c.db.arenaBoard.iter()][0];

export async function droneSmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  /** Test database only: puts somebody straight into a room. */
  put: (characterId: string, x: number, y: number) => void,
  trace?: string,
) {
  const [a, b] = await Promise.all(
    ["Arena One", "Arena Two"].map((name) => stationPlayer(client, wait, name)),
  );
  const players = [a!, b!];
  try {
    if (!a!.c.db.visibleStations.count()) {
      const home = [...a!.c.db.visibleShipMotion.iter()].find(
        (m) => m.shipId === a!.actor().shipId,
      )!;
      placeKeystone(
        operator,
        home,
        home.systemId,
        players.map((p) => p.actor().id),
      );
    }
    for (const p of players) {
      await wait(() => p.c.db.visibleStations.count() > 0n, "station seen");
      await subscribeArena(p, wait);
      await arm(p, "carbine", wait);
      const { stationId } = [...p.c.db.visibleStations.iter()][0]!;
      await putAboard(operator, p, wait, stationId);
    }
    await assert.rejects(
      a!.c.reducers.spawnDrones(order),
      "far from a console",
    );
    put(a!.actor().id, 110, 47.5);
    put(b!.actor().id, 94, 52);
    await wait(() => a!.c.db.arenaBoard.count() === 1n, "console in reach");
    assert.equal(b!.c.db.arenaBoard.count(), 0n);
    const magazines = () =>
      [...a!.c.db.ownInventoryItems.iter()]
        .filter((i) => i.definitionId.startsWith("ammo"))
        .reduce((n, i) => n + i.quantity, 0);
    const before = magazines();
    const save = trace ? recorder(a!) : undefined;
    if (save) await sleep(1000);
    await a!.c.reducers.spawnDrones(order);
    await a!.walkTo([[115, 48]]);
    await a!.c.reducers.pressStationDoor({ doorId: "ready--arena" });
    await a!.walkTo([[118.5, 48]]);
    await wait(() => a!.c.db.visibleDrones.count() === 3n, "three Troopers");
    assert.equal(b!.c.db.visibleDrones.count(), 0n, "Medical sees no drone");
    let cover = 0,
      looks = 0,
      worst = 100;
    const result = await fight(
      a!,
      () => boardOf(a!)?.deaths.length === 3,
      60_000,
      () => {
        looks++;
        for (const d of a!.c.db.visibleDrones.iter()) if (d.ducked) cover++;
        worst = Math.min(
          worst,
          [...a!.c.db.ownCharacterVitals.iter()][0]?.health ?? 100,
        );
      },
    );
    await wait(
      () => boardOf(a!)?.scores.find((s) => s.own)?.kills === 3,
      "three on the board",
    );
    if (save) {
      await sleep(2500);
      save(trace!, { order });
    }
    const { scores, deaths } = boardOf(a!)!,
      score = scores.find((s) => s.own)!;
    assert(result.done, `three Troopers beaten, got ${deaths.length}`);
    assert.equal(score.kills, 3);
    assert(score.hits > 0 && score.bestDps > 0 && score.farthestM > 0);
    assert(worst < 100, "the Troopers shot back");
    assert.equal(magazines(), before, "no magazine is lost in the arena");
    return {
      seconds: looks * 0.05,
      cover,
      worstHealth: worst,
      ...result,
      score,
      deaths: deaths.map(
        (d) =>
          `${d.how} ${d.weaponId} ${d.distanceM.toFixed(1)} m ${d.seconds.toFixed(1)} s`,
      ),
    };
  } finally {
    for (const p of players) await leaveStationCleanly(operator, p, wait);
    for (const p of players) p.c.disconnect();
  }
}

/**
 * The short check for every smoke run: take a gun off a rack of the armoury,
 * be shot at by drones and clear them, and leave without the copy. The station
 * stands already (`stationSmoke` placed it).
 */
export async function arenaSmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
  put: Put,
) {
  const p = await stationPlayer(client, wait, "Arena Check");
  try {
    // The docking and cargo steps moved the station to their own ships.
    const ship = p.c.db.visibleShipMotion.shipId.find(p.actor().shipId)!;
    placeKeystone(operator, ship, ship.systemId, [p.actor().id]);
    await wait(() => p.c.db.visibleStations.count() === 1n, "station seen");
    await subscribeArena(p, wait);
    await arm(p, "carbine", wait);
    const { stationId } = [...p.c.db.visibleStations.iter()][0]!,
      home = p.actor().shipId,
      items = () => [...p.c.db.ownInventoryItems.iter()],
      own = items().length;
    await putAboard(operator, p, wait, stationId);

    const racks = [
        ...stationRacks(
          stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
        ).values(),
      ],
      rack = racks.find((r) => r.name === "Gun rack")!,
      open = (r: StationRack) => p.c.reducers.openStationRack({ rackId: r.id }),
      box = (r: StationRack) =>
        [...p.c.db.ownReachableCargoContainers.iter()].find(
          (c) => c.id === rackContainerId(stationId, r.id),
        ),
      revisions = (r: StationRack) => ({
        sourceContainerId: box(r)!.id,
        expectedSourceRevision: box(r)!.revision,
        expectedCharacterRevision: [...p.c.db.ownInventoryState.iter()][0]!
          .revision,
        operationId: crypto.randomUUID(),
      });
    await assert.rejects(open(rack), "far from the rack");
    const go = async ({ crate: to }: StationRack) => {
      const spot = fixtureSide(to, 100, 28),
        off = Math.hypot(100 - spot.x, 28 - spot.y) || 1;
      put(
        p.actor().id,
        spot.x + (100 - spot.x) / off,
        spot.y + (28 - spot.y) / off,
      );
      await wait(
        () => Math.hypot(p.at()[0] - spot.x, p.at()[1] - spot.y) < 1.5,
        "at the rack",
      );
    };
    await go(rack);
    await open(rack);
    await wait(() => !!box(rack), "the rack is open");
    const gun = items().find((i) => i.equipmentSlot === "hand")!.id;
    const hung = [...p.c.db.ownReachableCargoItems.iter()].find(
      (i) => i.containerId === box(rack)!.id,
    )!;
    await p.c.reducers.equipScopedCargoItem({
      ...revisions(rack),
      itemId: hung.id,
      expectedItemRevision: hung.revision,
    });
    await wait(
      () => p.c.db.visibleRackSlots.count() === 1n,
      "its hook is seen empty",
    );
    await wait(() => p.c.db.ownTestItems.count() === 1n, "a test copy");
    const copy = [...p.c.db.ownTestItems.iter()][0]!.itemId,
      at = (id: string) => items().find((i) => i.id === id);
    // It is in the hands, and the own gun is in the worn pack or the pockets.
    await wait(() => at(copy)?.equipmentSlot === "hand", "copy in the hands");
    const bag = [...p.c.db.ownInventoryContainers.iter()].find(
      (c) => c.id === at(gun)!.containerId,
    );
    assert(
      bag &&
        (!bag.parentItemId || at(bag.parentItemId)?.equipmentSlot === "back"),
      "the own gun is where the player looks for it",
    );

    // A suit changes places with the clothes worn, two after each other.
    const worn = () =>
        items()
          .filter((i) => i.equipmentSlot && i.equipmentSlot !== "hand")
          .map((i) => i.id)
          .sort(),
      dressed = worn(),
      stands = racks.filter((r) => r.policy.swapSlots).slice(0, 2);
    assert(dressed.length > 0 && stands.length === 2);
    for (const stand of stands) {
      await go(stand);
      await open(stand);
      await wait(() => !!box(stand), stand.name + " can be reached");
      await p.c.reducers.exchangeSuitLocker(revisions(stand));
      await wait(
        () =>
          stand.slots.every(
            ({ stock }) =>
              !stock ||
              items().some(
                (i) => i.definitionId === stock.definitionId && i.equipmentSlot,
              ),
          ),
        stand.name + " is worn",
      );
    }

    put(p.actor().id, 110, 47.5);
    await wait(() => !!boardOf(p)?.usable, "console in reach");
    await wait(
      () =>
        !box(rack) &&
        !p.c.db.ownReachableCargoItems.id.find(hung.id) &&
        p.c.db.visibleRackSlots.count() === 0n,
      "outside the armoury the rack, its contents and slot changes are gone",
    );
    await p.c.reducers.spawnDrones({ ...order, count: 2, behaviour: "hunt" });
    put(p.actor().id, 150, 24);
    await wait(() => p.c.db.visibleDrones.count() === 2n, "drones in view");
    const readTick = () => [...p.c.db.ownSimulationStats.iter()][0]?.tick;
    await waitForServerTicks({
      done: () =>
        ([...p.c.db.ownCharacterVitals.iter()][0]?.health ?? 100) < 100,
      message: "a drone hits",
      readTick,
      // 900 world steps (~45 simulated seconds at 20 Hz) so a busy machine running slow ticks
      // still gives the hunting drones their full simulated approach and shot time.
      maxTicks: 900n,
      diagnostics: () =>
        JSON.stringify({
          health: [...p.c.db.ownCharacterVitals.iter()][0]?.health ?? null,
          drones: [...p.c.db.visibleDrones.iter()].map((d) => ({
            id: d.id,
            x: Number(d.x.toFixed(1)),
            y: Number(d.y.toFixed(1)),
            intent: d.intent,
            shots: d.shotSequence.toString(),
          })),
        }),
    });
    // #887: the person hit reads the side, not who or how far, and only for a moment.
    const struck = () => [...p.c.db.ownStruck.iter()];
    await waitForServerTicks({
      done: () => struck().length === 1,
      message: "the side of the hit",
      readTick,
      maxTicks: 200n,
    });
    assert.deepEqual(Object.keys(struck()[0]!).sort(), [
      "characterId",
      "hitMicros",
      "sides",
      "space",
    ]);
    assert(struck()[0]!.sides > 0 && !struck()[0]!.space);
    put(p.actor().id, 110, 47.5);
    await wait(() => !!boardOf(p)?.usable, "back at the console");
    await p.c.reducers.clearDrones({});
    await wait(() => boardOf(p)?.standing === 0, "arena cleared");
    await waitForServerTicks({
      done: () => struck().length === 0,
      message: "the hit is forgotten",
      readTick,
      maxTicks: 300n,
    });

    put(p.actor().id, ...SHUTTLE_STOP);
    await wait(() => p.at()[1] === SHUTTLE_STOP[1], "at the berth board");
    await p.c.reducers.leaveStation({});
    await wait(() => p.actor().shipId === home, "home");
    await wait(() => p.c.db.ownTestItems.count() === 0n, "copy given back");
    assert(!items().some((i) => i.id === copy), "no test copy goes home");
    assert.deepEqual(worn(), dressed, "in the own clothes again");
    assert.equal(items().length, own, "own things stay");
    return { tookFrom: rack.id, dronesHit: true, copyStayed: false };
  } finally {
    await leaveStationCleanly(operator, p, wait);
    p.c.disconnect();
  }
}

// ------------------------------------------------------------- on its own

// Not awaited here: `watch-smoke` imports this file and would wait for it.
if (process.argv[1]?.endsWith("drone-smoke.ts")) {
  // A cut connection leaves a call without an answer, and Node then ends
  // quietly. Only the end of `alone` makes it a success.
  process.exitCode = 1;
  void alone();
}
async function alone() {
  // A closed connection leaves nothing to wait for, and Node then ends this
  // process as if all went well. Only the last line may say so.
  process.exitCode = 1;
  const host = process.env.SIDEREAL_SMOKE_URL!,
    database = process.env.SIDEREAL_SMOKE_DATABASE!;
  if (!database.endsWith("-smoke") || new URL(host).port === "3100")
    throw Error("Drone smoke needs an isolated -smoke database");
  const wait: Wait = async (fn, message) => {
    const end = Date.now() + 10_000;
    while (Date.now() < end) {
      if (fn()) return;
      await sleep(25);
    }
    throw Error("Timeout: " + message);
  };
  const client: Client = async () => {
    let token = "",
      ready = false;
    const connection = DbConnection.builder()
      .withUri(host)
      .withDatabaseName(database)
      .onDisconnect((_c, error) =>
        console.error("A connection closed", error ?? "by this check"),
      )
      .onConnect((c, _i, t) => {
        token = t;
        c.subscriptionBuilder()
          .onApplied(() => (ready = true))
          .subscribe([
            tables.ownCharacters,
            tables.ownShips,
            tables.visibleShipMotion,
            tables.ownConstructionLocation,
          ]);
      })
      .build();
    await wait(() => ready, "connected");
    return { connection, token };
  };
  const operator: Operator = (reducer, ...args) =>
    operatorCall(host, database, reducer, ...args);
  const starter = (prefabId: string) =>
    operator(
      "operator_set_starter_prefab",
      JSON.stringify(`arena-starter-${Date.now()}`),
      JSON.stringify(prefabId),
      JSON.stringify(STARTER_CATALOG.revision),
      // Only the hold regression still uses this earlier layout.
      JSON.stringify(
        process.argv[2] === "factory" && prefabId === "fed.l.bastion",
      ),
    );
  starter(STARTER_PREFAB_ID);
  const put = (id: string, x: number, y: number) =>
    operatorSql(
      host,
      database,
      `UPDATE character SET local_x = ${x}, local_y = ${y} WHERE id = '${id}'`,
    );
  const goods = async () => {
    const { contrabandSmoke } = await import("./contraband-smoke");
    return contrabandSmoke(client, wait, operator, (query) =>
      operatorSql(host, database, query),
    );
  };
  if (process.argv[2] === "load") await load(client, wait, operator, put, host);
  else if (process.argv[2] === "sight")
    await sightLoad(client, wait, operator, put, host);
  else if (process.argv[2] === "factory") {
    // `factory again`: the station of an earlier run is still there.
    console.log(
      await shipFactorySmoke(
        client,
        wait,
        operator,
        starter,
        () => starter(STARTER_PREFAB_ID),
        (query) => operatorSql(host, database, query),
      ),
    );
    if (process.argv[3] !== "again")
      await stationSmoke(client, wait, operator, (sql) =>
        operatorSql(host, database, sql),
      );
    console.log(
      await factorySmoke(client, wait, operator, (query) =>
        operatorSql(host, database, query),
      ),
    );
  } else if (process.argv[2] === "short") {
    await stationSmoke(client, wait, operator, (sql) =>
      operatorSql(host, database, sql),
    );
    console.log(await arenaSmoke(client, wait, operator, put));
    console.log(await goods());
    const { watchSmoke } = await import("./watch-smoke");
    console.log(await watchSmoke(client, wait, operator, put));
  } else if (process.argv[2] === "contraband") {
    console.log(await goods());
  } else
    console.log(await droneSmoke(client, wait, operator, put, process.argv[2]));
  process.exit(0);
}

/** Prints the server's own counters for the world step over some seconds. */
function stepMeter(host: string) {
  const read = async () => {
    const text = await (await fetch(host + "/v1/metrics")).text();
    const pick = (name: string, label = "") =>
      text
        .split("\n")
        .filter((l) => l.startsWith(name + "{") && l.includes(label))
        .reduce((n, l) => n + Number(l.slice(l.lastIndexOf(" ") + 1)), 0);
    return {
      at: performance.now(),
      steps: pick(
        "spacetime_reducer_plus_query_duration_sec_count",
        'reducer="step_world"',
      ),
      total: pick(
        "spacetime_reducer_plus_query_duration_sec_sum",
        'reducer="step_world"',
      ),
      step: pick("reducer_wasm_time_usec", 'reducer="step_world"'),
      views: pick("view_total_time_usec"),
      each: new Map(
        text
          .split("\n")
          .filter((l) => /^view_(total_time_usec|calls)\{/.test(l))
          .map((l) => [
            `${l.slice(5, 10)} ${/view="([^"]*)"/.exec(l)![1]}`,
            Number(l.slice(l.lastIndexOf(" ") + 1)),
          ]),
      ),
    };
  };
  return async (name: string, seconds: number) => {
    const a = await read();
    await sleep(seconds * 1000);
    const b = await read(),
      n = b.steps - a.steps;
    console.log(
      name.padEnd(34),
      `${(n / ((b.at - a.at) / 1000)).toFixed(1)} steps/s,`,
      `step ${((b.step - a.step) / 1000 / n).toFixed(2)} ms,`,
      `step with all updates ${(((b.total - a.total) * 1000) / n).toFixed(2)} ms,`,
      `views ${((b.views - a.views) / 1000 / n).toFixed(2)} ms per step,`,
      `load ${loadavg()[0]!.toFixed(0)}`,
    );
    const spent = (key: string) =>
      ((b.each.get(key) ?? 0) - (a.each.get(key) ?? 0)) / (b.at - a.at);
    console.log(
      [...b.each.keys()]
        .filter((k) => k.startsWith("total"))
        .sort((p, q) => spent(q) - spent(p))
        .slice(0, 8)
        .map(
          (k) =>
            `    ${k.slice(6).padEnd(28)} ${(spent(k) / 10).toFixed(1).padStart(5)} % of a core, ${(spent("calls " + k.slice(6)) * 1000).toFixed(0)} runs/s`,
        )
        .join("\n"),
    );
  };
}
/** Server time per world step, from its own counters, with and without drones. */
async function load(
  client: Client,
  wait: Wait,
  operator: Operator,
  put: (id: string, x: number, y: number) => void,
  host: string,
) {
  const players = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      stationPlayer(client, wait, `Load ${i + 1}`),
    ),
  );
  const home = [...players[0]!.c.db.visibleShipMotion.iter()].find(
    (m) => m.shipId === players[0]!.actor().shipId,
  )!;
  placeKeystone(
    operator,
    home,
    home.systemId,
    players.map((p) => p.actor().id),
  );
  for (const p of players) {
    await wait(() => p.c.db.visibleStations.count() > 0n, "station seen");
    await subscribeArena(p, wait);
    await arm(p, "carbine", wait);
    await putAboard(
      operator,
      p,
      wait,
      [...p.c.db.visibleStations.iter()][0]!.stationId,
    );
  }
  const measure = stepMeter(host);
  put(players[0]!.actor().id, 110, 47.5);
  const spots = [
    [120, 47],
    [124, 47],
    [120, 42],
    [124, 38],
  ];
  players
    .slice(1)
    .forEach((p, i) => put(p.actor().id, spots[i]![0]!, spots[i]![1]!));
  await sleep(1000);
  await measure("5 players, no drones, standing", 8);
  let stop = false;
  const volley = { on: true };
  const walking = players.map((p) =>
    fight(
      p,
      () => stop,
      120_000,
      undefined,
      () => volley.on,
    ),
  );
  await sleep(500);
  await measure("5 players shooting, no drones", 10);
  volley.on = false;
  for (const droneType of ["scout", "trooper", "shield", "sniper", "brute"])
    await players[0]!.c.reducers.spawnDrones({
      ...order,
      droneType,
      count: 4,
      level: 50,
      behaviour: droneType === "sniper" ? "cover" : "hunt",
      fire: "training",
      returns: "after5",
      armourId: "heavy",
    });
  put(players[0]!.actor().id, 122, 45);
  await sleep(2500);
  await measure("5 players fight 20 drones", 15);
  stop = true;
  await Promise.all(walking);
}

/** What watching costs (#728): two people with raised weapons, one before the
 * Common Watch and the cameras of the Arrivals hall, one among 20 drones. */
async function sightLoad(
  client: Client,
  wait: Wait,
  operator: Operator,
  put: (id: string, x: number, y: number) => void,
  host: string,
) {
  const players = await Promise.all(
      ["Hall", "Arena"].map((name) => stationPlayer(client, wait, name)),
    ),
    [hall, inArena] = players as [StationPlayer, StationPlayer];
  const home = [...hall.c.db.visibleShipMotion.iter()].find(
    (m) => m.shipId === hall.actor().shipId,
  )!;
  placeKeystone(
    operator,
    home,
    home.systemId,
    players.map((p) => p.actor().id),
  );
  for (const p of players) {
    await wait(() => p.c.db.visibleStations.count() > 0n, "station seen");
    await subscribeArena(p, wait);
    await arm(p, "carbine", wait);
    await putAboard(
      operator,
      p,
      wait,
      [...p.c.db.visibleStations.iter()][0]!.stationId,
    );
  }
  const measure = stepMeter(host);
  put(hall.actor().id, 128, 117);
  put(inArena.actor().id, 110, 47.5);
  await sleep(1500);
  await measure("weapons down, nobody watched", 10);
  let raised = true;
  const aiming = (async () => {
    // A raised weapon stays raised only while the client says so.
    for (let i = 0; raised; i++) {
      await Promise.all(
        players.map((p) =>
          p.c.reducers
            .setCombatAim({ active: true, angle: i / 9 })
            .catch(() => {}),
        ),
      );
      await sleep(250);
    }
  })();
  await sleep(1500);
  await measure("weapons raised, Watch and cameras", 10);
  for (const droneType of ["scout", "trooper", "shield", "sniper", "brute"])
    await inArena.c.reducers.spawnDrones({
      ...order,
      droneType,
      count: 4,
      level: 50,
      behaviour: droneType === "sniper" ? "cover" : "hunt",
      fire: "training",
      returns: "after5",
      armourId: "heavy",
    });
  put(inArena.actor().id, 122, 45);
  await sleep(2500);
  await measure("the same and 20 arena drones", 15);
  raised = false;
  await aiming;
}
