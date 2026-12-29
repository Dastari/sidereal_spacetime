import { beforeEach, expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { evaBodyBlocked, worldToShip } from "@sidereal/sim/eva";
import { evaBodyModel } from "@sidereal/sim/structure/skin";
import { WALK_SPEED_MPS } from "@sidereal/sim";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { gateParts, gateToWorld } from "@sidereal/sim/jump-gate";
import { DEFAULT_JUMP_GATE_SPEC } from "@sidereal/sim/transit-gate";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { visibleActiveEffects } from "./item-effects";
import { stationPeopleSeenFromSpace } from "./station-outside";
import { characterTargets } from "./combat-damage";
import { resolveShotImpact } from "./combat-impact";
import {
  currentInteriorCrew,
  visibleBodiesToDraw,
  visibleInteriorBodies,
} from "./construction-passenger-views";
import {
  distanceToStation,
  ownStationRole,
  ownStationVisit,
  placeInStationRoom,
  placeOnStation,
  stationToWorld,
  stepStationActor,
  stepStations,
  visibleStations,
  wakeOnStation,
  writeStation,
} from "./station-plan-host";
import { stationContact } from "./station-hull";
import { fillPlaces, placedContext } from "./character-place";
import {
  stationCargo,
  stationPlace,
  stationPlaceOf,
  stationReach,
  stationSight,
} from "./station-visit";
import { setCrouch } from "./crew-stance";
import { releaseForDeath, respawnCharacter } from "./character-death";
import { canReachOnDeck } from "@sidereal/sim/construction-collision";
import { stationHeadroom } from "@sidereal/sim/station-walk";

function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    iter: () => [...rows.values()],
    count: () => BigInt(rows.size),
    insert: (r: any) => (rows.set(keyOf(r[primary]), r), r),
    [primary]: {
      find: (id: any) => rows.get(keyOf(id)),
      update: (r: any) => rows.set(keyOf(r[primary]), r),
      delete: (id: any) => rows.delete(keyOf(id)),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) =>
        [...rows.values()].filter((r) => keyOf(r[column]) === keyOf(v)),
    };
  return t;
}
const keyOf = (v: any) => (v?.toHexString ? v.toHexString() : v);
const owners = ["1", "2", "3"].map((n) => Identity.fromString(n.repeat(64)));
let db: any, ctx: any, uuid: number;
const as = (n: number) => ({ ...ctx, sender: owners[n] });

beforeEach(() => {
  uuid = 0;
  db = {
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    worldAdmission: table("characterId", { by_owner: "owner" }),
    worldSystem: table("id"),
    shipWorldMotion: table("shipId", { by_system: "systemId" }),
    authSession: table("connectionId", { by_owner: "owner" }),
    retiredIdentity: table("source"),
    constructionPilotSeat: table("characterId"),
    couchSeat: table("characterId"),
    station: table("shipId"),
    stationDelivery: table("id"),
    stationPlanHost: table("stationId", { by_system: "systemId" }),
    transitGateStructure: table("gateId", { by_system: "systemId" }),
    stationHatch: table("key", { by_station: "stationId" }),
    stationBerthClaim: Object.assign(table("berthKey"), {
      shipId: { find: () => undefined },
    }),
    stationVisit: table("characterId", { by_station: "stationId" }),
    stationTester: table("owner"),
    stationDoorState: table("id", { by_station: "stationId" }),
    // Nobody is in the drone arena here.
    droneArena: table("arenaId"),
    arenaFighter: table("characterId"),
    stationLiftState: table("id", { by_station: "stationId" }),
    stationGateState: table("id", { by_station: "stationId" }),
    stationRoomFight: table("id", { by_station: "stationId" }),
    constructionLocation: table("characterId", { by_instance: "instanceId" }),
    constructionFlightBinding: table("shipId"),
    constructionInstance: table("id"),
    characterVitals: table("characterId"),
    evaBody: table("characterId"),
    input: table("characterId"),
    combatAim: table("characterId"),
    crewStance: table("characterId", { by_ship: "shipId" }),
    crewCarry: table("characterId"),
    evaAirlockCycle: table("characterId"),
    evaSuit: table("characterId"),
    rescueSuit: table("characterId"),
    constructionPassengerVisit: table("characterId"),
    placedGear: table("id", { by_owner: "owner", by_ship: "shipId" }),
    inventoryItem: table("id", { by_character: "characterId" }),
    inventoryContainer: table("id", { by_character: "characterId" }),
    lifecycleOutbox: table("id"),
    objectLifecycle: table("objectId"),
    lifecycleEvent: table("eventId"),
    activeCharacterSession: table("owner"),
  };
  ctx = {
    db,
    sender: owners[0],
    timestamp: { microsSinceUnixEpoch: 1n },
    newUuidV4: () => "uuid-" + ++uuid,
  };
  db.stationPlanHost.insert({
    stationId: "keystone",
    planId: "keystone",
    planRevision: 3,
    systemId: "sol",
    name: "Keystone",
    factionId: "f",
    x: 1000,
    y: 500,
    heading: Math.PI / 2,
    stage: "testers",
    revision: 1n,
    updatedMicros: 1n,
  });
  owners.forEach((owner, n) => {
    db.character.insert({
      id: "c" + n,
      owner,
      name: "C" + n,
      shipId: "ship" + n,
      localX: 1,
      localY: 2,
      connected: true,
      sprinting: false,
    });
    db.worldAdmission.insert({ characterId: "c" + n, systemId: "sol" });
    db.constructionLocation.insert({
      characterId: "c" + n,
      instanceId: "ship" + n,
    });
  });
});
const put = (n: number, x: number, y: number, deck = 2) =>
  placeOnStation(ctx, "c" + n, "keystone", { deck, x, y });
