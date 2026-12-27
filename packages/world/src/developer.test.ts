/** Developer mode (#876) against the real module: who gets an answer, and who is protected. */
import { beforeEach, describe, expect, test } from "vitest";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import * as worldModule from "./index";
import { stationStaff } from "./station-staff";
import { stationKnownTo } from "./station-near";
import { damageCharacter } from "./combat-damage";
import { leftCharacterSafety } from "./developer-safety";
import { developerShows } from "./developer-read";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";

const FOREVER = 18446744073709551615n;
const SECOND = 1_000_000n;
type Who = { session: TestSession; characterId: string; shipId: string };
let world: WorldTestContext, admin: Who, player: Who;
let operations = 0;
const db = () => world.harness.db as any;
const operation = () => "developer-" + String(++operations).padStart(4, "0");
const run = (session: TestSession, call: (ctx: any) => void) =>
  world.harness.withReducerTx(session.auth, call);
const grant = (who: Who, capability: string, over = {}) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    worldModule.operatorSetDeveloperGrant(ctx, {
      operationId: operation(),
      principal: who.session.identity.toHexString(),
      capability,
      expiresMicros: FOREVER,
      revoked: false,
      ...over,
    }),
  );
const asked = (who: Who) => world.harness.procedureContext(who.session.auth);
const inspect = (who: Who, kind: string, id: string, table = "") =>
  readDeveloperAnswer<any>(
    worldModule.developerInspect(asked(who), { kind, id, table }),
  ) as {
    tables: { table: string; total: number; rows: any[] }[];
    unread: string[];
  };
const look = (who: Who, over = {}) =>
  readDeveloperAnswer<any>(
    worldModule.developerLook(asked(who), {
      systemId: db().shipWorldMotion.shipId.find(who.shipId).systemId,
      x: 0,
      y: 0,
      radiusM: 1e8,
      vesselId: who.shipId,
      still: true,
      ...over,
    }),
  );
const search = (who: Who, text: string, kinds: string, within = "") =>
  readDeveloperAnswer<any>(
    worldModule.developerSearch(asked(who), { text, kinds, within, limit: 20 }),
  ).groups as { kind: string; total: number; found: any[] }[];
/** Every way to ask, with something that exists. */
const questions = (who: Who): [string, () => unknown][] => [
  [
    "enter",
    () => run(who.session, (ctx) => worldModule.enterDeveloper(ctx, {})),
  ],
  ["search", () => search(who, "", "ship,person,item")],
  ["look", () => look(who)],
  ["inspect", () => inspect(who, "person", who.characterId)],
  [
    "vessel",
    () =>
      readDeveloperAnswer<any>(
        worldModule.developerVessel(asked(who), { id: who.shipId }),
      ),
  ],
];

beforeEach(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab();
  const join = (name: string): Who => {
    const session = world.connectDevPlayer(name);
    return { session, ...world.enterPlayer(session, name) };
  };
  admin = join("Admin");
  player = join("Player");
}, 60_000);

test("visitor mode belongs to a tester account and never hides the station or the tool", () => {
  const set = (who: Who, visitor: boolean) =>
    run(who.session, (ctx) => worldModule.developerVisitor(ctx, { visitor }));
  const tester = (who: Who) =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorSetStationTester(ctx, {
        operationId: operation(),
        characterId: who.characterId,
        allowed: true,
      }),
    );
  grant(admin, "developer.inspect");
  expect(look(admin).visitor).toBeUndefined();
  expect(() => set(admin, true)).toThrow(/tester/);
  tester(admin);
  tester(player);
  expect(() => set(player, true)).toThrow(/Developer access/);
  const owner = admin.session.identity;
  expect(look(admin).visitor).toBe(false);
  expect(stationStaff(db(), owner)).toBe(true);
  run(admin.session, (ctx) =>
    ctx.db.lockSession.insert({
      characterId: admin.characterId,
      stationId: "test",
      target: "locker",
      message: "",
      until: FOREVER,
    }),
  );
  set(admin, true);
  expect(db().lockSession.characterId.find(admin.characterId)).toBeFalsy();
  run(admin.session, (ctx) => worldModule.leaveDeveloper(ctx, {}));
  expect(stationStaff(db(), owner)).toBe(false);
  expect(stationStaff(db(), player.session.identity)).toBe(true);
  expect(
    stationKnownTo(db(), { stage: "testers", stationId: "test" }, owner),
  ).toBe(true);
  run(admin.session, (ctx) => worldModule.enterDeveloper(ctx, {}));
  expect(look(admin).visitor).toBe(true);
  set(admin, false);
  expect(stationStaff(db(), owner)).toBe(true);
});

