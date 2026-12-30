import { lockAdvice } from "./station-lock-advice";
import { beforeEach, expect, test, vi } from "vitest";
import {
  ownLockPanel,
  operateLock,
  stepLockPanels,
  useLockReader,
} from "./station-locks";
import { stepLockWork } from "./station-lock-work";
import {
  issuePass,
  learnCode,
  rememberTerminal,
  savedCode,
  validPass,
} from "./station-lock-rights";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import {
  readGroundPlacement,
  writeGroundPlacement,
} from "@sidereal/sim/ground-placement";
import {
  stationDeckId,
  stationStructure,
} from "@sidereal/sim/station-structure";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { VISITOR_ROUNDS } from "@sidereal/content/station-rounds";
import { visitorNow } from "@sidereal/sim/station-visitors";
import { visibleInteriorBodies } from "./construction-passenger-views";
import {
  placeOnStation,
  stepStationActor,
  stepStations,
} from "./station-plan-host";
import { stationPlaceOf, stationReach } from "./station-visit";
import {
  callLift,
  closeGate,
  lockDoor,
  noteStationFight,
  pressDoor,
  sendGoods,
  stepStationWaysFor,
  visibleStationDoors,
  visibleStationGates,
  visibleStationLifts,
} from "./station-ways";

function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    iter: () => [...rows.values()],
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
let db: any, ctx: any;
const as = (n: number) => ({ ...ctx, sender: owners[n] });

beforeEach(() => {
  let uuid = 0;
  const byStation = { by_station: "stationId" };
  db = {
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    stationPlanHost: table("stationId", { by_system: "systemId" }),
    stationVisit: table("characterId", byStation),
    stationTester: table("owner"),
    lockFocus: table("characterId"),
    stationDoorState: table("id", byStation),
    stationLiftState: table("id", byStation),
    stationGateState: table("id", byStation),
    stationRoomFight: table("id", byStation),
    // Nobody is in the drone arena here.
    droneArena: table("arenaId"),
    arenaFighter: table("characterId"),
    constructionLocation: table("characterId", { by_instance: "instanceId" }),
    constructionFlightBinding: table("shipId"),
    constructionInstance: table("id"),
    characterVitals: table("characterId"),
    evaBody: table("characterId"),
    input: table("characterId"),
    combatAim: table("characterId"),
    activeCharacterSession: table("owner"),
    inventoryContainer: table("id", { by_ship: "shipId" }),
    storageBinding: table("id"),
  };
  // A second unique column on the same rows.
  db.storageBinding.containerId = {
    find: (id: string) =>
      db.storageBinding.iter().find((r: any) => r.containerId === id),
  };
  ctx = {
    db,
    sender: owners[0],
    timestamp: { microsSinceUnixEpoch: 1_000_000n },
    newUuidV4: () => "uuid-" + ++uuid,
  };
  db.stationPlanHost.insert({
    stationId: "keystone",
    planId: "keystone",
    planRevision: 3,
    systemId: "sol",
    stage: "testers",
  });
  owners.forEach((owner, n) =>
    db.character.insert({
      id: "c" + n,
      owner,
      name: "C" + n,
      shipId: "ship" + n,
      localX: 1,
      localY: 2,
      connected: true,
      sprinting: false,
    }),
  );
});
const put = (n: number, x: number, y: number, deck = 2) => {
  expect(placeOnStation(ctx, "c" + n, "keystone", { deck, x, y })).toBe(true);
};
const tick = (seconds = 0.05) => {
  for (let i = 0; i < Math.round(seconds / 0.05); i++) {
    ctx.timestamp.microsSinceUnixEpoch += 50_000n;
    stepStations(ctx);
  }
};
const at = (n: number) => {
  const { localX: x, localY: y } = db.character.id.find("c" + n);
  const { deck, z, linkId } = db.stationVisit.characterId.find("c" + n);
  return { x, y, deck, z, linkId };
};
/** Walk straight to a point like the world step does. Fails when something is in the way. */
const go = (n: number, x: number, y: number) => {
  for (let i = 0; i < 400; i++) {
    const p = at(n),
      left = Math.hypot(x - p.x, y - p.y);
    if (left < 0.02) return;
    tick();
    const part = Math.min(1, left / 0.24);
    stepStationActor(
      ctx,
      db.character.id.find("c" + n),
      {
        dx: ((x - p.x) / left) * part,
        dy: ((y - p.y) / left) * part,
        sprint: false,
      },
      0.05,
    );
  }
  throw Error(`c${n} is stuck at ${JSON.stringify(at(n))}`);
};
const until = (done: () => boolean, seconds = 40) => {
  for (let i = 0; i < seconds * 20 && !done(); i++) tick();
  expect(done()).toBe(true);
};
const seenBy = (n: number) =>
  visibleInteriorBodies(as(n))!
    .bodies.map(({ body }: any) => body.id)
    .sort();