/** One world step: doors look at the people before anybody walks. */
const tick = () => {
  ctx.timestamp.microsSinceUnixEpoch += 50_000n;
  stepStations(ctx);
};
const walk = (n: number, dx: number, dy: number, steps: number) => {
  for (let i = 0; i < steps; i++) {
    tick();
    stepStationActor(
      ctx,
      db.character.id.find("c" + n),
      { dx, dy, sprint: false },
      0.05,
    );
  }
  const { localX, localY } = db.character.id.find("c" + n);
  return [localX, localY];
};
const seenBy = (n: number) =>
  visibleInteriorBodies(as(n))!
    .bodies.map(({ body }: any) => body.id)
    .sort();
const door = (id: string) => KEYSTONE_PLAN.doors.find((d) => d.id === id)!.at;

test("opening a station waits for ships and spacewalkers who could not see its walls", () => {
  const host = db.stationPlanHost.stationId.find("keystone"),
    publish = () => writeStation(ctx, { ...host, stage: "public" }),
    [x, y] = stationToWorld(host, { x: 134, y: 82 });
  db.worldSystem.insert({ id: host.systemId });
  db.ship = table("id");
  db.ship.insert({ id: "ship0", owner: owners[0] });
  db.shipWorldMotion.insert({ shipId: "ship0", systemId: host.systemId, x, y });
  expect(publish).toThrow(/ship is in the way/);
  expect(() =>
    writeStation(ctx, { ...host, stationId: "another", stage: "public" }),
  ).toThrow(/ship is in the way/);
  db.shipWorldMotion.shipId.update({
    shipId: "ship0",
    systemId: host.systemId,
    x: host.x + 500,
    y,
  });
  db.evaBody.insert({
    characterId: "c1",
    owner: owners[1],
    systemId: host.systemId,
    x,
    y,
  });
  expect(publish).toThrow(/spacewalker is in the way/);
  expect(db.stationPlanHost.stationId.find("keystone")).toEqual(host);
  db.evaBody.characterId.delete("c1");
  publish();
  expect(db.stationPlanHost.stationId.find("keystone")).toMatchObject({
    stage: "public",
    revision: 2n,
  });
});

test("moves a person from ship to station and remembers the way back", () => {
  expect(put(0, 134, 70)).toBe(true);
  expect(db.character.id.find("c0")).toMatchObject({
    shipId: "keystone",
    localX: 134,
    localY: 70,
  });
  expect(db.constructionLocation.characterId.find("c0")).toBeUndefined();
  expect(ownStationVisit(as(0))).toEqual([
    {
      characterId: "c0",
      stationId: "keystone",
      visitId: "uuid-1",
      deck: 2,
      z: 0,
      linkId: "",
      hangarId: "",
      returnShipId: "ship0",
      revision: 1n,
    },
  ]);
  // Up to the gallery: same visit, next revision, 5 m higher.
  expect(put(0, 134, 57, 3)).toBe(true);
  expect(db.stationVisit.characterId.find("c0")).toMatchObject({
    deck: 3,
    z: 5,
    returnShipId: "ship0",
    returnX: 1,
    revision: 2n,
  });
});

