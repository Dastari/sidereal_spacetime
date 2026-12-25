/** Definitions in developer mode (#876), against the real module. */
import { beforeEach, describe, expect, test } from "vitest";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import { offeredDrafts } from "./developer-definitions";
import * as worldModule from "./index";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { sceneIssues, type Scene } from "@sidereal/scripting/rules";
import { runningScene } from "./rules/definitions";
import {
  undoAndRedo,
  type DeveloperChange,
  type DeveloperDone,
  type DeveloperPlan,
} from "@sidereal/sim/developer-change";
import {
  definitionDifferences,
  type DefinitionDetail,
  type DefinitionKindRow,
  type DefinitionRow,
} from "@sidereal/sim/developer-definitions";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";

const FOREVER = 18446744073709551615n;
let world: WorldTestContext, admin: TestSession, player: TestSession;
let operations = 0;
const op = () => "operation-" + String(++operations).padStart(4, "0");
const db = () => world.harness.db as any;
const run = (who: TestSession, call: (ctx: any) => void) =>
  world.harness.withReducerTx(who.auth, call);
const ask = <T>(who: TestSession, call: (ctx: any) => string) =>
  readDeveloperAnswer<T>(call(world.harness.procedureContext(who.auth)));
const grant = (who: TestSession, kind: string, capability: string) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    worldModule.operatorSetDefinitionGrant(ctx, {
      operationId: op(),
      principal: who.identity.toHexString(),
      ...{ kind, capability, expiresMicros: FOREVER, revoked: false },
    }),
  );
const kinds = (who = admin) =>
  ask<DefinitionKindRow[]>(who, (ctx) =>
    worldModule.developerDefinitionKinds(ctx, {}),
  );
const list = (kind: string, who = admin) =>
  ask<DefinitionRow[]>(who, (ctx) =>
    worldModule.developerDefinitions(ctx, { kind }),
  );
const detail = (kind: string, id: string, who = admin) =>
  ask<DefinitionDetail>(who, (ctx) =>
    worldModule.developerDefinition(ctx, { kind, id }),
  );
const weapon = (id = GUN) => list("weapon").find((d) => d.id === id)!;
/** Any weapon that the new character owns. */
let GUN = "";
const save = (changes: object, id = GUN) => {
  const was = weapon(id);
  run(admin, (ctx) =>
    worldModule.saveDefinitionDraft(ctx, {
      kind: "weapon",
      definitionId: id,
      payloadJson: JSON.stringify({
        ...(JSON.parse(was.draft ?? was.published!) as object),
        ...changes,
      }),
      expectedRevision: BigInt(was.revision),
      operationId: op(),
    }),
  );
};
const publish = (id = GUN) => {
  const was = weapon(id);
  run(admin, (ctx) =>
    worldModule.publishDefinition(ctx, {
      kind: "weapon",
      definitionId: id,
      expectedRevision: BigInt(was.revision),
      expectedDraftSha256: was.draftSha256!,
      operationId: op(),
    }),
  );
};
const does = (change: DeveloperChange) => {
  const changeJson = JSON.stringify(change);
  world.advanceMicros(1000n);
  const plan = ask<DeveloperPlan>(admin, (ctx) =>
    worldModule.developerPlan(ctx, { changeJson }),
  );
  if (plan.blocked) return plan;
  const operationId = op();
  run(admin, (ctx) =>
    worldModule.developerChange(ctx, {
      ...{ operationId, changeJson, basis: plan.basis },
    }),
  );
  return { ...plan, operationId };
};

beforeEach(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab();
  const join = (name: string) => {
    const session = world.connectDevPlayer(name);
    world.enterPlayer(session, name);
    return session;
  };
  admin = join("Admin");
  player = join("Player");
  for (const capability of ["developer.inspect", "developer.edit"])
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorSetDeveloperGrant(ctx, {
        operationId: op(),
        principal: admin.identity.toHexString(),
        ...{ capability, expiresMicros: FOREVER, revoked: false },
      }),
    );
  for (const c of ["definition.write", "definition.publish"])
    grant(admin, "weapon", c);
  GUN = [...db().inventoryItem.iter()].find((item) =>
    Object.hasOwn(LAB_WEAPONS, item.definitionId),
  )!.definitionId;
}, 60_000);

