/**
 * A client that asks for nonsense: every command of the game with wrong numbers, texts and things of
 * somebody else, repeated and out of order. The server answers each one in plain words, nothing of
 * another player changes, and no money comes out of it. Isolated -smoke database only.
 */
import assert from "node:assert/strict";
import {
  reducers,
  tables,
  type DbConnection,
} from "../packages/net/src/generated";
import { SERVER_FAULT } from "../packages/sim/src/server-answer";
import type { ownerSql } from "./lifecycle-smoke";

type Client = () => Promise<{ connection: DbConnection; token: string }>;
type Wait = (fn: () => boolean, message: string) => Promise<void>;
type Row = Record<string, unknown>;
/** These end the session or make other characters. */
const LEFT_OUT =
  /^(cancelPlayerLine|signOutGame|requestIdentityLink|acceptIdentityLink|bindGameSession|createCrewCharacter|createWithBackground|selectCharacter|enterLab)$/;
/** Arguments of their own, or a floor that the caller has not reached. */
const VIEWS_LEFT_OUT = ["areaShipExhaust", "areaShipMotion", "roomCrew"];
const ROUNDS = 4,
  AT_ONCE = 8,
  /** Below what one player may ask in the long run. */
  PER_SECOND = 80;
const LONG = "x".repeat(20_000);
const NUMBERS: Record<string, readonly unknown[]> = {
  Bool: [true, false],
  F32: [NaN, Infinity, -1, 0, 0.5, 1e30],
  F64: [NaN, Infinity, -Infinity, -1, 0, 0.5, 1, 1e308],
  I16: [-32768, -1, 0, 1, 32767],
  I32: [-2147483648, -1, 0, 1, 2147483647],
  I64: [0n, -1n, 2n ** 63n - 1n, -(2n ** 63n)],
  U8: [0, 1, 3, 255],
  U16: [0, 1, 65535],
  U32: [0, 1, 2, 4294967295],
  U64: [0n, 1n, 2n, 3n, 2n ** 64n - 1n],
  Array: [[], ["x"], [LONG]],
};
const TEXTS = [
  ...["", "x", "__proto__", "constructor", "{}", "[]", "null", '{"a":1}'],
  ...["\u0000\u202e", LONG, "-1", "medkit", "credit-pack", "solar", "accept"],
];