test("tells only staff who are on the station that they are staff", () => {
  db.stationTester.insert({ owner: owners[0], addedMicros: 1n });
  expect(ownStationRole(as(0))).toEqual([]);
  put(0, 134, 70);
  put(1, 130, 70);
  expect(ownStationRole(as(0))).toEqual([
    { characterId: "c0", stationId: "keystone", role: "staff" },
  ]);
  expect(ownStationRole(as(1))).toEqual([]);
});

test("does not stand two people in one spot or anybody in a wall", () => {
  put(0, 134, 70);
  put(1, 134, 70);
  const [a, b] = ["c0", "c1"].map((id) => db.character.id.find(id));
  expect(Math.hypot(a.localX - b.localX, a.localY - b.localY)).toBeGreaterThan(
    0.7,
  );
  expect(placeOnStation(ctx, "c2", "keystone", { deck: 2, x: 210, y: 5 })).toBe(
    false,
  );
  expect(db.character.id.find("c2").shipId).toBe("ship2");
});

test("walks at ship speed, through a door and not through a wall", () => {
  const [x, y] = door("atrium--lobby");
  put(0, x, y + 6);
  const [, after] = walk(0, 0, -1, 20);
  expect(y + 6 - after!).toBeCloseTo(WALK_SPEED_MPS, 6);
  expect(walk(0, 0, -1, 60)[1]).toBeLessThan(y - 2);
  put(1, 118, 70);
  expect(walk(1, -1, 0, 80)[0]).toBeGreaterThan(116.3);
});

test("shows people only in rooms in view", () => {
  put(0, 134, 70);
  put(1, 140, 72);
  put(2, 134, 56);
  expect(seenBy(0)).toEqual(["c0", "c1"]);
  expect(seenBy(2)).toEqual(["c2"]);
  // At the lobby door it opens, and both sides see each other.
  const [x, y] = door("atrium--lobby");
  put(2, x, y - 1);
  tick();
  expect(seenBy(2)).toContain("c0");
  // From the gallery you look down into the Atrium, with the right deck.
  put(2, 134, 57, 3);
  const low = visibleInteriorBodies(as(2))!.bodies.find(
    ({ body }: any) => body.id === "c0",
  )!;
  expect(low.location.deckId).toBe(stationDeckId("keystone", 2));
  expect(low.standingElevationM).toBe(0);
});

test("shots hit people on the same deck and stop at walls", () => {
  put(0, 134, 70);
  put(1, 140, 70);
  put(2, 134, 57, 3);
  const actor = db.character.id.find("c0");
  expect(characterTargets(ctx, actor).map(({ id }) => id)).toEqual(["c1"]);
  expect(resolveShotImpact(ctx, actor, Math.PI / 2, 60)).toMatchObject({
    kind: "character",
    targetId: "c1",
  });
  const west = resolveShotImpact(ctx, actor, Math.PI, 60);
  expect(west.kind).toBe("wall");
});

test("answers where a person is and what is in reach", () => {
  put(0, 134, 70);
  const place = stationPlaceOf(ctx, "c0")!;
  expect(place).toMatchObject({ room: "atrium", deck: 2, elevationM: 0 });
  expect(stationReach(ctx, place, { deck: 2, x: 135, y: 70 }, 1.8)).toBe(true);
  expect(stationReach(ctx, place, { deck: 3, x: 135, y: 70 }, 1.8)).toBe(false);
  expect(stationReach(ctx, place, { deck: 2, x: 137, y: 70 }, 1.8)).toBe(false);
  expect(stationSight(ctx, place).sees({ deck: 2, x: 130, y: 30 })).toBe(false);
  expect(stationPlaceOf(ctx, "c1")).toBeUndefined();
  expect(placeInStationRoom(ctx, "c0", "keystone", "arena")).toBe(true);
  expect(stationPlaceOf(ctx, "c0")!.room).toBe("arena");
  wakeOnStation(ctx, "c0");
  expect(stationPlaceOf(ctx, "c0")!.room).toBe("medical");
});

