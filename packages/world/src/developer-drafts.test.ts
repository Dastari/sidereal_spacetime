/** Drafts of vessels in developer mode (#876), against the real module. */
import { beforeEach, describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import type { DeveloperDone } from "@sidereal/sim/developer-change";
import type { DraftList } from "@sidereal/sim/developer-draft";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  airlockCircuits,
  buttonDoors,
  buttonPlaceAt,
  editFittings,
} from "@sidereal/sim/vessel-fittings";
import { designLines } from "@sidereal/sim/vessel-lines";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import type { StationDraftDetail } from "@sidereal/sim/station-draft";
import { projectDeck, UPPER_DECK_PROFILE } from "@sidereal/sim/vessel-draft";
import { hullAddCandidates } from "@sidereal/sim/vessel-edit";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import type { VesselDraftDetail } from "@sidereal/sim/vessel-draft";
import { stationStructureFor } from "./station-plans";
import { writeStation } from "./station-plan-host";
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
  test("airlock wiring uses checked paired commands and reversible steps", () => {
    const id = open(),
      { document } = read(id),
      [lock] = airlockCircuits(document);
    const button = document.logic!.devices.find((d) => d.kind === "button")!;
    const connect = {
      do: "edit",
      commands: [
        {
          do: "airlock-button",
          id: button.id,
          controller: lock.id,
          signal: "open_outer",
        },
      ],
    };
    expect(() => change(id, connect, { who: helper })).toThrow(
      "Developer access required",
    );
    const operationId = change(id, connect);
    change(id, connect, { operationId, revision: 1n });
    expect(() => change(id, connect, { revision: 1n })).toThrow(
      "Somebody else",
    );
    expect(
      read(id).document.logic!.links.filter(
        (l) => l.from.device === button.id || l.to.device === button.id,
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          to: { device: lock.id, port: "open_outer" },
        }),
        expect.objectContaining({ from: { device: lock.id, port: "light" } }),
      ]),
    );
    const edit = (command: unknown) =>
      change(id, { do: "edit", commands: [command] });
    expect(() => edit({ do: "fittings", logic: null, skylights: [] })).toThrow(
      "Only undo",
    );
    expect(() =>
      edit({
        do: "airlock-doors",
        ...lock,
        inner: [lock.outer],
        outer: lock.inner[0],
      }),
    ).toThrow();
    edit({ do: "airlock-doors", ...lock, cycleS: 7.5 });
    expect(airlockCircuits(read(id).document)).toEqual([
      { ...lock, cycleS: 7.5 },
    ]);
    change(id, { do: "undo" });
    change(id, { do: "undo" });
    expect(read(id).document.logic).toEqual(document.logic);
    change(id, { do: "redo" });
    change(id, { do: "redo" });
    expect(airlockCircuits(read(id).document)[0].cycleS).toBe(7.5);
    edit({ do: "remove-airlock", id: lock.id });
    expect(airlockCircuits(read(id).document)).toHaveLength(0);
    edit({
      do: "airlock-doors",
      inner: lock.inner,
      outer: lock.outer,
      cycleS: 2,
    });
    expect(airlockCircuits(read(id).document)[0]).toMatchObject({
      inner: lock.inner,
      outer: lock.outer,
      cycleS: 2,
    });
  });

  test("wall buttons and skylights are steps of the draft, and are published with it", () => {
    const id = open(),
      { document } = read(id),
      catalog = defaultPrefabComponentCatalog(),
      door = buttonDoors(document, catalog).find((d) => !d.refusal)!,
      [x0, y0, x1, y1] = document.rooms.find(
        (r) => r.id === door.rooms[0],
      )!.rect;
    let place: ReturnType<typeof buttonPlaceAt>;
    for (let x = x0 + 0.5; x < x1 && !place; x += 0.5)
      for (let y = y0 + 0.5; y < y1 && !place; y += 0.5) {
        const here = buttonPlaceAt(document, [x, y], catalog);
        if (
          here &&
          !(
            "refusal" in
            editFittings(
              document,
              { do: "add-button", ...here, doors: [door.id] },
              catalog,
            )
          )
        )
          place = here;
      }
    const edit = (command: object) =>
      change(id, { do: "edit", commands: [command] });
    edit({ do: "add-button", ...place!, doors: [door.id] });
    expect(steps(id)[0]).toBe("Added a wall button");
    expect(() => edit({ do: "take-button", id: "nothing" })).toThrow(
      "That button is gone",
    );
    change(id, { do: "undo" });
    expect(read(id).document.logic).toEqual(document.logic);
    change(id, { do: "redo" });
    change(id, { do: "publish" });
    const [blueprint] = [...db().constructionBlueprint.iter()].filter(
      (row: any) => row.workspaceId === "developer:vessel",
    );
    expect(
      JSON.parse(blueprint.canonical).prefab.document.logic.devices,
    ).toHaveLength((document.logic?.devices.length ?? 0) + 2);
  });
  test("a second deck is edited independently, never as a live ship", () => {
    const id = open(),
      catalog = defaultPrefabComponentCatalog();
    const main = read(id).document;
    const add = { do: "edit", commands: [{ do: "deck-add" }] };
    const edit = (command: unknown) =>
      change(id, { do: "edit", commands: [command] });
    expect(() => change(id, add, { who: helper })).toThrow(
      "Developer access required",
    );
    const op = change(id, add);
    change(id, add, { operationId: op, revision: 1n });
    expect(() => change(id, add, { revision: 1n })).toThrow("Somebody else");
    const doc = read(id).document;
    expect(doc.decks).toHaveLength(2);
    expect(() => prefabConstructionDocument(doc, catalog)).toThrow(
      "decks.launch",
    );
    const top = projectDeck(doc, 1);
    expect(top.mounts).toEqual([]);
    expect(() =>
      prefabConstructionDocument(top, catalog, { unbuilt: true }),
    ).not.toThrow();
    expect(() =>
      edit({ do: "deck-edit", index: 1, commands: move.commands }),
    ).toThrow("Only hull");
    expect(() => edit({ do: "deck-restore", ...main })).toThrow("Only undo");
    expect(() => edit({ do: "deck-remove", index: 0 })).toThrow("Only the top");
    const cell = hullAddCandidates(top, catalog, UPPER_DECK_PROFILE)[0]!;
    edit({ do: "deck-edit", index: 1, commands: [{ do: "hull-add", cell }] });
    const changed = read(id).document;
    expect(projectDeck(changed, 0)).toEqual(main);
    expect(projectDeck(changed, 1)).not.toEqual(top);
    edit({ do: "deck-copy", from: 1 });
    const copied = read(id).document;
    expect(copied.decks).toHaveLength(3);
    expect(projectDeck(copied, 2).volumes[0].tiles).toEqual(
      projectDeck(changed, 1).volumes[0].tiles,
    );
    edit({ do: "deck-remove", index: 2 });
    expect(read(id).document).toEqual(changed);
    change(id, { do: "undo" });
    expect(read(id).document).toEqual(copied);
    change(id, { do: "undo" });
    change(id, { do: "undo" });
    expect(read(id).document).toEqual(doc);
    change(id, { do: "redo" });
    expect(read(id).document).toEqual(changed);
    edit({ do: "deck-copy", from: 0 });
    const copiedMain = projectDeck(read(id).document, 2);
    expect(copiedMain.wakeBeside).toBeUndefined();
    expect(() =>
      prefabConstructionDocument(copiedMain, catalog, { unbuilt: true }),
    ).not.toThrow();
  });

  test("keeps pipes and cables by the rules of the player, with undo", () => {
    const id = open(),
      { document } = read(id),
      { revision } = defaultPrefabComponentCatalog(),
      cables = designLines(document, revision).routes.filter(
        (r) => r.networkKind === "power",
      ),
      [a, b] = cables,
      lay = (more = {}) => ({
        ...{ do: "edit" },
        commands: [
          {
            ...{ do: "lay-line", kind: "power", corners: [] },
            ...{ from: a!.toNodeId, to: b!.toNodeId, ...more },
          },
        ],
      });
    const take = (line: string) => ({
      ...{ do: "edit", commands: [{ do: "take-line", id: line }] },
    });
    expect(() => change(id, take(b!.routeId))).toThrow("Lay another line");
    expect(() => change(id, lay({ to: "mount:none" }))).toThrow(
      "joins two machines",
    );
    change(id, lay());
    change(id, take(b!.routeId));
    expect(read(id).document.serviceLines).toHaveLength(
      designLines(document, revision).routes.length,
    );
    expect(steps(id)[0]).toMatch(/^Laid a power cable from /);
    // What is built from it says the same.
    change(id, { do: "publish" });
    const [blueprint] = [...db().constructionBlueprint.iter()].filter(
      (row: any) => row.workspaceId === "developer:vessel",
    );
    expect(
      JSON.parse(blueprint.canonical).prefab.document.serviceLines,
    ).toHaveLength(read(id).document.serviceLines!.length);
    change(id, { do: "undo" });
    change(id, { do: "undo" });
    expect(read(id).document).toEqual(document);
    change(id, { do: "redo" });
    expect(read(id).document.serviceLines).toContainEqual(
      expect.objectContaining({ from: a!.toNodeId, to: b!.toNodeId }),
    );
  });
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
  test("says what somebody writes about it, with undo, and refuses a text that is too long", () => {
    const id = open(),
      about = (role: string) => ({
        do: "edit",
        commands: [
          { do: "about", role, faction: "Teal", description: "For two." },
        ],
      }),
      before = read(id).document;
    change(id, about("Courier"));
    expect(read(id).document).toMatchObject({
      ...{ role: "Courier", faction: "Teal", description: "For two." },
      rooms: before.rooms,
    });
    change(id, { do: "undo" });
    expect(read(id).document).toEqual(before);
    change(id, { do: "redo" });
    expect(read(id).document.role).toBe("Courier");
    expect(() => change(id, about("x".repeat(41)))).toThrow(/40 letters/);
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

    // The list of changes says what was published, by whom and which steps were new in it.
    change(secondId, {
      do: "edit",
      commands: [{ do: "turn", id: "chair-a", turn: "fore" }],
    });
    change(secondId, { do: "publish" });
    grant(admin, "developer.edit");
    const [third, second, first] = readDeveloperAnswer<DeveloperDone[]>(
      worldModule.developerHistory(asked(admin), {}),
    );
    expect(first).toMatchObject({
      ...{ kind: "vessel", id, published: true, by: "Admin", mine: true },
      lines: ["Wren Rev 1 was published", steps(id)[0]],
    });
    expect(second!.lines).toEqual([
      "Wren Rev 2 was published",
      steps(secondId)[0],
    ]);
    expect(third!.lines).toEqual([
      "Wren Rev 2 was published",
      steps(secondId)[1],
    ]);

    // Ordinary player without developer.design is refused.
    expect(() => change(secondId, { do: "publish" }, { who: helper })).toThrow(
      "Developer access required",
    );
  });
});