describe("rights", () => {
  test("an ordinary account is refused every question, also about itself", () => {
    grant(admin, "developer.inspect");
    expect(worldModule.developerRights(asked(player), {})).toEqual([]);
    for (const [name, ask] of questions(player))
      expect(ask, name).toThrow("Developer access required");
    expect([...db().developerSession.iter()]).toEqual([]);
    for (const [name, ask] of questions(admin)) expect(ask, name).not.toThrow();
  });
  test("a right that was taken back or ran out is no right", () => {
    grant(admin, "developer.inspect", {
      expiresMicros:
        world.harness.clock.now().microsSinceUnixEpoch + 10n * SECOND,
    });
    expect(() => look(admin)).not.toThrow();
    world.advanceMicros(11n * SECOND);
    for (const [name, ask] of questions(admin))
      expect(ask, name).toThrow("Developer access required");
    grant(admin, "developer.inspect");
    expect(() => look(admin)).not.toThrow();
    grant(admin, "developer.inspect", { revoked: true });
    expect(() => look(admin)).toThrow("Developer access required");
  });
  test("a refused or broken read is an answer, because a procedure that throws costs the server its instance", () => {
    const raw = (who: Who) => [
      worldModule.developerSearch(asked(who), {
        ...{ text: "x".repeat(200), kinds: "?", within: "?", limit: 20 },
      }),
      worldModule.developerLook(asked(who), {
        ...{ systemId: "", x: NaN, y: 0, radiusM: Infinity },
        ...{ vesselId: "", still: true },
      }),
      worldModule.developerVessel(asked(who), { id: "" }),
      worldModule.developerInspect(asked(who), {
        ...{ kind: "", id: "", table: "" },
      }),
    ];
    const denied = JSON.stringify({ refused: "Developer access required" });
    for (const answer of raw(player)) expect(answer).toBe(denied);
    world.disconnectPlayer(player.session);
    expect(worldModule.developerRights(asked(player), {})).toEqual([]);
    for (const answer of raw(player)) expect(answer).toMatch(/"refused"/);
    grant(admin, "developer.inspect");
    for (const answer of raw(admin)) expect(typeof answer).toBe("string");
  });
  test("the right to change the world alone opens nothing", () => {
    grant(admin, "developer.edit");
    expect(worldModule.developerRights(asked(admin), {})).toEqual([]);
    expect(() => look(admin)).toThrow("Developer access required");
  });
  test("only the operator gives these rights", () => {
    const wish = (capability: string) => ({
      operationId: operation(),
      principal: player.session.identity.toHexString(),
      capability,
      expiresMicros: FOREVER,
      revoked: false,
    });
    expect(() =>
      run(player.session, (ctx) =>
        worldModule.operatorSetDeveloperGrant(ctx, wish("developer.inspect")),
      ),
    ).toThrow("Deployment operator required");
    expect(() => grant(admin, "blueprint.publish")).toThrow("Unknown");
    // Somebody who may hand out building rights still cannot hand out this one.
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) =>
      ctx.db.constructionGrant.insert({
        id: "manager",
        principal: player.session.identity,
        workspaceId: "developer",
        capability: "grant.manage",
        expiresMicros: FOREVER,
        nextCheckMicros: FOREVER,
        revoked: false,
        revision: 1n,
        issuedBy: ctx.sender,
      }),
    );
    const { operationId, ...rest } = wish("developer.inspect");
    expect(() =>
      run(player.session, (ctx) =>
        worldModule.setConstructionGrant(ctx, {
          ...rest,
          workspaceId: "developer",
          expectedRevision: 0n,
          operationId,
        }),
      ),
    ).toThrow("Invalid construction grant");
    expect(worldModule.developerRights(asked(player), {})).toEqual([]);
  });
  test("a signed-out account gets nothing", () => {
    grant(admin, "developer.inspect");
    world.disconnectPlayer(admin.session);
    for (const [name, ask] of questions(admin))
      expect(ask, name).toThrow("authentication required");
  });
});