test("hides a station until its stage allows it, and measures the way to it", () => {
  expect(visibleStations(as(0))).toEqual([]);
  db.stationTester.insert({ owner: owners[0], addedMicros: 1n });
  db.stationDelivery.insert({
    id: JSON.stringify(["keystone", "supply"]),
    route: "supply",
    lastRaid: 10n,
    previousRaid: 0n,
    goods: "private",
  });
  expect(visibleStations(as(0))[0]?.routes).toEqual([
    { route: "supply", lastRaid: 10n, previousRaid: 0n },
  ]);
  expect(visibleStations(as(1))).toEqual([]);
  const host = db.stationPlanHost.stationId.find("keystone");
  db.stationPlanHost.stationId.update({ ...host, stage: "off" });
  expect(visibleStations(as(0))).toEqual([]);
  db.stationPlanHost.stationId.update({ ...host, stage: "public" });
  expect(visibleStations(as(1))).toHaveLength(1);
  // Turned by 90 degrees: the plan's +x is world +y.
  expect(distanceToStation(db, host, { x: 1000, y: 500 })).toBeCloseTo(0);
  expect(distanceToStation(db, host, { x: 1000, y: 473 })).toBeCloseTo(10);
  expect(distanceToStation(db, host, { x: 900, y: 600 })).toBe(0);
});

test("is a wall to a spacewalker who knows it and nothing to a stranger", () => {
  db.stationTester.insert({ owner: owners[0] });
  const host = db.stationPlanHost.stationId.find("keystone"),
    // Drifting west into the outer wall of the station hall.
    [x, y] = stationToWorld(host, { x: 220.1, y: 80 }),
    [toX, toY] = stationToWorld(host, { x: 218.1, y: 80 }),
    body = { x, y, vx: toX - x, vy: toY - y, heading: 0, omega: 0 };
  const contact = stationContact(db, owners[0]!, "sol", body)!;
  expect(contact.impactSpeed).toBeCloseTo(2);
  expect(
    Math.hypot(contact.body.x - host.x, contact.body.y - host.y),
  ).toBeGreaterThan(Math.hypot(x - host.x, y - host.y));
  expect(stationContact(db, owners[1]!, "sol", body)).toBeUndefined();
  expect(stationContact(db, owners[0]!, "vega", body)).toBeUndefined();
});

test("stops a spacewalker at the platform of a gun, and leaves the space beside it open (#1739)", () => {
  db.stationTester.insert({ owner: owners[0] });
  const host = db.stationPlanHost.stationId.find("keystone"),
    { at } = KEYSTONE_PLAN.outside!.find(({ mount }) => !!mount)!,
    // This far from the middle of the platform, on the way to it at 2 m/s.
    meet = (gapM: number) => {
      const [x, y] = stationToWorld(host, { x: at[0] + gapM, y: at[1] }),
        [toX, toY] = stationToWorld(host, { x: at[0] + gapM - 2, y: at[1] });
      return stationContact(db, owners[0]!, "sol", {
        ...{ x, y, vx: toX - x, vy: toY - y, heading: 0, omega: 0 },
      });
    };
  const contact = meet(4.5)!,
    [mx, my] = stationToWorld(host, { x: at[0], y: at[1] });
  // Its edge has twelve sides, so the way in is not quite square to it.
  expect(contact.impactSpeed).toBeGreaterThan(1.9);
  expect(Math.hypot(contact.body.x - mx, contact.body.y - my)).toBeGreaterThan(
    4.6,
  );
  expect(meet(6)).toBeUndefined();
});

test("a platform cannot push a suit into the engine of the Bastion at L1", () => {
  db.stationTester.insert({ owner: owners[0] });
  const host = db.stationPlanHost.stationId.find("keystone");
  const hull = evaBodyModel(
    prefabById("fed.l.bastion-plan")!,
    defaultPrefabComponentCatalog(),
  );
  const [sx, sy] = stationToWorld(host, { x: 236, y: 125 });
  const pose = {
    x: sx,
    y: sy,
    heading: host.heading + Math.PI,
    vx: 0,
    vy: 0,
    omega: 0,
  };
  const blocks = (x: number, y: number) =>
    evaBodyBlocked(hull, worldToShip(pose, [x, y]), new Set());
  const [x, y] = stationToWorld(host, { x: 231.5, y: 154.25 });
  const start = { x, y, vx: 0, vy: 0, heading: 0, omega: 0 };
  const contact = stationContact(db, owners[0]!, "sol", start, start, blocks)!;
  expect(blocks(contact.body.x, contact.body.y)).toBe(false);
  expect(stationContact(db, owners[0]!, "sol", contact.body)).toBeUndefined();
  expect(contact.impactSpeed).toBe(0);
});

