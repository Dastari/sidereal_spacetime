import { oddCallsSmoke } from "./odd-calls-smoke";
import { playerTradeSmoke } from "./player-trade-smoke";
import {
  enterNativePilotSeatFresh,
  holdWalkUntil,
  runSmokePhase,
  sendSeatedPilotIntent,
  smokePilotDiagnostics,
} from "./smoke-phase";
import { toCenterOfMassMotion } from "../packages/sim/src/flight-frame";
import { PREFAB_FLIGHT_PROFILE } from "../packages/sim/src/prefab-flight";
import { systemMapDenialSmoke } from "./system-map-smoke";
import {
  LEGACY_SYSTEM_SEED,
  solarBodyForLegacyKey,
} from "@sidereal/content/shared-system";
import {
  nextSequence,
  intentSequences,
  leaveNativePilot,
  walkStarterTo,
  STARTER_CATALOG,
  STARTER_FLIGHT_MODEL,
  STARTER_PILOT_POSE,
  STARTER_PREFAB,
  STARTER_PREFAB_ID,
} from "./native-starter-smoke";
import { characterComponentsSmoke } from "./character-components-smoke";
import { crewEquipmentSmoke } from "./crew-equipment-smoke";
import { constructionDenialSmoke } from "./construction-smoke";
import { identityLinkSmoke } from "./identity-link-smoke";
import { persistenceSmoke, verifyPersistence } from "./persistence-smoke";
import { arenaSmoke } from "./drone-smoke";
import { factorySmoke } from "./factory-smoke";
import { contrabandSmoke } from "./contraband-smoke";
import { screenSmoke } from "./screen-smoke";
import { watchSmoke } from "./watch-smoke";
import { stationSmoke } from "./station-smoke";
import { stationDefenceSmoke } from "./station-defence-smoke";
import { stationCargoSmoke } from "./station-cargo-smoke";
import { gridCrateSmoke } from "./grid-crate-smoke";
import { stationAirlockSmoke } from "./station-airlock-smoke";
import { stationDockSmoke } from "./station-dock-smoke";
import { stationPadSmoke } from "./station-pad-smoke";
import { combatSmoke } from "./combat-smoke";
import { inventorySmoke } from "./inventory-smoke";
import {
  assertLogInvariants,
  lifecycleSmoke,
  ownerSql,
  verifyLifecycleRestart,
} from "./lifecycle-smoke";
import { verifyMovingAsteroidRestart } from "./smoke-restart-asteroid";
import { operatorCall, operatorSql } from "./smoke-operator";
import { contentDefinitionsSmoke } from "./content-definitions-smoke";
import { developerSmoke } from "./developer-smoke";
import { itemDefinitionsSmoke } from "./item-definitions-smoke";
import { componentDefinitionsSmoke } from "./component-definitions-smoke";
import {
  itemDefinitionLeakSmoke,
  areaPassSmoke,
  visibilityLeakSmoke,
  watchRemoteExhaust,
} from "./visibility-leak-smoke";
import { visitorRoomsSmoke } from "./visitor-rooms-smoke";
import {
  parseSmokeGroups,
  SMOKE_GROUP_NAMES,
  SmokeStepRunner,
  type SmokeGroupName,
} from "./smoke-runner";
import { prefabWalkFrame } from "../packages/sim/src/prefab-construction";
import { canOccupyDeck } from "../packages/sim/src/construction-collision";
import { SHARED_SYSTEM_SEED } from "../packages/content/src/shared-system";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DbConnection, tables } from "../packages/net/src/generated";

if (process.argv.includes("--list-groups")) {
  console.log(SMOKE_GROUP_NAMES.join("\n"));
  process.exit(0);
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(
      "Use npm run smoke or npm run smoke:restart to load dev.toml",
    );
  return value;
}
const host = requiredEnv("SIDEREAL_SMOKE_URL");
const database = requiredEnv("SIDEREAL_SMOKE_DATABASE");
const evidenceDirectory = process.env.SIDEREAL_SMOKE_EVIDENCE_DIR ?? ".runtime";
const evidencePath = (name: string) => join(evidenceDirectory, name);
if (
  !database.endsWith("-smoke") ||
  ["3100", "3200"].includes(new URL(host).port)
)
  throw new Error(
    "Smoke requires an isolated -smoke database off ports 3100/3200",
  );

const wait = async (fn: () => boolean, message: string) => {
  // Long on purpose: a step that is right arrives late on a busy machine.
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timeout: " + message);
};

/**
 * Holds a walk key like the game does: the command is sent again until `done`. The server uses a
 * walk command for 300 ms only, so a single one is lost when a busy machine delays the world step.
 */
const holdWalk = (
  conn: Parameters<typeof nextSequence>[0],
  walk: { dx: number; dy: number; sprint: boolean },
  done: () => boolean,
  message: string,
) =>
  holdWalkUntil({
    conn,
    nextSequence,
    walk,
    done,
    message,
  });

async function client(token?: string) {
  let saved = "";
  let ready = false;
  const connection = DbConnection.builder()
    .withUri(host)
    .withDatabaseName(database)
    .withToken(token)
    .onConnect((c, _i, t) => {
      saved = t;
      c.subscriptionBuilder()
        .onApplied(() => (ready = true))
        .subscribe([
          tables.ownIdentityLinks,
          tables.ownAppearance,
          tables.ownCharacters,
          tables.ownBackground,
          tables.ownShips,
          tables.ownStations,
          tables.ownAuthoredFlights,
          tables.ownShipPower,
          tables.ownAuthoredFlightFittings,
          tables.ownAuthoredFlightPhysics,
          tables.ownGameShipAccess,
          tables.ownConstructionLocation,
          tables.ownEditReceipts,
          tables.ownSpaceBodies,
          tables.ownWorldAdmission,
          tables.visibleBodyMotion,
          tables.visibleBodyDescriptions,
          tables.visibleShipMotion,
          tables.visibleShipDescriptions,
          tables.ownActuatorOutputs,
          tables.ownInteractions,
          tables.ownCombat,
          tables.ownGroundItems,
          tables.ownInventoryState,
          tables.ownInventoryItems,
          tables.ownInventoryContainers,
          tables.ownInventoryHotbar,
          tables.ownReachableCargoContainers,
          tables.ownReachableCargoItems,
          tables.ownCarriedInventoryRevisions,
        ]);
    })
    .build();
  await wait(() => ready, "subscription");
  return { connection, token: saved };
}

