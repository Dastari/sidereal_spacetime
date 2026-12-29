import { beforeEach, expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { requestTreatment, treatPatient } from "./clinic";
import { freshVitals } from "@sidereal/sim/combat-damage";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./input-control", () => ({ consumeInputControl: () => true }));
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  allStationSeats,
  stationSeatExits,
  type StationSeat,
} from "@sidereal/sim/station-seats";
import { stationStructure } from "@sidereal/sim/station-structure";
import { interact, leaveCouch } from "./interactions";
import { ownConstructionSeat } from "./construction-interactions";
import { onStationLeave } from "./station-hooks";
import { stationSeatObject } from "./seat-reach";

vi.mock("./armoury", () => ({ eraseTestItems: () => {} }));
vi.mock("./drones", () => ({
  leaveArena: () => {},
  stepStationDrones: () => {},
}));

const keyOf = (v: any) => (v?.toHexString ? v.toHexString() : v);
function table(primary: string, columns: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    iter: () => [...rows.values()],
    insert: (r: any) => {
      for (const column of [primary, ...Object.values(columns)])
        if (
          column !== "stationId" &&
          column !== "owner" &&
          [...rows.values()].some((o) => keyOf(o[column]) === keyOf(r[column]))
        )
          throw Error("unique " + column);
      rows.set(keyOf(r[primary]), r);
      return r;
    },
    [primary]: {
      find: (id: any) => rows.get(keyOf(id)),
      update: (r: any) => rows.set(keyOf(r[primary]), r),
      delete: (id: any) => rows.delete(keyOf(id)),
    },
  };
  for (const [name, column] of Object.entries(columns))
    t[name] = {
      find: (v: any) =>
        [...rows.values()].find((r) => keyOf(r[column]) === keyOf(v)),
      filter: (v: any) =>
        [...rows.values()].filter((r) => keyOf(r[column]) === keyOf(v)),
    };
  return t;
}

const keystone = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
const seats = [...allStationSeats(keystone)];
const row3 = seats.filter((s) =>
  s.id.startsWith(
    seats.find(({ id }) => id.includes("seat.row.3"))!.id.slice(0, -1),
  ),
);
const owners = ["1", "2", "3", "4"].map((n) =>
  Identity.fromString(n.repeat(64)),
);
let db: any, ctx: any;
const as = (n: number) => ({ ...ctx, sender: owners[n] });
const place = (n: number, at: { deck: number; x: number; y: number }) => {
  db.character.id.update({
    ...db.character.id.find("c" + n),
    localX: at.x,
    localY: at.y,
  });
  db.stationVisit.characterId.update({
    ...db.stationVisit.characterId.find("c" + n),
    deck: at.deck,
  });
};
const front = (seat: StationSeat) => ({
  deck: seat.deck,
  ...stationSeatExits(keystone, seat)[0]!,
});
const use = (n: number, seat: StationSeat, action = "sit") =>
  interact(as(n), {
    objectId: stationSeatObject("keystone", seat.id),
    action,
    expectedRevision: 0n,
    operationId: "x",
  });
const at = (n: number) => {
  const { localX, localY } = db.character.id.find("c" + n);
  return { x: localX, y: localY };
};

beforeEach(() => {
  db = {
    character: table("id"),
    couchSeat: table("characterId", { objectId: "objectId" }),
    interactionObject: table("id"),
    constructionInteractionBinding: table("objectId"),
    constructionLocation: table("characterId"),
    stationPlanHost: table("stationId"),
    stationVisit: table("characterId", { by_station: "stationId" }),
    stationDoorState: table("id", { by_station: "stationId" }),
    stationLiftState: table("id", { by_station: "stationId" }),
    stationGateState: table("id", { by_station: "stationId" }),
    input: table("characterId"),
    combatAim: table("characterId"),
    activeCharacterSession: table("owner"),
  };
  db.character.by_owner = {
    filter: (o: any) => db.character.iter().filter((r: any) => r.owner === o),
  };
  ctx = {
    db,
    sender: owners[0],
    timestamp: { microsSinceUnixEpoch: 1n },
    newUuidV4: () => "uuid",
  };
  db.stationPlanHost.insert({
    stationId: "keystone",
    planId: KEYSTONE_PLAN.id,
    planRevision: KEYSTONE_PLAN.revision,
  });
  owners.forEach((owner, n) => {
    db.character.insert({
      id: "c" + n,
      owner,
      shipId: "keystone",
      localX: 0,
      localY: 0,
      connected: true,
      sprinting: true,
    });
    db.stationVisit.insert({
      characterId: "c" + n,
      stationId: "keystone",
      deck: row3[0]!.deck,
      z: 0,
      linkId: "",
    });
    db.input.insert({ characterId: "c" + n, dx: 1, dy: 0, sprint: true });
    place(n, front(row3[0]!));
  });
});