const ways = () => stationWaysOf(stationStructure("keystone", 3)!);
const ctxOf = (owner: string) => ({ ...ctx, sender: owner });
const lift = "l1-lift-2",
  lifting = () => db.stationLiftState.id.find("keystone/" + lift);
const staff = (n: number) =>
  db.stationTester.insert({ owner: owners[n], addedMicros: 1n });

test("a visitor walks through a sliding door, up the stair and rides down two decks", () => {
  put(0, 130, 52);
  go(0, 130, 62);
  go(0, 118, 61.5);
  let before = 0,
    halfway = false;
  for (let y = 62; y <= 74; y += 0.24) {
    go(0, 118, y);
    const { z, deck } = at(0);
    expect(z - before).toBeGreaterThanOrEqual(0);
    expect(z - before).toBeLessThan(0.3);
    expect(deck).toBe(z < 2.5 ? 2 : 3);
    halfway ||= z > 1 && z < 4;
    before = z;
  }
  expect(halfway).toBe(true);
  go(0, 113.4, 74);
  expect(at(0)).toMatchObject({ deck: 3, z: 5, linkId: "" });
  go(0, 113.4, 91.4);
  go(0, 114.2, 91.4);
  callLift(as(0), { liftId: lift, deck: 3 });
  go(0, 114.4, 92);
  until(() => lifting().phase === "open");
  go(0, 118, 92);
  expect(at(0).linkId).toBe(lift);
  callLift(as(0), { liftId: lift, deck: 1 });
  until(() => lifting().phase === "open" && lifting().toDeck === 1);
  expect(at(0)).toMatchObject({ deck: 1, z: -5 });
  go(0, 123, 92);
  expect(at(0)).toMatchObject({ deck: 1, z: -5, linkId: "" });
});

test("a rider is hidden from outside, sees nobody outside, and riders see each other", () => {
  put(0, 118, 92);
  put(1, 118.9, 92);
  put(2, 123, 92);
  // A step tells the server that they stand in the cabin.
  go(0, 118.1, 92);
  go(1, 118.9, 92.2);
  until(() => lifting()?.phase === "open");
  expect(seenBy(2)).toEqual(["c0", "c1", "c2"]);
  callLift(as(0), { liftId: lift, deck: 3 });
  until(() => lifting().phase === "moving");
  expect(seenBy(2)).toEqual(["c2"]);
  expect(seenBy(0)).toEqual(["c0", "c1"]);
  expect(visibleStationLifts(as(0)).map((l) => l.liftId)).toEqual([lift]);
  // Walking about in the cabin does not write a height for each step.
  const { z } = at(0);
  go(0, 117.4, 91.6);
  expect(at(0).z).toBe(z);
  until(() => lifting().phase === "open");
  expect(at(0)).toMatchObject({ deck: 3, z: 5 });
  expect(at(1)).toMatchObject({ deck: 3, z: 5 });
});

test("a pause of the server in the middle of a ride only ends the ride", () => {
  put(0, 118, 92);
  go(0, 118.1, 92);
  until(() => lifting()?.phase === "open");
  callLift(as(0), { liftId: lift, deck: 3 });
  until(() => lifting().phase === "moving");
  ctx.timestamp.microsSinceUnixEpoch += 3_600_000_000n;
  tick(2);
  expect(lifting()).toMatchObject({ phase: "open", toDeck: 3 });
  expect(at(0)).toMatchObject({ deck: 3, z: 5 });
  go(0, 113.4, 92);
});

/** A loose crate on deck 2. */
const drop = (id: string, x: number, y: number, deck = 2) => {
  db.inventoryContainer.insert({
    id,
    shipId: "keystone",
    localX: x,
    localY: y,
    parentItemId: "",
    carried: false,
  });
  db.storageBinding.insert({
    id,
    containerId: id,
    placementId: writeGroundPlacement({
      version: 2,
      itemId: id,
      instanceId: "keystone",
      deckId: stationDeckId("keystone", deck),
      elevationM: (deck - 2) * 5,
    }),
  });
};
const lies = (id: string) =>
  readGroundPlacement(db.storageBinding.id.find(id).placementId) as {
    deckId: string;
    elevationM: number;
  };

test("a dropped thing rides along", () => {
  drop("in", 118, 92);
  drop("out", 125, 92);
  put(0, 118, 92);
  go(0, 118.1, 92);
  until(() => lifting()?.phase === "open");
  callLift(as(0), { liftId: lift, deck: 3 });
  until(() => at(0).deck === 3);
  expect(lies("in")).toMatchObject({
    deckId: stationDeckId("keystone", 3),
    elevationM: 5,
  });
  expect(lies("out")).toMatchObject({ deckId: stationDeckId("keystone", 2) });
});

