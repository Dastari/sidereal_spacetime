import { SHIP_OPERATOR } from "./ship-operator";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: () => {},
  canConsume: (ctx: any, owner: Identity) =>
    !ctx.expired?.has(owner.toHexString()),
}));
vi.mock("./input-control", () => ({
  consumeInputControl: (ctx: any, id: string) =>
    !!ctx.db.character.id.find(id)?.connected,
}));
vi.mock("./interactions", () => ({ leaveCouch: () => {} }));
vi.mock("./construction-pilot-authority", () => ({
  recoverConstructionPilotAuthority: () => {},
}));
vi.mock("./construction-doors", () => ({
  constructionCollision: () => ({ stub: true }),
}));
vi.mock("./construction-standing-support", async (original) => ({
  ...(await original<typeof import("./construction-standing-support")>()),
  createConstructionStandingSupport: () => () => 0.1875,
}));
vi.mock("@sidereal/sim/construction-collision", async (original) => ({
  ...(await original<typeof import("@sidereal/sim/construction-collision")>()),
  canOccupyDeck: () => true,
  withoutPenetratedObstacles: (frame: unknown) => frame,
  sweepDeckCircle: (
    _frame: unknown,
    start: { position: [number, number] },
    delta: [number, number],
  ) => ({
    position: [start.position[0] + delta[0], start.position[1] + delta[1]] as [
      number,
      number,
    ],
  }),
}));
import { prefabById } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { CREW_WARDROBE_DEFINITIONS } from "@sidereal/content/inventory";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  EVA,
  evaBodyBlocked,
  prefabEvaModel,
  shipToWorld,
  worldToShip,
} from "@sidereal/sim/eva";
import { RESPAWN_MICROS } from "@sidereal/sim/combat-damage";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { visibleAppearance } from "./crew-presentation";
import { stationAirlocks } from "@sidereal/sim/station-airlock";
import { berthFrame } from "@sidereal/sim/station-docking";
import {
  emergencyReturn,
  operatorRecoverStrandedEva,
  evaModelFor,
  evaServiceSuit,
  evaSetHelmetSeal,
  evaSetLamp,
  evaSetNightVision,
  exteriorPanelAllowed,
  ownEvaBody,
  ownEvaSuit,
  ownExposure,
  ownShipGravity,
  resolveEvaShot,
  setShipGravity,
  shipDeckGravityOn,
  stepEva,
  toggleMaglock,
  setSuit,
  tryStepOut,
  visibleEvaBodies,
} from "./eva";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { fire, setAim } from "./combat";
import { stepActor } from "./construction-instances";
import {
  logicDeviceState,
  pressShipButton,
  shipPrefabBinding,
  stepShipLogic,
  visibleShipLogic,
} from "./ship-logic";
import {
  inChamber,
  reachablePanel,
  shipLogicModel,
} from "@sidereal/sim/ship-logic-model";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import {
  characterTargets,
  damageCharacter,
  isDead,
  stepDamage,
} from "./combat-damage";
import { stepRespawns } from "./character-death";
import {
  lifecycleTestTables,
  itemDefinitionTestTables,
} from "./lifecycle-test-tables";
import WREN_R6 from "./fixtures/fed-s-wren-r6.prefab.json";

const catalog = defaultPrefabComponentCatalog();
const wren = prefabById("fed.s.wren")!;
const model = prefabEvaModel(wren, catalog);
const lock = model.entries[0];
const logic = shipLogicModel(wren, catalog)!;
const panel = (id: string) => logic.panels.find((p) => p.deviceId === id)!;
const innerDoor = logic.doors.find((d) => d.deviceId === "door-inner")!;

function table(
  primary: string,
  indexes: Record<string, string> = {},
  unique: string[] = [],
) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    count: () => BigInt(rows.size),
    iter: () => [...rows.values()],
    insert: (r: any) => {
      if (rows.has(r[primary])) throw Error("duplicate " + r[primary]);
      for (const column of unique)
        if ([...rows.values()].some((o) => o[column] === r[column]))
          throw Error("unique " + column);
      rows.set(r[primary], r);
      return r;
    },
    [primary]: {
      find: (id: string) => rows.get(id),
      update: (r: any) => {
        if (!rows.has(r[primary])) throw Error("missing " + r[primary]);
        rows.set(r[primary], r);
      },
      delete: (id: string) => rows.delete(id),
    },
  };
  for (const column of unique)
    t[column] = {
      find: (v: any) => [...rows.values()].find((r) => r[column] === v),
    };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) =>
        [...rows.values()].filter((r) =>
          typeof v === "object" && v?.isEqual
            ? v.isEqual(r[column])
            : r[column] === v,
        ),
    };
  t.by_cell = {
    filter: ([s, cx, cy]: [string, bigint, bigint]) =>
      [...rows.values()].filter(
        (r) => r.systemId === s && r.cellX === cx && r.cellY === cy,
      ),
  };
  return t;
}

const owner = Identity.fromString("1".repeat(64));
const other = Identity.fromString("3".repeat(64));
const third = Identity.fromString("5".repeat(64));

let now = 1_000_000_000n;
let ctx: any;
let uuid = 0;

function cell(x: number, y: number) {
  const c = spatialCell({ x, y });
  return { cellX: BigInt(c.cellX), cellY: BigInt(c.cellY) };
}

function setShip(
  id: string,
  pose: {
    x: number;
    y: number;
    vx?: number;
    vy?: number;
    heading?: number;
    omega?: number;
  },
) {
  const row = {
    shipId: id,
    systemId: "sol",
    x: pose.x,
    y: pose.y,
    vx: pose.vx ?? 0,
    vy: pose.vy ?? 0,
    heading: pose.heading ?? 0,
    omega: pose.omega ?? 0,
    serverTick: 0n,
    ...cell(pose.x, pose.y),
  };
  if (ctx.db.shipWorldMotion.shipId.find(id))
    ctx.db.shipWorldMotion.shipId.update(row);
  else ctx.db.shipWorldMotion.insert(row);
}

function addShip(id: string, who: Identity, characterId: string) {
  const db = ctx.db;
  db.ship.insert({ id, owner: who, name: id });
  db.constructionInstance.insert({
    id,
    owner: who,
    workspaceId: GAME_OWNED_TEMPLATE_NAMESPACE,
    revision: 1n,
    blueprintId: "trusted-prefab:fed.s.wren@4",
    blueprintSha256: "wren-sha",
    spawnX: 0,
    spawnY: 0,
    documentJson: JSON.stringify({
      prefab: { document: wren, catalog: catalog.revision },
    }),
  });
  db.constructionDeck.insert({ id: id + "-deck", instanceId: id });
  db.gameShipAccess.insert({
    shipId: id,
    instanceId: id,
    deckId: id + "-deck",
    owner: who,
    characterId,
    templateSha256: "wren-sha",
    instanceRevision: 1n,
    lifecycle: "active",
  });
  db.constructionFlightBinding.insert({
    shipId: id,
    instanceId: id,
    owner: who,
    deckId: id + "-deck",
    instanceRevision: 1n,
    blueprintSha256: "wren-sha",
    lifecycle: "active",
  });
  setShip(id, { x: 0, y: 0 });
}

function addCharacter(
  id: string,
  who: Identity,
  shipId: string,
  at: readonly [number, number],
) {
  const db = ctx.db;
  db.character.insert({
    id,
    owner: who,
    name: id,
    shipId,
    localX: at[0],
    localY: at[1],
    connected: true,
    sprinting: false,
  });
  db.constructionLocation.insert({
    characterId: id,
    instanceId: shipId,
    deckId: shipId + "-deck",
    visitId: "v-" + id,
    revision: 1n,
  });
  db.worldAdmission.insert({
    characterId: id,
    owner: who,
    shipId,
    systemId: "sol",
    revision: 1n,
  });
  db.input.insert({
    characterId: id,
    sequence: 1n,
    throttle: 0,
    turn: 0,
    dx: 0,
    dy: 0,
    sprint: false,
    updatedMicros: 0n,
  });
}

function fixture() {
  const db: any = {
    ...lifecycleTestTables(),
    ...itemDefinitionTestTables(),
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    propertyLock: table("id"),
    ship: table("id", { by_owner: "owner" }),
    characterVitals: table("characterId"),
    characterAppearance: table("characterId"),
    constructionInstance: table("id"),
    constructionDeck: table("id"),
    constructionLocation: table("characterId", { by_instance: "instanceId" }),
    constructionPilotSeat: table("characterId"),
    constructionPassengerVisit: table("characterId", { by_ship: "shipId" }),
    constructionPassengerGrant: table("id", {
      by_ship: "shipId",
      by_owner: "owner",
      by_grantee: "granteeOwner",
    }),
    shipInventoryGrant: table("id", { by_grantee: "granteeOwner" }),
    constructionFlightBinding: table("shipId"),
    constructionFlightCompiled: table("shipId"),
    constructionFlightReview: table("characterId"),
    constructionFlightDirty: table("shipId"),
    couchSeat: table("characterId"),
    station: table("id", {}, ["shipId"]),
    gameShipAccess: table("shipId", { by_owner: "owner" }),
    shipMountSlot: table("id", { by_ship: "shipId" }),
    characterCargoReach: table("id"),
    worldAdmission: table("characterId", { by_owner: "owner" }),
    worldSystem: table("id"),
    shipWorldMotion: table("shipId"),
    fieldAsteroid: table("id", { by_system: "systemId" }),
    bodyWorldMotion: table("bodyId", { by_system: "systemId" }),
    stationPlanHost: table("stationId", { by_system: "systemId" }),
    transitGateStructure: table("gateId", { by_system: "systemId" }),
    stationHatch: table("key", { by_station: "stationId" }),
    stationBerthClaim: table("shipId", { by_station: "stationId" }, [
      "berthKey",
    ]),
    stationTester: table("owner"),
    systemBody: table("id", { by_system: "systemId" }),
    inventoryItem: table("id", { by_character: "characterId" }),
    combatAim: table("characterId"),
    combatImpact: table("characterId"),
    weaponEnergy: table("itemId"),
    combatReceipt: table("id", { by_character: "characterId" }),
    combatAction: table("characterId"),
    input: table("characterId"),
    evaBody: table("characterId", {
      by_owner: "owner",
      by_anchor: "anchorShipId",
    }),
    evaAirlockCycle: table("characterId", { by_ship: "shipId" }, ["lockKey"]),
    shipLogicState: table("key", { by_ship: "shipId" }),
    evaSuit: table("characterId"),
    evaSuitReceipt: table("id", { by_character: "characterId" }),
    shipGravityState: table("shipId"),
    shipPowerInstallation: table("shipId"),
    shipPowerState: table("shipId"),
    shipPowerClock: table("id"),
    shipSystemsState: table("shipId"),
    shipSystemsDirty: table("shipId"),
    shipComponentDamage: table("id", { by_ship: "shipId" }),
    shipLogicTimer: table("key", { by_ship: "shipId" }),
    authSession: table("connectionId", { by_owner: "owner" }),
    retiredIdentity: table("id", {}, ["source"]),
  };
  db.worldSystem.insert({ id: "sol" });
  ctx = {
    db,
    sender: owner,
    get timestamp() {
      return { microsSinceUnixEpoch: now };
    },
    newUuidV4: () => ({ toString: () => "uuid-" + ++uuid }),
    expired: new Set<string>(),
  };
  addShip("wren", owner, "cap");
  addCharacter("cap", owner, "wren", lock.inside);
  db.authSession.insert({ connectionId: "c1", owner, game: true });
  db.retiredIdentity.source.find = () => undefined;
}

const as = (who: Identity) => ({
  ...ctx,
  sender: who,
  db: ctx.db,
  timestamp: ctx.timestamp,
});
function tick(ms = 50) {
  now += BigInt(ms) * 1000n;
  stepShipLogic(ctx);
  stepEva(ctx);
}
function ticks(n: number, before?: () => void) {
  for (let i = 0; i < n; i++) {
    before?.();
    tick();
  }
}
function input(
  id: string,
  v: { throttle?: number; turn?: number; dx?: number; dy?: number },
) {
  const row = ctx.db.input.characterId.find(id);
  ctx.db.input.characterId.update({
    ...row,
    throttle: 0,
    turn: 0,
    dx: 0,
    dy: 0,
    ...v,
    updatedMicros: now,
  });
}
const plusN = (p: readonly number[], n: readonly number[], d: number) =>
  [p[0] + n[0] * d, p[1] + n[1] * d] as [number, number];
