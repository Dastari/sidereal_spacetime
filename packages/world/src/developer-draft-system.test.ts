/** Maps of star systems in developer mode (#876), against the real module. */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { DraftDetail, DraftList } from "@sidereal/sim/developer-draft";
import type {
  DeveloperDone,
  DeveloperPlan,
} from "@sidereal/sim/developer-change";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import {
  newAsteroidField,
  newMapGate,
  type MapBody,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { gateLook } from "@sidereal/content/jump-gates";
import { newStarSystem } from "@sidereal/sim/system-draft";
import * as worldModule from "./index";
import { admittedSystemScapes } from "./system-map";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";

const FOREVER = 18446744073709551615n;
type Detail = DraftDetail<SystemMapDocument>;
let world: WorldTestContext, admin: TestSession, player: TestSession;
let systemId: string,
  operations = 0;
const db = () => world.harness.db as any;
const operation = () => "system-op-" + String(++operations).padStart(4, "0");
const grant = (capability: string) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    worldModule.operatorSetDeveloperGrant(ctx, {
      ...{ operationId: operation(), capability, revoked: false },
      ...{ principal: admin.identity.toHexString(), expiresMicros: FOREVER },
    }),
  );
const asked = (who = admin) => world.harness.procedureContext(who.auth);
const read = (id: string) =>
  readDeveloperAnswer<Detail>(worldModule.developerDraft(asked(), { id }));
const change = (draftId: string, what: unknown, operationId = operation()) => {
  world.advanceMicros(1000n);
  const expectedRevision = db().developerDraft.id.find(draftId)?.revision ?? 0n;
  world.harness.withReducerTx(admin.auth, (ctx) =>
    worldModule.developerDraftChange(ctx, {
      ...{ draftId, operationId, changeJson: JSON.stringify(what) },
      expectedRevision,
    }),
  );
};
const open = () => {
  const id = randomUUID();
  change(id, { do: "open", kind: "system", name: "My map", design: systemId });
  return id;
};
const edit = (id: string, ...commands: unknown[]) =>
  change(id, { do: "edit", commands });
const plan = (what: object) =>
  readDeveloperAnswer<DeveloperPlan>(
    worldModule.developerPlan(asked(), { changeJson: JSON.stringify(what) }),
  );
const act = (what: object, basis = plan(what).basis) => {
  world.advanceMicros(1000n);
  const operationId = operation();
  world.harness.withReducerTx(admin.auth, (ctx) =>
    worldModule.developerChange(ctx, {
      ...{ operationId, basis, changeJson: JSON.stringify(what) },
    }),
  );
  return operationId;
};
const goLive = (draftId: string) => ({
  ...{ do: "map", draftId },
  revision: Number(read(draftId).revision),
});
const bodies = () =>
  [...db().systemBody.iter()]
    .filter((b: any) => b.kind !== "asteroid")
    .map((b: any) => {
      const { x, y } = db().bodyWorldMotion.bodyId.find(b.id);
      return { ...b, x, y };
    })
    .sort((a: any, b: any) => (a.id < b.id ? -1 : 1));
const named = (id: string, name: string) =>
  read(id).document.bodies.find((b) => b.name === name)!;
const put = (item: MapBody) => ({ do: "put", list: "bodies", item });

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
  systemId = [...db().shipWorldMotion.iter()][0].systemId;
  for (const may of ["inspect", "design", "edit"]) grant(`developer.${may}`);
  // The database has none, and a test would not notice.
  vi.stubGlobal("structuredClone", undefined);
}, 60_000);

afterEach(() => vi.unstubAllGlobals());