test("a hoist fetches goods and brings them to another deck, never people", () => {
  const hoist = [...ways().shafts.values()].find(
      ({ link, spec }) => link.kind === "hoist" && spec.decks.includes(2),
    )!,
    [x0, y0, x1, y1] = hoist.link.rect,
    { id } = hoist.link;
  drop("goods", (x0 + x1) / 2, (y0 + y1) / 2);
  put(0, 126, 80);
  expect(sendGoods(ctx, "keystone", id, 2, 1)).toBe(true);
  until(() => lies("goods").deckId === stationDeckId("keystone", 1));
  expect(lies("goods")).toMatchObject({ elevationM: -5 });
  expect(sendGoods(ctx, "keystone", id, 1, 2)).toBe(true);
  until(() => lies("goods").deckId === stationDeckId("keystone", 2));
  // The cell rests on deck 2, and the next goods wait on deck 1 for deck 2.
  drop("more", (x0 + x1) / 2, (y0 + y1) / 2, 1);
  expect(sendGoods(ctx, "keystone", id, 1, 2)).toBe(true);
  until(() => lies("more").deckId === stationDeckId("keystone", 2));
  expect(sendGoods(ctx, "keystone", id, 2, 7)).toBe(false);
  expect(sendGoods(ctx, "keystone", lift, 2, 1)).toBe(false);
  expect(() => callLift(as(0), { liftId: id, deck: 1 })).toThrow(/lift/);
});

test("nobody operates a lift, door or gate from afar", () => {
  put(0, 134, 70);
  staff(0);
  expect(() => callLift(as(0), { liftId: lift, deck: 2 })).toThrow(/lift/);
  expect(() => callLift(as(1), { liftId: lift, deck: 2 })).toThrow(/station/);
  put(0, 122, 92);
  expect(() => callLift(as(0), { liftId: lift, deck: 3 })).toThrow(/in the/);
  callLift(as(0), { liftId: lift, deck: 2 });
  expect(() => callLift(as(0), { liftId: "nope", deck: 2 })).toThrow();
  expect(() =>
    lockDoor(as(0), { doorId: "atrium--lobby", locked: true }),
  ).toThrow(/door/);
  const gate = [...ways().gates.keys()][0]!;
  expect(() => closeGate(as(0), { gateId: gate, closed: true })).toThrow(
    /gate/,
  );
  expect(() => pressDoor(as(0), { doorId: "atrium--lobby" })).toThrow(/door/);
});

test("a visiting tester is refused a locked door until returning to staff duty", () => {
  staff(0);
  staff(1);
  put(0, 134, 62);
  put(1, 136, 65);
  tick(6);
  const doorId = "atrium--lobby";
  lockDoor(as(0), { doorId, locked: true });
  const tester = db.stationTester.owner.find(owners[1]);
  db.stationTester.owner.update({ ...tester, visitor: true });
  go(0, 134, 66);
  tick(6);
  expect(() => go(1, 136, 57)).toThrow(/stuck/);
  expect(() => lockDoor(as(1), { doorId, locked: false })).toThrow(
    /Staff only/,
  );
  db.stationTester.owner.update({ ...tester, visitor: false });
  go(1, 136, 57);
});

test("staff lock a door for visitors, who see why, and nobody is locked in", () => {
  staff(0);
  put(0, 134, 62);
  put(1, 136, 65);
  tick(6);
  expect(() =>
    lockDoor(as(1), { doorId: "atrium--lobby", locked: true }),
  ).toThrow();
  lockDoor(as(0), { doorId: "atrium--lobby", locked: true });
  go(0, 134, 66);
  tick(6);
  expect(() => go(1, 136, 57)).toThrow(/stuck/);
  expect(visibleStationDoors(as(1))).toContainEqual(
    expect.objectContaining({
      wayId: "atrium--lobby",
      locked: true,
      refused: true,
      open: false,
    }),
  );
  // Staff walk through, and give it free again.
  go(0, 134, 57);
  lockDoor(as(0), { doorId: "atrium--lobby", locked: false });
  tick(6);
  put(1, 136, 65);
  go(1, 136, 57);
});

test("whoever leaves the game in a doorway holds neither a door nor a lift (#2489)", () => {
  staff(0);
  const leave = (n: number, connected = false) =>
      db.character.id.update({ ...db.character.id.find("c" + n), connected }),
    door = () => db.stationDoorState.id.find("keystone/atrium--lobby");
  put(1, 134, 62);
  go(1, 134, 60);
  expect(door().open).toBe(true);
  tick(20);
  // Somebody in the door who plays holds it, as before.
  expect(door().open).toBe(true);
  leave(1);
  until(() => !door());
  const { x, y } = at(1);
  expect(x).toBe(134);
  expect(Math.abs(y - 60)).toBeCloseTo(0.95);
  // Beside a shut door they wake none, and back in the game they walk through it.
  tick(5);
  expect(door()).toBeUndefined();
  leave(1, true);
  go(1, 134, 57);
  go(1, 134, 63);

  // The same in the door of a lift: the cabin is there for others.
  put(1, 121.5, 92);
  put(0, 122.5, 93);
  callLift(as(1), { liftId: lift, deck: 2 });
  until(() => lifting().phase === "open");
  go(1, 120.2, 92);
  tick(20);
  expect(lifting().phase).toBe("open");
  leave(1);
  until(() => lifting().phase === "idle");
  expect(at(1)).toMatchObject({ x: 120.95, deck: 2, linkId: "" });
});