test("sits down on the very place, stops walking, and stands up on free floor", () => {
  const seat = row3[0]!;
  use(0, seat);
  expect(db.character.id.find("c0")).toMatchObject({
    localX: seat.x,
    localY: seat.y,
    sprinting: false,
  });
  expect(db.input.characterId.find("c0")).toMatchObject({
    dx: 0,
    sprint: false,
  });
  expect(ownConstructionSeat(as(0))).toEqual([
    expect.objectContaining({
      characterId: "c0",
      instanceId: "keystone",
      objectId: stationSeatObject("keystone", seat.id),
      localX: seat.x,
    }),
  ]);
  use(0, seat); // sent twice
  expect(db.couchSeat.rows.size).toBe(1);
  use(0, seat, "stand");
  use(0, seat, "stand");
  expect(db.couchSeat.rows.size).toBe(0);
  expect(ownConstructionSeat(as(0))).toEqual([]);
  expect(stationSeatExits(keystone, seat)).toContainEqual(at(0));
});

test("three share a row of seats; nobody takes a taken place or two at once", () => {
  row3.forEach((seat, n) => {
    place(n, front(seat));
    use(n, seat);
  });
  expect(db.couchSeat.rows.size).toBe(3);
  expect(() => use(3, row3[0]!)).toThrow("Seat occupied");
  place(1, front(row3[1]!));
  expect(() => use(1, row3[2]!)).toThrow("Stand up first");
});

test("refuses from afar, from another deck, from a lift and unknown seats", () => {
  const seat = row3[0]!;
  place(0, { deck: seat.deck, x: seat.x + 4, y: seat.y });
  expect(() => use(0, seat)).toThrow("Move closer");
  place(0, { ...front(seat), deck: seat.deck + 1 });
  expect(() => use(0, seat)).toThrow("Move closer");
  place(0, front(seat));
  db.stationVisit.characterId.find("c0").linkId = "lift";
  expect(() => use(0, seat)).toThrow("Finish traversal");
  db.stationVisit.characterId.find("c0").linkId = "";
  expect(() => use(0, { ...seat, id: "nowhere/seat.row.3-1/1" })).toThrow(
    "Object unavailable",
  );
  db.character.id.find("c0").shipId = "other";
  expect(() => use(0, seat)).toThrow("Object unavailable");
  expect(db.couchSeat.rows.size).toBe(0);
});

test("two who stand up at once do not end in one spot", () => {
  use(0, row3[0]!);
  place(1, front(row3[1]!));
  use(1, row3[1]!);
  place(2, front(row3[0]!));
  use(0, row3[0]!, "stand");
  use(1, row3[1]!, "stand");
  const spots = [at(0), at(1), at(2)];
  for (const [i, j] of [
    [0, 1],
    [0, 2],
    [1, 2],
  ] as const)
    expect(
      Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y),
    ).toBeGreaterThanOrEqual(0.599);
});

test("nobody stays in a seat after a death, a lost connection, a departure or a change of the station", () => {
  const seat = row3[0]!;
  for (const reason of ["stand", "disconnect", "auth-loss"] as const) {
    place(0, front(seat));
    use(0, seat);
    leaveCouch(ctx, "c0", reason);
    expect(db.couchSeat.rows.size).toBe(0);
  }
  place(0, front(seat));
  use(0, seat);
  onStationLeave(ctx, "c0", "keystone");
  expect(db.couchSeat.rows.size).toBe(0);
  // The furniture is gone: they stand where they sat.
  place(0, front(seat));
  use(0, seat);
  db.stationPlanHost.stationId.find("keystone").planRevision = 999;
  expect(ownConstructionSeat(as(0))).toHaveLength(1);
  use(0, seat, "stand");
  expect(db.couchSeat.rows.size).toBe(0);
  expect(at(0)).toEqual({ x: seat.x, y: seat.y });
});

