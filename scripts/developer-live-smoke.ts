import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import type { DbConnection } from "../packages/net/src/generated";
import type {
  DeveloperChange,
  DeveloperDone,
  DeveloperPlan,
} from "../packages/sim/src/developer-change";
import { readDeveloperAnswer } from "../packages/sim/src/developer-rights";
import { STARTER_PREFAB_ID } from "./native-starter-smoke";

const DENIED = /Developer access required/;

/**
 * Live changes (#876) over real connections. A trial run writes nothing, a change needs the right
 * to edit, and undo leaves the world as it was: this ends with exactly the ships it began with.
 */
export async function developerLiveSmoke(p: {
  readonly admin: DbConnection;
  readonly player: DbConnection;
  readonly systemId: string;
  readonly grantEdit: () => void;
  /** Every ship in the world: id and place. */
  readonly ships: () => Record<string, unknown>[];
  /** The design a ship is built from. */
  readonly design: (shipId: string) => string;
}) {
  const plan = async (c: DbConnection, change: DeveloperChange) =>
    readDeveloperAnswer<DeveloperPlan>(
      await c.procedures.developerPlan({ changeJson: JSON.stringify(change) }),
    );
  const history = async (c: DbConnection) =>
    readDeveloperAnswer<DeveloperDone[]>(
      await c.procedures.developerHistory({}),
    );
  const write = (
    c: DbConnection,
    change: DeveloperChange,
    basis: string,
    operationId = `developer-live-${randomUUID()}`,
  ) =>
    Promise.resolve(
      c.reducers.developerChange({
        ...{ operationId, basis, changeJson: JSON.stringify(change) },
      }),
    ).then(() => operationId);
  // Only which ships there are: others may drift while this runs.
  const world = () =>
    p
      .ships()
      .map((row) => String(row.ship_id))
      .sort();
  const before = world();
  // Somewhere else each time: a run that broke off leaves its ship behind.
  const y = -37_000 - randomInt(20_000);
  const make: DeveloperChange = {
    ...{ do: "make", kind: "ship", design: STARTER_PREFAB_ID },
    name: "Smoke ship",
    to: { systemId: p.systemId, x: 41_000, y, heading: 0 },
  };
  const refused = async (c: DbConnection, who: string) => {
    await assert.rejects(plan(c, make), DENIED, who);
    await assert.rejects(history(c), DENIED, who);
    await assert.rejects(
      (async () =>
        readDeveloperAnswer(await c.procedures.developerDesigns({})))(),
      DENIED,
      who,
    );
    await assert.rejects(write(c, make, ""), DENIED, who);
  };
  await refused(p.player, "ordinary account");
  await refused(p.admin, "account that may only look");
  p.grantEdit();
  await refused(p.player, "ordinary account, while somebody else may edit");

  const does = async (change: DeveloperChange) => {
    const trial = await plan(p.admin, change);
    assert.equal(trial.blocked, undefined, trial.blocked);
    assert(trial.lines.length, "a trial run says what would happen");
    return { trial, id: await write(p.admin, change, trial.basis) };
  };
  await plan(p.admin, make);
  assert.deepEqual(world(), before, "a trial run writes nothing");
  const made = await does(make),
    after = world(),
    id = after.find((ship) => !before.includes(ship))!,
    place = () => {
      const row = p.ships().find((ship) => ship.ship_id === id)!;
      return [row.x, row.y];
    };
  assert.equal(after.length, before.length + 1);
  // The same request again changes nothing; the same number for something else is refused.
  await write(p.admin, make, made.trial.basis, made.id);
  assert.deepEqual(world(), after, "a repeated request is done once");
  await assert.rejects(
    write(p.admin, { ...make, name: "Another" }, made.trial.basis, made.id),
  );
  const move: DeveloperChange = {
    ...{ do: "move", kind: "ship", id },
    to: { systemId: p.systemId, x: 42_000, y, heading: 1 },
  };
  await assert.rejects(write(p.admin, move, "an old look"), /changed/i);
  const moved = await does(move);
  assert.deepEqual(place(), [42_000, y]);
  // Another design, and the first one back, on the same ship at the same place.
  const other = readDeveloperAnswer<{ ship: { id: string }[] }>(
      await p.admin.procedures.developerDesigns({}),
    ).ship.find((d) => d.id !== STARTER_PREFAB_ID)!,
    built = p.design(id);
  const swap = await does({
    ...{ do: "design", kind: "ship", id, design: other.id },
  });
  assert.notEqual(p.design(id), built, "the ship has another design");
  assert.deepEqual(place(), [42_000, y], "it stays where it was");
  await does({ do: "undo", operationId: swap.id });
  assert.equal(p.design(id), built, "undo gives the first design back");
  await does({ do: "undo", operationId: moved.id });
  assert.deepEqual(place(), [41_000, y], "undo puts it back");
  await does({ do: "undo", operationId: made.id });
  assert.deepEqual(world(), before, "undo leaves the world as it was");
  const done = await history(p.admin);
  assert.equal(done.filter((d) => d.mine).length, 6);
  return { refused: true, made: 1, moved: 1, swapped: 1, undone: 3 };
}