test("whoever leaves the game in a badge gate does not keep it scanning", () => {
  const gate = () => db.stationGateState.id.find("keystone/scanner-gate-2"),
    playing = (connected: boolean) =>
      db.character.id.update({ ...db.character.id.find("c1"), connected });
  put(1, 131.3, 105.4);
  go(1, 131.3, 103.6);
  tick(5);
  // Somebody who plays is scanned for as long as they stand in it.
  expect(gate()).toMatchObject({ shows: "scan" });
  playing(false);
  tick(2);
  expect(gate()).toBeUndefined();

  // The way is free for others, and for themselves when they are back.
  put(2, 131.3, 106.5);
  go(2, 131.3, 101);
  playing(true);
  go(1, 131.3, 101.8);
});

test("a visitor is told only about doors and gates of rooms in view", () => {
  put(0, 134, 70);
  put(1, 134, 103);
  put(2, 200, 61.5);
  tick();
  const doors = (n: number) => visibleStationDoors(as(n)).map((d) => d.wayId);
  expect(db.stationDoorState.id.find("keystone/hall--refitgal")).toBeTruthy();
  expect(doors(2)).toContain("hall--refitgal");
  expect(doors(0)).not.toContain("hall--refitgal");
  expect(Object.keys(visibleStationDoors(as(2))[0]!)).not.toContain(
    "clearedMicros",
  );
  expect(visibleStationGates(as(2))).toEqual([]);
  expect(visibleStationDoors(ctxOf("nobody"))).toEqual([]);
});

test("blast doors shut while there is a fight and open by their button after it", () => {
  const blast = [...ways().doorways.values()].find(
    (w) => w.timing.mode === "button",
  )!;
  const { axis, a, b, door } = blast,
    middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const beside = (d: number): [number, number] =>
    axis === 0 ? [middle[0]!, middle[1]! + d] : [middle[0]! + d, middle[1]!];
  staff(0);
  put(0, ...beside(1.2), door.deck);
  const state = () => db.stationDoorState.id.find("keystone/" + door.id);
  tick(1);
  expect(state()?.open ?? false).toBe(false);
  pressDoor(as(0), { doorId: door.id });
  tick(1);
  expect(state().open).toBe(true);
  noteStationFight(ctx, "c0");
  tick(6);
  expect(state()?.open ?? false).toBe(false);
  pressDoor(as(0), { doorId: door.id });
  tick(1);
  expect(state()?.open ?? false).toBe(false);
  tick(16);
  expect(db.stationRoomFight.iter()).toEqual([]);
  pressDoor(as(0), { doorId: door.id });
  tick(0.5);
  expect(state().open).toBe(true);
});

test("a station at rest writes nothing and keeps no rows", () => {
  put(0, 126, 80);
  put(1, 140, 80);
  let writes = 0;
  for (const name of ["stationDoorState", "stationLiftState", "stationVisit"]) {
    const { insert } = db[name];
    db[name].insert = (row: any) => (writes++, insert(row));
    const key = name === "stationVisit" ? "characterId" : "id",
      { update } = db[name][key];
    db[name][key].update = (row: any) => (writes++, update(row));
  }
  tick(5);
  expect(writes).toBe(0);
  expect(db.stationDoorState.iter()).toEqual([]);
});

test("swept walker across a scanner gate triggers the scan (#639)", () => {
  put(0, 131.3, 101.8);
  stepStationWaysFor(
    ctx,
    "keystone",
    undefined,
    new Map([["c0", [131.3, 105.4]]]),
  );
  expect(db.stationGateState.id.find("keystone/scanner-gate-2")).toMatchObject({
    shows: "scan",
  });
});

test("a door opens before a visitor of the station walks through it (#879)", () => {
  const station = stationStructure("keystone", 3)!,
    round = VISITOR_ROUNDS.find((r) => r.postId === "visitor-terrace-1")!,
    door = station.decks
      .get(3)!
      .openings.find(({ rooms }) => rooms.includes("quarters"))!,
    // Metres to the middle of the door, some seconds from now.
    away = (seconds = 0) => {
      const now = visitorNow(
        station,
        round,
        Number(ctx.timestamp.microsSinceUnixEpoch / 1000n) + seconds * 1000,
      );
      return now.doing === "walks"
        ? Math.hypot(
            now.x - (door.a[0] + door.b[0]) / 2,
            now.y - (door.a[1] + door.b[1]) / 2,
          )
        : Infinity;
    };
  put(0, 134, 114);
  let seconds = 0;
  while (away(seconds) > 0.3) seconds += 0.1;
  expect(seconds).toBeLessThan(round.everyMinutes * 60);
  ctx.timestamp.microsSinceUnixEpoch += BigInt(Math.round((seconds - 8) * 1e6));
  tick(8);
  expect(away()).toBeLessThan(0.4);
  expect(
    db.stationDoorState.iter().find((d: any) => d.wayId === door.id),
  ).toMatchObject({ open: true, locked: false });
});