describe("reading definitions", () => {
  test("is refused without the grant of that kind", () => {
    expect(kinds(player)).toEqual([]);
    expect(() => list("weapon", player)).toThrow(/grant required/);
    expect(() => detail("weapon", GUN, player)).toThrow(/grant required/);
    expect(kinds().map((k) => k.kind)).toEqual(["weapon"]);
    expect(() => list("item")).toThrow(/grant required/);
    expect(() => list("nothing")).toThrow(/Unknown definition kind/);
  });
  test("lists what the game ships with, before anybody has touched it", () => {
    const [weapons] = kinds();
    expect(weapons!.drafts).toBe(0);
    expect(weapons!.count).toBe(list("weapon").length);
    expect(weapon()).toMatchObject({ revision: "0", latest: 1, current: 1 });
    const { past, uses } = detail("weapon", GUN);
    expect(past).toHaveLength(1);
    expect(past[0]).toMatchObject({ revision: 1, by: "The game" });
    expect(uses!["1"]).toBeGreaterThan(0);
  });
});

describe("publishing", () => {
  test("never changes what exists, not even the first time", () => {
    const { damage } = JSON.parse(weapon().published!) as { damage: number },
      before = detail("weapon", GUN).uses;
    save({ damage: damage + 3 });
    expect(weapon()).toMatchObject({ latest: 1, current: 1, draftFrom: 1 });
    publish();
    expect(weapon()).toMatchObject({ latest: 2, current: 2 });
    expect(weapon().draft).toBeUndefined();
    const now = detail("weapon", GUN);
    expect(now.uses).toEqual(before);
    expect(now.past.map((p) => (JSON.parse(p.payload) as any).damage)).toEqual([
      damage + 3,
      damage,
    ]);
  });
  test("the things that exist follow only when that is asked, and go back", () => {
    const { capacity } = JSON.parse(weapon().published!) as {
        capacity: number;
      },
      pins = () =>
        JSON.stringify([...db().inventoryItemPin.iter()], (_, v) =>
          typeof v === "bigint" ? String(v) : v,
        ),
      count = detail("weapon", GUN).uses!["1"]!;
    save({ capacity: capacity + 20 });
    const ask2 = {
      do: "revise",
      kind: "weapon",
      id: GUN,
      revision: 2,
    } as const;
    expect(does(ask2).blocked).toMatch(/not published/);
    publish();
    const untouched = pins(),
      done = does(ask2);
    expect(done.blocked).toBeUndefined();
    expect(done.warnings).toHaveLength(1);
    expect(detail("weapon", GUN).uses).toEqual({ 2: count });
    expect(does(ask2).blocked).toMatch(/already/);

    const history = ask<DeveloperDone[]>(admin, (ctx) =>
      worldModule.developerHistory(ctx, {}),
    );
    expect(history[0]).toMatchObject({ kind: "weapon", id: GUN });
    // The publishing itself stands below it, and Undo never means that one.
    expect(history[1]).toMatchObject({ id: GUN, published: true, by: "Admin" });
    expect(history[1]!.lines[0]).toMatch(/revision 2 was published$/);
    expect(history).toHaveLength(2);
    expect(undoAndRedo(history.slice(1)).undo).toBeUndefined();
    const back = does({
      do: "undo",
      operationId: (done as { operationId: string }).operationId,
    });
    expect(back.blocked).toBeUndefined();
    expect(detail("weapon", GUN).uses).toEqual({ 1: count });
    expect(pins()).not.toBe(untouched); // the pins say who set them
    // And forward once more.
    does({
      do: "undo",
      operationId: (back as { operationId: string }).operationId,
    });
    expect(detail("weapon", GUN).uses).toEqual({ 2: count });
  });
});

