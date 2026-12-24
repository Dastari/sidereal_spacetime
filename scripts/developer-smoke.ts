import assert from "node:assert/strict";
import { DbConnection } from "../packages/net/src/generated";
import { readDeveloperAnswer } from "../packages/sim/src/developer-rights";
import { developerDefinitionsSmoke } from "./developer-definitions-smoke";
import { developerDraftsSmoke } from "./developer-drafts-smoke";
import { developerLiveSmoke } from "./developer-live-smoke";
import type { ownerSql } from "./lifecycle-smoke";

type Wait = (fn: () => boolean, message: string) => Promise<void>;
const FOREVER = "18446744073709551615";
const DENIED = /Developer access required/;

async function connect(host: string, database: string, wait: Wait) {
  let ready = false;
  const c = DbConnection.builder()
    .withUri(host)
    .withDatabaseName(database)
    .onConnect(() => (ready = true))
    .build();
  await wait(() => ready, "developer connection");
  return c;
}
const median = (took: number[]) =>
  took.sort((a, b) => a - b)[took.length >> 1]!;
const everyCall = (c: DbConnection, id: string, systemId: string) => ({
  search: () =>
    c.procedures.developerSearch({
      text: "",
      kinds: "ship,station,person,item,body,rock,system",
      within: "",
      limit: 20,
    }),
  look: () =>
    c.procedures.developerLook({
      ...{ systemId, x: 0, y: 0, radiusM: 1e9 },
      vesselId: id,
      still: true,
    }),
  vessel: () => c.procedures.developerVessel({ id }),
  inspect: () => c.procedures.developerInspect({ kind: "ship", id, table: "" }),
  enter: () => c.reducers.enterDeveloper({}),
});

/**
 * Developer mode (#876) over real connections: an ordinary account is refused every call and
 * cannot subscribe to what the tool stores, a grant opens the calls, and revoking closes them.
 */
export async function developerSmoke(
  host: string,
  database: string,
  wait: Wait,
  operator: (reducer: string, ...args: string[]) => void,
  sql: ReturnType<typeof ownerSql>,
) {
  const stamp = Date.now().toString(36),
    admin = await connect(host, database, wait),
    player = await connect(host, database, wait);
  try {
    const [ship] = sql(["ship_id", "system_id"], "ship_world_motion"),
      id = String(ship!.ship_id),
      systemId = String(ship!.system_id);
    let slowest = 0;
    const refused = async (c: DbConnection, who: string) => {
      assert.deepEqual(await c.procedures.developerRights({}), [], who);
      const { enter, ...reads } = everyCall(c, id, systemId);
      // A read never throws: that would cost the server its module instance, which takes hundreds
      // of milliseconds. A refused reducer call beside each one says how busy the machine is.
      for (const [name, read] of Object.entries(reads)) {
        const took: number[] = [],
          beside: number[] = [];
        for (let i = 0; i < 9; i++) {
          let start = performance.now();
          await assert.rejects(Promise.resolve(enter()), DENIED, who);
          beside.push(performance.now() - start);
          start = performance.now();
          const text = await read();
          took.push(performance.now() - start);
          assert.throws(
            () => readDeveloperAnswer(text),
            DENIED,
            `${who}: ${name}`,
          );
        }
        const [ms, usual] = [median(took), median(beside)];
        assert(
          ms < 100 + 10 * usual,
          `${who}: ${name} refused in ${ms.toFixed(0)} ms, a reducer in ${usual.toFixed(0)} ms`,
        );
        slowest = Math.max(slowest, Math.round(ms));
      }
    };
    await refused(player, "ordinary account");
    await refused(admin, "account before the grant");
    await assert.rejects(
      Promise.resolve(
        player.reducers.operatorSetDeveloperGrant({
          operationId: `developer-self-${stamp}`,
          principal: player.identity!.toHexString(),
          capability: "developer.inspect",
          expiresMicros: BigInt(FOREVER),
          revoked: false,
        }),
      ),
      /operator/i,
      "nobody gives themselves a right",
    );
    for (const table of ["developer_session", "construction_grant"]) {
      let rejected = false;
      player
        .subscriptionBuilder()
        .onError(() => (rejected = true))
        .subscribe([`SELECT * FROM ${table}`]);
      await wait(() => rejected, `${table} is private`);
    }
    const grant = (revoked: boolean, may = "inspect", to = admin) =>
      operator(
        "operator_set_developer_grant",
        JSON.stringify(
          `developer-${to === admin ? "" : "second-"}${may}-${revoked}-${stamp}`,
        ),
        JSON.stringify(to.identity!.toHexString()),
        JSON.stringify(`developer.${may}`),
        FOREVER,
        String(revoked),
      );
    grant(false);
    assert.deepEqual(await admin.procedures.developerRights({}), [
      "developer.inspect",
    ]);
    const calls = everyCall(admin, id, systemId),
      cost: Record<string, { ms: number; bytes: number }> = {};
    await calls.enter();
    for (const name of ["search", "look", "vessel", "inspect"] as const) {
      const start = performance.now(),
        text = await calls[name]();
      cost[name] = {
        ms: Math.round(performance.now() - start),
        bytes: text.length,
      };
      const answer = readDeveloperAnswer<any>(text);
      assert(answer && typeof answer === "object", name);
      assert(!/connection_?id/i.test(text), `${name} leaks no connection`);
      if (name === "look")
        assert(answer.ships.some((s: { id: string }) => s.id === id));
      if (name === "inspect")
        assert(
          answer.tables.some(
            (t: { table: string }) => t.table === "shipWorldMotion",
          ),
        );
    }
    const live = await developerLiveSmoke({
      ...{ admin, player, systemId },
      grantEdit: () => grant(false, "edit"),
      ships: () => sql(["ship_id", "system_id", "x", "y"], "ship_world_motion"),
      design: (shipId) =>
        String(
          sql(
            ["blueprint_sha_256"],
            `construction_instance WHERE id = '${shipId}'`,
          )[0]!.blueprint_sha_256,
        ),
    });
    const definitions = await developerDefinitionsSmoke({
      ...{ admin, player },
      grant: (capability, revoked) =>
        operator(
          "operator_set_definition_grant",
          JSON.stringify(`developer-${capability}-${revoked}-${stamp}`),
          JSON.stringify(admin.identity!.toHexString()),
          JSON.stringify("item"),
          JSON.stringify(capability),
          FOREVER,
          String(revoked),
        ),
    });
    const drafts = await developerDraftsSmoke({
      ...{ admin, player },
      grant: (c, may, revoked) => grant(revoked, may, c),
    });
    await admin.reducers.leaveDeveloper({});
    await refused(player, "ordinary account, while somebody else may");
    grant(true);
    await refused(admin, "account after the right was taken away");
    return {
      refused: true,
      slowestRefusalMs: slowest,
      granted: true,
      revoked: true,
      cost,
      live,
      definitions,
      drafts,
    };
  } finally {
    admin.disconnect();
    player.disconnect();
  }
}