test("somebody up on a gantry is on the server's height, seen in their hall only, and gets down again", () => {
  put(0, 87, 44, 1);
  put(1, 95, 47.5, 1);
  put(2, 118, 80, 1);
  expect(at(0)).toMatchObject({ z: -5, linkId: "" });
  go(0, 93, 44);
  expect(at(0)).toMatchObject({ deck: 1, z: -2, linkId: "factory-ring" });
  // Below them people walk on, on the floor.
  go(1, 95, 42);
  expect(at(1)).toMatchObject({ z: -5, linkId: "" });
  // The hall sees both. Behind its closed door nobody does.
  expect(seenBy(1)).toEqual(["c0", "c1"]);
  expect(seenBy(2)).toEqual(["c2"]);
  // From up there nobody reaches what stands on the floor.
  const near = (n: number) =>
    stationReach(
      ctx,
      stationPlaceOf(ctx, "c" + n)!,
      { deck: 1, x: at(n).x + 0.5, y: at(n).y },
      2,
    );
  expect([near(0), near(1)]).toEqual([false, true]);
  go(0, 120.5, 44);
  go(0, 120.5, 48);
  expect(at(0)).toMatchObject({ z: -5, linkId: "" });
});

test("somebody whose gantry is gone from the plan stands on the floor again", () => {
  put(0, 87, 44, 1);
  go(0, 93, 44);
  const visit = db.stationVisit.characterId.find("c0");
  db.stationVisit.characterId.update({ ...visit, linkId: "an-old-gantry" });
  go(0, 93.3, 44);
  expect(at(0)).toMatchObject({ deck: 1, z: -5, linkId: "" });
});

function inspect(n: number, target: string) {
  operateLock(as(n), {
    target,
    action: "Inspect",
    expectedRevision: 0n,
    operationId: "inspect",
  });
  return ownLockPanel(as(n));
}

test("a learned code releases only its door and only for its reader in reach", () => {
  db.accessPass = table("id");
  db.lastingSecretRow = table("id");
  db.lastingSecretRow.insert({ id: 0, value: "42".repeat(32) });
  put(0, 134, 127, 3);
  put(1, 135, 127, 3);
  expect(ownLockPanel(as(0))).toEqual([]);
  inspect(1, "council--traffic");
  const [panel] = inspect(0, "council--traffic");
  expect(panel.label).toBe("Traffic control");
  const args = {
    target: panel.target,
    action: "Use code",
    expectedRevision: 0n,
    operationId: "known",
  };
  learnCode(ctx, "c0", "keystone", "traffic");
  expect(ownLockPanel(as(0))).toEqual(ownLockPanel(as(1)));
  stepLockPanels(ctx);
  const known = (n: number) =>
    ownLockPanel(as(n))[0].advice.find((a) => a.action === "Use code")!.enabled;
  expect(known(0)).toBe(true);
  expect(known(1)).toBe(false);
  expect(JSON.stringify(ownLockPanel(as(1)))).not.toContain(
    db.accessPass.iter()[0].source,
  );
  expect(() => operateLock(as(1), args)).toThrow();
  const input = db.accessPass.iter()[0].source;
  expect(() => useLockReader(as(1), { ...args, input })).toThrow();
  expect(() => useLockReader(as(0), { ...args, input: "123" })).toThrow(
    "Code not accepted",
  );
  expect(() =>
    useLockReader(as(0), {
      ...args,
      input: input === "123456" ? "654321" : "123456",
    }),
  ).toThrow("Code not accepted");
  useLockReader(as(0), { ...args, input });
  expect(ownLockPanel(as(0))[0].status).toBe("Released");
  expect(() => operateLock(as(0), args)).toThrow("Code not accepted");
  expect(ownLockPanel(as(0))[0].status).toBe("Released");
  tick(1);
  expect(db.stationDoorState.id.find("keystone/council--traffic").open).toBe(
    true,
  );
  put(0, 134, 70);
  stepLockPanels(ctx);
  expect(ownLockPanel(as(0))).toEqual([]);
  expect(() => operateLock(as(0), args)).toThrow();
});