describe("reading", () => {
  beforeEach(() => grant(admin, "developer.inspect"));
  test("search finds people, ships and items by name and by ID", () => {
    const [people] = search(admin, "play", "person");
    expect(people).toMatchObject({ kind: "person", total: 1 });
    expect(people.found[0]).toMatchObject({
      id: player.characterId,
      name: "Player",
      vesselId: player.shipId,
      at: { x: expect.any(Number), y: expect.any(Number) },
    });
    const [ships] = search(admin, player.shipId, "ship");
    expect(ships.found[0].id).toBe(player.shipId);
    const [items] = search(admin, "", "item", player.characterId);
    expect(items.total).toBeGreaterThan(0);
    expect(items.found[0].detail).toContain("Player");
    const [bodies] = search(admin, "", "body");
    expect(bodies.total).toBe([...db().systemBody.iter()].length);
    expect(() => search(admin, "x".repeat(121), "ship")).toThrow("too long");
  });
  test("looking around gives the ships there and who is aboard the chosen one", () => {
    const seen = look(admin, { vesselId: player.shipId });
    expect(seen.ships.map((s: any) => s.id).sort()).toEqual(
      [admin.shipId, player.shipId].sort(),
    );
    expect(seen.people).toMatchObject([
      {
        id: player.characterId,
        name: "Player",
        connected: true,
        outside: false,
        appearanceJson: expect.any(String),
      },
    ]);
    expect(seen.bodies.length).toBeGreaterThan(0);
    const { x, y } = seen.ships[0];
    const there = look(admin, { x: x + 1e7, y, radiusM: 10, still: false });
    expect(there.ships).toEqual([]);
    expect(there.bodies).toBeUndefined();
    expect(() => look(admin, { x: NaN })).toThrow("Invalid place");
  });
  test("the inside of a ship comes as the game stores it", () => {
    const { ship } = readDeveloperAnswer<any>(
      worldModule.developerVessel(asked(admin), { id: player.shipId }),
    );
    expect(ship.documentJson).toBe(
      db().constructionInstance.id.find(player.shipId).documentJson,
    );
    expect(worldModule.developerVessel(asked(admin), { id: "nothing" })).toBe(
      "{}",
    );
  });
  test("inspect shows every stored row that names the thing", () => {
    const shown = inspect(admin, "ship", player.shipId);
    expect(shown.unread).toEqual([]);
    const names = shown.tables.map((t) => t.table);
    for (const name of [
      "ship",
      "shipWorldMotion",
      "constructionInstance",
      "shipPowerDevice",
    ])
      expect(names).toContain(name);
    const document = shown.tables.find(
      (t) => t.table === "constructionInstance",
    )!.rows[0].documentJson;
    expect(document.$length).toBeGreaterThan(1000);
    const whole = inspect(admin, "ship", player.shipId, "constructionInstance");
    expect(whole.tables).toHaveLength(1);
    expect(whole.tables[0].rows[0].documentJson).toHaveLength(document.$length);
    // Nothing is missed: compare with a plain search through all tables.
    const tables = (worldModule.default as any).schemaType.tables;
    const expected = Object.keys(tables).filter(
      (name) =>
        developerShows(name, tables[name]) &&
        [...db()[name].iter()].some(
          (row: any) =>
            row.shipId === player.shipId ||
            row.instanceId === player.shipId ||
            row.id === player.shipId,
        ),
    );
    expect(expected.length).toBeGreaterThan(10);
    expect(names).toEqual(expect.arrayContaining(expected));
  });
  test("sign-ins, connections and rights are never shown", () => {
    const { tables } = (worldModule.default as any).schemaType;
    for (const name of [
      "authSession",
      "connectionPresence",
      "identityLink",
      "constructionGrant",
      "inputControl",
      "shipTransit",
    ]) {
      expect(developerShows(name, tables[name]), name).toBe(false);
      expect(() => inspect(admin, "ship", player.shipId, name)).toThrow(
        "Unknown table",
      );
    }
    for (const kind of ["person", "ship"] as const)
      expect(
        JSON.stringify(
          inspect(
            admin,
            kind,
            kind === "ship" ? player.shipId : player.characterId,
          ),
        ),
      ).not.toMatch(/connectionId/i);
    expect(() => inspect(admin, "account", "x")).toThrow("Unknown thing");
  });
  test("reading writes nothing", () => {
    const count = () =>
      Object.keys((worldModule.default as any).schemaType.tables).map(
        (name) => [...db()[name].iter()].length,
      );
    const before = count();
    for (const [name, ask] of questions(admin)) if (name !== "enter") ask();
    expect(count()).toEqual(before);
  });
});