function place(id: string, at: readonly [number, number]) {
  const c = ctx.db.character.id.find(id);
  ctx.db.character.id.update({ ...c, localX: at[0], localY: at[1] });
}
function press(deviceId: string, who = owner, shipId = "wren") {
  pressShipButton(as(who), { shipId, deviceId }, (actorId, ship) =>
    exteriorPanelAllowed(ctx, actorId, ship),
  );
}
const binding = () => shipPrefabBinding(ctx.db, "wren")!;
const device = (deviceId: string) => {
  const s = logicDeviceState(ctx.db, binding(), deviceId);
  return s?.kind === "airlock-controller" ? s.phase : s?.kind;
};
const doorOpen = (deviceId: string) => {
  const s = logicDeviceState(ctx.db, binding(), deviceId);
  return s?.kind === "door" && s.open;
};
/** Equip the EVA suit (pressure suit, helmet, jetpack and mag boots). */
function suitUp(who: string) {
  for (const [slot, part] of [
    ["uniform", "body"],
    ["helmet", "helmet"],
    ["back", "pack"],
    ["boots", "boots"],
  ])
    ctx.db.inventoryItem.insert({
      id: `${who}-suit-${part}`,
      characterId: who,
      definitionId: `wardrobe-suit-${part}`,
      containerId: "",
      equipmentSlot: slot,
      x: 0,
      y: 0,
      rotated: false,
    });
}
/** Press the inside button, wait out the 3 s cycle, walk out through the open hatch. */
function setVisor(sealed: boolean, operationId: string) {
  const suit = ctx.db.evaSuit.characterId.find("cap");
  evaSetHelmetSeal(ctx, {
    sealed,
    expectedRevision: suit?.revision ?? 0n,
    operationId,
  });
}

function goOutside(who = "cap") {
  if (!ctx.db.inventoryItem.rows.has(`${who}-suit-body`)) suitUp(who);
  place(who, panel("btn-lock-in").front);
  press("btn-lock-in");
  ticks(62);
  expect(doorOpen("door-outer")).toBe(true);
  place(who, plusN(lock.hatch, lock.normal, -0.3));
  const actor = ctx.db.character.id.find(who);
  expect(
    tryStepOut(ctx, actor, { dx: lock.normal[0], dy: lock.normal[1] }),
  ).toBe(true);
  return ctx.db.evaBody.characterId.find(who);
}

beforeEach(() => {
  now = 1_000_000_000n;
  uuid = 0;
  fixture();
});

describe("airlock buttons and ship logic (Wren r6)", () => {
  it("starts pressurised: hold door open, hatch shut, no rows written", () => {
    expect(doorOpen("door-inner")).toBe(true);
    expect(doorOpen("door-outer")).toBe(false);
    expect(ctx.db.shipLogicState.rows.size).toBe(0);
  });

  it("a guest can cycle out through two owner-locked doors from a private room", () => {
    goOutside();
    ticks(20, () => input("cap", { dx: 1 }));
    addCharacter("guest", other, "wren", panel("btn-hall").front);
    suitUp("guest");
    for (const door of logic.doors) {
      ctx.db.propertyLock.insert({
        id: JSON.stringify(["wren", "door", door.deviceId]),
        mode: "Owner",
        grade: 5,
      });
      if (door.innerRoom)
        ctx.db.propertyLock.insert({
          id: JSON.stringify(["wren", "private", door.innerRoom]),
          mode: "Private",
          grade: 1,
        });
    }
    expect(innerDoor.innerRoom).toBe(panel("btn-hall").room);
    expect(doorOpen("door-inner")).toBe(false);
    press("btn-hall", other);
    ticks(120);
    expect(doorOpen("door-inner")).toBe(true);
    expect(doorOpen("door-outer")).toBe(false);
    place("guest", panel("btn-lock-in").front);
    press("btn-lock-in", other);
    ticks(65);
    expect(doorOpen("door-outer")).toBe(true);
    expect(() => press("btn-lock-in", other)).toThrow("Invitation only");
    place("guest", plusN(lock.hatch, lock.normal, -0.3));
    expect(
      tryStepOut(as(other), ctx.db.character.id.find("guest"), {
        dx: lock.normal[0],
        dy: lock.normal[1],
      }),
    ).toBe(true);
  });

  it("a guest gets out of a room that opens only onto the lock", () => {
    const shard = shipLogicModel(prefabById("cry.m.shard-plan")!, catalog)!,
      chamber = shard.chambers[0]!,
      inner = shard.graph.wires
        .get(chamber.controllerId + ".inner")!
        .map(({ device }) => shard.doors.find((d) => d.deviceId === device)!),
      // The hold: no button there works on the lock.
      { door, at } = inner
        .flatMap((door) =>
          [0.6, -0.6].map((by) => ({
            door,
            at: plusN(door.center, door.normal, by),
          })),
        )
        .find(
          ({ at }) =>
            !inChamber(chamber, at) && !reachablePanel(shard, at, "interior"),
        )!;
    const inside = shard.panels.find(
      (p) => p.side === "interior" && p.room === chamber.room,
    )!;
    const instance = ctx.db.constructionInstance.id.find("wren");
    ctx.db.constructionInstance.id.update({
      ...instance,
      revision: 485n,
      documentJson: JSON.stringify({
        prefab: {
          document: prefabById("cry.m.shard-plan")!,
          catalog: catalog.revision,
        },
      }),
    });
    ctx.db.constructionFlightBinding.shipId.update({
      ...ctx.db.constructionFlightBinding.shipId.find("wren"),
      instanceRevision: 485n,
    });
    ctx.db.propertyLock.insert({
      id: JSON.stringify(["wren", "door", door.deviceId]),
      mode: "Owner",
      grade: 5,
    });
    addCharacter("guest", other, "wren", at);
    // The door stands open: there is nothing to press.
    expect(() => press(inside.deviceId, other)).toThrow("Move closer");
    // It does not shut on a body.
    const off = (i: 0 | 1) => at[i] + 2 * (at[i] - door.center[i]);
    place("guest", [off(0), off(1)]);
    place("cap", inside.front);
    press(inside.deviceId);
    ticks(65);
    expect(doorOpen(door.deviceId)).toBe(false);
    place("guest", at);
    press(inside.deviceId, other);
    ticks(65);
    expect(doorOpen(door.deviceId)).toBe(true);
  });

  it("inside button: interlocked 3 s cycle, then the outer door opens", () => {
    suitUp("cap");
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    expect(doorOpen("door-inner")).toBe(false);
    expect(doorOpen("door-outer")).toBe(false);
    ticks(55);
    expect(doorOpen("door-outer")).toBe(false);
    ticks(7);
    expect(doorOpen("door-outer")).toBe(true);
    expect(doorOpen("door-inner")).toBe(false);
    const rows = visibleShipLogic(ctx);
    expect(rows.find((r) => r.deviceId === "lock")).toMatchObject({
      state: "vacuum",
      light: "red",
    });
    expect(rows.find((r) => r.deviceId === "btn-lock-out")).toMatchObject({
      light: "red",
    });
  });

  it("cycles from the Wren hatch centreline inside the chamber, never from across the hull", () => {
    suitUp("cap");
    place("cap", [3.75, 0]);
    expect(() => press("btn-lock-in")).toThrow("closer");
    place("cap", [3.1, 0]);
    press("btn-lock-in");
    expect(doorOpen("door-inner")).toBe(false);
    expect(device("lock")).toBe("depressurising");
    ticks(80);
    expect(doorOpen("door-outer")).toBe(true);
  });

  it("requires proximity on the button's side and no dead presser, from a seat too", () => {
    place("cap", [0, 0]);
    expect(() => press("btn-lock-in")).toThrow("closer");
    place("cap", panel("btn-lock-in").front);
    expect(() => press("btn-lock-out")).toThrow("outside of the hull");
    // An arm reaches the button beside the seat, and none across the room (#864).
    ctx.db.couchSeat.insert({ characterId: "cap", objectId: "seat" });
    press("btn-lock-in");
    place("cap", [0, 0]);
    expect(() => press("btn-lock-in")).toThrow("closer");
    ctx.db.couchSeat.characterId.delete("cap");
    place("cap", panel("btn-lock-in").front);
    damageCharacter(ctx, "cap", 500);
    expect(() => press("btn-lock-in")).toThrow("dead");
  });

  it("never closes a door on a body: the cycle waits until the doorway is clear", () => {
    addCharacter("mate", other, "wren", innerDoor.center);
    suitUp("cap");
    suitUp("mate");
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    ticks(80);
    expect(doorOpen("door-inner")).toBe(true);
    expect(doorOpen("door-outer")).toBe(false);
    place("mate", plusN(innerDoor.center, innerDoor.normal, 2));
    ticks(6);
    expect(doorOpen("door-inner")).toBe(false);
    ticks(62);
    expect(doorOpen("door-outer")).toBe(true);
  });

  it("closes a clear doorway with more than 256 aboard bodies", () => {
    for (let n = 0; n < 300; n++)
      addCharacter("crowd-" + n, third, "wren", [0, 0]);
    suitUp("cap");
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    expect(doorOpen("door-inner")).toBe(false);
    expect(device("lock")).toBe("depressurising");
  });

  it("sees somebody in the door in a large crowd, and lets nobody who left the game hold it (#2489)", () => {
    for (let n = 0; n < 300; n++)
      addCharacter("crowd-" + n, third, "wren", [0, 0]);
    addCharacter("late", third, "wren", innerDoor.center);
    suitUp("cap");
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    const steps = (count: number) => {
      for (let n = 0; n < count; n++) {
        now += 50_000n;
        stepShipLogic(ctx);
      }
    };
    steps(80);
    expect(doorOpen("door-inner")).toBe(true);
    expect(doorOpen("door-outer")).toBe(false);
    const late = ctx.db.character.id.find("late");
    ctx.db.character.id.update({ ...late, connected: false });
    steps(6);
    expect(doorOpen("door-inner")).toBe(false);
    // They stand on the deck beside it and never in the lock, which has no air now.
    const { localX, localY } = ctx.db.character.id.find("late"),
      out = Math.hypot(
        localX - innerDoor.center[0],
        localY - innerDoor.center[1],
      );
    expect(out).toBeGreaterThan(0.9);
    expect(out).toBeLessThan(1.9);
    expect(
      binding().logic!.chambers.some((c) => inChamber(c, [localX, localY])),
    ).toBe(false);
    steps(64);
    expect(doorOpen("door-outer")).toBe(true);
  });

  it("lets nobody who left the game while floating in the outer door hold it (#2489)", () => {
    addCharacter("mate", other, "wren", [0, 0]);
    suitUp("mate");
    suitUp("cap");
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    ticks(80);
    expect(doorOpen("door-outer")).toBe(true);
    const door = binding().logic!.doors.find((d) => d.exterior)!,
      motion = ctx.db.shipWorldMotion.shipId.find("wren");
    ctx.db.constructionLocation.characterId.delete("mate");
    ctx.db.evaBody.insert({
      ...{ characterId: "mate", owner: other, systemId: "sol" },
      ...{ cellX: 0n, cellY: 0n, phase: "local", anchorShipId: "wren" },
      ...{ x: motion.x, y: motion.y, vx: 0, vy: 0, heading: 0 },
      ...{ localX: door.center[0], localY: door.center[1], localHeading: 0 },
      ...{ refShipId: "wren", refVx: 0, refVy: 0, revision: 1n },
    });
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    for (let n = 0; n < 10; n++) {
      now += 50_000n;
      stepShipLogic(ctx);
    }
    expect(doorOpen("door-outer")).toBe(true);
    ctx.db.character.id.update({
      ...ctx.db.character.id.find("mate"),
      connected: false,
    });
    for (let n = 0; n < 10; n++) {
      now += 50_000n;
      stepShipLogic(ctx);
    }
    expect(doorOpen("door-outer")).toBe(false);
    const body = ctx.db.evaBody.characterId.find("mate");
    expect(
      evaBodyBlocked(binding().eva, [body.localX, body.localY], new Set()),
    ).toBe(false);
    expect(Math.hypot(body.x - motion.x, body.y - motion.y)).toBeGreaterThan(
      0.9,
    );
  });

  it("checks a late local-EVA obstruction beyond 512 bodies and clears it normally", () => {
    for (let n = 0; n < 600; n++)
      ctx.db.evaBody.insert({
        characterId: "eva-crowd-" + n,
        phase: "local",
        anchorShipId: "wren",
        localX: 0,
        localY: 0,
      });
    const late = ctx.db.evaBody.characterId.find("eva-crowd-599");
    ctx.db.evaBody.characterId.update({
      ...late,
      localX: innerDoor.center[0],
      localY: innerDoor.center[1],
    });
    ctx.db.evaBody.insert({
      characterId: "free-body",
      phase: "free",
      anchorShipId: "wren",
      localX: innerDoor.center[0],
      localY: innerDoor.center[1],
    });
    ctx.db.evaBody.insert({
      characterId: "other-anchor",
      phase: "local",
      anchorShipId: "kite",
      localX: innerDoor.center[0],
      localY: innerDoor.center[1],
    });
    suitUp("cap");
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    for (let n = 0; n < 80; n++) {
      now += 50_000n;
      stepShipLogic(ctx);
    }
    expect(doorOpen("door-inner")).toBe(true);
    expect(doorOpen("door-outer")).toBe(false);
    ctx.db.evaBody.characterId.update(late);
    for (let n = 0; n < 70; n++) {
      now += 50_000n;
      stepShipLogic(ctx);
    }
    expect(doorOpen("door-inner")).toBe(false);
    expect(doorOpen("door-outer")).toBe(true);
  });

  it("shows private logic only aboard and redacted public hatches on nearby hulls", () => {
    expect(visibleShipLogic(ctx).length).toBe(6);
    addShip("kite", other, "mate");
    addCharacter("mate", other, "kite", lock.inside);
    ctx.db.authSession.insert({
      connectionId: "kite-session",
      owner: other,
      game: true,
    });
    const rows = visibleShipLogic(as(other));
    expect(rows.filter((r) => r.shipId === "kite")).toHaveLength(6);
    const outside = rows.filter((r) => r.shipId === "wren");
    expect(outside.map((r) => r.deviceId).sort()).toEqual([
      "btn-lock-out",
      "door-outer",
    ]);
    expect(
      outside.every((r) => r.endsMicros === 0n && r.pressedMicros === 0n),
    ).toBe(true);
    setShip("wren", { x: 251, y: 0 });
    expect(visibleShipLogic(as(other)).some((r) => r.shipId === "wren")).toBe(
      false,
    );
    setShip("wren", { x: 0, y: 0 });
    const row = visibleShipLogic(ctx)[0] as Record<string, unknown>;
    for (const secret of ["owner", "characterId", "stateJson"])
      expect(row[secret]).toBeUndefined();
  });

  it.each([
    "revoked",
    "blocked-recovery",
    "admission-lost",
    "revision-changed",
  ])("removes interior logic for a retained passenger when %s", (reason) => {
    addCharacter("guest", other, "wren", lock.inside);
    ctx.db.authSession.insert({
      connectionId: "guest-session",
      owner: other,
      game: true,
    });
    ctx.db.constructionPassengerGrant.insert({
      id: "guest-grant",
      owner,
      granteeOwner: other,
      granteeId: "guest",
      shipId: "wren",
      deckId: "wren-deck",
      instanceRevision: 1n,
      revision: 1n,
      expiresMicros: now + 1_000_000n,
    });
    ctx.db.constructionPassengerVisit.insert({
      characterId: "guest",
      owner: other,
      shipId: "wren",
      deckId: "wren-deck",
      grantId: "guest-grant",
      grantRevision: 1n,
      visitId: "v-guest",
      admissionRevision: 1n,
      recoveryReason: "",
    });
    expect(acceptedPassengerAccess(as(other), "guest").readInterior).toBe(true);
    expect(visibleShipLogic(as(other)).length).toBe(6);
    if (reason === "revoked")
      ctx.db.constructionPassengerGrant.id.delete("guest-grant");
    if (reason === "blocked-recovery") {
      const visit = ctx.db.constructionPassengerVisit.characterId.find("guest");
      ctx.db.constructionPassengerVisit.characterId.update({
        ...visit,
        recoveryReason: "Original return unavailable",
      });
    }
    if (reason === "admission-lost")
      ctx.db.worldAdmission.characterId.delete("guest");
    if (reason === "revision-changed") {
      const instance = ctx.db.constructionInstance.id.find("wren");
      ctx.db.constructionInstance.id.update({ ...instance, revision: 2n });
    }
    expect(acceptedPassengerAccess(as(other), "guest").readInterior).toBe(
      false,
    );
    expect(
      ctx.db.constructionLocation.characterId.find("guest").instanceId,
    ).toBe("wren");
    expect(ctx.db.character.id.find("guest").connected).toBe(true);
    expect(visibleShipLogic(as(other))).toEqual([]);
  });

  it.each(["admission-lost", "disconnected"])(
    "removes owned interior logic when %s",
    (reason) => {
      expect(visibleShipLogic(ctx).length).toBe(6);
      if (reason === "admission-lost")
        ctx.db.worldAdmission.characterId.delete("cap");
      else {
        const actor = ctx.db.character.id.find("cap");
        ctx.db.character.id.update({ ...actor, connected: false });
      }
      expect(visibleShipLogic(ctx)).toEqual([]);
    },
  );

  it("a spacewalker in another player's ship frame sees that ship's exterior devices only", () => {
    // Mate left their own Kite and floats in the frame of Cap's Wren (no interior presence there).
    addShip("kite", other, "mate");
    addCharacter("mate", other, "kite", lock.inside);
    ctx.db.authSession.insert({
      connectionId: "kite-session",
      owner: other,
      game: true,
    });
    ctx.db.constructionLocation.characterId.delete("mate");
    ctx.db.evaBody.insert({
      characterId: "mate",
      owner: other,
      systemId: "sol",
      phase: "local",
      anchorShipId: "wren",
      exitShipId: "kite",
      visitId: "v-mate",
      deckId: "kite-deck",
    });
    const rows = visibleShipLogic(as(other));
    const wrenRows = rows.filter((r) => r.shipId === "wren");
    const exterior = new Set([
      ...logic.panels
        .filter((p) => p.side === "exterior")
        .map((p) => p.deviceId),
      ...logic.doors.filter((d) => d.exterior).map((d) => d.deviceId),
    ]);
    expect(exterior.size).toBeGreaterThan(0);
    expect(wrenRows.map((r) => r.deviceId).sort()).toEqual(
      [...exterior].sort(),
    );
    // No interior door, interior button or airlock controller of a ship they are not aboard.
    for (const id of ["door-inner", "btn-lock-in", "btn-hall", "lock"])
      expect(wrenRows.some((r) => r.deviceId === id)).toBe(false);
    // The home ship also reveals exterior hardware only while the viewer is outside.
    expect(
      rows
        .filter((r) => r.shipId === "kite")
        .map((r) => r.deviceId)
        .sort(),
    ).toEqual([...exterior].sort());
    // Losing the home admission cannot retain its interior state through the EVA row.
    ctx.db.worldAdmission.characterId.delete("mate");
    const denied = visibleShipLogic(as(other));
    expect(denied.filter((r) => r.shipId === "kite")).toEqual([]);
    expect(
      denied
        .filter((r) => r.shipId === "wren")
        .map((r) => r.deviceId)
        .sort(),
    ).toEqual([...exterior].sort());
  });
});