test("a pulse is timed only on the server and a walk away ends automatic work", () => {
  db.lockWork = table("characterId", { by_station: "stationId" });
  db.lockWear = table("itemId");
  db.lastingSecretRow = table("id");
  db.lastingSecretRow.insert({ id: 0, value: "87".repeat(32) });
  db.characterSkill = table("id", { by_character: "characterId" });
  db.inventoryItem = table("id", { by_character: "characterId" });
  db.inventoryContainer = table("id", { by_character: "characterId" });
  db.inventoryItem.insert({
    id: "tool",
    definitionId: "precision-bypass",
    characterId: "c0",
    equipmentSlot: "hand",
  });
  put(0, 134, 127, 3);
  const [panel] = inspect(0, "council--traffic");
  const ask = (action: string) =>
    operateLock(as(0), {
      target: panel.target,
      action,
      operationId: "op",
      expectedRevision: 0n,
    });
  ask("Bypass");
  expect(Object.keys(ownLockPanel(as(0))[0]).sort()).toEqual([
    "actions",
    "advice",
    "grade",
    "label",
    "status",
    "target",
  ]);
  expect(ownLockPanel(as(0))[0].status).toContain("Wait");
  ask("Pulse");
  expect(db.lockWork.characterId.find("c0")).toBeFalsy();
  ask("Automatic");
  put(0, 134, 70);
  stepLockWork(ctx, "keystone");
  expect(db.lockWork.characterId.find("c0")).toBeFalsy();
  expect(db.lockWear.itemId.find("tool").uses).toBe(2);
});

test("only a signed-in visitor can use local desk controls", () => {
  db.lockSession = table("characterId", { by_station: "stationId" });
  db.lockCircuit = table("id", { by_station: "stationId" });
  put(0, 128.5, 109.6, 3);
  const [panel] = inspect(0, "counter/top.monitor-1");
  expect(panel.label).toBe("Terminal");
  const ask = (action: string) =>
    operateLock(as(0), {
      target: panel.target,
      action,
      expectedRevision: 0n,
      operationId: "op",
    });
  expect(() => ask("Open doors")).toThrow();
  expect(() => ask("Sign in")).toThrow();
  staff(0);
  ask("Sign in");
  ask("Open doors");
  ask("Lights off");
  ask("Cameras off");
  expect(
    [...db.lockCircuit.by_station.filter("keystone")].map((r) => r.localId),
  ).toEqual([
    "counter--office",
    "counter--council",
    "counter--director",
    "counter",
    "counter",
  ]);
  ask("Sign out");
  expect(() => ask("Lights off")).toThrow();
});

test("an owner's storage has no visitor action even with the exact target and a forged command", () => {
  db.ship = table("id");
  db.ship.insert({ id: "ship0", owner: owners[0] });
  db.propertyLock = table("id");
  db.inventoryContainerScope = table("containerId");
  db.inventoryContainerScope.insert({
    containerId: "bin",
    rootContainerId: "bin",
    lifecycle: "active",
    rootKind: "instance",
    accessX: 1,
    accessY: 2,
    instanceId: "ship0",
    deckId: "floor",
  });
  for (const characterId of ["c0", "c1"])
    db.constructionLocation.insert({
      characterId,
      instanceId: "ship0",
      deckId: "floor",
    });
  db.character.id.update({ ...db.character.id.find("c1"), shipId: "ship0" });
  const [panel] = inspect(0, "bin");
  const ask = (n: number, action: string) =>
    operateLock(as(n), {
      target: panel.target,
      action,
      expectedRevision: 0n,
      operationId: "op",
    });
  ask(0, "Owner");
  expect(ownLockPanel(as(1))).toEqual([]);
  for (const action of [
    "Open",
    "Automatic",
    "Bypass",
    "Cut",
    "Use code",
    "Issue card",
    "Fit lock",
  ])
    expect(() => ask(1, action)).toThrow(/No such control/);
  expect(db.propertyLock.id.find(panel.target).mode).toBe("Owner");
  ask(0, "Dismiss");
  expect(ownLockPanel(as(0))).toEqual([]);
  expect(() => inspect(1, "bin")).toThrow();
});