describe("drafts of a star system", () => {
  test("begin with the live map, and change nothing in the world", () => {
    const { designs } = readDeveloperAnswer<DraftList>(
      worldModule.developerDraftList(asked(), { kind: "system" }),
    );
    expect(designs.map((d) => d.id)).toContain(systemId);
    // The live map can be looked at in the same way, and nobody works on it.
    const live = read(`live:system:${systemId}`);
    expect(live.revision).toBe("0");
    expect(live.document.bodies.length).toBeGreaterThan(5);
    expect(() => change(live.id, { do: "drop" })).toThrow("Invalid draft ID");
    expect(() =>
      readDeveloperAnswer(
        worldModule.developerDraft(asked(player), { id: live.id }),
      ),
    ).toThrow("Developer access required");
    const before = JSON.stringify(bodies(), (_k, v) =>
        typeof v === "bigint" ? String(v) : v,
      ),
      id = open(),
      leste = named(id, "Leste");
    edit(id, put({ ...leste, x: leste.x + 1000 }));
    expect(read(id).steps.map((s) => s.words)).toEqual(["Leste moves 1 km"]);
    change(id, { do: "undo" });
    expect(named(id, "Leste")).toEqual(leste);
    change(id, { do: "redo" });
    expect(named(id, "Leste").x).toBe(leste.x + 1000);
    expect(() =>
      edit(id, { do: "take", list: "bodies", id: leste.id }),
    ).toThrow("goes round Leste. Remove it first");
    expect(() => edit(id, put({ ...leste, radius: -1 }))).toThrow(
      "Body radius",
    );
    expect(
      JSON.stringify(bodies(), (_k, v) =>
        typeof v === "bigint" ? String(v) : v,
      ),
    ).toBe(before);
    expect(() =>
      readDeveloperAnswer(
        worldModule.developerDraftList(asked(player), { kind: "system" }),
      ),
    ).toThrow("Developer access required");
  });
});