describe("physical vacuum crossing independent of equipment", () => {
  it("an unsuited character opens the door and walks into space without a transition action", () => {
    const start = plusN(lock.hatch, lock.normal, -0.3);
    place("cap", start);
    expect(
      tryStepOut(ctx, ctx.db.character.id.find("cap"), { dx: 1, dy: 0 }),
    ).toBe(false);
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    ticks(62);
    expect(doorOpen("door-outer")).toBe(true);
    place("cap", start);
    expect(
      tryStepOut(ctx, ctx.db.character.id.find("cap"), { dx: 1, dy: 0 }),
    ).toBe(true);
    const body = ctx.db.evaBody.characterId.find("cap");
    expect([body.localX, body.localY]).toEqual(start);
    expect(ctx.db.constructionLocation.characterId.find("cap")).toBeUndefined();
    ticks(80);
    expect(ctx.db.characterVitals.characterId.find("cap")?.health ?? 100).toBe(
      100,
    );
  });

  it("an unsuited occupant does not prevent opening, including a disconnected late occupant", () => {
    place("cap", panel("btn-lock-in").front);
    addCharacter(
      "mate",
      third,
      "wren",
      plusN(panel("btn-lock-in").front, [0, -1], 1),
    );
    press("btn-lock-in");
    const mate = ctx.db.character.id.find("mate");
    ctx.db.character.id.update({ ...mate, connected: false });
    ticks(80);
    expect(device("lock")).toBe("vacuum");
    expect(doorOpen("door-inner")).toBe(false);
    expect(doorOpen("door-outer")).toBe(true);
  });

  it("physical obstruction still delays sealing, equipment does not stall a queued door retry", () => {
    addCharacter("blocker", third, "wren", innerDoor.center);
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    ticks(80);
    expect(doorOpen("door-inner")).toBe(true);
    expect(doorOpen("door-outer")).toBe(false);
    place("blocker", [0, 0]);
    addCharacter(
      "late",
      other,
      "wren",
      plusN(panel("btn-lock-in").front, [0, -1], 1),
    );
    ticks(80);
    expect(device("lock")).toBe("vacuum");
    expect(doorOpen("door-inner")).toBe(false);
    expect(doorOpen("door-outer")).toBe(true);
  });

  it("removing equipment during the countdown does not cancel physical door operation", () => {
    suitUp("cap");
    place("cap", panel("btn-lock-in").front);
    press("btn-lock-in");
    const suit = ctx.db.inventoryItem.id.find("cap-suit-body");
    ctx.db.inventoryItem.id.update({ ...suit, equipmentSlot: "" });
    ticks(80);
    expect(device("lock")).toBe("vacuum");
    expect(doorOpen("door-outer")).toBe(true);
  });
});