describe("the receipts of drafts", () => {
  const fill = (resultRef: string, ageHours: bigint) => {
    let now = 0n;
    run(admin, (ctx) => (now = ctx.timestamp.microsSinceUnixEpoch));
    for (let i = 0; i < 4096; i++)
      db().contentDefinitionReceipt.insert({
        ...{ id: `x:${i}`, principal: admin.identity, kind: "weapon" },
        ...{ request: "r", resultRef, revision: 1n },
        createdMicros: now - ageHours * 3_600_000_000n,
      });
  };
  test("make room after a day, those of publications never", () => {
    fill("weapon:x", 48n);
    save({ damage: 3 });
    expect(weapon().draft).toBeDefined();
    expect([...db().contentDefinitionReceipt.iter()]).toHaveLength(1);
  });
  test("are not lost while they are young", () => {
    fill("weapon:x", 1n);
    expect(() => save({ damage: 3 })).toThrow(/ledger full/);
  });
  test("of publications stay", () => {
    fill("weapon:x@2", 480n);
    expect(() => save({ damage: 3 })).toThrow(/ledger full/);
  });
});

describe("what differs", () => {
  test("has the names and units of the form", () => {
    expect(
      definitionDifferences(
        "weapon",
        { damage: 5, cooldownMs: 100, mode: "beam" },
        { damage: 8, cooldownMs: 100, reloadMs: 900 },
      ),
    ).toEqual([
      expect.objectContaining({ label: "Damage", change: 3, after: "8" }),
      expect.objectContaining({ label: "Fire mode", before: "beam" }),
      expect.objectContaining({ label: "Reload time", after: "900 ms" }),
    ]);
  });
  test("goes into groups", () => {
    expect(
      definitionDifferences(
        "item",
        { storage: { width: 4, height: 2 } },
        { storage: { width: 6, height: 2 } },
      ).map((d) => d.label),
    ).toEqual(["Container grid: Width"]);
  });
});

test("offers what a lost database had as drafts, and nothing the game ships anyway", () => {
  const [id, gun] = Object.entries(LAB_WEAPONS)[0]!,
    changed = { ...gun, damage: gun.damage + 1 };
  expect([
    ...offeredDrafts("weapon", { weapon: { [id]: gun, other: changed } }),
  ]).toEqual([["other", changed]]);
  expect(
    offeredDrafts("weapon", { weapon: { [id]: changed } }).get(id),
  ).toEqual(changed);
  expect(offeredDrafts("item", { weapon: { [id]: changed } }).size).toBe(0);
});