test("hacking earns a persistent manual hint scoped to one character and terminal group", () => {
  db.accessPass = table("id");
  db.lastingSecretRow = table("id");
  db.lastingSecretRow.insert({ id: 0, value: "42".repeat(32) });
  db.characterSkill = table("id", { by_character: "characterId" });
  put(0, 128.5, 109.6, 3);
  const [panel] = inspect(0, "counter/top.monitor-1");
  const args = {
    target: panel.target,
    action: "Hack Terminal",
    operationId: "hack",
    expectedRevision: 0n,
  };
  const hint = () =>
    ownLockPanel(as(0))[0].advice.find((a) => a.action === "Use code")?.detail;
  db.characterSkill.insert({
    id: "rank",
    characterId: "c0",
    skill: "hacking",
    experience: 9999n,
  });
  expect(() => operateLock(as(0), args)).toThrow("Hacking 4");
  db.characterSkill.id.update({
    id: "rank",
    characterId: "c0",
    skill: "hacking",
    experience: 10000n,
  });
  operateLock(as(0), args);
  const digits = hint();
  expect(digits).toMatch(/^\d{6}$/);
  ctx.timestamp.microsSinceUnixEpoch += 90000000000n;
  stepLockPanels(ctx);
  expect(hint()).toBe(digits);
  expect(() => operateLock(as(0), args)).toThrow("already saved");
  expect(() => operateLock(as(0), { ...args, action: "Use code" })).toThrow(
    "Code not accepted",
  );
  useLockReader(as(0), { ...args, action: "Use code", input: digits! });
  // Walk to the other end of the counter. Knowledge travels, access does not.
  db.lockSession = table("characterId", { by_station: "stationId" });
  put(0, 131.5, 109.6, 3);
  const [second] = inspect(0, "counter/top.monitor-2");
  expect(second.target).not.toBe(panel.target);
  expect(hint()).toBe(digits);
  const next = { ...args, target: second.target };
  expect(() => operateLock(as(0), next)).toThrow("already saved");
  const login = () => operateLock(as(0), { ...next, action: "Sign in" });
  expect(login).toThrow("Unlock the terminal first");
  useLockReader(as(0), { ...next, action: "Use code", input: digits! });
  login();
  expect(db.lockSession.characterId.find("c0")?.target).toBe(second.target);
  expect(validPass(ctx, "c0", second.target)).toBeFalsy();
  const peer = { kind: "computer", target: "different", room: "counter" };
  expect(savedCode(ctx, "c0", "keystone", peer)).toBe(digits);
  expect(savedCode(ctx, "c1", "keystone", peer)).toBeFalsy();
  expect(savedCode(ctx, "c0", "other", peer)).toBeFalsy();
  const group = { ...peer, codeGroup: "ops" };
  expect(savedCode(ctx, "c0", "keystone", group)).toBeFalsy();
  expect(rememberTerminal(ctx, "c0", "keystone", group)).toBe(true);
  expect(
    rememberTerminal(ctx, "c0", "keystone", { ...group, room: "hq" }),
  ).toBe(false);
  expect(savedCode(ctx, "c0", "keystone", { ...group, room: "hq" })).toBe(
    savedCode(ctx, "c0", "keystone", group),
  );
});

test("a bypass pays for one terminal session and teaches no code", () => {
  db.accessPass = table("id");
  db.lockSession = table("characterId", { by_station: "stationId" });
  put(0, 128.5, 109.6, 3);
  const [panel] = inspect(0, "counter/top.monitor-1");
  const ask = (action: string) =>
    operateLock(as(0), {
      target: panel.target,
      action,
      operationId: "one",
      expectedRevision: 0n,
    });
  expect(() => ask("Bypass Security")).toThrow("Requires a bypass tool");
  issuePass(ctx, "c0", panel.target, "bypass");
  ask("Sign in");
  expect(validPass(ctx, "c0", panel.target)).toBeFalsy();
  ask("Sign out");
  expect(() => ask("Sign in")).toThrow();
  expect(
    ownLockPanel(as(0))[0].advice.find((a) => a.action === "Use code")?.enabled,
  ).toBe(false);
});