/** Flies at something for a while, as the world moves a body, and says where that ends. */
const flyAt = (from: number[], to: number[], seconds: number) => {
  const length = Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!),
    [vx, vy] = [0, 1].map((i) => ((to[i]! - from[i]!) / length) * 2);
  let body: any = { x: from[0], y: from[1], heading: 0, omega: 0 };
  for (let tick = 0; tick < seconds * 20; tick++) {
    body = { ...body, x: body.x + vx! / 20, y: body.y + vy! / 20, vx, vy };
    body = stationContact(db, owners[0]!, "sol", body)?.body ?? body;
  }
  return [body.x, body.y] as [number, number];
};

test("stops a spacewalker at the strut of a gun, and in its corner with the wall nobody is caught", () => {
  db.stationTester.insert({ owner: owners[0] });
  const host = db.stationPlanHost.stationId.find("keystone"),
    { at, mount } = KEYSTONE_PLAN.outside!.find(({ mount }) => !!mount)!,
    length = Math.hypot(at[0] - mount![0], at[1] - mount![1]),
    [ux, uy] = [(at[0] - mount![0]) / length, (at[1] - mount![1]) / length],
    /** Metres from the wall along the strut, and beside it. */
    place = (along: number, side: number) =>
      stationToWorld(host, {
        x: mount![0] + ux * along - uy * side,
        y: mount![1] + uy * along + ux * side,
      }),
    sideOf = ([x, y]: [number, number]) => {
      const [ax, ay] = place(0, 0),
        [bx, by] = place(0, 1);
      return (x - ax) * (bx - ax) + (y - ay) * (by - ay);
    };
  for (const side of [1, -1]) {
    const met = flyAt(place(9, 8 * side), place(9, -8 * side), 8);
    expect(sideOf(met) * side).toBeGreaterThan(1.5);
    // Into the corner of strut and wall for a while, and out again the way they came.
    const from = place(9, 6 * side),
      corner = flyAt(from, place(0, 0), 10);
    expect(sideOf(corner) * side).toBeGreaterThan(1.5);
    const free = flyAt(corner, from, 6);
    expect(
      Math.hypot(free[0] - corner[0], free[1] - corner[1]),
    ).toBeGreaterThan(5);
  }
});

test("stops a spacewalker at a jump gate and at its posts, and leaves the way through it open", () => {
  for (const [lookId, look] of Object.entries(GATE_LOOKS)) {
    const pose = { x: 9000, y: 0, heading: 0.7 };
    db.transitGateStructure.insert({
      ...{ gateId: "gate", systemId: "sol", ...pose },
      specJson: JSON.stringify({ ...DEFAULT_JUMP_GATE_SPEC, look: lookId }),
    });
    for (const part of gateParts("gate", look, pose))
      db.stationPlanHost.insert({
        ...{ systemId: "sol", stage: "public", revision: 1n, ...part },
      });
    const to = (x: number, y: number) => {
      const { x: wx, y: wy } = gateToWorld(pose, [x, y]);
      return [wx, wy];
    };
    const along = (a: number[], b: number[]) =>
      flyAt(a, b, (Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) / 2) | 0);
    const gapM = (a: number[], b: number[]) =>
      Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
    for (const [x, y] of look.posts)
      for (const side of [x, -x])
        expect(
          gapM(along(to(side, y - 9), to(side, y + 9)), to(side, y + 9)),
          `${lookId}: post at ${side}, ${y}`,
        ).toBeGreaterThan(8);
    // From the way at the solid parts beside it.
    for (const x of [-60, 60])
      expect(gapM(along(to(0, 2), to(x, 2)), to(x, 2)), lookId).toBeGreaterThan(
        15,
      );
    expect(gapM(along(to(9, -40), to(9, 40)), to(9, 40)), lookId).toBeLessThan(
      2,
    );
  }
});

