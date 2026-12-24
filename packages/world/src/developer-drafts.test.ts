/** Drafts of vessels in developer mode (#876), against the real module. */
import { beforeEach, describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import type { DraftList } from "@sidereal/sim/developer-draft";
import type { StationDraftDetail } from "@sidereal/sim/station-draft";
import type { VesselDraftDetail } from "@sidereal/sim/vessel-draft";
import { stationStructureFor } from "./station-plans";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";

const FOREVER = 18446744073709551615n;
let world: WorldTestContext, admin: TestSession, helper: TestSession;
let operations = 0;
const db = () => world.harness.db as any;
const operation = () => "draft-op-" + String(++operations).padStart(4, "0");
const grant = (who: TestSession, capability: string, revoked = false) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    worldModule.operatorSetDeveloperGrant(ctx, {
      operationId: operation(),
      principal: who.identity.toHexString(),
      ...{ capability, expiresMicros: FOREVER, revoked },
    }),
  );
const asked = (who: TestSession) => world.harness.procedureContext(who.auth);
const list = (who = admin) =>
  readDeveloperAnswer<DraftList>(
    worldModule.developerDraftList(asked(who), { kind: "vessel" }),
  );
const read = (id: string, who = admin) =>
  readDeveloperAnswer<VesselDraftDetail>(
    worldModule.developerDraft(asked(who), { id }),
  );
const change = (
  draftId: string,
  what: unknown,
  {
    who = admin,
    revision,
    operationId = operation(),
  }: {
    who?: TestSession;
    revision?: bigint;
    operationId?: string;
  } = {},
) => {
  world.advanceMicros(1000n);
  // Read before the call: the test database answers one transaction at a time.
  const expectedRevision =
    revision ?? db().developerDraft.id.find(draftId)?.revision ?? 0n;
  world.harness.withReducerTx(who.auth, (ctx) =>
    worldModule.developerDraftChange(ctx, {
      ...{ draftId, operationId, changeJson: JSON.stringify(what) },
      expectedRevision,
    }),
  );
  return operationId;
};
const open = (name = "My Wren", design = "fed.s.wren-plan") => {
  const id = randomUUID();
  change(id, { do: "open", kind: "vessel", name, design });
  return id;
};
const move = {
  do: "edit",
  commands: [{ do: "move", id: "chair-a", at: [5.4, 0.4] }],
};
const chair = (id: string) =>
  read(id).document.fixtures!.find((f) => f.id === "chair-a")!.at;
const steps = (id: string) =>
  read(id).steps.map((s) => `${s.words}${s.undone ? " (undone)" : ""}`);

beforeEach(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab();
  const join = (name: string) => {
    const session = world.connectDevPlayer(name);
    world.enterPlayer(session, name);
    return session;
  };
  admin = join("Admin");
  helper = join("Helper");
  grant(admin, "developer.inspect");
  grant(admin, "developer.design");
}, 60_000);

describe("rights", () => {
  test("only the right to design opens, reads and changes drafts", () => {
    const id = open();
    const refused = () => {
      expect(() => list(helper)).toThrow("Developer access required");
      expect(() => read(id, helper)).toThrow("Developer access required");
      expect(() => change(id, { do: "drop" }, { who: helper })).toThrow(
        "Developer access required",
      );
    };
    refused();
    grant(helper, "developer.inspect");
    grant(helper, "developer.edit");
    refused();
    grant(helper, "developer.design");
    expect(list(helper).drafts).toHaveLength(1);
    grant(helper, "developer.design", true);
    refused();
  });
  test("every design in the list can be opened", () => {
    for (const { id: design, name } of list().designs) open(name, design);
    expect(list().drafts).toHaveLength(list().designs.length);
  });
  test("a draft touches nothing in the world", () => {
    const world_ = () =>
        ["constructionInstance", "shipWorldMotion", "inventoryItem"].map(
          (n) => [...db()[n].iter()].length,
        ),
      before = world_(),
      id = open();
    change(id, move);
    expect(world_()).toEqual(before);
    expect(db().constructionDraft.count()).toBe(0n);
  });
});