describe("authored dialogues, quests, and reactions", () => {
  test("require their own grants and expose authored defaults through draft and publish", () => {
    expect(() => list("dialogue", player)).toThrow(/grant required/);
    expect(() => list("quest", player)).toThrow(/grant required/);
    expect(() => list("behaviour", player)).toThrow(/grant required/);
    expect(() => list("dialogue")).toThrow(/grant required/);
    expect(() => list("quest")).toThrow(/grant required/);

    for (const kind of ["dialogue", "quest", "behaviour"])
      for (const c of ["definition.write", "definition.publish"])
        grant(admin, kind, c);

    const dialogueRows = list("dialogue");
    expect(dialogueRows.length).toBeGreaterThan(0);
    const general = dialogueRows.find((r) => r.id === "general-keystone")!;
    expect(general).toMatchObject({ revision: "0", latest: 0, current: 0 });
    expect(general.published).toBeDefined();

    const questRows = list("quest");
    const checkQuest = questRows.find((r) => r.id === "quest-system-check")!;
    expect(checkQuest).toMatchObject({ revision: "0", latest: 0, current: 0 });
    expect(checkQuest.published).toBeDefined();

    const reactionRows = list("behaviour");
    const raised = reactionRows.find((r) => r.id === "raised-weapon")!;
    expect(raised).toMatchObject({ revision: "0", latest: 0, current: 0 });
    expect(raised.published).toBeDefined();

    // Save a draft and publish revision 1 of a quest.
    const nextQuest = {
      ...(JSON.parse(checkQuest.published!) as Record<string, unknown>),
      about: "Updated quest in Stories room",
    };
    run(admin, (ctx) =>
      worldModule.saveDefinitionDraft(ctx, {
        kind: "quest",
        definitionId: "quest-system-check",
        payloadJson: JSON.stringify(nextQuest),
        expectedRevision: 0n,
        operationId: op(),
      }),
    );
    const draftedQuest = list("quest").find(
      (r) => r.id === "quest-system-check",
    )!;
    expect(draftedQuest.draft).toBeDefined();
    run(admin, (ctx) =>
      worldModule.publishDefinition(ctx, {
        kind: "quest",
        definitionId: "quest-system-check",
        expectedRevision: 1n,
        expectedDraftSha256: draftedQuest.draftSha256!,
        operationId: op(),
      }),
    );
    expect(
      detail("quest", "quest-system-check").past.map((p) => p.revision),
    ).toEqual([1, 0]);

    // Repeatable quest money-loop guard is enforced when saving a draft.
    const loopQuest = {
      ...(JSON.parse(checkQuest.published!) as Record<string, unknown>),
      repeatMinutes: 10,
      reward: { credits: 5000 },
    };
    expect(() =>
      run(admin, (ctx) =>
        worldModule.saveDefinitionDraft(ctx, {
          kind: "quest",
          definitionId: "quest-system-check",
          payloadJson: JSON.stringify(loopQuest),
          expectedRevision: 2n,
          operationId: op(),
        }),
      ),
    ).toThrow(/credits per hour/);

    // Save a draft and publish revision 1 of a dialogue.
    const nextPayload = {
      ...(JSON.parse(general.published!) as Record<string, unknown>),
      about: "Updated in Stories room",
    };
    run(admin, (ctx) =>
      worldModule.saveDefinitionDraft(ctx, {
        kind: "dialogue",
        definitionId: "general-keystone",
        payloadJson: JSON.stringify(nextPayload),
        expectedRevision: 0n,
        operationId: op(),
      }),
    );
    const drafted = list("dialogue").find((r) => r.id === "general-keystone")!;
    expect(drafted).toMatchObject({
      revision: "1",
      latest: 0,
      current: 0,
    });
    expect(drafted.draft).toBeDefined();
    expect(drafted.published).toBe(general.published);

    run(admin, (ctx) =>
      worldModule.publishDefinition(ctx, {
        kind: "dialogue",
        definitionId: "general-keystone",
        expectedRevision: 1n,
        expectedDraftSha256: drafted.draftSha256!,
        operationId: op(),
      }),
    );
    const live = list("dialogue").find((r) => r.id === "general-keystone")!;
    expect(live).toMatchObject({ latest: 1, current: 1 });
    expect(live.draft).toBeUndefined();

    const history = detail("dialogue", "general-keystone");
    expect(history.past.map((p) => p.revision)).toEqual([1, 0]);
    expect(history.past[1]).toMatchObject({ revision: 0, by: "The game" });
  });

  test("exposes the Find your feet example scene as an unpublished draft only", () => {
    grant(admin, "scene", "definition.read");
    const rows = list("scene");
    const example = rows.find((r) => r.id === "find-your-feet-briefing");
    expect(example).toBeDefined();
    expect(example!.published).toBeUndefined();
    expect(example!.draft).toBeDefined();
    const parsed = JSON.parse(example!.draft!) as Scene;
    expect(sceneIssues(parsed, () => true)).toEqual([]);
    expect(parsed.durationMs).toBeGreaterThanOrEqual(15_000);
    expect(parsed.durationMs).toBeLessThanOrEqual(20_000);
    // Not live for players until explicitly published.
    let live: unknown;
    run(admin, (ctx) => {
      live = runningScene(ctx, "find-your-feet-briefing");
    });
    expect(live).toBeUndefined();
    // Unauthorised accounts cannot read scene drafts.
    expect(() => list("scene", player)).toThrow(/grant/i);
  });
});