test("shows people behind open glass to a ship nearby, and nobody else", () => {
  const host = db.stationPlanHost.stationId.find("keystone");
  db.worldSystem.insert({ id: "sol" });
  owners.forEach((owner, n) => {
    const admission = db.worldAdmission.characterId.find("c" + n);
    db.worldAdmission.insert({ ...admission, owner, shipId: "ship" + n });
    db.authSession.insert({ connectionId: "s" + n, owner, game: true });
  });
  /** Puts the ship of the third character at a point of the station plan. */
  const fly = (x: number, y: number) => {
    const [wx, wy] = stationToWorld(host, { x, y });
    db.shipWorldMotion.insert({
      shipId: "ship2",
      systemId: "sol",
      x: wx,
      y: wy,
    });
  };
  const seen = () =>
    currentInteriorCrew(as(2))
      .map(({ characterId, shipId }: any) => [characterId, shipId])
      .sort();
  // The viewer sits in a ship without a walking deck of its own.
  db.constructionLocation.characterId.delete("c2");
  db.stationTester.insert({ owner: owners[2] });
  put(0, 100, 134); // the Wharf
  put(1, 90, 116); // EVA & lockers: behind a door of the arrivals hall
  fly(100, 170);
  expect(seen()).toEqual([["c0", "keystone"]]);
  // Standing near the glass outside is not being inside: nothing to touch.
  expect(visibleInteriorBodies(as(2))).toBeUndefined();
  db.activeEffect = table("id", { by_target: "targetId", by_arena: "arenaId" });
  for (const targetId of ["c0", "c1"])
    for (const effect of ["arrival", "shield"])
      db.activeEffect.insert({
        id: targetId + "|" + effect,
        targetId,
        effect,
        startedMicros: 0n,
        untilMicros: 1750000n,
      });
  const beams = () =>
    visibleActiveEffects(
      as(2),
      undefined,
      [],
      stationPeopleSeenFromSpace(as(2)),
    );
  expect(beams()).toMatchObject([{ targetId: "c0", effect: "arrival" }]);
  fly(100, 200);
  expect(seen()).toEqual([]);
  expect(beams()).toEqual([]);
  fly(100, 170);
  // Into the arrivals hall: it shows through its windows on the Wharf.
  db.stationVisit.characterId.delete("c0");
  put(0, 134, 118);
  expect(seen()).toEqual([["c0", "keystone"]]);
  // Security desk, shops and hotel never show, however near the ship is.
  for (const [x, y, deck] of [
    [119, 103, 2],
    [92, 96, 2],
    [190, 117, 3],
    [94, 45, 3],
  ] as const) {
    db.stationVisit.characterId.delete("c0");
    expect(put(0, x, y, deck)).toBe(true);
    for (const at of [
      [100, 150],
      [230, 117],
      [94, -10],
      [40, 84],
    ] as const) {
      fly(at[0], at[1]);
      expect(seen()).toEqual([]);
    }
  }
  // The staff control room over the hangars: the person, and nothing else.
  db.stationVisit.characterId.delete("c0");
  put(0, 66, 90, 3);
  fly(40, 84);
  expect(visibleBodiesToDraw(as(2))!.bodies).toHaveLength(1);
  expect(seen()).toEqual([["c0", "keystone"]]);
  // A stranger is told nothing while the station is not public.
  db.stationTester.owner.delete(owners[2]);
  expect(seen()).toEqual([]);
});

test("views read a position only when somebody else or a thing is there", () => {
  db.characterPlace = table("id", { by_ship: "shipId", by_owner: "owner" });
  fillPlaces(db);
  put(0, 118, 131);
  expect(db.characterPlace.id.find("c0").shipId).toBe("keystone");
  let reads = 0;
  const { find } = db.character.id;
  // As in the game: every read of the row that changes at each step counts.
  const watching = {
    ...db,
    character: {
      ...db.character,
      id: { find: (id: string) => (reads++, find(id)) },
    },
  };
  const view = (n: number) => placedContext({ ...as(n), db: watching });
  const actor = view(0).db.character.id.find("c0")!,
    place = stationPlace(view(0), actor)!;
  expect(place.deckId).toBe(stationDeckId("keystone", 2));
  expect(stationCargo(view(0), actor)!.visit.instanceId).toBe("keystone");
  // Alone on the station, and from a ship far away: nobody's position.
  expect(visibleInteriorBodies(view(0))!.bodies).toHaveLength(1);
  db.constructionLocation.characterId.delete("c1");
  visibleBodiesToDraw(view(1));
  expect(reads).toBe(0);
  put(1, 121, 131);
  expect(visibleInteriorBodies(view(0))!.bodies).toHaveLength(2);
  expect(reads).toBeGreaterThan(0);
  expect([place.x, place.y, place.room]).toEqual([118, 131, "wharf"]);
});