describe("a draft", () => {
  test("goes back and forth through its steps, also for somebody who comes later", () => {
    const id = open(),
      start = chair(id);
    expect(read(id)).toMatchObject({
      ...{
        name: "My Wren",
        from: "fed.s.wren-plan",
        revision: "1",
        by: "Admin",
      },
      steps: [],
    });
    change(id, move);
    change(id, { do: "edit", commands: [{ do: "remove", id: "table" }] });
    expect(chair(id)).toEqual([5.4, 0.4]);
    expect(steps(id)).toEqual(["Moved Chair", "Took out Table for two"]);
    change(id, { do: "undo" });
    change(id, { do: "undo" });
    expect(chair(id)).toEqual(start);
    expect(() => change(id, { do: "undo" })).toThrow("nothing to undo");
    grant(helper, "developer.inspect");
    grant(helper, "developer.design");
    change(id, { do: "redo" }, { who: helper });
    expect(chair(id)).toEqual([5.4, 0.4]);
    expect(steps(id)).toEqual([
      "Moved Chair",
      "Took out Table for two (undone)",
    ]);
    // Something new ends the way forward.
    change(id, {
      do: "edit",
      commands: [{ do: "turn", id: "chair-a", turn: "aft" }],
    });
    expect(steps(id)).toEqual(["Moved Chair", "Turned Chair"]);
    expect(() => change(id, { do: "redo" })).toThrow("nothing to redo");
  });
  test("is changed once by the same call, and never on top of an old look", () => {
    const id = open(),
      operationId = change(id, move, { revision: 1n });
    change(id, move, { revision: 1n, operationId });
    expect(read(id)).toMatchObject({ revision: "2" });
    expect(() => change(id, { do: "undo" }, { revision: 1n })).toThrow(
      "Somebody else has changed this draft",
    );
    expect(() =>
      change(id, {
        do: "open",
        kind: "vessel",
        name: "Again",
        design: "fed.s.wren-plan",
      }),
    ).toThrow("exists already");
  });
  test("refuses what the rules of a ship refuse, and keeps the design", () => {
    const id = open(),
      before = read(id);
    for (const commands of [
      [{ do: "move", id: "chair-a", at: [500, 500] }],
      [{ do: "move", id: "nobody", at: [1, 1] }],
      [{ do: "explode" }],
      [],
    ])
      expect(() => change(id, { do: "edit", commands })).toThrow();
    expect(read(id)).toEqual(before);
  });
  test("can be exported, removed, brought back and read in again", () => {
    const id = open();
    change(id, move);
    const { document } = read(id);
    change(id, { do: "drop" });
    expect(list().drafts).toMatchObject([{ id, dropped: true }]);
    expect(() => change(id, { do: "undo" })).toThrow("Bring it back first");
    change(id, { do: "bring" });
    expect(read(id).document).toEqual(document);
    const copy = randomUUID();
    change(copy, { do: "open", kind: "vessel", name: "From a file", document });
    expect(read(copy)).toMatchObject({ document, from: "" });
    expect(() =>
      change(randomUUID(), {
        ...{ do: "open", kind: "vessel", name: "Broken" },
        document: { ...document, volumes: [] },
      }),
    ).toThrow();
  });

  test("publishes immutable blueprint revisions with CAS + operationId and never mutates live ships", () => {
    const liveBefore = () =>
      ["ship", "shipWorldMotion", "constructionInstance", "inventoryItem"].map(
        (n) => [...db()[n].iter()],
      );
    const before = liveBefore();

    const id = open("Wren Rev 1", "fed.s.wren-plan");
    change(id, move);
    const revBeforePublish = db().developerDraft.id.find(id)!.revision;
    const pubOp = change(id, { do: "publish" }, { revision: revBeforePublish });

    // Immutable blueprint row created in developer:vessel workspace, live ships untouched.
    const blueprints = [...db().constructionBlueprint.iter()].filter(
      (b: { workspaceId: string }) => b.workspaceId === "developer:vessel",
    );
    expect(blueprints).toHaveLength(1);
    expect(blueprints[0]).toMatchObject({
      workspaceId: "developer:vessel",
      draftId: "fed.s.wren-plan",
      sourceRevision: 1n,
    });
    expect(liveBefore()).toEqual(before);

    // Idempotent replay with the same (expectedRevision, operationId) creates no duplicate.
    change(
      id,
      { do: "publish" },
      { revision: revBeforePublish, operationId: pubOp },
    );
    expect(
      [...db().constructionBlueprint.iter()].filter(
        (b: { workspaceId: string }) => b.workspaceId === "developer:vessel",
      ),
    ).toHaveLength(1);

    // Stale expectedRevision with a fresh operationId is refused.
    expect(() =>
      change(id, { do: "publish" }, { revision: revBeforePublish }),
    ).toThrow("Somebody else has changed this draft");

    // Publishing again with no further edits is refused cleanly.
    expect(() => change(id, { do: "publish" })).toThrow(
      "No changes since published revision 1",
    );

    // Published design appears in designs() and can be opened as a new draft + published as rev 2.
    const publishedEntry = list().designs.find((d) => d.published);
    expect(publishedEntry).toMatchObject({
      published: true,
      revision: 1,
      designId: "fed.s.wren-plan",
    });
    expect(read(`live:vessel:${publishedEntry!.id}`).document.fixtures).toEqual(
      read(id).document.fixtures,
    );

    const secondId = open("Wren Rev 2", publishedEntry!.id);
    expect(read(secondId).from).toBe(publishedEntry!.id);
    change(secondId, {
      do: "edit",
      commands: [{ do: "turn", id: "chair-a", turn: "aft" }],
    });
    change(secondId, { do: "publish" });

    const allPublished = [...db().constructionBlueprint.iter()].filter(
      (b: { workspaceId: string; draftId: string }) =>
        b.workspaceId === "developer:vessel" && b.draftId === "fed.s.wren-plan",
    );
    expect(
      allPublished.map((b: { sourceRevision: bigint }) => b.sourceRevision),
    ).toEqual([1n, 2n]);
    expect(liveBefore()).toEqual(before);

    // Ordinary player without developer.design is refused.
    expect(() => change(secondId, { do: "publish" }, { who: helper })).toThrow(
      "Developer access required",
    );
  });
});

