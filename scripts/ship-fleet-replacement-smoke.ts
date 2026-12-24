/** Isolated rehearsal: a parked fleet ship is replaced while its owner plays on another ship (#926).
 * Run after ship-wipe-seed.ts, with the real operator tools. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { DbConnection, tables } from "../packages/net/src/generated";

const host = process.env.SIDEREAL_SMOKE_URL ?? "",
  database = process.env.SIDEREAL_SMOKE_DATABASE ?? "",
  evidence = process.env.SIDEREAL_SMOKE_EVIDENCE_DIR ?? "";
if (
  !host ||
  !evidence ||
  !database.endsWith("-smoke") ||
  new URL(host).port === "3100"
)
  throw Error("Fleet replacement requires an isolated smoke database");
const SOURCE = "fed.m.heron-fleet",
  TARGET = "fed.s.petrel-fleet";
const [owner] = (
  JSON.parse(readFileSync(join(evidence, "ship-wipe-seed.json"), "utf8")) as {
    accounts: {
      name: string;
      token: string;
      characterId: string;
      shipId: string;
    }[];
  }
).accounts;

/** Never blocks: the owner has to stay connected while the operator works. */
const python = async (script: string, command: string, ...args: string[]) => {
  const { stdout } = await promisify(execFile)(
    "python3",
    [
      `scripts/${script}.py`,
      command,
      ...["--server", host, "--database", database],
      ...args,
    ],
    { encoding: "utf8" },
  );
  return JSON.parse(stdout.slice(stdout.indexOf("{")));
};
const replace = (command: string, ...args: string[]) =>
  python("ship_replace", command, ...args);
/** The refusal the server gave. */
const refusal = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    const { stderr, stdout, message } = error as Record<string, unknown>;
    return [message, stderr, stdout].join("\n");
  }
  throw Error("The operator command should have been refused");
};
async function until(ready: () => boolean, what: string) {
  for (const end = Date.now() + 15000; !ready();)
    if (Date.now() > end) throw Error("Timeout: " + what);
    else await new Promise((done) => setTimeout(done, 25));
}

let subscribed = false;
const c = DbConnection.builder()
  .withUri(host)
  .withDatabaseName(database)
  .withToken(owner.token)
  .onConnect((c) => {
    c.subscriptionBuilder()
      .onApplied(() => (subscribed = true))
      .subscribe([
        tables.ownCharacters,
        tables.ownShips,
        tables.ownConstructionLocation,
        tables.ownInventoryItems,
      ]);
  })
  .build();
try {
  await until(() => subscribed, "subscription");
  await c.reducers.enterLab({ name: "ignored" });
  const me = () => {
    const [{ id, shipId, localX, localY }] = [...c.db.ownCharacters.iter()];
    const [place] = [...c.db.ownConstructionLocation.iter()];
    return {
      ...{ id, shipId, localX, localY },
      aboard: place?.instanceId,
      items: [...c.db.ownInventoryItems.iter()].map((r) => r.id).sort(),
    };
  };
  await until(() => me().aboard === owner.shipId, "owner aboard");

  const fleetPlan = join(evidence, "fleet-plan.json"),
    backups = join(evidence, "backups");
  const beforeFleet = (await replace("export", "--out-dir", backups)).backup;
  await python(
    "faction_fleet",
    "plan",
    ...["--plan", fleetPlan, "--character-name", owner.name],
    ...["--operation-id", "rehearsal-fleet-0001"],
  );
  const fleet = await python(
    "faction_fleet",
    "apply",
    ...["--plan", fleetPlan, "--backup", beforeFleet],
  );
  assert.equal(fleet.status, "APPLIED_OR_REPLAYED");

  type Listed = { shipId: string; blueprint_id: string; inUse: boolean };
  const listed = async (): Promise<Listed[]> =>
    (await replace("ships", "--character-id", owner.characterId)).ships;
  const ships = await listed();
  assert.equal(ships.length, 1 + fleet.additionalShips);
  assert.equal(ships.find((s) => s.inUse)?.shipId, owner.shipId);
  const parked = ships.find((s) => s.blueprint_id.includes(SOURCE))!;
  const start = me();
  const request = [
    ...["--character-id", owner.characterId, "--ship-id", parked.shipId],
    ...["--target-prefab-id", TARGET, "--discard-ship-storage"],
  ];
  const dry = await replace(
    "dry-run",
    ...["--operation-id", "rehearsal-parked-dry-0001"],
    ...request,
  );
  assert.equal(dry.summary.parked, true);
  assert(dry.summary.stored.length > 0, "the dry run lists the containers");
  assert.equal(
    (await listed()).find((s) => s.shipId === parked.shipId)!.blueprint_id,
    parked.blueprint_id,
    "a dry run changes nothing",
  );
  const { backup } = await replace("export", "--out-dir", backups);
  const apply = (operation: string, from = "rehearsal-parked-dry-0001") =>
    replace(
      "apply",
      ...["--operation-id", operation, "--from-dry-run", from],
      ...["--backup", backup, "--confirm-database", database],
      "--discard-ship-storage",
    );
  const applied = await apply("rehearsal-parked-apply-0001");
  const verified = await replace(
    "verify",
    ...["--operation-id", "rehearsal-parked-apply-0001", "--backup", backup],
  );
  assert.equal(verified.verified, true);
  assert.deepEqual(
    await apply("rehearsal-parked-apply-0001"),
    applied,
    "replay",
  );
  assert.match(
    await refusal(() => apply("rehearsal-parked-apply-0002")),
    /blueprint or revision changed/,
  );
  const now = await listed();
  assert.equal(now.length, ships.length);
  assert(
    now.find((s) => s.shipId === parked.shipId)!.blueprint_id.includes(TARGET),
  );
  assert.deepEqual(
    now.filter((s) => s.shipId !== parked.shipId),
    ships.filter((s) => s.shipId !== parked.shipId),
  );
  // The owner never noticed: still connected and able to act, same ship, same place, same things.
  assert(c.isActive, "the owner stays connected");
  await c.reducers.claimInputControl({});
  assert.deepEqual(me(), start);
  writeFileSync(
    join(evidence, "ship-fleet-replacement-smoke.json"),
    JSON.stringify({ database, stored: dry.summary.stored, verified }, null, 2),
    { mode: 0o600 },
  );
} finally {
  c.disconnect();
}
console.log("Fleet ship replacement smoke passed");