function clinicVisit(credits = 100n) {
  const port = stationStructure("nelcynda", 3)!;
  const bed = [...allStationSeats(port)].find(
    (s) => s.room === "clinic" && s.spec.pose === "lie",
  )!;
  Object.assign(db.stationPlanHost.stationId.find("keystone"), {
    planId: port.plan.id,
    planRevision: 3,
  });
  Object.assign(db, {
    clinicTimer: table("scheduledId", { characterId: "characterId" }),
    characterVitals: table("characterId"),
    characterWallet: table("characterId"),
    currencyChange: table("id"),
  });
  db.characterVitals.insert({
    characterId: "c0",
    ...freshVitals(1n),
    health: 35,
  });
  db.characterWallet.insert({ characterId: "c0", credits, revision: 1n });
  const front = { deck: bed.deck, ...stationSeatExits(port, bed)[0]! };
  place(0, front);
  const objectId = stationSeatObject("keystone", bed.id);
  const start = (expectedPrice = 40) =>
    requestTreatment(as(0), { objectId, expectedPrice });
  const finish = () => {
    const timer = db.clinicTimer.characterId.find("c0");
    if (!timer) return;
    expect(timer.scheduledAt.value.microsSinceUnixEpoch).toBe(2_000_001n);
    ctx.timestamp.microsSinceUnixEpoch = 2_000_001n;
    treatPatient({ ...ctx, databaseIdentity: ctx.sender }, { timer });
    db.clinicTimer.scheduledId.delete(timer.scheduledId);
  };
  return {
    bed,
    front,
    start,
    finish,
    objectId,
    health: () => db.characterVitals.characterId.find("c0"),
    wallet: () => db.characterWallet.characterId.find("c0").credits,
  };
}

test("the port charges once for an actual heal, never for resting or an interrupted appointment", () => {
  const { bed, start, finish, health, wallet } = clinicVisit();
  use(0, bed);
  expect(db.clinicTimer.iter()).toHaveLength(0);
  use(0, bed, "stand");
  start();
  expect(() => start()).toThrow("Stand up");
  expect(wallet()).toBe(100n);
  use(0, bed, "stand");
  expect(db.clinicTimer.iter()).toHaveLength(0);
  start();
  finish();
  expect(health().health).toBe(health().maxHealth);
  expect(wallet()).toBe(60n);
  expect(db.currencyChange.iter()).toMatchObject([
    { delta: -40n, reason: "clinic" },
  ]);
  use(0, bed, "stand");
  expect(() => start()).toThrow("No treatment");
});
test("a changed quote, occupied bed, distant patient or wrong seat cannot start treatment", () => {
  const { bed, start, front, objectId, wallet } = clinicVisit();
  expect(() => start(0)).toThrow("price");
  expect(() =>
    requestTreatment(as(0), {
      objectId: objectId.slice(0, -1) + "2",
      expectedPrice: 40,
    }),
  ).toThrow("clinic bed");
  place(1, front);
  use(1, bed);
  expect(() => start()).toThrow("occupied");
  use(1, bed, "stand");
  place(0, { ...front, x: front.x + 10 });
  expect(() => start()).toThrow("closer");
  expect(db.clinicTimer.iter()).toHaveLength(0);
  expect(wallet()).toBe(100n);
});
test("the price follows developer settings and unaffordable care is waived without debt", () => {
  const { start, finish, health, wallet } = clinicVisit(20n);
  withEconomyFactors({ "setting:clinic:price": { price: 0.5 } }, () =>
    expect(() => start(0)).toThrow("price"),
  );
  start(0);
  finish();
  expect(health().health).toBe(health().maxHealth);
  expect(wallet()).toBe(20n);
  expect(db.currencyChange.iter()).toHaveLength(0);
});
test.each(["full", "dead", "gone", "broke"])(
  "no charge when the scheduled patient is %s",
  (reason) => {
    const { start, finish, health, wallet } = clinicVisit();
    start();
    if (reason === "full") health().health = health().maxHealth;
    if (reason === "dead") health().state = "dead";
    if (reason === "gone") db.character.id.find("c0").connected = false;
    if (reason === "broke")
      db.characterWallet.characterId.find("c0").credits = 0n;
    finish();
    expect(db.currencyChange.iter()).toHaveLength(0);
    expect(wallet()).toBe(reason === "broke" ? 0n : 100n);
    if (reason !== "full") expect(health().health).toBe(35);
  },
);
