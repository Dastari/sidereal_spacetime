/** Drafts of station people (posts) in developer mode (#876, #877), against the real module. */
import { beforeEach, describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import {
  liveDraftId,
  type DraftDetail,
  type DraftList,
} from "@sidereal/sim/developer-draft";
import { npcIn } from "@sidereal/content/npcs";
import type { StationPeopleDocument } from "@sidereal/sim/people-draft";
import { parseStationPlanBlueprint } from "@sidereal/sim/station-draft";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";

const FOREVER = 18446744073709551615n;
let world: WorldTestContext, admin: TestSession, stranger: TestSession;
let operations = 0;
const db = () => world.harness.db as any;
const text = (v: unknown) =>
  JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const operation = () => "people-op-" + String(++operations).padStart(4, "0");
const grant = (who: TestSession, capability: string) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    worldModule.operatorSetDeveloperGrant(ctx, {
      operationId: operation(),
      principal: who.identity.toHexString(),
      ...{ capability, expiresMicros: FOREVER, revoked: false },
    }),
  );
const asked = (who: TestSession) => world.harness.procedureContext(who.auth);
const list = (who = admin) =>
  readDeveloperAnswer<DraftList>(
    worldModule.developerDraftList(asked(who), { kind: "people" }),
  );
const read = (id: string, who = admin) =>
  readDeveloperAnswer<DraftDetail<StationPeopleDocument>>(
    worldModule.developerDraft(asked(who), { id }),
  );
const change = (draftId: string, what: unknown, who = admin) => {
  world.advanceMicros(1000n);
  const expectedRevision = db().developerDraft.id.find(draftId)?.revision ?? 0n;
  world.harness.withReducerTx(who.auth, (ctx) =>
    worldModule.developerDraftChange(ctx, {
      ...{
        draftId,
        operationId: operation(),
        changeJson: JSON.stringify(what),
      },
      expectedRevision,
    }),
  );
};

beforeEach(() => {
  operations = 0;
  world = createWorldTestContext();
  world.configureStarterPrefab();
  const join = (name: string) => {
    const session = world.connectDevPlayer(name);
    world.enterPlayer(session, name);
    return session;
  };
  admin = join("Admin");
  stranger = join("Stranger");
  grant(admin, "developer.inspect");
  grant(admin, "developer.design");
});

describe("drafts of station people", () => {
  test("require developer.design and start from Keystone's real posts with undo/redo", () => {
    expect(() => list(stranger)).toThrow();
    const designs = list().designs;
    expect(designs.some((d) => d.id === "keystone")).toBe(true);

    const live = read(liveDraftId("people", "keystone"));
    expect(live.document.planId).toBe("keystone");
    expect(live.document.posts.length).toBeGreaterThan(5);

    const id = randomUUID();
    change(id, {
      do: "open",
      kind: "people",
      name: "Keystone shift",
      design: "keystone",
    });
    const opened = read(id);
    const guard = opened.document.posts.find((p) => p.id === "arrivals-gate")!;
    expect(guard).toBeDefined();

    // Edit role and move slightly inside Arrivals hall.
    const next = {
      ...guard,
      role: "Lead gate guard",
      place:
        "at" in guard.place
          ? { ...guard.place, at: [guard.place.at[0] + 0.4, guard.place.at[1]] }
          : guard.place,
    };
    change(id, { do: "edit", commands: [{ do: "put", post: next }] });
    expect(
      read(id).document.posts.find((p) => p.id === "arrivals-gate")?.role,
    ).toBe("Lead gate guard");

    // Invalid placement outside rooms is refused on the server.
    expect(() =>
      change(id, {
        do: "edit",
        commands: [
          {
            do: "put",
            post: {
              ...guard,
              place: { deck: 2, at: [9999, 9999], faceDeg: 0 },
            },
          },
        ],
      }),
    ).toThrow(/outside every room/);

    // Undo and redo work cleanly.
    change(id, { do: "undo" });
    expect(
      read(id).document.posts.find((p) => p.id === "arrivals-gate")?.role,
    ).toBe("Gate guard");
    change(id, { do: "redo" });
    expect(
      read(id).document.posts.find((p) => p.id === "arrivals-gate")?.role,
    ).toBe("Lead gate guard");
  });

  test("publishing writes a revision with these people, which a later layout keeps", () => {
    const id = randomUUID(),
      revisions = () =>
        [...db().constructionBlueprint.iter()]
          .filter((row: any) => row.workspaceId === "developer:station")
          .sort((a: any, b: any) =>
            a.sourceRevision < b.sourceRevision ? -1 : 1,
          )
          .map((row: any) => parseStationPlanBlueprint(row.canonical)),
      host = () => text([...db().stationPlanHost.iter()]);
    const before = host();
    change(id, {
      do: "open",
      kind: "people",
      name: "New staff",
      design: "keystone",
    });
    expect(() => change(id, { do: "publish" })).toThrow(/the same as in/);
    change(id, {
      do: "edit",
      commands: [
        { do: "keep", keeper: { shopId: "general", name: "Emma Nyman" } },
      ],
    });
    expect(() => change(id, { do: "publish" }, stranger)).toThrow();
    change(id, { do: "publish" });
    const [plan] = revisions();
    expect(npcIn(plan!, "keystone.general")!.name).toBe("Emma Nyman");
    expect(npcIn(plan!, "keystone.arrivals-gate")).toBeDefined();
    expect(host()).toBe(before);
    // The next draft begins with them, on the layout that was published.
    expect(list().designs[0]).toMatchObject({ revision: plan!.revision });
    expect(
      read(liveDraftId("people", "keystone")).document.keepers,
    ).toHaveLength(1);

    // A layout from before that knows nothing about it.
    const layout = randomUUID();
    change(layout, {
      do: "open",
      kind: "station",
      name: "Old layout",
      design: "keystone",
    });
    change(layout, {
      do: "edit",
      commands: [
        { do: "set-room", id: "wharf", patch: { name: "The Main Wharf" } },
      ],
    });
    change(layout, { do: "publish" });
    const next = revisions()[1]!;
    expect(next.rooms.find((r) => r.id === "wharf")!.name).toBe(
      "The Main Wharf",
    );
    expect(npcIn(next, "keystone.general")!.name).toBe("Emma Nyman");
  });
});
