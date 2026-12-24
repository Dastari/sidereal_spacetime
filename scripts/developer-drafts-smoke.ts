import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { DbConnection } from "../packages/net/src/generated";
import {
  moveMapBody,
  type SystemMapDocument,
} from "../packages/content/src/system-map";
import type {
  DeveloperChange,
  DeveloperPlan,
} from "../packages/sim/src/developer-change";
import { readDeveloperAnswer } from "../packages/sim/src/developer-rights";
import type {
  DraftChange,
  DraftDetail,
  DraftList,
} from "../packages/sim/src/developer-draft";
import { systemCommands } from "../packages/sim/src/system-draft";
import type {
  VesselDraftChange,
  VesselDraftDetail,
} from "../packages/sim/src/vessel-draft";

const DENIED = /Developer access required/,
  DESIGN = "fed.s.wren-plan",
  CHAIR = "chair-a";

/**
 * Drafts of ships (#876) over real connections: the right to change the world does not open them,
 * two people work on one draft without overwriting each other, and undo gives the first design back.
 */
export async function developerDraftsSmoke(p: {
  readonly admin: DbConnection;
  readonly player: DbConnection;
  /** "inspect" or "design" for one of the two accounts. */
  readonly grant: (c: DbConnection, may: string, revoked: boolean) => void;
}) {
  const { admin, player } = p,
    draftId = randomUUID();
  const list = async (c: DbConnection) =>
    readDeveloperAnswer<DraftList>(
      await c.procedures.developerDraftList({ kind: "vessel" }),
    );
  const read = async (c: DbConnection) =>
    readDeveloperAnswer<VesselDraftDetail>(
      await c.procedures.developerDraft({ id: draftId }),
    );
  const change = async (
    c: DbConnection,
    what: VesselDraftChange,
    revision: number,
    operationId = `draft-${randomUUID()}`,
  ) => {
    await c.reducers.developerDraftChange({
      ...{ draftId, operationId, changeJson: JSON.stringify(what) },
      expectedRevision: BigInt(revision),
    });
    return operationId;
  };
  const open: VesselDraftChange = {
    ...{ do: "open", kind: "vessel", name: "Smoke draft", design: DESIGN },
  };
  const refused = async (c: DbConnection, who: string) => {
    await assert.rejects(list(c), DENIED, who);
    await assert.rejects(read(c), DENIED, who);
    await assert.rejects(change(c, open, 0), DENIED, who);
  };
  const chair = (d: VesselDraftDetail) =>
    d.document.fixtures!.find(({ id }) => id === CHAIR)!.at;

  await refused(player, "ordinary account");
  await refused(admin, "the right to edit the world is not one for drafts");
  p.grant(admin, "design", false);
  assert((await list(admin)).designs.some(({ id }) => id === DESIGN));
  await change(admin, open, 0);
  const first = await read(admin);
  assert.equal(first.revision, "1");

  const step: VesselDraftChange = {
    do: "edit",
    commands: [{ do: "move", id: CHAIR, at: [5.4, 0.4] }],
  };
  const operationId = await change(admin, step, 1);
  await change(admin, step, 1, operationId);
  const moved = await read(admin);
  assert.equal(moved.revision, "2", "the same call twice is one step");
  assert.deepEqual(chair(moved), [5.4, 0.4]);
  await assert.rejects(
    change(
      admin,
      { do: "edit", commands: [{ do: "move", id: CHAIR, at: [500, 500] }] },
      2,
    ),
    "a chair outside the ship",
  );

  // Somebody else opens the draft, and takes back a step that is not theirs.
  p.grant(player, "inspect", false);
  p.grant(player, "design", false);
  assert.deepEqual((await read(player)).document, moved.document);
  await change(player, { do: "undo" }, 2);
  await assert.rejects(
    change(admin, { do: "undo" }, 2),
    /Somebody else/,
    "a change that rests on an old look",
  );
  assert.deepEqual((await read(admin)).document, first.document);
  await change(admin, { do: "redo" }, 3);
  const again = await read(player);
  assert.deepEqual(again.document, moved.document);
  assert.deepEqual(
    again.steps.map(({ words, undone }) => [words, undone]),
    [["Moved Chair", false]],
  );
  await developerMapSmoke(admin, player);
  await change(admin, { do: "drop" }, 4);
  assert((await list(admin)).drafts.find(({ id }) => id === draftId)!.dropped);

  p.grant(player, "design", true);
  p.grant(player, "inspect", true);
  await refused(player, "the second account after its rights were taken away");
  return { opened: 1, steps: 1, undone: 1, redone: 1, people: 2 };
}

/**
 * A map of a star system: a draft of it changes nothing, going live says first what will be different,
 * a look that is out of date is refused, and undo gives back the same map.
 */
async function developerMapSmoke(admin: DbConnection, player: DbConnection) {
  type Detail = DraftDetail<SystemMapDocument>;
  const id = randomUUID(),
    read = async (c: DbConnection, draft: string = id) =>
      readDeveloperAnswer<Detail>(
        await c.procedures.developerDraft({ id: draft }),
      );
  const step = async (what: DraftChange, revision: number) =>
    admin.reducers.developerDraftChange({
      ...{ draftId: id, operationId: `map-${randomUUID()}` },
      ...{ changeJson: JSON.stringify(what) },
      expectedRevision: BigInt(revision),
    });
  const plan = async (c: DbConnection, what: DeveloperChange) =>
    readDeveloperAnswer<DeveloperPlan>(
      await c.procedures.developerPlan({ changeJson: JSON.stringify(what) }),
    );
  const act = async (
    c: DbConnection,
    what: DeveloperChange,
    basis: string,
    operationId = `map-${randomUUID()}`,
  ) => {
    await c.reducers.developerChange({
      ...{ operationId, basis, changeJson: JSON.stringify(what) },
    });
    return operationId;
  };
  const { designs } = readDeveloperAnswer<DraftList>(
      await admin.procedures.developerDraftList({ kind: "system" }),
    ),
    live = `live:system:${designs[0]!.id}`,
    before = (await read(admin, live)).document;
  await step(
    { do: "open", kind: "system", name: "Smoke map", design: designs[0]!.id },
    0,
  );
  const planet = before.bodies.find((b) => b.kind !== "star" && b.parentId)!,
    next = structuredClone(before);
  moveMapBody(next, planet.id, { ...planet, x: planet.x + 2000 });
  await step({ do: "edit", commands: systemCommands(before, next) }, 1);
  assert.deepEqual((await read(admin, live)).document, before, "only a draft");
  const go: DeveloperChange = { do: "map", draftId: id, revision: 2 },
    shown = await plan(admin, go);
  assert.equal(shown.blocked, undefined);
  assert(shown.lines.some((l) => l.includes("moves 2 km")));
  // The second account may design, and still not touch the world.
  await assert.rejects(plan(player, go), DENIED);
  await assert.rejects(act(player, go, shown.basis), DENIED);
  await assert.rejects(act(admin, go, "another look"));
  const done = await act(admin, go, shown.basis);
  assert.deepEqual((await read(admin, live)).document, next);
  const back: DeveloperChange = { do: "undo", operationId: done };
  await act(admin, back, (await plan(admin, back)).basis);
  assert.deepEqual((await read(admin, live)).document, before);
  await step({ do: "drop" }, 2);
}