export async function oddCallsSmoke(
  client: Client,
  wait: Wait,
  sql: ReturnType<typeof ownerSql>,
) {
  const enter = async (name: string) => {
    const { connection } = await client();
    await connection.reducers.enterLab({ name });
    await connection.reducers.claimInputControl({});
    await wait(
      () =>
        connection.db.ownShips.count() > 0n &&
        connection.db.ownInventoryItems.count() > 0n,
      name + " aboard",
    );
    const [character] = [...connection.db.ownCharacters.iter()],
      [ship] = [...connection.db.ownShips.iter()];
    return { connection, id: character!.id, shipId: ship!.id };
  };
  const caller = await enter("Odd Caller"),
    other = await enter("Calm Player");
  try {
    const things = ({ id }: { id: string }) =>
        sql(
          ["id", "quantity", "container_id"],
          `inventory_item WHERE character_id = '${id}'`,
        ),
      crates = ({ shipId }: { shipId: string }) =>
        sql(
          ["id", "label", "revision"],
          `ship_cargo_container WHERE ship_id = '${shipId}'`,
        ),
      credits = ({ id }: { id: string }) =>
        BigInt(
          String(
            sql(["credits"], `character_wallet WHERE character_id = '${id}'`)[0]
              ?.credits ?? 0,
          ),
        );
    const state = (p: typeof other) =>
      JSON.stringify(
        [
          ...things(p),
          ...crates(p),
          ...sql(["id", "name", "revision"], `ship WHERE id = '${p.shipId}'`),
          ...sql(
            ["id", "ship_id", "local_x", "local_y", "name"],
            `character WHERE id = '${p.id}'`,
          ),
          { credits: String(credits(p)) },
        ]
          .map((row) => JSON.stringify(row))
          .sort(),
      );
    // Everything that the caller may read holds nothing of what the other one carries.
    const views = Object.keys(tables).filter(
      (name) => !VIEWS_LEFT_OUT.includes(name),
    );
    let applied = false;
    caller.connection
      .subscriptionBuilder()
      .onApplied(() => (applied = true))
      .subscribe(views.map((name) => (tables as Row)[name]) as never);
    await wait(() => applied, "every view of the caller");
    const read = JSON.stringify(
      views.map((name) => [
        ...(caller.connection.db as unknown as Record<string, { iter(): [] }>)[
          name
        ]!.iter(),
      ]),
      (_key, value) => (typeof value === "bigint" ? String(value) : value),
    );
    const theirs = [...things(other), ...crates(other)].map((r) =>
        String(r.id),
      ),
      own = [...things(caller), ...crates(caller)].map((r) => String(r.id));
    assert.ok(theirs.length > 0 && own.length > 0);
    assert.deepEqual(
      theirs.filter((id) => read.includes(id)),
      [],
      "a view shows what another player carries",
    );

    const ids = [
      ...[...own, caller.id, caller.shipId],
      ...[...theirs, other.id, other.shipId],
    ];
    let seed = 67,
      operation = 0;
    const next = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const pick = (list: readonly unknown[]) =>
      list[Math.floor(next() * list.length)];
    const argument = (name: string, type: any): unknown => {
      const tag = (type?.typeBuilder ?? type)?.algebraicType?.tag;
      if (tag !== "String") return pick(NUMBERS[tag] ?? [undefined]);
      if (name === "operationId" && next() < 0.8)
        return `odd-call-${++operation}`;
      return next() < 0.6 ? pick(ids) : pick(TEXTS);
    };
    const before = state(other),
      money = credits(caller),
      faults: string[] = [],
      allowed: string[] = [];
    let calls = 0;
    const ask = async (name: string, args: Row) => {
      calls++;
      try {
        await (
          caller.connection.reducers as unknown as Record<
            string,
            (args: Row) => Promise<void>
          >
        )[name]!(args);
        if (name.startsWith("operator")) allowed.push(name);
      } catch (error) {
        if (
          (error as Error).name !== "SenderError" ||
          (error as Error).message === SERVER_FAULT
        )
          faults.push(`${name}: ${(error as Error).message}`);
        else assert.ok((error as Error).message.length <= 2_001, name);
      }
    };
    const names = Object.keys(reducers).filter((name) => !LEFT_OUT.test(name)),
      started = Date.now();
    for (let round = 0; round < ROUNDS; round++)
      for (let i = 0; i < names.length; i += AT_ONCE) {
        await Promise.all(
          names.slice(i, i + AT_ONCE).map(async (name) => {
            const params = (reducers as any)[name].params,
              args = Object.fromEntries(
                Object.entries(params?.elements ?? params ?? {}).map(
                  ([key, type]) => [key, argument(key, type)],
                ),
              );
            // Some come twice at the same moment.
            await Promise.all(
              next() < 0.2
                ? [ask(name, args), ask(name, args)]
                : [ask(name, args)],
            );
          }),
        );
        const early = (calls / PER_SECOND) * 1000 - (Date.now() - started);
        if (early > 0) await new Promise((done) => setTimeout(done, early));
      }
    assert.deepEqual(faults, [], "a command ended in an internal fault");
    assert.deepEqual(allowed, [], "a command of the operator was obeyed");
    assert.equal(state(other), before, "something of another player changed");
    assert.ok(credits(caller) <= money, "odd calls made money");

    // A flood is held back, and nobody else has to wait for it.
    const answers = await Promise.allSettled(
      Array.from({ length: 1_500 }, () =>
        caller.connection.reducers.endTalk({}),
      ),
    );
    assert.ok(
      answers.some(
        (a) =>
          a.status === "rejected" && /Too many requests/.test(String(a.reason)),
      ),
      "a flood was served",
    );
    await other.connection.reducers.endTalk({});
    return { calls, commands: names.length };
  } finally {
    caller.connection.disconnect();
    other.connection.disconnect();
  }
}