describe("going live", () => {
  test("keeps the sky of the first system, and its name leads there", () => {
    const sky = () => {
        const [row] = world.harness.withReducerTx(admin.auth, (ctx) =>
          admittedSystemScapes(ctx),
        );
        const { backgroundId, radius, feather, zones, fields } = JSON.parse(
          row!.regionsJson,
        );
        return {
          ...{ backgroundId, radius, feather },
          inside: [...fields, ...(zones ?? [])]
            .filter((z: any) => z.id !== row!.id)
            .map((z: any) => [z.id, z.backgroundId, z.width]),
        };
      },
      was = sky(),
      id = open(),
      leste = named(id, "Leste");
    edit(id, put({ ...leste, x: leste.x + 1000 }));
    act(goLive(id));
    expect(sky()).toEqual(was);
    const {
      groups: [group],
    } = readDeveloperAnswer<any>(
      worldModule.developerSearch(asked(), {
        ...{ text: "bosona", kinds: "system", within: "", limit: 5 },
      }),
    );
    expect(group.found).toMatchObject([
      { id: systemId, name: "Bosona system", at: { x: -15000120 } },
    ]);
  });
  test("shows first what changes and who is there, and can be taken back", () => {
    const was = bodies(),
      id = open(),
      leste = named(id, "Leste"),
      last = read(id).document.bodies.find((b) => b.name === "Leste I")!;
    edit(
      id,
      put({ ...leste, x: leste.x + 1000, radius: leste.radius + 4 }),
      put({ ...leste, id: "new-world", name: "Newcomer", y: leste.y + 9000 }),
      { do: "take", list: "bodies", id: last.id },
      {
        ...{ do: "put", list: "fields" },
        item: { ...newAsteroidField("ice", leste.x, leste.y), density: 30 },
      },
    );
    const what = goLive(id),
      planned = plan(what);
    expect(planned.blocked).toBeUndefined();
    expect(planned.lines).toHaveLength(4);
    expect(planned.warnings).toEqual([
      "1 player is in this system now and will see it at once: Player",
    ]);
    expect(bodies()).toEqual(was);
    const done = act(what, planned.basis),
      now = bodies();
    expect(now).toHaveLength(was.length);
    expect(now.find((b: any) => b.id === "new-world")).toBeTruthy();
    expect(now.find((b: any) => b.id === last.id)).toBeUndefined();
    expect([...db().fieldAsteroid.iter()]).toHaveLength(8);
    // The world goes on, and somebody new gets a ship (#1063).
    world.stepWorldTicks(5);
    world.enterPlayer(world.connectDevPlayer("Later"), "Later");
    const undone = act({ do: "undo", operationId: done });
    // A planet that was brought back is the same planet, including authoredKey, mass and motion.
    expect(bodies()).toEqual(was);
    expect([...db().fieldAsteroid.iter()]).toHaveLength(0);
    // Undoing an undo re-applies the map, and undoing again restores the exact original rows.
    const redone = act({ do: "undo", operationId: undone });
    expect(bodies().find((b: any) => b.id === "new-world")).toBeTruthy();
    expect(bodies().find((b: any) => b.id === last.id)).toBeUndefined();
    act({ do: "undo", operationId: redone });
    expect(bodies()).toEqual(was);
    const history = readDeveloperAnswer<DeveloperDone[]>(
      worldModule.developerHistory(asked(), {}),
    );
    expect(history[3]).toMatchObject({ kind: "system", undone: true });
  });

  test("is refused when anything has changed since the preview", () => {
    const first = open(),
      second = open(),
      leste = named(first, "Leste");
    edit(first, put({ ...leste, x: leste.x + 1000 }));
    edit(second, put({ ...leste, x: leste.x + 2000 }));
    const old = plan(goLive(first));
    act(goLive(second));
    expect(() => act(goLive(first), old.basis)).toThrow(
      "Something has changed since you looked",
    );
    // Asked again, it says that another map is replaced.
    expect(plan(goLive(first)).warnings.join()).toContain(
      "changed after this draft began",
    );
    const stale = goLive(first);
    edit(first, put({ ...leste, x: leste.x + 3000 }));
    expect(plan(stale).blocked).toContain("Somebody else has changed");
  });

  test("never puts a planet on a ship, an EVA player, or an active station", () => {
    const id = open(),
      ship = [...db().shipWorldMotion.iter()][0],
      leste = named(id, "Leste");
    edit(id, put({ ...leste, x: ship.x, y: ship.y, height: 0 }));
    expect(plan(goLive(id)).blocked).toContain("overlaps a live ship");

    // EVA character outside in space is also protected.
    const evaAt = { x: ship.x + 50_000, y: ship.y + 50_000 };
    db().evaBody.insert({
      characterId: "eva-tester",
      owner: player.identity,
      systemId,
      cellX: 0n,
      cellY: 0n,
      phase: "free",
      x: evaAt.x,
      y: evaAt.y,
      vx: 0,
      vy: 0,
      heading: 0,
      anchorShipId: "",
      localX: 0,
      localY: 0,
      localHeading: 0,
      refShipId: "",
      refVx: 0,
      refVy: 0,
      forward: 0,
      strafe: 0,
      turn: 0,
      walking: false,
      exitShipId: ship.shipId,
      visitId: "",
      deckId: "",
      returnEndsMicros: 0n,
      serverTick: 0n,
      revision: 1n,
    });
    edit(id, put({ ...leste, x: evaAt.x, y: evaAt.y, height: 0 }));
    expect(plan(goLive(id)).blocked).toContain("overlaps a live ship");
    db().evaBody.characterId.delete("eva-tester");

    // Active station is protected against celestial body overlap.
    const station = [...db().stationPlanHost.iter()].find(
      (s: any) => s.systemId === systemId && s.stage !== "off",
    );
    if (station) {
      edit(id, put({ ...leste, x: station.x, y: station.y, height: 0 }));
      expect(plan(goLive(id)).blocked).toContain("overlaps a live station");
    }
  });

  test("places, turns and connects jump gates, and undo gives the old partner back", () => {
    const elsewhere = "second-system";
    db().worldSystem.insert({
      ...{ id: elsewhere, seedRevision: 0n, seedSha256: "" },
      ...{ migrationRevision: 0n, lastSimulationTick: 0n, law: "" },
    });
    const gate = (id: string, x: number, more = {}) => ({
        ...{ do: "put", list: "gates" },
        item: { ...newMapGate(id, x, 400_000), name: id, ...more },
      }),
      far = randomUUID(),
      start = [...db().shipWorldMotion.iter()][0],
      // Away from the moon beside the start.
      ship = { ...start, x: start.x + 60_000, y: start.y + 60_000 },
      rows = () =>
        [...db().transitGateStructure.iter()]
          .map(({ gateId, systemId, x, y, heading, ...r }: any) => ({
            ...{ gateId, systemId, x, y, heading },
            to: r.destinationGateId,
            out: [r.destinationX, r.destinationY, r.destinationHeading],
          }))
          .sort((a, b) => (a.gateId < b.gateId ? -1 : 1)),
      leads = () =>
        Object.fromEntries(rows().map(({ gateId, to }) => [gateId, to]));
    db().shipWorldMotion.shipId.update(ship);
    // Two gates of the other system lead to each other.
    change(far, {
      ...{ do: "open", kind: "system", name: "Far", design: elsewhere },
    });
    edit(far, { do: "set", to: { radius: 2_000_000 } });
    edit(
      far,
      gate("far-one", 0, { destinationGateId: "far-two" }),
      gate("far-two", 5000),
    );
    act(goLive(far));
    expect(leads()).toEqual({ "far-one": "far-two", "far-two": "far-one" });
    expect(db().stationPlanHost.stationId.find("far-one-2").stage).toBe(
      "testers",
    );
    const was = rows();

    // One of them gets a partner here.
    const id = open();
    // The ship is where one half comes; the middle of a gate is free.
    const wall = gateLook("halves")!.mouthM + 8;
    edit(id, gate("home", ship.x - wall, { y: ship.y }));
    expect(plan(goLive(id)).blocked).toContain("is where home will stand");
    edit(
      id,
      gate("home", ship.x, {
        ...{ y: ship.y + 5000, heading: 1, look: "ring" },
        destinationGateId: "far-one",
      }),
    );
    expect(plan(goLive(id)).lines).toEqual(
      expect.arrayContaining([
        "far-one and home lead to each other",
        "far-two leads nowhere from now on",
      ]),
    );
    const done = act(goLive(id));
    expect(leads()).toEqual({
      ...{ "far-one": "home", "far-two": "", home: "far-one" },
    });

    // Turned, and the ships of the partner come out the other way as well. Not while one is under way.
    edit(
      id,
      gate("home", ship.x, {
        ...{ y: ship.y + 5000, heading: 2, look: "ring" },
        destinationGateId: "far-one",
      }),
    );
    const state = db().transitGateState.gateId.find("far-one");
    db().transitGateState.gateId.update({ ...state, phase: "transit" });
    expect(plan(goLive(id)).blocked).toBeUndefined();
    db().transitGateState.gateId.update({
      ...{ ...state, phase: "transit", destinationGateId: "home" },
    });
    expect(plan(goLive(id)).blocked).toContain("on its way through home");
    db().transitGateState.gateId.update(state);
    const turned = act(goLive(id));
    expect(
      rows().find(({ gateId }) => gateId === "far-one")!.out[2],
    ).toBeCloseTo(2 - Math.PI);

    act({ do: "undo", operationId: turned });
    act({ do: "undo", operationId: done });
    expect(rows()).toEqual(was);
    expect(db().stationPlanHost.stationId.find("home-1")).toBeFalsy();
  });

  test("a gate goes back to where it stood, also when a planet is nearer than a new gate may be", () => {
    const id = open(),
      leste = named(id, "Leste"),
      gate = (y: number) => ({
        ...{ do: "put", list: "gates" },
        item: {
          ...newMapGate("near", leste.x + leste.radius + 6000, y),
          name: "Near gate",
        },
      }),
      at = () => db().transitGateStructure.gateId.find("near").y;
    edit(id, gate(leste.y));
    act(goLive(id));
    // The planet comes nearer. A gate that stands stays.
    edit(id, put({ ...leste, x: leste.x + 5700, height: 0 }));
    act(goLive(id));
    edit(id, gate(leste.y + 4000));
    const moved = act(goLive(id));
    expect(at()).toBe(leste.y + 4000);
    // Nobody may put it there newly, but undo may.
    edit(id, gate(leste.y));
    expect(plan(goLive(id)).blocked).toContain("Leste is too near");
    act({ do: "undo", operationId: moved });
    expect(at()).toBe(leste.y);
  });

  test("warns when undoing an older map edit after a newer one", () => {
    const first = open(),
      second = open(),
      leste = named(first, "Leste"),
      pampero = named(second, "Pampero");
    edit(first, put({ ...leste, x: leste.x + 1000 }));
    const op1 = act(goLive(first));
    edit(second, put({ ...pampero, x: pampero.x + 1000 }));
    act(goLive(second));
    const undoPlan = plan({ do: "undo", operationId: op1 });
    expect(undoPlan.blocked).toBeUndefined();
    expect(undoPlan.warnings.join(" ")).toContain("changed again after");
  });

  test("changing a planet's size, height, look or seed still lets new players join (#1063)", () => {
    const id = open(),
      leste = named(id, "Leste");
    edit(
      id,
      put({
        ...leste,
        radius: leste.radius + 5,
        height: leste.height - 20,
        appearance: "ice-r026",
        seed: 42,
      }),
    );
    act(goLive(id));
    world.stepWorldTicks(3);
    const newcomer = world.connectDevPlayer("Newcomer1063");
    world.enterPlayer(newcomer, "Newcomer1063");
    const row = [...db().character.iter()].find(
      (c: any) => c.name === "Newcomer1063",
    );
    expect(row?.shipId).toBeTruthy();
  });

  test("a new star system goes live whole, and undo takes it away while nobody is there (#876)", () => {
    const id = randomUUID(),
      home = read(open()).document,
      made = newStarSystem(randomUUID(), randomUUID(), [home]),
      system = () => db().worldSystem.id.find(made.id);
    change(id, {
      ...{ do: "open", kind: "system", name: "New", document: made },
    });
    expect(plan(goLive(id)).blocked).toContain("a name");
    edit(id, { do: "set", to: { name: home.name } });
    expect(plan(goLive(id)).blocked).toContain("already");
    edit(
      id,
      { do: "set", to: { name: "Lodestar" } },
      {
        ...{ do: "put", list: "fields" },
        item: {
          ...newAsteroidField("rocks", made.center.x + 9000, made.center.y),
          height: made.center.height,
        },
      },
      {
        ...{ do: "put", list: "gates" },
        item: {
          ...newMapGate("far", made.center.x, made.center.y + 50_000),
          name: "Far gate",
        },
      },
    );
    const before = [...db().worldSystem.iter()].length,
      first = plan(goLive(id));
    expect(first.blocked).toBeUndefined();
    expect(first.lines[0]).toBe("Lodestar is a new star system");
    expect(first.warnings.join()).toContain("No jump gate leads there");
    // Looking at it first changes nothing.
    expect(system()).toBeFalsy();
    const done = act(goLive(id));
    // Its star is as dangerous as every other.
    expect(system().seedRevision).toBe(2n);
    expect(db().systemBody.id.find(made.primaryStarId)).toMatchObject({
      ...{ systemId: made.id, kind: "star" },
    });
    expect(db().transitGateStructure.gateId.find("far")).toBeTruthy();

    // With somebody there it stays.
    const [ship] = [...db().shipWorldMotion.iter()],
      undo = { do: "undo", operationId: done };
    db().shipWorldMotion.shipId.update({ ...ship, systemId: made.id });
    expect(plan(undo).blocked).toContain("still use this system");
    db().shipWorldMotion.shipId.update(ship);
    expect(plan(undo).lines[0]).toBe("Lodestar is taken out of the world");
    const back = { do: "undo", operationId: act(undo) };
    expect(system()).toBeFalsy();
    expect([...db().worldSystem.iter()]).toHaveLength(before);
    expect(db().systemBody.id.find(made.primaryStarId)).toBeFalsy();
    expect(db().transitGateStructure.gateId.find("far")).toBeFalsy();
    expect(db().systemMapDefinition.id.find(made.id)).toBeFalsy();
    expect(
      [...db().systemZone.iter()].some((z: any) => z.systemId === made.id),
    ).toBe(false);
    // Taking that back brings all of it again, and so does the draft.
    expect(plan(back).blocked).toBeUndefined();
    expect(plan(back).warnings).toEqual([]);
    act({ do: "undo", operationId: act(back) });
    expect(system()).toBeFalsy();
    act(goLive(id));
    expect(system()).toBeTruthy();
  });

  test("developer.inspect alone cannot read private draft tables", () => {
    const id = open();
    // Grant player inspect only (no developer.design)
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorSetDeveloperGrant(ctx, {
        operationId: operation(),
        capability: "developer.inspect",
        revoked: false,
        principal: player.identity.toHexString(),
        expiresMicros: FOREVER,
      }),
    );
    const inspected = readDeveloperAnswer<{ tables: { table: string }[] }>(
      worldModule.developerInspect(asked(player), {
        kind: "system",
        id,
        table: "",
      }),
    );
    expect(inspected.tables.map((t) => t.table)).not.toContain(
      "developerDraft",
    );
    expect(inspected.tables.map((t) => t.table)).not.toContain(
      "developerDraftStep",
    );
  });
});
