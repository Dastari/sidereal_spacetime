import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { DbConnection } from "../packages/net/src/generated";
import type {
  DeveloperChange,
  DeveloperPlan,
} from "../packages/sim/src/developer-change";
import type {
  DefinitionDetail,
  DefinitionKindRow,
  DefinitionRow,
} from "../packages/sim/src/developer-definitions";
import { readDeveloperAnswer } from "../packages/sim/src/developer-rights";

const KIND = "item",
  ID = "medkit";

/**
 * The definitions editor (#876) over real connections: nobody reads without the grant of the kind,
 * a draft changes nothing, publishing makes a new revision, what exists follows it only when asked,
 * and undo gives it the old one back. Needs an account that may already edit the live world.
 */
export async function developerDefinitionsSmoke(p: {
  readonly admin: DbConnection;
  readonly player: DbConnection;
  readonly grant: (capability: string, revoked: boolean) => void;
}) {
  const { admin, player } = p;
  const kinds = async (c: DbConnection) =>
    readDeveloperAnswer<DefinitionKindRow[]>(
      await c.procedures.developerDefinitionKinds({}),
    );
  const row = async (c: DbConnection) =>
    readDeveloperAnswer<DefinitionRow[]>(
      await c.procedures.developerDefinitions({ kind: KIND }),
    ).find((r) => r.id === ID)!;
  const detail = async (c: DbConnection) =>
    readDeveloperAnswer<DefinitionDetail>(
      await c.procedures.developerDefinition({ kind: KIND, id: ID }),
    );
  const refused = async (c: DbConnection, who: string) => {
    assert.deepEqual(await kinds(c), [], who);
    await assert.rejects(row(c), /grant required/, who);
    await assert.rejects(detail(c), /grant required/, who);
  };
  await refused(player, "ordinary account");
  await refused(
    admin,
    "the right to edit the world is not one for definitions",
  );
  p.grant("definition.read", false);
  const first = await row(admin),
    before = JSON.parse(first.published!),
    after = { ...before, role: "Changed by the smoke run" };
  const save = async (c: DbConnection, payload: unknown) =>
    c.reducers.saveDefinitionDraft({
      ...{ kind: KIND, definitionId: ID, payloadJson: JSON.stringify(payload) },
      expectedRevision: BigInt((await row(admin)).revision),
      operationId: `developer-draft-${randomUUID()}`,
    });
  const publish = async (c: DbConnection) => {
    const now = await row(admin);
    await c.reducers.publishDefinition({
      ...{ kind: KIND, definitionId: ID },
      expectedRevision: BigInt(now.revision),
      expectedDraftSha256: now.draftSha256 ?? "",
      operationId: `developer-publish-${randomUUID()}`,
    });
  };
  await assert.rejects(save(admin, after), /definition.write grant required/);
  p.grant("definition.write", false);
  await assert.rejects(save(player, after), /grant required/);
  await save(admin, after);
  const draft = await row(admin);
  assert.deepEqual(JSON.parse(draft.draft!), after, "the draft is kept");
  assert.equal(draft.published, first.published, "a draft changes nothing");
  await assert.rejects(publish(admin), /definition.publish grant required/);
  p.grant("definition.publish", false);
  await assert.rejects(publish(player), /grant required/);
  await publish(admin);
  const published = await row(admin);
  assert.deepEqual(JSON.parse(published.published!), after);
  assert.equal(published.draft, undefined);

  // What exists keeps its revision until somebody says otherwise.
  const uses = async () => (await detail(admin)).uses!,
    old = await uses(),
    all = Object.values(old).reduce((sum, n) => sum + n, 0);
  assert.equal(old[published.current] ?? 0, 0, "what exists stays as it was");
  const change = async (c: DbConnection, wanted: DeveloperChange) => {
    const changeJson = JSON.stringify(wanted),
      plan = readDeveloperAnswer<DeveloperPlan>(
        await c.procedures.developerPlan({ changeJson }),
      ),
      operationId = `developer-revise-${randomUUID()}`;
    assert.equal(plan.blocked, undefined, plan.blocked);
    await c.reducers.developerChange({
      ...{ operationId, changeJson, basis: plan.basis },
    });
    return operationId;
  };
  const revise: DeveloperChange = {
    ...{ do: "revise", kind: KIND, id: ID, revision: published.current },
  };
  await assert.rejects(change(player, revise), /Developer access required/);
  let revised = 0;
  if (all) {
    const operationId = await change(admin, revise);
    assert.deepEqual(await uses(), { [published.current]: all });
    await change(admin, { do: "undo", operationId });
    assert.deepEqual(await uses(), old, "undo gives back the old revision");
    revised = all;
  }
  // The way back is another revision: what was published stays readable.
  await save(admin, before);
  await publish(admin);
  assert.deepEqual(JSON.parse((await row(admin)).published!), before);
  for (const may of ["read", "write", "publish"])
    p.grant(`definition.${may}`, true);
  await refused(admin, "after the grants were taken away");
  return { refused: true, published: 2, revised };
}