describe("station drafts", () => {
  test("edits Keystone, protects live-referenced IDs, publishes immutable rev 2 without touching live stations, and resolves via stationStructureFor", () => {
    const stationList = (who = admin) =>
      readDeveloperAnswer<DraftList>(
        worldModule.developerDraftList(asked(who), { kind: "station" }),
      );
    const stationRead = (id: string, who = admin) =>
      readDeveloperAnswer<StationDraftDetail>(
        worldModule.developerDraft(asked(who), { id }),
      );

    expect(stationList().designs.some((d) => d.id === "keystone")).toBe(true);
    const liveStationsBefore = [...db().stationPlanHost.iter()];

    const draftId = randomUUID();
    change(draftId, {
      do: "open",
      kind: "station",
      name: "Keystone Draft",
      design: "keystone",
    });

    // Unchanged draft cannot be published
    expect(() => change(draftId, { do: "publish" })).toThrow(
      "No changes since authored revision 1",
    );

    // Removing protected room, door, or service fixture is refused
    expect(() =>
      change(draftId, {
        do: "edit",
        commands: [{ do: "remove-room", id: "wharf" }],
      }),
    ).toThrow("cannot be removed");
    const firstDoorId = stationRead(draftId).document.doors[0]!.id;
    expect(() =>
      change(draftId, {
        do: "edit",
        commands: [{ do: "remove-door", id: firstDoorId }],
      }),
    ).toThrow("cannot be removed");

    // Safe edit: update room detail + add a non-service sign fixture
    const wharf = stationRead(draftId).document.rooms.find(
      (r) => r.id === "wharf",
    )!;
    change(draftId, {
      do: "edit",
      commands: [
        {
          do: "set-room",
          id: "wharf",
          patch: { name: "The Main Wharf", glassMode: "open" },
        },
        {
          do: "add-fixture",
          fixture: {
            id: "sign-wharf-welcome",
            wing: wharf.wing,
            deck: wharf.deck,
            room: wharf.id,
            kind: "sign",
            at: [
              Math.floor((wharf.rect[0] + wharf.rect[2]) / 2),
              Math.floor((wharf.rect[1] + wharf.rect[3]) / 2),
            ],
            rotationDeg: 0,
            text: "WELCOME TO KEYSTONE",
          },
        },
      ],
    });
    expect(
      stationRead(draftId).document.rooms.find((r) => r.id === "wharf")?.name,
    ).toBe("The Main Wharf");

    // Undo and redo work cleanly
    change(draftId, { do: "undo" });
    expect(
      stationRead(draftId).document.rooms.find((r) => r.id === "wharf")?.name,
    ).toBe("The Wharf");
    change(draftId, { do: "redo" });
    expect(
      stationRead(draftId).document.rooms.find((r) => r.id === "wharf")?.name,
    ).toBe("The Main Wharf");

    // Publish rev 2 with CAS + operationId idempotency
    const revBefore = db().developerDraft.id.find(draftId)!.revision;
    const pubOp = change(draftId, { do: "publish" }, { revision: revBefore });
    change(
      draftId,
      { do: "publish" },
      { revision: revBefore, operationId: pubOp },
    );

    const blueprints = [...db().constructionBlueprint.iter()].filter(
      (b: { workspaceId: string }) => b.workspaceId === "developer:station",
    );
    expect(blueprints).toHaveLength(1);
    // Developer-published station revisions start at 1_000_001 so future shipped
    // authored revisions (1..999_999) can never collide with them.
    expect(blueprints[0]).toMatchObject({
      workspaceId: "developer:station",
      draftId: "keystone",
      sourceRevision: 1_000_001n,
    });
    // Live stations untouched!
    expect([...db().stationPlanHost.iter()]).toEqual(liveStationsBefore);

    // stationStructureFor resolves published rev 1_000_001 cleanly while shipped
    // authored rev 1 stays pinned to the game's authored plan (never shadowed).
    const compiledPub = stationStructureFor(db(), {
      stationId: "keystone-preview",
      planId: "keystone",
      planRevision: 1_000_001,
    });
    expect(compiledPub?.plan.rooms.find((r) => r.id === "wharf")?.name).toBe(
      "The Main Wharf",
    );
    const compiledAuthored = stationStructureFor(db(), {
      stationId: "keystone-authored",
      planId: "keystone",
      planRevision: 1,
    });
    expect(
      compiledAuthored?.plan.rooms.find((r) => r.id === "wharf")?.name,
    ).toBe("The Wharf");

    // Published revision appears in designs() and can be opened as a new draft
    const pubEntry = stationList().designs.find((d) => d.published);
    expect(pubEntry).toMatchObject({
      published: true,
      revision: 1_000_001,
      designId: "keystone",
    });
    const draft2 = randomUUID();
    change(draft2, {
      do: "open",
      kind: "station",
      name: "Keystone From Rev 2",
      design: pubEntry!.id,
    });
    expect(stationRead(draft2).from).toBe(pubEntry!.id);

    // Non-developer is refused
    expect(() => stationList(helper)).toThrow("Developer access required");
    expect(() => change(draft2, { do: "publish" }, { who: helper })).toThrow(
      "Developer access required",
    );
  });
});