describe("station drafts", () => {
  test("furniture placed in a draft stands in the published station, and a file cannot bring its own collision", () => {
    const read = (id: string) =>
        readDeveloperAnswer<StationDraftDetail>(
          worldModule.developerDraft(asked(admin), { id }),
        ),
      draft = randomUUID(),
      room = "guns",
      rows = [...KEYSTONE_FURNISH.rooms[room]!, ["crate.m", 92, 95, 0, 0]];
    change(draft, {
      ...{ do: "open", kind: "station", name: "Shop", design: "keystone" },
    });
    change(draft, {
      do: "edit",
      commands: [{ do: "set-furniture", room, rows }],
    });
    const { document } = read(draft),
      again = randomUUID();
    change(again, {
      ...{ do: "open", kind: "station", name: "From a file" },
      document: {
        ...document,
        furnish: { ...document.furnish, blockers: { [room]: [] } },
      },
    });
    expect(read(again).document).toEqual(document);
    change(again, { do: "publish" });
    const planRevision = Math.max(
        ...[...db().constructionBlueprint.iter()].map((b) =>
          Number(b.sourceRevision),
        ),
      ),
      station = stationStructureFor(db(), {
        ...{ stationId: "furnished", planId: "keystone", planRevision },
      })!,
      count = (s: typeof station) =>
        s.decks
          .get(s.rooms.get(room)!.deck)!
          .blockers.filter((b) => b.room === room && b.kind === "furnish")
          .length;
    expect(count(station)).toBe(KEYSTONE_FURNISH.blockers[room]!.length + 1);
  });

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
      "No changes since authored revision 3",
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
      planRevision: 3,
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

describe("take over live vessel into a new draft", () => {
  const snapshotWorld = () => ({
    ships: [...db().ship.iter()],
    instances: [...db().constructionInstance.iter()],
    motions: [...db().shipWorldMotion.iter()],
    fittings: [...db().constructionFlightFitting.iter()],
    containers: [...db().inventoryContainer.iter()],
    items: [...db().inventoryItem.iter()],
    stations: [...db().stationPlanHost.iter()],
  });

  test("takes over a live ship into an isolated draft without touching the live world, and publishes under its design id", () => {
    const liveShip = [...db().ship.iter()].find((s: { id: string }) => {
      const inst = db().constructionInstance.id.find(s.id);
      if (!inst) return false;
      const doc = JSON.parse(inst.documentJson) as {
        prefab?: { document?: { authoredGameplay?: boolean } };
      };
      return !!doc.prefab?.document && !doc.prefab.document.authoredGameplay;
    }) as { id: string; name: string } | undefined;
    expect(liveShip).toBeDefined();
    const shipId = liveShip!.id;

    // Modify the live ship's prefab document slightly (simulating a live refit)
    // to prove takeover captures the live instance rather than the stock prefab.
    const inst = db().constructionInstance.id.find(shipId)!;
    const rawDoc = JSON.parse(inst.documentJson) as {
      prefab: {
        document: {
          id: string;
          fixtures?: Array<{ id: string; at: [number, number] }>;
        };
      };
    };
    const originalDocId = rawDoc.prefab.document.id;
    const chairFixture = rawDoc.prefab.document.fixtures?.find(
      (f) => f.id === "chair-a",
    );
    if (chairFixture) {
      chairFixture.at = [5.4, 0.4];
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        ctx.db.constructionInstance.id.update({
          ...inst,
          documentJson: JSON.stringify(rawDoc),
        });
      });
    }

    const before = snapshotWorld();

    // Helper with only developer.design (no developer.inspect) cannot read live ships
    grant(helper, "developer.design");
    expect(() =>
      change(
        randomUUID(),
        {
          do: "open",
          kind: "vessel",
          name: "Denied",
          design: `ship:${shipId}`,
        },
        { who: helper },
      ),
    ).toThrow("Developer access required");

    // Unknown live ship is refused
    expect(() =>
      change(randomUUID(), {
        do: "open",
        kind: "vessel",
        name: "Missing",
        design: "ship:00000000-0000-4000-8000-000000000000",
      }),
    ).toThrow("not in the world");

    // Admin with inspect + design takes over the live ship (idempotent by operationId)
    const draftId = randomUUID();
    const op = change(
      draftId,
      {
        do: "open",
        kind: "vessel",
        name: "Live Wren Copy",
        design: `ship:${shipId}`,
      },
      { revision: 0n },
    );
    change(
      draftId,
      {
        do: "open",
        kind: "vessel",
        name: "Live Wren Copy",
        design: `ship:${shipId}`,
      },
      { revision: 0n, operationId: op },
    );

    const taken = read(draftId);
    expect(taken.from).toBe(`ship:${shipId}`);
    expect(taken.document.id).toBe(originalDocId);
    if (chairFixture) {
      expect(
        taken.document.fixtures?.find((f) => f.id === "chair-a")?.at,
      ).toEqual([5.4, 0.4]);
    }

    // Reading the live ship baseline works via live:vessel:ship:<shipId>
    const baseline = read(`live:vessel:ship:${shipId}`);
    expect(baseline.document.id).toBe(originalDocId);

    // Live world is completely untouched
    expect(snapshotWorld()).toEqual(before);

    // Editing & publishing the taken-over draft publishes under the design id (not ship:<uuid>)
    change(draftId, { do: "publish" });
    const published = [...db().constructionBlueprint.iter()].filter(
      (b: { workspaceId: string }) => b.workspaceId === "developer:vessel",
    );
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      workspaceId: "developer:vessel",
      draftId: originalDocId,
      sourceRevision: 1n,
    });
    expect(snapshotWorld()).toEqual(before);
  });

  test("takes over a live station into an isolated draft (including a live developer revision) without touching the live world", () => {
    const stationList = () =>
      readDeveloperAnswer<DraftList>(
        worldModule.developerDraftList(asked(admin), { kind: "station" }),
      );
    const stationRead = (id: string) =>
      readDeveloperAnswer<StationDraftDetail>(
        worldModule.developerDraft(asked(admin), { id }),
      );

    let liveStation = [...db().stationPlanHost.iter()][0] as
      { stationId: string; planId: string; planRevision: number } | undefined;
    if (!liveStation) {
      const systemId = [...db().shipWorldMotion.iter()][0]!.systemId as string;
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        writeStation(ctx, {
          stationId: "keystone-live-1",
          planId: "keystone",
          planRevision: 3,
          factionId: "security",
          systemId,
          x: 9000,
          y: 0,
          heading: 0,
          name: "Keystone Live",
          stage: "public",
        });
      });
      liveStation = [...db().stationPlanHost.iter()][0] as {
        stationId: string;
        planId: string;
        planRevision: number;
      };
    }
    expect(liveStation).toBeDefined();
    const stationId = liveStation!.stationId;

    // Publish a developer station revision (1_000_001) and point the live station to it
    const seedDraft = randomUUID();
    change(seedDraft, {
      do: "open",
      kind: "station",
      name: "Seed Keystone",
      design: liveStation!.planId,
    });
    change(seedDraft, {
      do: "edit",
      commands: [
        {
          do: "set-room",
          id: "wharf",
          patch: { name: "Live Wharf Rev 1" },
        },
      ],
    });
    change(seedDraft, { do: "publish" });
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      const host = ctx.db.stationPlanHost.stationId.find(stationId)!;
      ctx.db.stationPlanHost.stationId.update({
        ...host,
        planRevision: 1_000_001,
      });
    });

    const before = snapshotWorld();

    // Helper without developer.inspect is refused
    grant(helper, "developer.design");
    expect(() =>
      change(
        randomUUID(),
        {
          do: "open",
          kind: "station",
          name: "Denied Station",
          design: `station:${stationId}`,
        },
        { who: helper },
      ),
    ).toThrow("Developer access required");

    // Unknown station is refused
    expect(() =>
      change(randomUUID(), {
        do: "open",
        kind: "station",
        name: "Missing Station",
        design: "station:nonexistent",
      }),
    ).toThrow("not in the world");

    // Admin takes over the live station -> captures the live rev 1_000_001 plan
    const draftId = randomUUID();
    change(
      draftId,
      {
        do: "open",
        kind: "station",
        name: "Live Keystone Copy",
        design: `station:${stationId}`,
      },
      { revision: 0n },
    );
    const taken = stationRead(draftId);
    expect(taken.from).toBe(`station:${stationId}`);
    expect(taken.document.id).toBe(liveStation!.planId);
    expect(taken.document.rooms.find((r) => r.id === "wharf")?.name).toBe(
      "Live Wharf Rev 1",
    );

    // Live world is untouched
    expect(snapshotWorld()).toEqual(before);

    // Edit & publish -> increments to 1_000_002 under planId (not station:<id>)
    change(draftId, {
      do: "edit",
      commands: [
        {
          do: "set-room",
          id: "wharf",
          patch: { name: "Live Wharf Rev 2" },
        },
      ],
    });
    change(draftId, { do: "publish" });
    expect(
      stationList().designs.some(
        (d) =>
          d.published &&
          d.designId === liveStation!.planId &&
          d.revision === 1_000_002,
      ),
    ).toBe(true);
    expect(snapshotWorld()).toEqual(before);
  });
});