test("terminal actions check the skill, carried tool, card and staff permission", () => {
  db.lockWear = table("itemId");
  db.inventoryItem = table("id", { by_character: "characterId" });
  db.inventoryContainer = table("id", { by_character: "characterId" });
  db.characterSkill = table("id", { by_character: "characterId" });
  db.accessCard = table("itemId");
  db.accessPass = table("id");
  db.lockWork = table("characterId", { by_station: "stationId" });
  put(0, 128.5, 109.6, 3);
  const [panel] = inspect(0, "counter/top.monitor-1");
  const read = (action: string) =>
    ownLockPanel(as(0))[0].advice.find((a) => a.action === action)!;
  expect(panel.grade).toBe(2);
  expect(panel.actions).not.toContain("Bypass");
  expect(panel.actions).not.toContain("Automatic");
  expect(read("Hack Terminal").enabled).toBe(false);
  expect(read("Bypass Security").enabled).toBe(false);
  expect(read("Sign in").enabled).toBe(false);
  expect(read("Issue card")).toBeUndefined();
  const hand = {
    id: "private-tool-id",
    definitionId: "bypass-tool",
    characterId: "c0",
    equipmentSlot: "hand",
  };
  db.inventoryItem.insert(hand);
  staff(0);
  db.characterSkill.insert({
    id: "skill",
    characterId: "c0",
    skill: "engineering",
    experience: 55000n,
  });
  stepLockPanels(ctx);
  expect(read("Bypass Security").enabled).toBe(true);
  expect(read("Hack Terminal").enabled).toBe(false);
  expect(read("Sign in").enabled).toBe(true);
  expect(JSON.stringify(ownLockPanel(as(0)))).not.toContain(hand.id);
  const args = {
    target: panel.target,
    operationId: "test",
    expectedRevision: 0n,
  };
  expect(() => operateLock(as(0), { ...args, action: "Bypass" })).toThrow(
    "No such control",
  );
  db.lockWear.insert({ itemId: hand.id, uses: 24 });
  stepLockPanels(ctx);
  expect(read("Bypass Security").enabled).toBe(false);
  db.inventoryItem.id.update({ ...hand, definitionId: "key-card" });
  stepLockPanels(ctx);
  expect(read("Issue card").enabled).toBe(true);
  db.accessCard.insert({
    itemId: hand.id,
    target: "other private target",
    until: 2000000n,
  });
  db.inventoryContainer.insert({ id: "bag", characterId: "c0", carried: true });
  for (const [id, definitionId] of [
    ["spare", "key-card"],
    ["copier", "card-copier"],
  ])
    db.inventoryItem.insert({
      id,
      characterId: "c0",
      containerId: "bag",
      definitionId,
    });
  stepLockPanels(ctx);
  expect(read("Use card").enabled).toBe(false);
  expect(read("Issue card").enabled).toBe(false);
  expect(read("Copy card").enabled).toBe(true);
  expect(JSON.stringify(ownLockPanel(as(0)))).not.toContain(
    "other private target",
  );
  const insert = { target: panel.target, action: "Use card", input: "spare" };
  expect(() => useLockReader(as(0), insert)).toThrow("does not open");
  expect(() => useLockReader(as(0), { ...insert, input: hand.id })).toThrow(
    "does not open",
  );
  db.accessCard.insert({
    itemId: "spare",
    target: panel.target,
    until: 2000000n,
  });
  useLockReader(as(0), insert);
  expect(read("Remove card").enabled).toBe(true);
  expect(JSON.stringify(ownLockPanel(as(0)))).not.toContain('"spare"');
  expect(() => useLockReader(as(0), insert)).toThrow("Remove the current card");
  operateLock(as(0), { ...args, action: "Remove card" });
  expect(ownLockPanel(as(0))[0].actions).toContain("Use card");
  expect(db.inventoryItem.id.find("spare").containerId).toBe("bag");
  useLockReader(as(0), insert);
  ctx.timestamp.microsSinceUnixEpoch = 2000000n;
  stepLockPanels(ctx);
  expect(ownLockPanel(as(0))[0].actions).not.toContain("Remove card");
  expect(read("Copy card").enabled).toBe(false);
  expect(read("Issue card").enabled).toBe(true);
});

test("higher grades distinguish a conditional alarm, paired vault access and cutter limits", () => {
  db.accessPass = table("id");
  db.inventoryItem = table("id", { by_character: "characterId" });
  db.inventoryContainer = table("id", { by_character: "characterId" });
  put(0, 128.5, 109.6, 3);
  const lock = {
    target: "target",
    localId: "local",
    kind: "vault",
    grade: 5,
    label: "Vault",
    room: "counter",
    powered: true,
    property: false,
    mode: "Card + bypass",
  };
  const actor = db.character.id.find("c0");
  const advice = (action: string) =>
    lockAdvice(ctx, actor, lock, [action], true)[0];
  const held = {
    id: "tool",
    characterId: "c0",
    equipmentSlot: "hand",
    definitionId: "precision-bypass",
  };
  db.inventoryItem.insert(held);
  expect(advice("Bypass").enabled).toBe(false);
  expect(advice("Open storage").enabled).toBe(false);
  issuePass(ctx, actor.id, lock.target, "card");
  expect(advice("Open storage").enabled).toBe(false);
  expect(advice("Bypass").enabled).toBe(true);
  expect(advice("Bypass").requirement).toContain("stay valid");
  expect(advice("Bypass").detail).toContain("if heard or monitored");
  expect(advice("Automatic").detail).not.toContain("alarm");
  issuePass(ctx, actor.id, lock.target, "paired");
  expect(advice("Open storage").enabled).toBe(true);
  lock.kind = "door";
  expect(advice("Bypass").enabled).toBe(false);
  lock.grade = 3;
  db.inventoryItem.id.update({ ...held, definitionId: "bypass-tool" });
  expect(advice("Automatic").enabled).toBe(false);
  expect(advice("Automatic").requirement).toContain("precision bypass tool");
  db.inventoryItem.id.update({ ...held, definitionId: "utility-cutter" });
  expect(advice("Cut")).toMatchObject({
    enabled: true,
    detail: expect.stringContaining("18 s"),
  });
  expect(advice("Cut").warning).toContain("breaks the lock");
  db.brokenLock = table("id");
  db.brokenLock.insert({ id: lock.target });
  expect(advice("Cut").enabled).toBe(false);
  expect(advice("Repair").detail).toContain("lock module");
});