describe("rigid body and suit IFCS in the world tick", () => {
  it("a free-mode spin persists across ticks (angular momentum), the stabiliser stops it", () => {
    goOutside();
    ticks(10, () => input("cap", { dx: 1 }));
    ticks(120);
    const suit = ctx.db.evaSuit.characterId.find("cap");
    ctx.db.evaSuit.characterId.update({
      ...suit,
      mode: "free",
      omega: 1.2,
      facingActive: false,
    });
    const h0 = ctx.db.evaBody.characterId.find("cap").localHeading;
    ticks(20);
    expect(ctx.db.evaSuit.characterId.find("cap").omega).toBe(1.2);
    const h1 = ctx.db.evaBody.characterId.find("cap").localHeading;
    const turned = (((h1 - h0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    expect(turned).toBeCloseTo(1.2, 6);
    setSuit(ctx, { mode: "hold", facing: 0, facingActive: false });
    ticks(60);
    expect(ctx.db.evaSuit.characterId.find("cap").omega).toBe(0);
  });

  it("turns to the commanded facing smoothly through torque", () => {
    goOutside();
    ticks(10, () => input("cap", { dx: 1 }));
    ticks(120);
    setSuit(ctx, { mode: "hold", facing: 2, facingActive: true });
    tick();
    const early = ctx.db.evaBody.characterId.find("cap").localHeading;
    expect(Math.abs(early - 2)).toBeGreaterThan(0.3);
    ticks(60);
    expect(ctx.db.evaBody.characterId.find("cap").localHeading).toBeCloseTo(
      2,
      3,
    );
    expect(() =>
      setSuit(ctx, { mode: "warp", facing: 0, facingActive: false }),
    ).toThrow("mode");
  });
});

describe("same-plane EVA: the doorway hand-off", () => {
  it("walks out through the open hatch at the same ship-local point, with the ship's velocity", () => {
    setShip("wren", {
      x: 100,
      y: -50,
      vx: 20,
      vy: 5,
      heading: 0.6,
      omega: 0.1,
    });
    const exitAt = plusN(lock.hatch, lock.normal, -0.3);
    const body = goOutside();
    expect(body.phase).toBe("local");
    expect(body.anchorShipId).toBe("wren");
    expect(body.localX).toBeCloseTo(exitAt[0], 9);
    expect(body.localY).toBeCloseTo(exitAt[1], 9);
    const w = shipToWorld(ctx.db.shipWorldMotion.shipId.find("wren"), exitAt);
    expect(body.x).toBeCloseTo(w[0], 9);
    expect(ctx.db.constructionLocation.characterId.find("cap")).toBeUndefined();
    expect(ctx.db.constructionFlightDirty.shipId.find("wren")).toBeDefined();
  });

  it("nobody leaves a ship that a jump gate has, and they can when it lets go", () => {
    const out = goOutside();
    ctx.db.evaBody.characterId.delete("cap");
    ctx.db.constructionLocation.insert({
      characterId: "cap",
      instanceId: "wren",
      deckId: out.deckId,
      visitId: out.visitId,
      revision: 1n,
    });
    const leave = () =>
      tryStepOut(ctx, ctx.db.character.id.find("cap"), {
        dx: lock.normal[0],
        dy: lock.normal[1],
      });
    const gate = (phase: string) => ({
      gateId: "gate",
      activeShipId: "wren",
      phase,
    });
    ctx.db.transitGateState = table("gateId", {
      by_active_ship: "activeShipId",
    });
    ctx.db.transitGateState.insert(gate("transit"));
    for (const phase of ["transit", "exit"]) {
      ctx.db.transitGateState.gateId.update(gate(phase));
      expect(leave()).toBe(false);
      place("cap", panel("btn-lock-in").front);
      expect(() => press("btn-lock-in")).toThrow("jump gate has the ship");
      place("cap", plusN(lock.hatch, lock.normal, -0.3));
      expect(ctx.db.evaBody.characterId.find("cap")).toBeUndefined();
    }
    ctx.db.transitGateState.gateId.update(gate("cooldown"));
    expect(leave()).toBe(true);
  });

  it("a shut hatch is a wall: no step-out, and pushing does nothing", () => {
    place("cap", plusN(lock.hatch, lock.normal, -0.3));
    const actor = ctx.db.character.id.find("cap");
    expect(tryStepOut(ctx, actor, { dx: 1, dy: 0 })).toBe(false);
    expect(ctx.db.evaBody.characterId.find("cap")).toBeUndefined();
  });

  it("floats back in through the open hatch and stands on the deck at the same point", () => {
    goOutside();
    ticks(20, () => input("cap", { dx: 1 }));
    ticks(30);
    const out = ctx.db.evaBody.characterId.find("cap");
    expect(out.localX).toBeGreaterThan(lock.hatch[0] + 0.5);
    let aboard = false;
    for (let i = 0; i < 80 && !aboard; i++) {
      input("cap", { dx: -1 });
      tick();
      aboard = !ctx.db.evaBody.characterId.find("cap");
    }
    expect(aboard).toBe(true);
    const c = ctx.db.character.id.find("cap");
    expect(ctx.db.constructionLocation.characterId.find("cap")?.visitId).toBe(
      "v-cap",
    );
    expect(lock.hatch[0] - c.localX).toBeGreaterThanOrEqual(
      EVA.entryDepthM - 1e-9,
    );
    expect(lock.hatch[0] - c.localX).toBeLessThan(EVA.entryDepthM + 0.35);
  });

  it("with the hatch shut the hull is solid from outside: the body stops at the hull", () => {
    goOutside();
    ticks(20, () => input("cap", { dx: 1 }));
    // Cycle back: inside button unreachable from outside, so use the outside button path:
    // the outside button only opens; shut the hatch by cycling from the hall.
    place("cap", [0, 0]);
    const body = ctx.db.evaBody.characterId.find("cap");
    // Close the hatch through logic (another crew member presses the hall button).
    addCharacter("mate", third, "wren", panel("btn-hall").front);
    press("btn-hall", third);
    ticks(120);
    expect(doorOpen("door-outer")).toBe(false);
    ticks(60, () => input("cap", { dx: -1 }));
    const after = ctx.db.evaBody.characterId.find("cap");
    expect(after).toBeDefined();
    expect(after.localX).toBeGreaterThan(
      lock.hatch[0] + EVA.bodyRadiusM - 0.05,
    );
    expect(body.phase).toBe("local");
  });
});

describe("outside panel and entry gate", () => {
  it("the outside button calls the hatch open for the owner, never for a stranger", () => {
    goOutside();
    ticks(20, () => input("cap", { dx: 1 }));
    // Cycle the lock back to pressurised from inside via the hall button (crew aboard).
    addCharacter("mate", third, "wren", panel("btn-hall").front);
    press("btn-hall", third);
    ticks(120);
    expect(doorOpen("door-outer")).toBe(false);
    const b = ctx.db.evaBody.characterId.find("cap");
    const front = panel("btn-lock-out").front;
    ctx.db.evaBody.characterId.update({
      ...b,
      localX: front[0],
      localY: front[1],
      vx: b.refVx,
      vy: b.refVy,
    });
    press("btn-lock-out");
    ticks(62);
    expect(doorOpen("door-outer")).toBe(true);
    // A stranger's spacewalker at the same panel: refused.
    addShip("kite", other, "x");
    addCharacter("x", other, "kite", [0, 0]);
    ctx.db.constructionLocation.characterId.delete("x");
    ctx.db.evaBody.insert({
      ...ctx.db.evaBody.characterId.find("cap"),
      characterId: "x",
      owner: other,
    });
    ctx.db.authSession.insert({ connectionId: "c2", owner: other, game: true });
    expect(() => press("btn-lock-out", other)).toThrow("does not respond");
  });

  it("a stranger cannot float in through an open hatch (the lane is hull for them)", () => {
    goOutside();
    addShip("kite", other, "x");
    addCharacter("x", other, "kite", [0, 0]);
    ctx.db.constructionLocation.characterId.delete("x");
    const cap = ctx.db.evaBody.characterId.find("cap");
    ctx.db.evaBody.insert({
      ...cap,
      characterId: "x",
      owner: other,
      localX: lock.hatch[0] + 1,
      localY: lock.hatch[1],
    });
    ticks(60, () => input("x", { dx: -1 }));
    const x = ctx.db.evaBody.characterId.find("x");
    expect(x).toBeDefined();
    expect(x.localX).toBeGreaterThan(lock.hatch[0] + EVA.bodyRadiusM - 0.05);
  });
});

describe("frames: ride along in the bubble, drop off when left behind", () => {
  it("rides with a moving, turning ship without input (same local point)", () => {
    setShip("wren", { x: 0, y: 0, vx: 10, vy: 4, omega: 0.2 });
    const body = goOutside();
    ticks(10, () => input("cap", { dx: 1 }));
    ticks(240);
    const before = ctx.db.evaBody.characterId.find("cap");
    for (let i = 0; i < 40; i++) {
      const m = ctx.db.shipWorldMotion.shipId.find("wren");
      setShip("wren", {
        x: m.x + 0.5,
        y: m.y + 0.2,
        vx: 10,
        vy: 4,
        heading: m.heading + 0.01,
        omega: 0.2,
      });
      tick();
    }
    const after = ctx.db.evaBody.characterId.find("cap");
    expect(after.phase).toBe("local");
    expect(after.localX).toBeCloseTo(before.localX, 6);
    expect(after.localY).toBeCloseTo(before.localY, 6);
    const m = ctx.db.shipWorldMotion.shipId.find("wren");
    const w = shipToWorld(m, [after.localX, after.localY]);
    expect(after.x).toBeCloseTo(w[0], 6);
    expect(body.phase).toBe("local");
  });

  it("keeps station while the ship accelerates within the suit's limit", () => {
    goOutside();
    ticks(10, () => input("cap", { dx: 1 }));
    ticks(240);
    const before = ctx.db.evaBody.characterId.find("cap");
    for (let i = 1; i <= 40; i++) {
      const m = ctx.db.shipWorldMotion.shipId.find("wren");
      // 3 m/s² along the bow, integrated by the test like the ship step would.
      setShip("wren", { x: m.x, y: m.y + m.vy * 0.05, vx: 0, vy: 0.15 * i });
      tick();
    }
    const after = ctx.db.evaBody.characterId.find("cap");
    expect(after.phase).toBe("local");
    expect(
      Math.hypot(after.localX - before.localX, after.localY - before.localY),
    ).toBeLessThan(0.02);
  });

  it("drops into world space when the ship out-accelerates the suit, keeping its velocity", () => {
    goOutside();
    ticks(10, () => input("cap", { dx: 1 }));
    ticks(40);
    const before = ctx.db.evaBody.characterId.find("cap");
    setShip("wren", { x: 0, y: 0, vx: 0, vy: 1.0 }); // +20 m/s² this tick
    tick();
    const after = ctx.db.evaBody.characterId.find("cap");
    expect(after.phase).toBe("free");
    expect(after.anchorShipId).toBe("");
    expect(after.vy).toBeCloseTo(before.vy, 6);
  });

  it("drops out beyond the release radius and is captured again when slow inside the bubble", () => {
    goOutside();
    const b = ctx.db.evaBody.characterId.find("cap");
    ctx.db.evaBody.characterId.update({
      ...b,
      localX: model.radiusM + EVA.releaseM + 2,
      localY: 0,
    });
    tick();
    const free = ctx.db.evaBody.characterId.find("cap");
    expect(free.phase).toBe("free");
    ctx.db.evaBody.characterId.update({
      ...free,
      x: model.radiusM + 10,
      y: 0,
      vx: 0,
      vy: 0,
      ...cell(model.radiusM + 10, 0),
    });
    tick();
    const again = ctx.db.evaBody.characterId.find("cap");
    expect(again.phase).toBe("local");
    expect(again.anchorShipId).toBe("wren");
  });
});

describe("beside a station (#490)", () => {
  const hatch = stationAirlocks(KEYSTONE_PLAN).find(
      ({ id }) => id === "EVA-S",
    )!,
    { out } = berthFrame(KEYSTONE_PLAN, hatch);
  /** A place this far out from the hatch; the station lies unturned at the middle of the world. */
  const outside = (m: number): [number, number] => [
    hatch.at[0] + out[0] * m,
    hatch.at[1] + out[1] * m,
  ];
  const body = () => ctx.db.evaBody.characterId.find("cap");
  /** The person at rest out there, held by nothing or by the ship. */
  function waitAt([x, y]: [number, number], anchorShipId = "") {
    const ship = ctx.db.shipWorldMotion.shipId.find("wren"),
      [localX, localY] = worldToShip(ship, [x, y]);
    ctx.db.evaBody.characterId.update({
      ...body(),
      phase: anchorShipId ? "local" : "free",
      anchorShipId,
      x,
      y,
      localX,
      localY,
      vx: ship.vx,
      vy: ship.vy,
      refShipId: anchorShipId,
      refVx: ship.vx,
      refVy: ship.vy,
      ...cell(x, y),
    });
  }
  /** The ship coasts by at walking speed, `m` metres out. */
  function shipPasses(m: number, seconds: number) {
    const [x, y] = outside(m);
    for (let i = 0; i < seconds * 20; i++) {
      setShip("wren", {
        x: x - 20 + i * 0.075,
        y,
        vx: 1.5,
        heading: -Math.PI / 2,
      });
      tick();
    }
  }
  beforeEach(() => {
    goOutside();
    ctx.db.stationPlanHost.insert({
      stationId: "keystone-test",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
      systemId: "sol",
      x: 0,
      y: 0,
      heading: 0,
      stage: "public",
    });
  });

  it("a ship that passes slowly does not take along who waits at a hatch", () => {
    const at = outside(8);
    setShip("wren", { x: at[0] - 20, y: at[1] - 30 });
    waitAt(at);
    shipPasses(38, 25);
    expect(body().phase).toBe("free");
    expect(body().x).toBeCloseTo(at[0], 1);
    expect(body().y).toBeCloseTo(at[1], 1);
  });

  it("who comes over beside a ship stays at the station when it goes on", () => {
    const at = outside(8);
    setShip("wren", { x: at[0], y: at[1] - 30, vx: 1.5 });
    waitAt(at, "wren");
    tick();
    expect(body()).toMatchObject({ phase: "free", anchorShipId: "" });
    ticks(60);
    expect(Math.hypot(body().vx, body().vy)).toBeLessThan(0.05);
    expect(Math.hypot(body().x - at[0], body().y - at[1])).toBeLessThan(3);
  });

  it("beside the hull of a ship the ship still holds them", () => {
    const at = outside(20);
    setShip("wren", { x: at[0] - model.radiusM + 1, y: at[1], vx: 1.5 });
    waitAt(at, "wren");
    tick();
    expect(body()).toMatchObject({ phase: "local", anchorShipId: "wren" });
    waitAt(at);
    tick();
    expect(body()).toMatchObject({ phase: "local", anchorShipId: "wren" });
  });
});

describe("ship impacts with leeway", () => {
  it("stops at a moving construction ship's offset flight hull without a prefab or boarding access", () => {
    goOutside();
    const db = ctx.db;
    setShip("custom", { x: 25, y: 0, vx: -1 });
    db.constructionFlightCompiled.insert({
      shipId: "custom",
      status: "ready",
      hullJson: JSON.stringify({
        authoredMidpointX: -3,
        authoredMidpointY: 0,
        radius: 2,
        halfLength: 4,
      }),
    });
    const b = db.evaBody.characterId.find("cap");
    db.evaBody.characterId.update({
      ...b,
      x: 19.6,
      y: 0,
      localX: 19.6,
      localY: 0,
      vx: 4,
      vy: 0,
      refVx: 0,
      refVy: 0,
      ...cell(19.6, 0),
    });
    tick();
    const after = db.evaBody.characterId.find("cap");
    expect(after.x).toBeCloseTo(19.7, 4);
    expect(after.vx).toBeCloseTo(-1, 4);
    expect(db.character.id.find("cap").shipId).toBe("wren");
    expect(db.characterVitals.characterId.find("cap")?.health ?? 100).toBe(100);
  });

  it("keeps a non-reference foreign hull solid during ship-local EVA", () => {
    goOutside();
    addShip("kite", other, "other-cap");
    setShip("kite", { x: 25, y: 0 });
    const before = ctx.db.evaBody.characterId.find("cap");
    ctx.db.evaBody.characterId.update({
      ...before,
      x: 25,
      y: 0,
      localX: 25,
      localY: 0,
      vx: 0,
      vy: 0,
      refVx: 0,
      refVy: 0,
      ...cell(25, 0),
    });
    tick();
    const after = ctx.db.evaBody.characterId.find("cap");
    const at = worldToShip(ctx.db.shipWorldMotion.shipId.find("kite"), [
      after.x,
      after.y,
    ]);
    expect(evaBodyBlocked(model, at, new Set())).toBe(false);
    expect(ctx.db.character.id.find("cap").shipId).toBe("wren");
    expect(ctx.db.constructionLocation.characterId.find("cap")).toBeUndefined();
  });

  it("changes overlapping references continuously without boarding or disclosing a foreign interior", () => {
    goOutside();
    addShip("kite", other, "other-cap");
    setShip("kite", { x: 30, y: 0, heading: 0.7 });
    const before = ctx.db.evaBody.characterId.find("cap");
    ctx.db.evaBody.characterId.update({
      ...before,
      x: 20,
      y: 0,
      localX: 20,
      localY: 0,
      vx: 0,
      vy: 0,
      refVx: 0,
      refVy: 0,
      ...cell(20, 0),
    });
    tick();
    const after = ctx.db.evaBody.characterId.find("cap");
    expect(after.anchorShipId).toBe("kite");
    expect(after.x).toBeCloseTo(20, 8);
    expect(after.y).toBeCloseTo(0, 8);
    expect(after.vx).toBeCloseTo(0, 8);
    expect(after.vy).toBeCloseTo(0, 8);
    expect(
      shipToWorld(ctx.db.shipWorldMotion.shipId.find("kite"), [
        after.localX,
        after.localY,
      ])[0],
    ).toBeCloseTo(20, 8);
    expect(ctx.db.character.id.find("cap").shipId).toBe("wren");
    expect(ctx.db.worldAdmission.characterId.find("cap").shipId).toBe("wren");
    expect(ctx.db.constructionLocation.characterId.find("cap")).toBeUndefined();
    const rows = visibleShipLogic(ctx).filter((row) => row.shipId === "kite");
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every((row) =>
        ["door-outer", "btn-lock-out"].includes(row.deviceId),
      ),
    ).toBe(true);
  });

  function freeBodyBeside(vx: number) {
    goOutside();
    const b = ctx.db.evaBody.characterId.find("cap");
    // A free body 0.4 m off the starboard hull away from the hatch, at rest in the world.
    const wall = [lock.hatch[0] + EVA.bodyRadiusM + 0.1, lock.hatch[1] - 3];
    ctx.db.evaBody.characterId.update({
      ...b,
      phase: "free",
      anchorShipId: "",
      x: wall[0],
      y: wall[1],
      vx: 0,
      vy: 0,
      refVx: 0,
      refVy: 0,
      refShipId: "",
      ...cell(wall[0], wall[1]),
    });
    // The ship lurches starboard into the body at `vx`.
    setShip("wren", { x: 0.3, y: 0, vx });
    tick();
  }
  it("a slow ship pushes the body out without damage", () => {
    freeBodyBeside(2);
    expect(ctx.db.characterVitals.characterId.find("cap")?.health ?? 100).toBe(
      100,
    );
    const b = ctx.db.evaBody.characterId.find("cap");
    expect(b.x).toBeGreaterThan(lock.hatch[0] + 0.3 + EVA.bodyRadiusM - 0.01);
  });
  it("a fast ship hurts, and a very fast one kills through the normal death path", () => {
    freeBodyBeside(9);
    const hp = ctx.db.characterVitals.characterId.find("cap")?.health;
    expect(hp).toBeLessThan(100);
    expect(hp).toBeGreaterThan(0);
    fixture();
    freeBodyBeside(20);
    expect(isDead(ctx, "cap")).toBe(true);
  });
});

describe("ships without ship logic never strand anyone (live report 2026-09-29)", () => {
  /** The ship becomes a logic-less Wren (r6 document; r2-r5 behave the same). */
  function logicLess() {
    const instance = ctx.db.constructionInstance.id.find("wren");
    ctx.db.constructionInstance.id.update({
      ...instance,
      revision: instance.revision + 1n,
      documentJson: JSON.stringify({
        prefab: { document: WREN_R6, catalog: catalog.revision },
      }),
    });
    const access = ctx.db.gameShipAccess.shipId.find("wren");
    ctx.db.gameShipAccess.shipId.update({
      ...access,
      instanceRevision: instance.revision + 1n,
    });
  }
  /** A milestone-1 spacewalker carried over the publish: outside, unsuited, near the hatch. */
  function carriedOver(at: readonly [number, number]) {
    ctx.db.constructionLocation.characterId.delete("cap");
    ctx.db.evaBody.insert({
      characterId: "cap",
      owner,
      systemId: "sol",
      ...cell(at[0], at[1]),
      phase: "free",
      x: at[0],
      y: at[1],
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
      exitShipId: "wren",
      visitId: "v-cap",
      deckId: "wren-deck",
      returnEndsMicros: 0n,
      serverTick: 0n,
      revision: 1n,
    });
  }

  it("an unsuited walker cannot leave a ship without logic (the hatch never opens)", () => {
    logicLess();
    place("cap", plusN(lock.hatch, lock.normal, -0.3));
    ticks(20, () => input("cap", { dx: lock.normal[0], dy: lock.normal[1] }));
    expect(ctx.db.evaBody.characterId.find("cap")).toBeUndefined();
    suitUp("cap");
    expect(
      tryStepOut(ctx, ctx.db.character.id.find("cap"), { dx: 1, dy: 0 }),
    ).toBe(false);
  });
});

describe("legacy rows and removed milestone-1 actions", () => {
  it("a milestone-1 maglocked body on the roof is pushed off the hull without damage", () => {
    const body = goOutside();
    ctx.db.evaBody.characterId.update({
      ...body,
      phase: "maglocked",
      localX: 0,
      localY: 0,
    });
    tick();
    const after = ctx.db.evaBody.characterId.find("cap");
    expect(after.phase).toBe("local");
    expect(Math.hypot(after.localX, after.localY)).toBeGreaterThan(1);
    expect(ctx.db.characterVitals.characterId.find("cap")?.health ?? 100).toBe(
      100,
    );
  });
  it("the hull maglock is gone; stale cycle rows are cleared", () => {
    goOutside();
    expect(() => toggleMaglock(ctx)).toThrow("inside a ship");
    ctx.db.evaAirlockCycle.insert({
      characterId: "cap",
      lockKey: "wren/airlock",
      shipId: "wren",
    });
    tick();
    expect(ctx.db.evaAirlockCycle.rows.size).toBe(0);
  });
});

describe("death, respawn and stranding in EVA", () => {
  it("respawns a character killed in EVA aboard the own ship", () => {
    goOutside();
    damageCharacter(ctx, "cap", 500);
    expect(isDead(ctx, "cap")).toBe(true);
    tick();
    expect(ctx.db.evaBody.characterId.find("cap")).toBeDefined();
    now += RESPAWN_MICROS;
    stepRespawns(ctx);
    expect(isDead(ctx, "cap")).toBe(false);
    expect(ctx.db.evaBody.characterId.find("cap")).toBeUndefined();
    expect(
      ctx.db.constructionLocation.characterId.find("cap")?.instanceId,
    ).toBe("wren");
  });

  it("restricts operator recovery to the observed stranded trip and the actor's home deck", () => {
    goOutside();
    const body = ctx.db.evaBody.characterId.find("cap");
    const args = {
      characterId: "cap",
      expectedShipId: "wren",
      expectedVisitId: body.visitId,
      expectedAdmissionRevision:
        ctx.db.worldAdmission.characterId.find("cap").revision,
    };
    const operator = { ...ctx, sender: { toHexString: () => SHIP_OPERATOR } };
    expect(() => operatorRecoverStrandedEva(ctx, args)).toThrow(
      "Deployment operator",
    );
    expect(() => operatorRecoverStrandedEva(operator, args)).toThrow(
      "within reach",
    );
    ctx.db.evaBody.characterId.update({
      ...body,
      phase: "free",
      anchorShipId: "",
      x: 5000,
      ...cell(5000, body.y),
    });
    for (const stale of [
      { expectedAdmissionRevision: args.expectedAdmissionRevision + 1n },
      { expectedVisitId: "old" },
      { expectedShipId: "other" },
    ])
      expect(() =>
        operatorRecoverStrandedEva(operator, { ...args, ...stale }),
      ).toThrow("sortie changed");
    operatorRecoverStrandedEva(operator, args);
    expect(ctx.db.evaBody.characterId.find("cap")).toBeUndefined();
    expect(
      ctx.db.constructionLocation.characterId.find("cap")?.instanceId,
    ).toBe("wren");
    expect(() => operatorRecoverStrandedEva(operator, args)).toThrow(
      "sortie changed",
    );
  });

  it("allows a cancellable emergency return beside the ship only once the suit runs dry", () => {
    goOutside();
    const suit = ctx.db.evaSuit.characterId.find("cap");
    ctx.db.evaSuit.characterId.update({ ...suit, propellantKg: 0.0001 });
    expect(ownEvaBody(ctx)[0].stranded).toBe(false);
    expect(() => emergencyReturn(ctx)).toThrow("within reach");

    ctx.db.evaSuit.characterId.update({ ...suit, propellantKg: 0 });
    expect(ownEvaBody(ctx)[0].stranded).toBe(true);
    emergencyReturn(ctx);
    expect(ownEvaBody(ctx)[0].returnEndsMicros).toBe(
      now + EVA.emergencyReturnMicros,
    );
    emergencyReturn(ctx);
    expect(ownEvaBody(ctx)[0].returnEndsMicros).toBe(0n);

    emergencyReturn(ctx);
    now += EVA.emergencyReturnMicros - 100_000n;
    tick();
    expect(ownEvaBody(ctx)).toHaveLength(1);
    tick();
    expect(ownEvaBody(ctx)).toHaveLength(0);
    expect(ctx.db.constructionLocation.characterId.find("cap").instanceId).toBe(
      "wren",
    );
    expect(ctx.db.evaSuit.characterId.find("cap").propellantKg).toBe(0);
  });

  it("offers an emergency return only when stranded, then returns aboard", () => {
    goOutside();
    expect(() => emergencyReturn(ctx)).toThrow("within reach");
    const body = ctx.db.evaBody.characterId.find("cap");
    ctx.db.evaBody.characterId.update({
      ...body,
      phase: "free",
      anchorShipId: "",
      x: 5000,
      ...cell(5000, body.y),
    });
    expect(ownEvaBody(ctx)[0].stranded).toBe(true);
    emergencyReturn(ctx);
    now += EVA.emergencyReturnMicros;
    tick();
    expect(ctx.db.evaBody.characterId.find("cap")).toBeUndefined();
    expect(ctx.db.constructionLocation.characterId.find("cap")).toBeDefined();
  });

  it("a ship that was parsed before is found without its long document", () => {
    const ship = shipPrefabBinding(ctx.db, "wren");
    const documents = vi.spyOn(ctx.db.constructionInstance.id, "find");
    expect(shipPrefabBinding(ctx.db, "wren")).toBe(ship);
    expect(documents).not.toHaveBeenCalled();
    // Only an active flight binding is sure to name the present revision.
    const flight = ctx.db.constructionFlightBinding.shipId.find("wren");
    ctx.db.constructionFlightBinding.shipId.update({
      ...flight,
      lifecycle: "refitted",
    });
    expect(shipPrefabBinding(ctx.db, "wren")).toBe(ship);
    expect(documents).toHaveBeenCalledOnce();
    documents.mockRestore();
  });

  it("a home ship without an EVA door counts as stranded", () => {
    goOutside();
    const instance = ctx.db.constructionInstance.id.find("wren");
    const { logic: _logic, ...legacy } = wren;
    ctx.db.constructionInstance.id.update({
      ...instance,
      revision: 2n,
      documentJson: JSON.stringify({
        prefab: {
          document: { ...legacy, revision: 5 },
          catalog: catalog.revision,
        },
      }),
    });
    const flight = ctx.db.constructionFlightBinding.shipId.find("wren");
    ctx.db.constructionFlightBinding.shipId.update({
      ...flight,
      instanceRevision: 2n,
    });
    expect(ownEvaBody(ctx)[0].stranded).toBe(true);
  });
});

describe("combat and visibility in EVA", () => {
  it("EVA beams hit other EVA bodies, never crew aboard", () => {
    goOutside();
    const a = ctx.db.evaBody.characterId.find("cap");
    addShip("kite", other, "mate");
    setShip("kite", { x: 0, y: 50 });
    addCharacter("mate", other, "kite", [0, 0]);
    ctx.db.constructionLocation.characterId.delete("mate");
    ctx.db.evaBody.insert({
      ...a,
      characterId: "mate",
      owner: other,
      x: a.x + 5,
      ...cell(a.x + 5, a.y),
    });
    const hit = resolveEvaShot(ctx, a, Math.PI / 2, 60);
    expect(hit).toMatchObject({ kind: "character", targetId: "mate" });
    // Shooting -X points straight across Wren's hull, stopping at the far hull wall.
    expect(resolveEvaShot(ctx, a, -Math.PI / 2, 60)).toMatchObject({
      kind: "ship",
      targetId: "wren",
    });
    // Shooting clear space (well past Wren's hull radius along -Y) hits nothing.
    expect(
      resolveEvaShot(ctx, { ...a, x: model.radiusM + 5 }, Math.PI, 60).kind,
    ).toBe("none");
    expect(characterTargets(ctx, { id: "cap", shipId: "wren" })).toEqual([]);
  });

  it("shows EVA bodies within discovery, with cosmetic columns only", () => {
    goOutside();
    const rows = visibleEvaBodies(ctx);
    expect(rows.map((r) => r.characterId)).toEqual(["cap"]);
    const row = rows[0] as Record<string, unknown>;
    expect(row.phase).toBe("local");
    for (const secret of [
      "health",
      "refVx",
      "returnEndsMicros",
      "owner",
      "endsMicros",
    ])
      expect(row[secret]).toBeUndefined();
  });

  it("derives the entries from the live instance document", () => {
    expect(evaModelFor(ctx.db, "wren")?.entries.map((a) => a.id)).toEqual([
      "airlock",
    ]);
  });
});

describe("EVA authority gaps slice 1: persistent suit life support & servicing", () => {
  it("persists suit resources across boarding/re-entry, drains without bumping revision, and zeros thrust when empty", () => {
    goOutside();
    const initial = ctx.db.evaSuit.characterId.find("cap");
    expect(initial).toMatchObject({
      oxygenLitres: EVA_SUIT_RESOURCES.maxOxygenLitres,
      powerJ: EVA_SUIT_RESOURCES.maxPowerJ,
      propellantKg: EVA_SUIT_RESOURCES.maxPropellantKg,
      helmetSealed: true,
      sealIntegrity: 1,
      maglockRequested: true,
    });
    const revAfterStepOut = initial.revision;
    ticks(20, () => input("cap", { dx: 1 }));
    const drained = ctx.db.evaSuit.characterId.find("cap");
    expect(drained.oxygenLitres).toBeLessThan(initial.oxygenLitres);
    expect(drained.powerJ).toBeLessThan(initial.powerJ);
    expect(drained.propellantKg).toBeLessThan(initial.propellantKg);
    // Passive tick drain must not bump CAS revision.
    expect(drained.revision).toBe(revAfterStepOut);

    // Return aboard: suit row persists with drained resources (not deleted).
    let aboard = false;
    for (let i = 0; i < 80 && !aboard; i++) {
      input("cap", { dx: -1 });
      tick();
      aboard = !ctx.db.evaBody.characterId.find("cap");
    }
    expect(aboard).toBe(true);
    const persisted = ctx.db.evaSuit.characterId.find("cap");
    expect(persisted).toBeDefined();
    expect(persisted.omega).toBe(0);
    expect(persisted.facingActive).toBe(false);
    expect(persisted.oxygenLitres).toBeLessThan(
      EVA_SUIT_RESOURCES.maxOxygenLitres,
    );
    expect(persisted.propellantKg).toBeLessThan(
      EVA_SUIT_RESOURCES.maxPropellantKg,
    );

    // Stepping back out preserves existing resource levels (no free refill).
    const beforeExitO2 = persisted.oxygenLitres;
    const beforeExitProp = persisted.propellantKg;
    place("cap", plusN(lock.hatch, lock.normal, -0.3));
    expect(
      tryStepOut(ctx, ctx.db.character.id.find("cap"), {
        dx: lock.normal[0],
        dy: lock.normal[1],
      }),
    ).toBe(true);
    const reExited = ctx.db.evaSuit.characterId.find("cap");
    expect(reExited.oxygenLitres).toBe(beforeExitO2);
    expect(reExited.propellantKg).toBe(beforeExitProp);

    // Empty propellant zeros thrust cleanly: drifting body cannot accelerate or brake.
    ticks(10, () => input("cap", { dx: 1 }));
    const body = ctx.db.evaBody.characterId.find("cap");
    ctx.db.evaSuit.characterId.update({
      ...ctx.db.evaSuit.characterId.find("cap"),
      propellantKg: 0,
    });
    const vxBefore = body.vx;
    ticks(5, () => input("cap", { dx: -1 }));
    expect(ctx.db.evaBody.characterId.find("cap").vx).toBeCloseTo(vxBefore, 6);
  });

  it("gives one breath reserve, keeps it on a refused open and clears it when safe", () => {
    goOutside();
    const pack = ctx.db.inventoryItem.id.find("cap-suit-pack");
    ctx.db.inventoryItem.id.delete(pack.id);
    stepDamage(ctx);
    expect(ownExposure(ctx)[0].exposureDueMicros).toBe(now + 5_000_000n);
    now += 4_999_999n;
    expect(() => setVisor(false, "open")).toThrow("The visor stays shut");
    stepDamage(ctx);
    expect(ctx.db.characterVitals.characterId.find("cap")?.health ?? 100).toBe(
      100,
    );
    now += 1n;
    stepDamage(ctx);
    expect(ctx.db.characterVitals.characterId.find("cap").health).toBe(96.25);
    ctx.db.inventoryItem.insert(pack);
    stepDamage(ctx);
    expect(ownExposure(ctx)).toEqual([]);
  });

  it("switches the night vision only behind a shut visor with power, and writes only a change", () => {
    expect(() => evaSetNightVision(ctx, { on: true })).toThrow(/helmet/);
    suitUp("cap");
    setVisor(false, "open-first");
    expect(() => evaSetNightVision(ctx, { on: true })).toThrow(/visor/);
    setVisor(true, "shut-again");
    evaSetNightVision(ctx, { on: true });
    const suit = ctx.db.evaSuit.characterId.find("cap");
    expect(suit.nightVision).toBe(true);
    evaSetNightVision(ctx, { on: true });
    expect(ctx.db.evaSuit.characterId.find("cap")).toBe(suit);
    ctx.db.evaSuit.characterId.update({ ...suit, powerJ: 0 });
    // Switching off always works.
    evaSetNightVision(ctx, { on: false });
    expect(() => evaSetNightVision(ctx, { on: true })).toThrow(/power/);
    // Night-vision goggles need neither a visor nor the suit.
    const goggles = "wardrobe-study-nv_goggles";
    expect(CREW_WARDROBE_DEFINITIONS.some((d) => d.id === goggles)).toBe(true);
    const helmet = ctx.db.inventoryItem.id.find("cap-suit-helmet");
    ctx.db.inventoryItem.id.update({ ...helmet, definitionId: goggles });
    evaSetNightVision(ctx, { on: true });
    expect(ctx.db.evaSuit.characterId.find("cap").nightVision).toBe(true);
  });

  it("lights the lamp of a helmet or a gun, and others see only one that shines", () => {
    const seen = () => JSON.parse(visibleAppearance(ctx, "cap")).lamp;
    expect(() => evaSetLamp(ctx, { on: true })).toThrow(/no lamp/);
    suitUp("cap");
    expect(seen()).toBeUndefined();
    evaSetLamp(ctx, { on: true });
    expect(seen()).toBe(true);
    // The visor may be open: the lamp sits on the helmet.
    setVisor(false, "lamp-open");
    expect(seen()).toBe(true);
    const suit = ctx.db.evaSuit.characterId.find("cap");
    evaSetLamp(ctx, { on: true });
    expect(ctx.db.evaSuit.characterId.find("cap")).toBe(suit);
    // Without the helmet nothing shines and nobody learns of the switch, until a gun has a lamp.
    const helmet = ctx.db.inventoryItem.id.find("cap-suit-helmet");
    ctx.db.inventoryItem.id.update({ ...helmet, equipmentSlot: "" });
    expect(seen()).toBeUndefined();
    const hold = (definitionId: string) =>
      ctx.db.inventoryItem.id.update({
        ...helmet,
        definitionId,
        equipmentSlot: "hand",
      });
    hold("palisade-ballistic");
    expect(seen()).toBeUndefined();
    hold("stockade-ballistic");
    expect(seen()).toBe(true);
    evaSetLamp(ctx, { on: false });
    expect(seen()).toBeUndefined();
  });

  it("closes an open visor before the first breath counts: hatch, stale requests, refusals (#475)", () => {
    suitUp("cap");
    setVisor(false, "open-aboard");
    const suit = () => ctx.db.evaSuit.characterId.find("cap");
    stepDamage(ctx);
    expect(suit().helmetSealed).toBe(false); // Good air: the player decides.
    const { revision } = suit();

    goOutside();
    stepDamage(ctx);
    expect(suit()).toMatchObject({
      helmetSealed: true,
      lastExposureMicros: 0n,
    });
    expect(ownExposure(ctx)).toEqual([]);
    now += 10_000_000n;
    stepDamage(ctx);
    expect(ctx.db.characterVitals.characterId.find("cap")?.health ?? 100).toBe(
      100,
    );

    // The player pressed the key in the same moment, on the reading from before the breach.
    const seal = { sealed: true, expectedRevision: revision - 1n };
    evaSetHelmetSeal(ctx, { ...seal, operationId: "same-moment" });
    evaSetHelmetSeal(ctx, { ...seal, operationId: "same-moment" });
    expect(suit().helmetSealed).toBe(true);
    // An open request that arrives late is refused; the visor never flickers.
    for (const expectedRevision of [revision, suit().revision])
      expect(() =>
        evaSetHelmetSeal(ctx, {
          sealed: false,
          expectedRevision,
          operationId: `late-open-${expectedRevision}`,
        }),
      ).toThrow("No air here. The visor stays shut.");
    expect(suit().helmetSealed).toBe(true);
  });

  it("closes the visor without a pack too, and only a helmet that has one (#475)", () => {
    goOutside();
    const helmet = ctx.db.inventoryItem.id.find("cap-suit-helmet");
    const suit = () => ctx.db.evaSuit.characterId.find("cap");
    ctx.db.inventoryItem.id.delete("cap-suit-pack");
    ctx.db.evaSuit.characterId.update({ ...suit(), helmetSealed: false });
    stepDamage(ctx);
    expect(suit().helmetSealed).toBe(true);
    // The breath reserve still counts, because the pack is missing.
    expect(ownExposure(ctx)[0].exposureDueMicros).toBe(now + 5_000_000n);

    // A cap has no visor: nothing to close. Putting a visored helmet on closes it at once.
    ctx.db.inventoryItem.id.update({
      ...helmet,
      definitionId: "crew-captain-helmet",
    });
    ctx.db.evaSuit.characterId.update({ ...suit(), helmetSealed: false });
    stepDamage(ctx);
    expect(suit().helmetSealed).toBe(false);
    ctx.db.inventoryItem.id.update(helmet);
    stepDamage(ctx);
    expect(suit().helmetSealed).toBe(true);
  });
  it("degrades sealIntegrity on impact damage, applies bounded 4 Hz exposure damage in stepDamage, and restores on respawn", () => {
    goOutside();
    // High-speed ship impact degrades sealIntegrity by damage / 200.
    const b = ctx.db.evaBody.characterId.find("cap");
    const wall = [lock.hatch[0] + EVA.bodyRadiusM + 0.1, lock.hatch[1] - 3];
    ctx.db.evaBody.characterId.update({
      ...b,
      phase: "free",
      anchorShipId: "",
      x: wall[0],
      y: wall[1],
      vx: 0,
      vy: 0,
      refVx: 0,
      refVy: 0,
      refShipId: "",
      ...cell(wall[0], wall[1]),
    });
    setShip("wren", { x: 0.3, y: 0, vx: 9 });
    tick();
    const afterHit = ctx.db.evaSuit.characterId.find("cap");
    const hpAfterHit = ctx.db.characterVitals.characterId.find("cap").health;
    expect(afterHit.sealIntegrity).toBeCloseTo(1 - (100 - hpAfterHit) / 200, 6);

    // Properly suited and sealed with intact seal & resources: no exposure damage on stepDamage.
    now += 1_000_000n;
    stepDamage(ctx);
    expect(ctx.db.characterVitals.characterId.find("cap").health).toBe(
      hpAfterHit,
    );

    // Hypoxia when O2 hits 0: skips passive regen and deals 1 bounded 250ms step (no catch-up burst).
    ctx.db.evaSuit.characterId.update({
      ...ctx.db.evaSuit.characterId.find("cap"),
      oxygenLitres: 0,
      lastExposureMicros: now,
    });
    // Jump 30 seconds ahead: still only ONE 250ms step (6 * 0.25 = 1.5), and no passive regen!
    now += 30_000_000n;
    stepDamage(ctx);
    const afterHypoxia = ctx.db.characterVitals.characterId.find("cap").health;
    expect(afterHypoxia).toBeCloseTo(
      hpAfterHit - EVA_SUIT_RESOURCES.hypoxiaDamagePerSec * 0.25,
      6,
    );
    // Calling again within 250ms does nothing (4 Hz bound).
    now += 100_000n;
    stepDamage(ctx);
    expect(ctx.db.characterVitals.characterId.find("cap").health).toBeCloseTo(
      afterHypoxia,
      6,
    );

    // Losing the helmet switches to vacuum exposure (15 * 0.25 = 3.75 per step).
    ctx.db.inventoryItem.id.delete("cap-suit-helmet");
    now += 250_000n;
    stepDamage(ctx);
    expect(ctx.db.characterVitals.characterId.find("cap").health).toBeCloseTo(
      afterHypoxia - EVA_SUIT_RESOURCES.vacuumDamagePerSec * 0.25,
      6,
    );

    // Killing and respawning restores suit resources, seal integrity and helmet seal.
    damageCharacter(ctx, "cap", 500);
    expect(isDead(ctx, "cap")).toBe(true);
    now += RESPAWN_MICROS;
    stepRespawns(ctx);
    expect(ctx.db.evaSuit.characterId.find("cap")).toMatchObject({
      oxygenLitres: EVA_SUIT_RESOURCES.maxOxygenLitres,
      powerJ: EVA_SUIT_RESOURCES.maxPowerJ,
      propellantKg: EVA_SUIT_RESOURCES.maxPropellantKg,
      helmetSealed: true,
      sealIntegrity: 1,
    });
  });

  it("evaServiceSuit refills aboard a pressurised powered ship with CAS + idempotency and refuses EVA/vacuum/unpowered", () => {
    goOutside();
    ticks(20, () => input("cap", { dx: 1 }));
    const revOut = ctx.db.evaSuit.characterId.find("cap").revision;
    expect(() =>
      evaServiceSuit(ctx, {
        expectedRevision: revOut,
        operationId: "svc-eva",
      }),
    ).toThrow("aboard");

    // Return aboard into the vacuum airlock chamber (door-outer still open -> lock phase === "vacuum").
    let aboard = false;
    for (let i = 0; i < 80 && !aboard; i++) {
      input("cap", { dx: -1 });
      tick();
      aboard = !ctx.db.evaBody.characterId.find("cap");
    }
    expect(aboard).toBe(true);
    expect(device("lock")).toBe("vacuum");
    expect(() =>
      evaServiceSuit(ctx, {
        expectedRevision: revOut,
        operationId: "svc-vac",
      }),
    ).toThrow("pressurised");

    // Move out of airlock chamber to the pressurised main cabin (or cycle lock), and install unpowered S4-2 runtime.
    place("cap", [0, 0]);
    ctx.db.shipPowerInstallation.insert({
      shipId: "wren",
      initializedMicros: now,
      policy: "issued",
      lastSolvedTick: 0n,
    });
    expect(() =>
      evaServiceSuit(ctx, {
        expectedRevision: revOut,
        operationId: "svc-nopwr",
      }),
    ).toThrow("ship power");

    // Remove power installation (powered) and damage seal before servicing.
    ctx.db.shipPowerInstallation.shipId.delete("wren");
    ctx.db.evaSuit.characterId.update({
      ...ctx.db.evaSuit.characterId.find("cap"),
      sealIntegrity: 0.4,
    });
    // Wrong CAS revision rejected.
    expect(() =>
      evaServiceSuit(ctx, {
        expectedRevision: revOut + 99n,
        operationId: "svc-badrev",
      }),
    ).toThrow("revision conflict");

    evaServiceSuit(ctx, {
      expectedRevision: revOut,
      operationId: "svc-ok",
    });
    expect(ctx.db.evaSuit.characterId.find("cap")).toMatchObject({
      oxygenLitres: EVA_SUIT_RESOURCES.maxOxygenLitres,
      powerJ: EVA_SUIT_RESOURCES.maxPowerJ,
      propellantKg: EVA_SUIT_RESOURCES.maxPropellantKg,
      sealIntegrity: 1,
      revision: revOut + 1n,
    });
    // Idempotent replay does not bump revision again.
    evaServiceSuit(ctx, {
      expectedRevision: revOut,
      operationId: "svc-ok",
    });
    expect(ctx.db.evaSuit.characterId.find("cap").revision).toBe(revOut + 1n);

    // visibleEvaBodies never exposes private suit resource numbers.
    place("cap", plusN(lock.hatch, lock.normal, -0.3));
    tryStepOut(ctx, ctx.db.character.id.find("cap"), {
      dx: lock.normal[0],
      dy: lock.normal[1],
    });
    const pub = visibleEvaBodies(ctx)[0] as Record<string, unknown>;
    for (const secret of [
      "oxygenLitres",
      "powerJ",
      "propellantKg",
      "sealIntegrity",
      "helmetSealed",
      "maglockRequested",
    ])
      expect(pub[secret]).toBeUndefined();
  });
});

describe("EVA authority gaps slice 1: runtime deck gravity & live maglock boots", () => {
  it("toggles deck gravity with CAS + receipts, scopes ownShipGravity, and couples to power runtime", () => {
    expect(shipDeckGravityOn(ctx, "wren")).toBe(true);
    expect(ownShipGravity(ctx)).toEqual([
      { shipId: "wren", enabled: true, effective: true, revision: 0n },
    ]);
    // Non-owner cannot toggle or read gravity.
    addCharacter("stranger", other, "wren", [0, 0]);
    ctx.db.authSession.insert({
      connectionId: "other-s",
      owner: other,
      game: true,
      expiresMicros: now + 10_000_000n,
    });
    expect(ownShipGravity(as(other))).toEqual([]);
    expect(() =>
      setShipGravity(as(other), {
        shipId: "wren",
        enabled: false,
        expectedRevision: 0n,
        operationId: "grav-denied",
      }),
    ).toThrow("Owned ship");

    setShipGravity(ctx, {
      shipId: "wren",
      enabled: false,
      expectedRevision: 0n,
      operationId: "grav-off",
    });
    expect(shipDeckGravityOn(ctx, "wren")).toBe(false);
    expect(ownShipGravity(ctx)).toEqual([
      { shipId: "wren", enabled: false, effective: false, revision: 1n },
    ]);
    // Idempotent replay succeeds; stale revision conflicts.
    setShipGravity(ctx, {
      shipId: "wren",
      enabled: false,
      expectedRevision: 0n,
      operationId: "grav-off",
    });
    expect(() =>
      setShipGravity(ctx, {
        shipId: "wren",
        enabled: true,
        expectedRevision: 0n,
        operationId: "grav-stale",
      }),
    ).toThrow("revision conflict");
    setShipGravity(ctx, {
      shipId: "wren",
      enabled: true,
      expectedRevision: 1n,
      operationId: "grav-on",
    });
    expect(shipDeckGravityOn(ctx, "wren")).toBe(true);

    // Installed power runtime with unpowered core drops effective gravity to false.
    ctx.db.shipPowerInstallation.insert({
      shipId: "wren",
      initializedMicros: now,
      policy: "issued",
      lastSolvedTick: 0n,
    });
    expect(shipDeckGravityOn(ctx, "wren")).toBe(false);
    expect(ownShipGravity(ctx)).toEqual([
      { shipId: "wren", enabled: true, effective: false, revision: 2n },
    ]);
  });

  it("toggles maglock boots aboard and scales zero-g walking speed in stepActor", () => {
    // Must wear maglock boots to toggle.
    expect(() => toggleMaglock(ctx)).toThrow("mag boots");
    suitUp("cap");
    // Seated refused.
    ctx.db.couchSeat.insert({ characterId: "cap" });
    expect(() => toggleMaglock(ctx)).toThrow("Stand up");
    ctx.db.couchSeat.characterId.delete("cap");

    // Turn gravity off so maglock boots engage by default.
    ctx.db.authSession.connectionId.update({
      connectionId: "c1",
      owner,
      game: true,
      expiresMicros: now + 10_000_000n,
    });
    setShipGravity(ctx, {
      shipId: "wren",
      enabled: false,
      expectedRevision: 0n,
      operationId: "grav-0g",
    });
    expect(ownEvaSuit(ctx)[0]).toMatchObject({
      maglockRequested: true,
      maglockActive: true,
    });

    // Zero-g with active maglock boots: sprint disabled, speed = 1.625.
    place("cap", [0, 0]);
    stepActor(ctx, ctx.db.character.id.find("cap"), {
      dx: 1,
      dy: 0,
      sprint: true,
    });
    const magStep = ctx.db.character.id.find("cap");
    expect(magStep.sprinting).toBe(false);
    expect(magStep.localX).toBeCloseTo(1.625 * 0.05, 9);

    // Toggle maglock OFF: maglockActive becomes false and speed drops to 0.625.
    toggleMaglock(ctx);
    expect(ownEvaSuit(ctx)[0]).toMatchObject({
      maglockRequested: false,
      maglockActive: false,
      revision: 1n,
    });
    place("cap", [0, 0]);
    stepActor(ctx, ctx.db.character.id.find("cap"), {
      dx: 1,
      dy: 0,
      sprint: true,
    });
    const floatStep = ctx.db.character.id.find("cap");
    expect(floatStep.sprinting).toBe(false);
    expect(floatStep.localX).toBeCloseTo(0.625 * 0.05, 9);

    // Restore gravity ON: normal sprint works again.
    setShipGravity(ctx, {
      shipId: "wren",
      enabled: true,
      expectedRevision: 1n,
      operationId: "grav-1g",
    });
    place("cap", [0, 0]);
    stepActor(ctx, ctx.db.character.id.find("cap"), {
      dx: 1,
      dy: 1,
      sprint: false,
    });
    const walkStep = ctx.db.character.id.find("cap");
    expect(walkStep.sprinting).toBe(false);
    expect(Math.hypot(walkStep.localX, walkStep.localY)).toBeCloseTo(
      WALK_SPEED_MPS * 0.05,
      9,
    );
    place("cap", [0, 0]);
    stepActor(ctx, ctx.db.character.id.find("cap"), {
      dx: 1,
      dy: 0,
      sprint: true,
    });
    const sprintStep = ctx.db.character.id.find("cap");
    expect(sprintStep.sprinting).toBe(true);
    expect(sprintStep.localX).toBeCloseTo(SPRINT_SPEED_MPS * 0.05, 9);
  });
});

describe("EVA authority gaps slice 1: physical EVA boarding for granted passengers", () => {
  it("admits a granted spacewalker via exterior button + doorway, records visit, and restores home ship on step-out", () => {
    addShip("kite", other, "guest");
    setShip("kite", { x: 0, y: 40 });
    addCharacter("guest", other, "kite", [0, 0]);
    ctx.db.authSession.insert({
      connectionId: "guest-s",
      owner: other,
      game: true,
      expiresMicros: now + 60_000_000n,
    });
    // Put guest in EVA outside Wren's exterior button.
    const front = panel("btn-lock-out").front;
    ctx.db.constructionLocation.characterId.delete("guest");
    ctx.db.evaBody.insert({
      characterId: "guest",
      owner: other,
      systemId: "sol",
      ...cell(front[0], front[1]),
      phase: "local",
      x: front[0],
      y: front[1],
      vx: 0,
      vy: 0,
      heading: 0,
      anchorShipId: "wren",
      localX: front[0],
      localY: front[1],
      localHeading: 0,
      refShipId: "wren",
      refVx: 0,
      refVy: 0,
      forward: 0,
      strafe: 0,
      turn: 0,
      walking: false,
      exitShipId: "kite",
      visitId: "v-guest",
      deckId: "kite-deck",
      returnEndsMicros: 0n,
      serverTick: 0n,
      revision: 1n,
    });
    // Without a grant, exterior button is refused.
    expect(() => press("btn-lock-out", other)).toThrow("does not respond");

    // Issue an active passenger grant from Wren's owner.
    ctx.db.constructionPassengerGrant.insert({
      id: "grant-guest",
      shipId: "wren",
      rights: 1,
      oneVisit: true,
      accepted: false,
      owner,
      granteeId: "guest",
      granteeOwner: other,
      deckId: "wren-deck",
      instanceRevision: 1n,
      expiresMicros: now + 60_000_000n,
      revision: 1n,
    });

    // Granted passenger presses Wren's exterior button and opens the hatch!
    press("btn-lock-out", other);
    ticks(62);
    expect(doorOpen("door-outer")).toBe(true);

    // Move Wren's owner clear of the airlock doorway so the guest has space to step aboard.
    place("cap", [0, 0]);
    // Float in through the open hatch -> physical boarding creates constructionPassengerVisit!
    const gb = ctx.db.evaBody.characterId.find("guest");
    ctx.db.evaBody.characterId.update({
      ...gb,
      localX: lock.hatch[0] + 0.8,
      localY: lock.hatch[1],
    });
    let boarded = false;
    for (let i = 0; i < 80 && !boarded; i++) {
      input("guest", { dx: -1 });
      tick();
      boarded = !ctx.db.evaBody.characterId.find("guest");
    }
    expect(boarded).toBe(true);
    const visit = ctx.db.constructionPassengerVisit.characterId.find("guest");
    expect(visit).toMatchObject({
      characterId: "guest",
      shipId: "wren",
      deckId: "wren-deck",
      grantId: "grant-guest",
      sourceShipId: "kite",
      sourceDeckId: "kite-deck",
      sourceVisitId: "v-guest",
    });
    expect(ctx.db.character.id.find("guest").shipId).toBe("wren");
    expect(ctx.db.worldAdmission.characterId.find("guest").shipId).toBe("wren");
    expect(acceptedPassengerAccess(as(other), "guest", now).readInterior).toBe(
      true,
    );
    // Admitted passenger sees visited ship's gravity in ownShipGravity.
    expect(ownShipGravity(as(other)).map((r) => r.shipId)).toEqual([
      "kite",
      "wren",
    ]);

    // Walking back out through the open hatch deletes visit and restores home ship ownership/exitShipId.
    place("guest", plusN(lock.hatch, lock.normal, -0.3));
    expect(
      tryStepOut(ctx, ctx.db.character.id.find("guest"), {
        dx: lock.normal[0],
        dy: lock.normal[1],
      }),
    ).toBe(true);
    expect(
      ctx.db.constructionPassengerVisit.characterId.find("guest"),
    ).toBeUndefined();
    expect(ctx.db.character.id.find("guest").shipId).toBe("kite");
    expect(ctx.db.worldAdmission.characterId.find("guest").shipId).toBe("kite");
    const evaAgain = ctx.db.evaBody.characterId.find("guest");
    expect(evaAgain).toMatchObject({
      anchorShipId: "wren",
      exitShipId: "kite",
      visitId: "v-guest",
      deckId: "kite-deck",
    });
    // Repairing the hull does not consume a trip. Re-enter through the
    // same open hatch without a new offer or a second accept action.
    expect(
      ctx.db.constructionPassengerGrant.id.find("grant-guest"),
    ).toMatchObject({ accepted: true, oneVisit: true });
    ctx.db.evaBody.characterId.update({
      ...evaAgain,
      localX: lock.hatch[0] + 0.8,
      localY: lock.hatch[1],
    });
    for (let i = 0; i < 80 && ctx.db.evaBody.characterId.find("guest"); i++) {
      input("guest", { dx: -1 });
      tick();
    }
    expect(
      ctx.db.constructionPassengerVisit.characterId.find("guest"),
    ).toMatchObject({ grantId: "grant-guest", shipId: "wren" });
    expect(acceptedPassengerAccess(as(other), "guest", now).walkDeck).toBe(
      true,
    );
  });
});

describe("EVA authority gaps slice 1: hull/asteroid occlusion & recoil impulse", () => {
  it("blocks EVA shots with hulls and asteroids (scrubbing asteroid targetId) and applies recoil impulse", () => {
    goOutside();
    const cap = ctx.db.evaBody.characterId.find("cap");
    // Place cap clear outside Wren's starboard hull, shooting +X.
    const shooterPos: [number, number] = [lock.hatch[0] + 5, lock.hatch[1]];
    ctx.db.evaBody.characterId.update({
      ...cap,
      phase: "free",
      anchorShipId: "",
      x: shooterPos[0],
      y: shooterPos[1],
      vx: 0,
      vy: 0,
      ...cell(shooterPos[0], shooterPos[1]),
    });
    // Target EVA body behind an asteroid along +X.
    addShip("kite", other, "target");
    setShip("kite", { x: 0, y: 120 });
    addCharacter("target", other, "kite", [0, 0]);
    ctx.db.constructionLocation.characterId.delete("target");
    ctx.db.evaBody.insert({
      ...cap,
      characterId: "target",
      owner: other,
      phase: "free",
      anchorShipId: "",
      x: shooterPos[0] + 20,
      y: shooterPos[1],
      ...cell(shooterPos[0] + 20, shooterPos[1]),
    });
    ctx.db.fieldAsteroid.insert({
      id: "rock-1",
      systemId: "sol",
      fieldId: "belt",
      x: shooterPos[0] + 10,
      y: shooterPos[1],
      height: 0,
      radius: 2,
      seed: 1,
      resourcesJson: "{}",
      ...cell(shooterPos[0] + 10, shooterPos[1]),
    });
    // Asteroid blocks the shot before it reaches target at +20 m.
    const rockHit = resolveEvaShot(
      ctx,
      ctx.db.evaBody.characterId.find("cap"),
      Math.PI / 2,
      60,
    );
    expect(rockHit).toMatchObject({
      kind: "asteroid",
      targetId: "rock-1",
      distanceM: 8,
    });

    // Fire a rifle in EVA: impact records kind "asteroid" with scrubbed targetId "" and imparts -X recoil!
    ctx.db.inventoryItem.insert({
      id: "cap-rifle",
      characterId: "cap",
      definitionId: "rifle",
      containerId: "",
      equipmentSlot: "hand",
      x: 0,
      y: 0,
      rotated: false,
    });
    setAim(ctx, { active: true, angle: Math.PI / 2 });
    const massBefore = ctx.db.evaSuit.characterId.find("cap").massKg;
    fire(ctx, {
      itemId: "cap-rifle",
      expectedRevision: 0n,
      operationId: "eva-shot-1",
    });
    const impact = ctx.db.combatImpact.characterId.find("cap");
    expect(impact).toMatchObject({
      kind: "asteroid",
      targetId: "",
      damage: 0,
    });
    // Target behind the asteroid took zero damage.
    expect(ctx.db.characterVitals.characterId.find("target")).toBeUndefined();
    // Recoil pushed cap in -X by (shotCost * 2.5) / massKg.
    const afterShot = ctx.db.evaBody.characterId.find("cap");
    expect(afterShot.vx).toBeCloseTo(-(10 * 2.5) / massBefore, 6);
    expect(afterShot.vy).toBeCloseTo(0, 6);

    // Melee weapon in EVA applies zero recoil.
    ctx.db.inventoryItem.id.update({
      ...ctx.db.inventoryItem.id.find("cap-rifle"),
      equipmentSlot: "",
    });
    ctx.db.inventoryItem.insert({
      id: "cap-baton",
      characterId: "cap",
      definitionId: "baton",
      containerId: "",
      equipmentSlot: "hand",
      x: 0,
      y: 0,
      rotated: false,
    });
    const vxAfterRifle = afterShot.vx;
    setAim(ctx, { active: true, angle: Math.PI / 2 });
    fire(ctx, {
      itemId: "cap-baton",
      expectedRevision: 0n,
      operationId: "eva-melee-1",
    });
    expect(ctx.db.evaBody.characterId.find("cap").vx).toBe(vxAfterRifle);
  });
});