describe("the character left behind", () => {
  beforeEach(() => {
    grant(admin, "developer.inspect");
    // The starter kit's captain sits at the helm; these stand.
    run(admin.session, (ctx) => {
      const helm = ctx.db.station.shipId.find(admin.shipId);
      if (helm?.occupantId === admin.characterId)
        ctx.db.station.id.update({ ...helm, occupantId: undefined });
    });
  });
  const enter = (who = admin) =>
    run(who.session, (ctx) => worldModule.enterDeveloper(ctx, {}));
  const shoot = (who = admin, damage = 10) => {
    let done = 0;
    run(player.session, (ctx) => {
      done = damageCharacter(ctx, who.characterId, damage, {
        causationId: "shot:test",
        actorId: player.characterId,
      }).damage;
    });
    return done;
  };
  const safety = () => {
    let result: ReturnType<typeof leftCharacterSafety>;
    run(admin.session, (ctx) => {
      result = leftCharacterSafety(ctx, admin.characterId);
    });
    return result;
  };
  test("is protected only after a quiet moment", () => {
    enter();
    expect(safety()).toMatchObject({ safe: false, why: "settling" });
    expect(shoot()).toBeGreaterThan(0);
    // The shot starts a fight: five seconds are not enough any more.
    world.advanceMicros(6n * SECOND);
    expect(safety()).toMatchObject({ safe: false, why: "fight" });
    expect(shoot()).toBeGreaterThan(0);
    world.advanceMicros(29n * SECOND);
    expect(shoot()).toBeGreaterThan(0);
    world.advanceMicros(30n * SECOND);
    expect(safety()).toEqual({ safe: true });
    expect(shoot()).toBe(0);
  });
  test("entering again and again in a fight gives nothing", () => {
    shoot();
    for (let i = 0; i < 4; i++) {
      enter();
      world.advanceMicros(6n * SECOND);
      expect(safety()).toMatchObject({ why: "fight" });
    }
    expect(shoot()).toBeGreaterThan(0);
  });
  test("has no protection while it shoots, walks or steers", () => {
    enter();
    world.advanceMicros(40n * SECOND);
    expect(safety()).toEqual({ safe: true });
    const change = (edit: (ctx: any) => void, why: string) => {
      const undo = "taken back";
      expect(() =>
        run(admin.session, (ctx) => {
          edit(ctx);
          expect(leftCharacterSafety(ctx, admin.characterId)).toMatchObject({
            safe: false,
            why,
          });
          throw Error(undo);
        }),
      ).toThrow(undo);
    };
    change((ctx) => {
      const actor = ctx.db.character.id.find(admin.characterId);
      ctx.db.character.id.update({ ...actor, localX: actor.localX + 1 });
    }, "moved");
    change((ctx) => {
      const helm = ctx.db.station.shipId.find(admin.shipId);
      ctx.db.station.id.update({ ...helm, occupantId: admin.characterId });
    }, "controls");
    change((ctx) => {
      ctx.db.shipMountActivation.insert({
        key: "test",
        shipId: admin.shipId,
        mountId: "gun",
        sequence: 1n,
        activatedMicros: ctx.timestamp.microsSinceUnixEpoch,
        recentRequests: [],
      });
    }, "fight");
  });
  test("still needs air", () => {
    enter();
    world.advanceMicros(40n * SECOND);
    run(admin.session, (ctx) => {
      expect(
        damageCharacter(
          ctx,
          admin.characterId,
          5,
          { causationId: "exposure" },
          { bypassArmor: true },
        ).damage,
      ).toBeGreaterThan(0);
    });
  });
  test("is an ordinary character again after leaving, a lost right or a lost connection", () => {
    const protect = () => {
      enter();
      world.advanceMicros(40n * SECOND);
      expect(safety()).toEqual({ safe: true });
    };
    protect();
    run(admin.session, (ctx) => worldModule.leaveDeveloper(ctx, {}));
    expect(safety()).toBeUndefined();
    protect();
    grant(admin, "developer.inspect", { revoked: true });
    expect(safety()).toBeUndefined();
    grant(admin, "developer.inspect");
    world.disconnectPlayer(admin.session);
    expect([...db().developerSession.iter()]).toEqual([]);
  });
  test("other players notice nothing", () => {
    enter();
    world.advanceMicros(40n * SECOND);
    expect(shoot(player)).toBeGreaterThan(0);
  });
});