test("down the Atrium stair with a hand on the rail, and out of a wall that is there after an update (#2252)", () => {
  // The upper half of the stair; it comes down towards -y.
  expect(put(0, 118, 72, 3)).toBe(true);
  expect(db.stationVisit.characterId.find("c0")).toMatchObject({
    deck: 3,
    linkId: "l1-stair-1",
    z: 4.5,
  });
  expect(put(1, 118, 72, 2)).toBe(true);
  expect(db.stationVisit.characterId.find("c1")).toMatchObject({
    deck: 2,
    linkId: "",
    z: 0,
  });
  expect(db.character.id.find("c1")).toMatchObject({ localX: 118, localY: 72 });
  const step = (dx: number, dy: number) =>
    stepStationActor(
      as(0),
      db.character.id.find("c0"),
      { dx, dy, sprint: false },
      0.05,
    );
  for (let n = 0; n < 20; n++) step(-1, 0);
  for (let n = 0; n < 100; n++) step(-0.3, -1);
  expect(db.stationVisit.characterId.find("c0").deck).toBe(2);
  expect(db.character.id.find("c0").localY).toBeLessThan(62);

  // Where the old stair left people: 6 cm inside the wall of the lower deck.
  db.character.id.update({
    ...db.character.id.find("c0"),
    ...{ localX: 116.36, localY: 67.94 },
  });
  const visit = db.stationVisit.characterId.find("c0");
  db.stationVisit.characterId.update({ ...visit, linkId: "l1-stair-1" });
  for (let n = 0; n < 40; n++) step(0, -1);
  const { localX, localY } = db.character.id.find("c0");
  expect(localY).toBeLessThan(63);
  expect(localX).toBeLessThan(116.6);
});

test("losing crouch or dying under stairs on nelcynda@3 never traps or passes through low steps, and crouched reach uses the crouched frame", () => {
  // Nelcynda has two stairs and no medical room, so respawn without a docked ship wakes in place.
  db.stationPlanHost.insert({
    stationId: "nelcynda",
    planId: "nelcynda",
    planRevision: 3,
    systemId: "sol",
    name: "Nelcynda",
    factionId: "f",
    x: 2000,
    y: 500,
    heading: 0,
    stage: "public",
    revision: 1n,
    updatedMicros: 1n,
  });
  // Place c0 on Nelcynda deck 1 (pit), crouch, and move under pit-stair into crouch-only clearance.
  expect(placeOnStation(ctx, "c0", "nelcynda", { deck: 1, x: 19, y: 18 })).toBe(
    true,
  );
  setCrouch(as(0), { crouched: true });
  db.character.id.update({
    ...db.character.id.find("c0"),
    localX: 19,
    localY: 20.686,
  });
  // Death and in-place respawn keep c0 crouched until clear of the low steps.
  db.characterVitals.insert({
    characterId: "c0",
    health: 0,
    maxHealth: 100,
    state: "dead",
    lastDamageMicros: 1n,
    downedUntilMicros: 1n,
    checkpointMicros: 1n,
  });
  releaseForDeath(ctx, "c0", false);
  expect(db.crewStance.characterId.find("c0")?.crouched).toBe(true);
  expect(respawnCharacter(ctx, "c0")).toBe(true);
  expect(db.crewStance.characterId.find("c0")?.crouched).toBe(true);
  expect(db.characterVitals.characterId.find("c0")?.state).toBe("active");
  // Even if crewStance is forcibly stripped while under the low steps, walking
  // north cannot pass through the solid low steps and walking south escapes cleanly.
  for (const startY of [20.686, 20.05]) {
    db.crewStance.characterId.delete("c0");
    db.character.id.update({
      ...db.character.id.find("c0"),
      localX: 19,
      localY: startY,
    });
    for (let i = 0; i < 30; i++)
      stepStationActor(
        ctx,
        db.character.id.find("c0"),
        { dx: 0, dy: 1, sprint: false },
        0.05,
      );
    expect(db.stationVisit.characterId.find("c0").linkId).toBe("");
    expect(db.character.id.find("c0").localY).toBeLessThan(21.5);
    expect(db.crewStance.characterId.find("c0")?.crouched).toBe(true);
    for (let i = 0; i < 30; i++)
      stepStationActor(
        ctx,
        db.character.id.find("c0"),
        { dx: 0, dy: -1, sprint: false },
        0.05,
      );
    expect(db.character.id.find("c0").localY).toBeLessThan(19);
    // Once clear of the low steps, standing up succeeds.
    setCrouch(as(0), { crouched: false });
    expect(db.crewStance.characterId.find("c0")?.crouched ?? false).toBe(false);
  }

  // Crouched reach and ground-item cargo frame under Keystone l1-stair-1 use the crouched frame.
  expect(put(1, 118, 70, 2)).toBe(true);
  setCrouch(as(1), { crouched: true });
  db.character.id.update({
    ...db.character.id.find("c1"),
    localX: 118,
    localY: 67.8,
  });
  const place = stationPlaceOf(ctx, "c1")!;
  expect(stationReach(ctx, place, { deck: 2, x: 118, y: 66.5 }, 2.5)).toBe(
    true,
  );
  const cargo = stationCargo(ctx, db.character.id.find("c1"))!;
  expect(
    canReachOnDeck(
      cargo.geometry.frame,
      { shipId: "keystone", deckId: place.deckId, position: [118, 67.8] },
      { shipId: "keystone", deckId: place.deckId, position: [118, 66.5] },
      2.5,
    ),
  ).toBe(true);
});