/** Join public descriptors and accepted motion; fixture seed supplies labels only. */
const sharedBodies = (c: DbConnection) =>
  [...c.db.visibleBodyDescriptions.iter()].flatMap((d) => {
    const m = c.db.visibleBodyMotion.bodyId.find(d.bodyId);
    return m
      ? [
          {
            ...d,
            ...m,
            id: d.bodyId,
            tick: m.serverTick,
            key:
              SHARED_SYSTEM_SEED.bodies.find((b) => b.id === d.bodyId)?.key ??
              d.bodyId,
          },
        ]
      : [];
  });

const operator = (reducer: string, ...args: string[]) =>
  operatorCall(host, database, reducer, ...args);
const sqlQuery = (query: string) => operatorSql(host, database, query);
const putCharacter = (id: string, x: number, y: number) =>
  operatorSql(
    host,
    database,
    `UPDATE character SET local_x = ${x}, local_y = ${y} WHERE id = '${id}'`,
  );

const restore = process.argv.includes("--verify-restart");
if (restore) {
  const evidence = JSON.parse(
    readFileSync(evidencePath("smoke-identity.json"), "utf8"),
  );
  if (evidence.database && evidence.database !== database)
    throw Error("Restart evidence belongs to a different smoke database");
  const { connection: a } = await client(evidence.token);
  try {
    await wait(
      () =>
        [...a.db.ownShips.iter()].some(
          (s) => s.id === evidence.shipId && s.name === "Persistent Ship",
        ),
      "restart persisted identity/name",
    );
    assert.equal([...a.db.ownEditReceipts.iter()].length, 1);
    await a.reducers.enterLab({ name: "Smoke Alpha" });
    const previousBody = LEGACY_SYSTEM_SEED.bodies.find(
      (body) => body.id === evidence.bodyId,
    );
    const expectedBodyId =
      process.env.SIDEREAL_SMOKE_SOLAR_MIGRATION === "1" &&
      previousBody?.kind !== "asteroid"
        ? (solarBodyForLegacyKey(previousBody?.key ?? "")?.id ??
          evidence.bodyId)
        : evidence.bodyId;
    await wait(
      () => sharedBodies(a).some((body) => body.id === expectedBodyId),
      "expected body after module update",
    );
    const rock = sharedBodies(a).find((b) => b.id === expectedBodyId);
    assert(rock, "authored body identity survived restart");
    if (process.env.SIDEREAL_SMOKE_PERSISTENT_ROWS_ONLY !== "1") {
      const { connection: b } = await client(evidence.collisionToken);
      try {
        await b.reducers.enterLab({ name: "Smoke Beta" });
        const sql = ownerSql(host, database);
        const asteroidRestart = await verifyMovingAsteroidRestart({
          movingRockId: evidence.movingRockId,
          sql,
          readObserverMotion: () => {
            const betaShip = [...b.db.ownShips.iter()][0];
            return betaShip
              ? (b.db.visibleShipMotion.shipId.find(betaShip.id) ?? undefined)
              : undefined;
          },
          readVisibleBodies: () => sharedBodies(b),
          wait,
        });
        console.log(
          "Moving asteroid restart proof passed: " +
            JSON.stringify(asteroidRestart),
        );
      } finally {
        b.disconnect();
      }
    }
    if (evidence.inventoryToken) {
      const { connection: inventory } = await client(evidence.inventoryToken);
      try {
        await inventory.reducers.enterLab({ name: "Inventory Smoke" });
        await wait(
          () => inventory.db.ownInventoryState.count() === 1n,
          "inventory survived restart",
        );
        const item = [...inventory.db.ownInventoryItems.iter()].find(
          (i) => i.id === evidence.inventoryEvidence.itemId,
        );
        assert.equal(item?.equipmentSlot, "hand");
        assert(
          [...inventory.db.ownInventoryItems.iter()].some(
            (i) => i.id === evidence.inventoryEvidence.pistolId,
          ),
          "displaced pistol UUID survives restart in carried storage",
        );
        assert.equal(
          [...inventory.db.ownInventoryState.iter()][0].revision.toString(),
          evidence.inventoryEvidence.revision,
        );
        assert(
          [...inventory.db.ownInventoryItems.iter()].some(
            (i) => i.id === evidence.inventoryEvidence.packId,
          ),
        );
      } finally {
        inventory.disconnect();
      }
    }
    if (evidence.combatToken) {
      const { connection: combat } = await client(evidence.combatToken);
      try {
        await combat.reducers.enterLab({ name: "Combat Smoke" });
        await wait(
          () => combat.db.ownCombat.count() === 1n,
          "combat survived restart",
        );
        const row = [...combat.db.ownCombat.iter()][0];
        assert.equal(row.weaponItemId, evidence.combatEvidence.itemId);
        assert.equal(row.revision.toString(), evidence.combatEvidence.revision);
        assert.equal(
          row.shotSequence.toString(),
          evidence.combatEvidence.shotSequence,
        );
        assert.equal(row.aimActive, false);
        assert(
          row.energy >= evidence.combatEvidence.energy &&
            row.energy <= row.capacity,
        );
      } finally {
        combat.disconnect();
      }
    }
    if (evidence.persistenceEvidence)
      await verifyPersistence(client, evidence.persistenceEvidence, wait);
    if (evidence.lifecycleEvidence) {
      const sql = ownerSql(host, database);
      const restored = await verifyLifecycleRestart(
        client,
        wait,
        sql,
        evidence.lifecycleEvidence,
      );
      console.log(
        "Lifecycle restart proof passed: " +
          JSON.stringify({ ...restored, log: assertLogInvariants(sql) }),
      );
    }
    console.log(
      process.env.SIDEREAL_SMOKE_PERSISTENT_ROWS_ONLY === "1"
        ? "Restart persistence proof passed: ship/receipt, inventory/equipment, combat balances, and both full appearance/item/container/hotbar snapshots survived. Transient moving-body discovery was not asserted."
        : "Restart proof passed: ship UUID, name, receipt, world bodies and asteroid momentum survived.",
    );
  } finally {
    a.disconnect();
  }
} else {
  const groups = parseSmokeGroups(process.argv.slice(2));
  const runner = new SmokeStepRunner();
  const summary: Record<string, unknown> = {
    date: new Date().toISOString(),
    database,
    groups,
  };
  const restartEvidence: Record<string, unknown> = { database };

  // Every isolated -smoke database starts with the owner-picked starter prefab (Wren).
  operator(
    "operator_set_starter_prefab",
    JSON.stringify(`smoke-starter-${Date.now()}`),
    JSON.stringify(STARTER_PREFAB_ID),
    JSON.stringify(STARTER_CATALOG.revision),
    "false",
  );
  summary.starter_prefab = STARTER_PREFAB_ID;

  async function runShipsGroup() {
    const first = await client();
    const second = await client();
    const a = first.connection;
    const b = second.connection;
    try {
      let ship!: ReturnType<typeof a.db.ownShips.iter> extends Iterable<infer R>
        ? R
        : never;
      let celestialId = "";
      let movingRockId = "";

      const setup = await runner.step(
        "ships",
        "starter-prefab-and-views",
        async () => {
          await a.reducers.enterLab({ name: "Smoke Alpha" });
          await b.reducers.enterLab({ name: "Smoke Beta" });
          await a.reducers.claimInputControl({});
          await b.reducers.claimInputControl({});
          await wait(
            () => a.db.ownShips.count() === 1n && b.db.ownShips.count() === 1n,
            "two private ships",
          );
          ship = [...a.db.ownShips.iter()][0]!;
          const other = [...b.db.ownShips.iter()][0]!;
          for (const row of [ship, other])
            for (const column of ["massKg", "thrustN", "turnAcceleration"])
              assert.equal(
                Object.hasOwn(row, column),
                false,
                "obsolete flight rating leaked: " + column,
              );
          summary.compiled_only_ship_projection = true;
          assert.notEqual(ship.id, other.id);
          assert.deepEqual(
            [ship.x, ship.y, other.x, other.y],
            [0, 0, 50, 0],
            "Collision proof requires the first two canonical berths. Use managed smoke --smoke-name LABEL --fresh-smoke; never reuse/reset an occupied review system.",
          );
          assert.equal(a.db.ownShips.count(), 1n);
          assert.equal(b.db.ownShips.count(), 1n);
          summary.isolated_views = true;
          await assert.rejects(
            b.reducers.renameShip({
              shipId: ship.id,
              name: "Intrusion",
              expectedRevision: ship.revision,
              operationId: "forbidden-edit",
            }),
          );
          summary.unauthorized_edit_rejected = true;
          let privateRejected = false;
          b.subscriptionBuilder()
            .onError(() => (privateRejected = true))
            .subscribe("SELECT * FROM ship");
          await wait(() => privateRejected, "private table rejection");
          summary.private_table_rejected = true;
        },
      );

      if (setup.ok) {
        await runner.step("ships", "visibility-leak", async () => {
          summary.visibility_leak = await visibilityLeakSmoke({
            host,
            database,
            owner: a,
            observer: b,
            observerToken: second.token,
            sql: ownerSql(host, database),
            wait,
          });
        });

        await runner.step("ships", "area-passes", async () => {
          summary.area_passes = await areaPassSmoke({
            ...{ host, database, owner: a, observer: b, wait },
            write: (query) => operatorSql(host, database, query),
            turn: (on) =>
              operator(
                "operator_set_area_passes",
                `"smoke-areas-${on}"`,
                String(on),
              ),
          });
        });

        await runner.step("ships", "shared-bodies", async () => {
          await wait(
            () =>
              sharedBodies(a).length === SHARED_SYSTEM_SEED.bodies.length &&
              sharedBodies(b).length === SHARED_SYSTEM_SEED.bodies.length,
            "canonical shared bodies",
          );
          const bodyIds = new Set(sharedBodies(a).map((r) => r.id));
          assert.deepEqual(
            new Set(sharedBodies(b).map((r) => r.id)),
            bodyIds,
            "both accounts discover the same canonical bodies",
          );
          assert.equal(
            a.db.ownSpaceBodies.count(),
            0n,
            "fresh shared entry exposes no private fixture bodies",
          );
          assert.equal(b.db.ownSpaceBodies.count(), 0n);
          assert.equal(a.db.ownWorldAdmission.count(), 1n);
          assert.equal(b.db.ownWorldAdmission.count(), 1n);
          let bodiesRejected = false;
          b.subscriptionBuilder()
            .onError(() => (bodiesRejected = true))
            .subscribe("SELECT * FROM space_body");
          await wait(() => bodiesRejected, "private body table rejected");
          await a.reducers.enterLab({ name: "Smoke Alpha" });
          assert.equal(
            sharedBodies(a).length,
            SHARED_SYSTEM_SEED.bodies.length,
            "enter is idempotent",
          );
          assert.deepEqual(
            new Set(sharedBodies(a).map((r) => r.id)),
            bodyIds,
            "catalog refresh preserves all placed body UUIDs",
          );
          const celestial = sharedBodies(a).filter((r) => r.kind === "planet");
          assert.equal(
            celestial.length,
            SHARED_SYSTEM_SEED.bodies.filter((b) => b.kind === "planet").length,
            "the current authored planet and moon chart is admitted for observation",
          );
          assert(
            celestial.every((r) =>
              SHARED_SYSTEM_SEED.bodies.some(
                (b) => b.id === r.id && b.appearance === r.appearance,
              ),
            ),
            "every celestial appearance matches its server-authored pin",
          );
          assert(
            celestial.filter((r) => Math.hypot(r.x, r.y) > 1000).length >= 8,
            "new planet destinations are distributed across the lab",
          );
          celestialId = celestial[0]!.id;
          summary.canonical_shared_bodies = true;
        });

        await runner.step(
          "ships",
          "asteroid-collision-and-exhaust",
          async () => {
            // Beta watches Alpha's thrusters fire through the exterior-only exhaust view.
            // Open the observer socket before seating Alpha so connection setup latency
            // cannot push the ship's fresh power solve past its 100 ms gate.
            const exhaustWatch = await watchRemoteExhaust({
              host,
              database,
              owner: a,
              observer: b,
              observerToken: second.token,
              wait,
            });
            await enterNativePilotSeatFresh({
              phase: "alpha:enter-pilot",
              conn: a,
              walkToApproach: () =>
                walkStarterTo(a, STARTER_PILOT_POSE.approach),
            });
            const rockMoving = () =>
              sharedBodies(b).some(
                (r) => r.key === "approach-rock" && r.vy > 0 && r.tick > 0n,
              );
            await runSmokePhase(
              "alpha:asteroid-approach",
              async () => {
                for (let i = 1; i <= 300 && !rockMoving(); i++) {
                  await sendSeatedPilotIntent({
                    phase: "alpha:asteroid-approach:set-intent",
                    conn: a,
                    nextSequence,
                    throttle: 0.15,
                    turn: 0,
                    paceMs: i === 1 ? 0 : 100,
                    extraDiagnostics: { iteration: i },
                  });
                }
                await a.reducers.setIntent({
                  sprint: false,
                  sequence: nextSequence(a),
                  throttle: 0,
                  turn: 0,
                  dx: 0,
                  dy: 0,
                });
              },
              () => smokePilotDiagnostics(a),
            );
            summary.remote_exhaust = await exhaustWatch.finish();
            await wait(
              () =>
                sharedBodies(b).some(
                  (r) => r.key === "approach-rock" && r.vy > 0 && r.tick > 0n,
                ),
              "server asteroid collision",
            );
            const movingRock = sharedBodies(b).find(
              (r) => r.key === "approach-rock",
            )!;
            movingRockId = movingRock.id;
            const collisionShip = [...a.db.ownShips.iter()][0]!;
            assert(
              collisionShip.vy < 10,
              "ship loses forward speed on contact",
            );
            assert(
              sharedBodies(a).find((r) => r.id === movingRock.id)!.vy > 0,
              "the same canonical rock's impulse is visible to both accounts",
            );
            summary.server_asteroid_collision = {
              rockVx: movingRock.vx,
              rockVy: movingRock.vy,
              rockX: movingRock.x,
              rockY: movingRock.y,
            };
          },
        );
      } else {
        for (const dep of [
          "visibility-leak",
          "shared-bodies",
          "asteroid-collision-and-exhaust",
        ]) {
          runner.skip("ships", dep, "starter-prefab-and-views failed");
        }
      }

      await runner.step("ships", "ifcs-flight", async () => {
        const { connection: flight } = await client();
        try {
          await flight.reducers.enterLab({ name: "IFCS proof" });
          await flight.reducers.claimInputControl({});
          await wait(() => flight.db.ownShips.count() === 1n, "IFCS fixture");
          await enterNativePilotSeatFresh({
            phase: "ifcs:enter-pilot",
            conn: flight,
            walkToApproach: () =>
              walkStarterTo(flight, STARTER_PILOT_POSE.approach),
          });
          const actuatorCount = BigInt(
            STARTER_FLIGHT_MODEL.fittings.filter((f) => f.role === "actuator")
              .length,
          );
          await wait(
            () => flight.db.ownActuatorOutputs.count() === actuatorCount,
            "bounded fixture output rows",
          );
          assert(
            [...flight.db.ownActuatorOutputs.iter()].every(
              (o) => o.shipId === [...flight.db.ownShips.iter()][0]!.id,
            ),
            "telemetry is scoped to own ship",
          );
          let outputRejected = false;
          flight
            .subscriptionBuilder()
            .onError(() => (outputRejected = true))
            .subscribe("SELECT * FROM actuator_output");
          await wait(() => outputRejected, "private actuator table rejected");
          const commandFlight = async (
            subPhase: string,
            iteration: number,
            throttle: number,
            turn: number,
          ) => {
            if (throttle !== 0 || turn !== 0) {
              await sendSeatedPilotIntent({
                phase: `ifcs:${subPhase}`,
                conn: flight,
                nextSequence,
                throttle,
                turn,
                paceMs: iteration === 0 ? 0 : 100,
                extraDiagnostics: { iteration },
              });
              return;
            }
            const seq = nextSequence(flight);
            await runSmokePhase(
              `ifcs:${subPhase}`,
              () =>
                flight.reducers.setIntent({
                  sprint: false,
                  sequence: seq,
                  throttle,
                  turn,
                  dx: 0,
                  dy: 0,
                }),
              () =>
                smokePilotDiagnostics(flight, {
                  iteration,
                  sequence: seq.toString(),
                  throttle,
                  turn,
                }),
            );
            await new Promise((r) => setTimeout(r, 100));
          };
          for (let i = 0; i < 6; i++) await commandFlight("accel", i, 1, 1);
          const moving = [...flight.db.ownShips.iter()][0]!;
          const physics = [...flight.db.ownAuthoredFlightPhysics.iter()].find(
            (p) => p.shipId === moving.id,
          )!;
          assert.equal(
            physics.status,
            "ready",
            "live physical compilation is ready",
          );
          const envelope = JSON.parse(physics.envelopeJson);
          assert(
            Math.hypot(moving.vx, moving.vy) > 0.25 &&
              envelope.angularPositive > 0 &&
              moving.omega > 0.01 &&
              moving.omega <= PREFAB_FLIGHT_PROFILE.maxAngularSpeed + 1e-6,
            `available engines accelerate and turn by allocated torque within the rate limit: ${JSON.stringify(
              {
                speed: Math.hypot(moving.vx, moving.vy),
                omega: moving.omega,
                angularPositive: envelope.angularPositive,
              },
            )}`,
          );
          const brakingFiring = () =>
            [...flight.db.ownActuatorOutputs.iter()].some(
              (o) => o.throttle > 0,
            );
          let brakingSeen = false;
          for (let i = 0; i < 45; i++) {
            await commandFlight("brake", i, 0, 0);
            brakingSeen ||= brakingFiring();
          }
          assert(brakingSeen, "achieved braking output is subscribed");
          const stopped = [...flight.db.ownShips.iter()][0]!;
          assert(
            Math.hypot(stopped.vx, stopped.vy) < 0.03,
            "fresh released input applies reverse thrust",
          );
          assert(
            Math.abs(stopped.omega) < 0.003,
            "fresh released input applies counter-torque",
          );
          for (let i = 0; i < 4; i++)
            await commandFlight("coast-setup", i, 1, 1);
          await new Promise((r) => setTimeout(r, 500));
          await wait(
            () =>
              [...flight.db.ownActuatorOutputs.iter()].every(
                (o) => o.throttle === 0,
              ),
            "expiry clears achieved output",
          );
          const expired = [...flight.db.ownShips.iter()][0]!;
          await new Promise((r) => setTimeout(r, 300));
          const coast = [...flight.db.ownShips.iter()][0]!;
          const expiredCOM = toCenterOfMassMotion(expired, physics);
          const coastCOM = toCenterOfMassMotion(coast, physics);
          assert(
            Math.abs(coastCOM.vx - expiredCOM.vx) < 1e-10,
            "expired control preserves COM velocity X",
          );
          assert(
            Math.abs(coastCOM.vy - expiredCOM.vy) < 1e-10,
            "expired control preserves COM velocity Y",
          );
          assert.equal(
            coast.omega,
            expired.omega,
            "expired control cannot continue assisted torque",
          );
          await leaveNativePilot(flight);
          await commandFlight("unseated-zero", 0, 0, 0);
          const unseated = [...flight.db.ownShips.iter()][0]!;
          // A ship that nobody flies comes to rest by itself (#1592): its spin only gets less.
          assert(
            unseated.omega * coast.omega >= 0 &&
              Math.abs(unseated.omega) <= Math.abs(coast.omega),
            "walking input cannot reactivate flight computer",
          );
          summary.ifcs_engine_braking_and_authority_expiry = true;
        } finally {
          flight.disconnect();
        }
      });

      if (setup.ok) {
        await runner.step("ships", "ship-rename-and-movement", async () => {
          await a.reducers.renameShip({
            shipId: ship.id,
            name: "Persistent Ship",
            expectedRevision: ship.revision,
            operationId: "persistent-edit",
          });
          await a.reducers.renameShip({
            shipId: ship.id,
            name: "Persistent Ship",
            expectedRevision: ship.revision,
            operationId: "persistent-edit",
          });
          await assert.rejects(
            a.reducers.renameShip({
              shipId: ship.id,
              name: "Stale",
              expectedRevision: ship.revision,
              operationId: "stale-edit",
            }),
          );
          await assert.rejects(
            a.reducers.renameShip({
              shipId: ship.id,
              name: "Wrong payload",
              expectedRevision: ship.revision,
              operationId: "persistent-edit",
            }),
          );
          await wait(
            () => a.db.ownEditReceipts.count() === 1n,
            "one idempotent receipt",
          );
          summary.revision_idempotency = true;
          if (
            ![...a.db.ownAuthoredFlights.iter()].some(
              (r) => r.seatState === "seated",
            )
          ) {
            await enterNativePilotSeatFresh({
              phase: "alpha:authoritative-flight:enter-pilot",
              conn: a,
              walkToApproach: () =>
                walkStarterTo(a, STARTER_PILOT_POSE.approach),
            });
          }
          await sendSeatedPilotIntent({
            phase: "alpha:authoritative-flight:set-intent",
            conn: a,
            nextSequence,
            throttle: 1,
            turn: 0,
          });
          await wait(
            () => [...a.db.ownShips.iter()][0]!.vy > 0,
            "authority thrust",
          );
          summary.authoritative_flight = true;
          await leaveNativePilot(a);
          await assert.rejects(
            a.reducers.setIntent({
              sprint: false,
              sequence: nextSequence(a),
              throttle: 1,
              turn: 0,
              dx: 0,
              dy: 0,
            }),
            /Occupy the control station to pilot/,
          );
          summary.unseated_control_rejected = true;
          await holdWalk(
            a,
            { dx: 1, dy: 0, sprint: false },
            () => [...a.db.ownCharacters.iter()][0]!.localX > 0,
            "local-frame walking",
          );
          summary.authoritative_walk = true;
          await assert.rejects(
            a.reducers.setIntent({
              sprint: false,
              sequence: nextSequence(a),
              throttle: 0,
              turn: 0,
              dx: 100,
              dy: 0,
            }),
          );
          summary.invalid_input_rejected = true;
          await enterNativePilotSeatFresh({
            phase: "alpha:sprint-anchor:enter-pilot",
            conn: a,
            walkToApproach: () => walkStarterTo(a, STARTER_PILOT_POSE.approach),
          });
          await runSmokePhase(
            "alpha:sprint-anchor:leave-pilot",
            () => leaveNativePilot(a),
            () => smokePilotDiagnostics(a),
          );
          const ownActor = () => [...a.db.ownCharacters.iter()][0]!;
          const sprintStartX = ownActor().localX;
          // At STARTER_PILOT_POSE.approach [0, 3.625] the starboard bridge wall is 1.75 m away.
          // Full dx = 1 (6.72 m/s) hits that wall in 260 ms and clears sprinting to false on a
          // busy-host step catch-up; dx = 0.1 keeps the full sprint speed path with 2.6 s runway
          // and leaves open deck ahead for the stale-sequence no-op check (#3216).
          await holdWalk(
            a,
            { dx: 0.1, dy: 0, sprint: true },
            () => ownActor().sprinting && ownActor().localX > sprintStartX,
            "authoritative sprint displacement",
          );
          await a.reducers.setIntent({
            sequence: nextSequence(a),
            throttle: 0,
            turn: 0,
            dx: 0,
            dy: 0,
            sprint: true,
          });
          await wait(
            () => !ownActor().sprinting,
            "zero movement clears sprint",
          );
          const stopped = { x: ownActor().localX, y: ownActor().localY };
          const staleSequence = intentSequences.get(a)! - 1n;
          await a.reducers.setIntent({
            sequence: staleSequence,
            throttle: 0,
            turn: 0,
            dx: 1,
            dy: 0,
            sprint: true,
          });
          await new Promise((r) => setTimeout(r, 200));
          assert.equal(
            ownActor().localX,
            stopped.x,
            "stale input leaves accepted stop unchanged",
          );
          assert.equal(ownActor().localY, stopped.y);
          assert.equal(ownActor().sprinting, false);
          summary.stale_input_is_noop = true;

          await enterNativePilotSeatFresh({
            phase: "alpha:sprint-timeout:enter-pilot",
            conn: a,
            walkToApproach: () => walkStarterTo(a, STARTER_PILOT_POSE.approach),
          });
          await runSmokePhase(
            "alpha:sprint-timeout:leave-pilot",
            () => leaveNativePilot(a),
            () => smokePilotDiagnostics(a),
          );
          await holdWalk(
            a,
            { dx: 0, dy: -0.2, sprint: true },
            () => ownActor().sprinting,
            "sprint before input timeout",
          );
          await wait(
            () => !ownActor().sprinting,
            "input timeout clears sprint",
          );
          await enterNativePilotSeatFresh({
            phase: "alpha:seated-walk-block:enter-pilot",
            conn: a,
            walkToApproach: () => walkStarterTo(a, STARTER_PILOT_POSE.approach),
          });
          await a.reducers.setIntent({
            sequence: nextSequence(a),
            throttle: 0,
            turn: 0,
            dx: 1,
            dy: 0,
            sprint: true,
          });
          await new Promise((resolve) => setTimeout(resolve, 150));
          assert.equal(ownActor().sprinting, false);
          assert.equal(ownActor().localX, STARTER_PILOT_POSE.position[0]);
          assert.equal(ownActor().localY, STARTER_PILOT_POSE.position[1]);
          await runSmokePhase(
            "alpha:seated-walk-block:leave-pilot",
            () => leaveNativePilot(a),
            () => smokePilotDiagnostics(a),
          );
          await holdWalk(
            a,
            { dx: 0.15, dy: 0, sprint: true },
            () => ownActor().sprinting,
            "sprint before station acquisition",
          );
          await enterNativePilotSeatFresh({
            phase: "alpha:sprint-acquisition:acquire-pilot",
            conn: a,
          });
          await wait(
            () => !ownActor().sprinting,
            "station acquisition clears sprint",
          );
          await runSmokePhase(
            "alpha:sprint-acquisition:leave-pilot",
            () => leaveNativePilot(a),
            () => smokePilotDiagnostics(a),
          );
          summary.authoritative_sprint_and_resets = true;

          await enterNativePilotSeatFresh({
            phase: "alpha:hull-collision:enter-pilot",
            conn: a,
            walkToApproach: () => walkStarterTo(a, STARTER_PILOT_POSE.approach),
          });
          await runSmokePhase(
            "alpha:hull-collision:leave-pilot",
            () => leaveNativePilot(a),
            () => smokePilotDiagnostics(a),
          );
          const walkFor = async (dx: number, dy: number, duration: number) => {
            const end = Date.now() + duration;
            while (Date.now() < end) {
              await a.reducers.setIntent({
                sprint: false,
                sequence: nextSequence(a),
                throttle: 0,
                turn: 0,
                dx,
                dy,
              });
              await new Promise((r) => setTimeout(r, 100));
            }
            await a.reducers.setIntent({
              sprint: false,
              sequence: nextSequence(a),
              throttle: 0,
              turn: 0,
              dx: 0,
              dy: 0,
            });
          };
          const walkFrame = prefabWalkFrame(STARTER_PREFAB, STARTER_CATALOG);
          const standing = (x: number, y: number) =>
            canOccupyDeck(
              walkFrame,
              {
                shipId: walkFrame.shipId,
                deckId: walkFrame.deckId,
                position: [x, y],
              },
              0.3,
            );
          const bow =
            STARTER_PILOT_POSE.position[1] > STARTER_PILOT_POSE.approach[1]
              ? 1
              : -1;
          await walkFor(0, bow, 2500);
          const atHull = ownActor();
          assert(
            standing(atHull.localX, atHull.localY) &&
              !standing(atHull.localX, atHull.localY + bow * 0.5),
            `authority stops crew at the hull: ${atHull.localX},${atHull.localY}`,
          );
          summary.authoritative_native_hull_collision = true;
        });

        await runner.step("ships", "system-map-denial", async () => {
          summary.system_map_denial = await systemMapDenialSmoke(a);
        });

        await runner.step("ships", "construction-denial", async () => {
          summary.construction_authority_denials =
            await constructionDenialSmoke(a, b);
        });

        await runner.step("ships", "visitor-rooms", async () => {
          summary.visitor_rooms = await visitorRoomsSmoke({
            host,
            database,
            client,
            wait,
            sql: ownerSql(host, database),
            write: sqlQuery,
          });
        });

        restartEvidence.token = first.token;
        restartEvidence.shipId = ship.id;
        restartEvidence.bodyId = celestialId;
        restartEvidence.collisionToken = second.token;
        restartEvidence.movingRockId = movingRockId;
      } else {
        for (const dep of [
          "ship-rename-and-movement",
          "system-map-denial",
          "construction-denial",
          "visitor-rooms",
        ]) {
          runner.skip("ships", dep, "starter-prefab-and-views failed");
        }
      }
    } finally {
      a.disconnect();
      b.disconnect();
    }
  }

  async function runInventoryGroup() {
    const lifecycleSql = ownerSql(host, database);

    await runner.step("inventory", "inventory-authority", async () => {
      const inventoryClient = await client();
      const peer = await client();
      try {
        await peer.connection.reducers.enterLab({ name: "Inventory Peer" });
        await peer.connection.reducers.claimInputControl({});
        const inventoryEvidence = await inventorySmoke(
          inventoryClient.connection,
          peer.connection,
          wait,
          operator,
        );
        restartEvidence.inventoryToken = inventoryClient.token;
        restartEvidence.inventoryEvidence = inventoryEvidence;
        summary.inventory_authority_packing_equipment_hotbar_privacy = true;
      } finally {
        inventoryClient.connection.disconnect();
        peer.connection.disconnect();
      }
    });

    await runner.step("inventory", "character-components", async () => {
      summary.character_components = await characterComponentsSmoke(
        client,
        wait,
      );
    });

    await runner.step("inventory", "persistence", async () => {
      const persistenceEvidence = await persistenceSmoke(client, wait);
      restartEvidence.persistenceEvidence = persistenceEvidence;
      summary.two_account_appearance_inventory_equipment_reconnect = true;
    });

    await runner.step("inventory", "lifecycle", async () => {
      const lifecycleEvidence = await lifecycleSmoke(
        client,
        wait,
        lifecycleSql,
      );
      summary.lifecycle_created_restored_one_event_per_move_private = {
        characterSequence: lifecycleEvidence.characterSequence,
        movedItems: lifecycleEvidence.movedItems,
      };
      summary.lifecycle_log = assertLogInvariants(lifecycleSql);
      restartEvidence.lifecycleEvidence = {
        token: lifecycleEvidence.token,
        characterId: lifecycleEvidence.characterId,
        characterSequence: lifecycleEvidence.characterSequence,
      };
    });

    await runner.step("inventory", "content-definitions", async () => {
      summary.content_definitions_x1 = await contentDefinitionsSmoke(
        host,
        database,
        wait,
        operator,
        lifecycleSql,
      );
    });

    await runner.step("inventory", "developer-mode", async () => {
      summary.developer_mode = await developerSmoke(
        host,
        database,
        wait,
        operator,
        lifecycleSql,
      );
    });

    await runner.step("inventory", "crew-equipment", async () => {
      summary.crew_equipment = await crewEquipmentSmoke(client, wait, operator);
    });

    await runner.step("inventory", "item-definitions", async () => {
      summary.item_definitions_x2 = await itemDefinitionsSmoke(
        host,
        database,
        wait,
        operator,
        lifecycleSql,
      );
    });

    await runner.step("inventory", "component-definitions", async () => {
      summary.component_definitions_x3b = await componentDefinitionsSmoke(
        host,
        database,
        wait,
        operator,
        lifecycleSql,
      );
    });

    await runner.step("inventory", "item-definition-leak", async () => {
      const owner = await client();
      const observer = await client();
      try {
        await owner.connection.reducers.enterLab({ name: "Pin Owner" });
        await observer.connection.reducers.enterLab({ name: "Pin Observer" });
        await owner.connection.reducers.claimStarterKit({});
        await observer.connection.reducers.claimStarterKit({});
        await wait(
          () =>
            owner.connection.db.ownInventoryItems.count() > 0n &&
            observer.connection.db.ownInventoryItems.count() > 0n,
          "owner and observer starter items for X-2 leak check",
        );
        summary.item_definition_leak = await itemDefinitionLeakSmoke({
          host,
          database,
          owner: owner.connection,
          observer: observer.connection,
          observerToken: observer.token,
          sql: lifecycleSql,
          wait,
        });
      } finally {
        owner.connection.disconnect();
        observer.connection.disconnect();
      }
    });

    await runner.step("inventory", "odd-calls", async () => {
      summary.odd_calls = await oddCallsSmoke(client, wait, lifecycleSql);
    });

    await runner.step("inventory", "player-trade", async () => {
      await playerTradeSmoke(client, wait, operator, lifecycleSql, sqlQuery);
    });
    if (process.env.SIDEREAL_SMOKE_OIDC_TOKEN_FILE) {
      await runner.step("inventory", "oidc-identity-link", async () => {
        summary.real_oidc_identity_link = await identityLinkSmoke(
          client,
          readFileSync(
            process.env.SIDEREAL_SMOKE_OIDC_TOKEN_FILE!,
            "utf8",
          ).trim(),
          wait,
        );
      });
    }
  }

  async function runCombatGroup() {
    await runner.step("combat", "combat-authority", async () => {
      const combatClient = await client();
      const peer = await client();
      let combatEvidence;
      try {
        await peer.connection.reducers.enterLab({ name: "Combat Peer" });
        await peer.connection.reducers.claimInputControl({});
        combatEvidence = await combatSmoke(
          combatClient.connection,
          peer.connection,
          wait,
        );
      } finally {
        combatClient.connection.disconnect();
        peer.connection.disconnect();
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      const combatReconnect = await client(combatClient.token);
      try {
        await combatReconnect.connection.reducers.enterLab({
          name: "Combat Smoke",
        });
        await wait(
          () => combatReconnect.connection.db.ownCombat.count() === 1n,
          "combat reconnect",
        );
        const combatRow = [
          ...combatReconnect.connection.db.ownCombat.iter(),
        ][0]!;
        assert.equal(combatRow.weaponItemId, combatEvidence.itemId);
        assert.equal(combatRow.revision.toString(), combatEvidence.revision);
        assert.equal(
          combatRow.shotSequence.toString(),
          combatEvidence.shotSequence,
        );
        assert.equal(combatRow.aimActive, false);
        assert(
          combatRow.energy >= combatEvidence.energy &&
            combatRow.energy <= combatRow.capacity,
        );
      } finally {
        combatReconnect.connection.disconnect();
      }
      restartEvidence.combatToken = combatClient.token;
      restartEvidence.combatEvidence = combatEvidence;
      summary.combat_authority_energy_aim_cooldown_retry_persistence = true;
    });

    await runner.step("combat", "station-defence", async () => {
      summary.plan_station_defence = await stationDefenceSmoke(
        client,
        wait,
        operator,
        sqlQuery,
      );
    });

    await runner.step("combat", "arena-and-armoury", async () => {
      summary.arena_and_armoury = await arenaSmoke(
        client,
        wait,
        operator,
        putCharacter,
      );
    });

    await runner.step("combat", "contraband", async () => {
      summary.contraband = await contrabandSmoke(
        client,
        wait,
        operator,
        sqlQuery,
      );
    });

    await runner.step("combat", "station-screens", async () => {
      summary.station_screens = await screenSmoke(
        client,
        wait,
        operator,
        putCharacter,
      );
    });

    await runner.step("combat", "station-watch", async () => {
      summary.station_watch = await watchSmoke(
        client,
        wait,
        operator,
        putCharacter,
      );
    });
  }

  // A ship left at a berth, by a step that failed or by the freighter, would keep the next step
  // from moving the station.
  const freeBerths = () =>
    operatorSql(host, database, "DELETE FROM station_berth_claim");
  async function runStationGroup() {
    await runner.step("station", "station-visit", async () => {
      summary.plan_station_visit = await stationSmoke(
        client,
        wait,
        operator,
        sqlQuery,
      );
    });

    await runner.step("station", "station-berth", async () => {
      summary.plan_station_berth = await stationDockSmoke(
        client,
        wait,
        operator,
      );
    });

    await runner.step("station", "station-pad", async () => {
      freeBerths();
      summary.plan_station_pad = await stationPadSmoke(client, wait, operator, {
        host,
        database,
      });
    });
  }

  // The other half of the station work, in a database of its own: together they took eight of the
  // eleven minutes, and no other group takes more than two.
  async function runYardGroup() {
    await runner.step("yard", "station-airlock", async () => {
      freeBerths();
      summary.plan_station_airlock = await stationAirlockSmoke(
        client,
        wait,
        operator,
      );
    });

    await runner.step("yard", "station-cargo", async () => {
      freeBerths();
      summary.plan_station_cargo = await stationCargoSmoke(
        client,
        wait,
        operator,
      );
    });

    await runner.step("yard", "grid-crate-sale", async () => {
      freeBerths();
      summary.grid_crate_sale = await gridCrateSmoke(client, wait, operator);
    });

    await runner.step("yard", "factory-line", async () => {
      freeBerths();
      summary.factory_line = await factorySmoke(
        client,
        wait,
        operator,
        sqlQuery,
      );
    });
  }

  const groupRunners: Record<SmokeGroupName, () => Promise<void>> = {
    ships: runShipsGroup,
    inventory: runInventoryGroup,
    combat: runCombatGroup,
    station: runStationGroup,
    yard: runYardGroup,
  };

  for (const group of groups) {
    await groupRunners[group]();
  }

  summary.steps = runner.records;
  summary.faults = runner.faults();

  if (groups.length === SMOKE_GROUP_NAMES.length && !runner.faults().length) {
    writeFileSync(
      evidencePath("smoke-identity.json"),
      JSON.stringify(restartEvidence),
      { mode: 0o600 },
    );
  }
  const resultsFile =
    groups.length === SMOKE_GROUP_NAMES.length
      ? "smoke-results.json"
      : `smoke-results-${groups.join("-")}.json`;
  writeFileSync(
    evidencePath(resultsFile),
    JSON.stringify(summary, null, 2) + "\n",
  );
  console.log(runner.formatReport());
  console.log(JSON.stringify(summary, null, 2));
  if (runner.faults().length > 0) {
    process.exitCode = 1;
  }
}