test("wakeOnStation and escapeLowStairs never cross walls or leave someone standing in crouch-only clearance", () => {
  db.stationPlanHost.insert({
    stationId: "nelcynda",
    planId: "nelcynda",
    planRevision: 3,
    systemId: "sol",
    name: "Nelcynda",
    factionId: "f",
    x: 2000,
    y: 500,
    heading: 0,
    stage: "public",
    revision: 1n,
    updatedMicros: 1n,
  });

  // Rule 1: Nelcynda quay (30.5, 25.25) lies under the lowest steps of lookout-stair
  // beside the wall to store (behind staff door walk--store). wakeOnStation must stay
  // in quay on a reachable spot — never jump through the wall into store.
  expect(placeOnStation(ctx, "c0", "nelcynda", { deck: 2, x: 33, y: 26 })).toBe(
    true,
  );
  db.character.id.update({
    ...db.character.id.find("c0"),
    localX: 30.5,
    localY: 25.25,
  });
  wakeOnStation(ctx, "c0");
  const woke = stationPlaceOf(ctx, "c0")!;
  expect(woke.room).toBe("quay");
  expect(
    stationHeadroom(stationPlace(ctx, db.character.id.find("c0"))!.station, {
      deck: woke.deck,
      x: db.character.id.find("c0").localX,
      y: db.character.id.find("c0").localY,
    }),
  ).toBe(true);

  // When no spot in the same room is reachable on foot (e.g. wedged in a wall),
  // wakeOnStation falls back to the station's ordinary clinic/arrival room, never store.
  db.character.id.update({
    ...db.character.id.find("c0"),
    localX: 30.5,
    localY: 25.0,
  });
  wakeOnStation(ctx, "c0");
  expect(stationPlaceOf(ctx, "c0")!.room).toBe("clinic");

  // Rule 2: escapeLowStairs on nelcynda pit (17.90, 20.50) stays in pit and
  // either lands on standing headroom or keeps the character crouched.
  expect(placeOnStation(ctx, "c0", "nelcynda", { deck: 1, x: 19, y: 18 })).toBe(
    true,
  );
  db.crewStance.characterId.delete("c0");
  db.character.id.update({
    ...db.character.id.find("c0"),
    localX: 17.9,
    localY: 20.5,
  });
  stepStationActor(
    ctx,
    db.character.id.find("c0"),
    { dx: 0, dy: 0, sprint: false },
    0.05,
  );
  const escaped = db.character.id.find("c0");
  const escapedPlace = stationPlace(ctx, escaped)!;
  expect(stationPlaceOf(ctx, "c0")!.room).toBe("pit");
  expect(
    stationHeadroom(escapedPlace.station, {
      deck: escapedPlace.deck,
      x: escaped.localX,
      y: escaped.localY,
    }) || !!db.crewStance.characterId.find("c0")?.crouched,
  ).toBe(true);
});
