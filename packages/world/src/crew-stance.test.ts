import { beforeEach, describe, expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
vi.mock("./armoury", () => ({ eraseTestItems: () => {} }));
vi.mock("./drones", () => ({
  leaveArena: () => {},
  stepStationDrones: () => {},
}));
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { BODY_HEIGHT_M } from "@sidereal/sim/body";
import { castCharacterBeam } from "@sidereal/sim/combat-damage";
import { compileArena } from "@sidereal/sim/station-arena";
import { vaultSeconds } from "@sidereal/sim/vault";
import {
  bodyInStance,
  isVaulting,
  setCrouch,
  tidyStance,
  vault,
  visibleCrewStance,
  walkInStance,
} from "./crew-stance";
import { stepStationActor } from "./station-plan-host";
import { mockTable } from "./station-test-tables";

const STATION = "keystone";
const owners = ["1", "2"].map((n) => Identity.fromString(n.repeat(64)));
const low = compileArena(KEYSTONE_PLAN, "arena").obstacles.find(
    (o) => o.id === "cover-46",
  )!.rect,
  x = (low[0] + low[2]) / 2,
  before = { x, y: low[1] - 0.4 };
const walk = { dx: 0, dy: 1, sprint: false };
let db: any, now: bigint;
const as = (n: number): any => ({
  db,
  sender: owners[n],
  timestamp: { microsSinceUnixEpoch: now },
});
const body = (n: number) => db.character.id.find("c" + n);
const put = (n: number, at: { x: number; y: number }) =>
  db.character.id.update({ ...body(n), localX: at.x, localY: at.y });
const over = (
  n: number,
  args = { bearing: 0, sprint: false },
  people: { x: number; y: number }[] = [],
) =>
  vault(
    as(n),
    args,
    (id, step) =>
      stepStationActor(
        as(n),
        db.character.id.find(id),
        { dx: 0, dy: 0, sprint: false },
        0,
        step,
      ),
    () => people,
  );

beforeEach(() => {
  now = 5_000_000n;
  db = {
    character: mockTable("id", { by_ship: "shipId", by_owner: "owner" }),
    crewStance: mockTable("characterId", { by_ship: "shipId" }),
    stationPlanHost: mockTable("stationId"),
    stationVisit: mockTable("characterId", { by_station: "stationId" }),
    stationDoorState: mockTable("id", { by_station: "stationId" }),
    stationLiftState: mockTable("id", { by_station: "stationId" }),
    stationGateState: mockTable("id", { by_station: "stationId" }),
    couchSeat: mockTable("characterId"),
    combatAim: mockTable("characterId"),
    activeCharacterSession: mockTable("owner"),
  };
  db.stationPlanHost.insert({
    stationId: STATION,
    planId: KEYSTONE_PLAN.id,
    planRevision: KEYSTONE_PLAN.revision,
  });
  owners.forEach((owner, n) => {
    db.character.insert({
      id: "c" + n,
      owner,
      shipId: STATION,
      connected: true,
      sprinting: false,
      localX: before.x + n * 4,
      localY: before.y,
    });
    db.stationVisit.insert({
      characterId: "c" + n,
      owner,
      stationId: STATION,
      deck: 2,
      z: 0,
      linkId: "",
      revision: 0n,
    });
  });
});

describe("going over cover", () => {
  test("puts the body behind it and says how it got there", () => {
    over(0);
    expect(body(0).localX).toBeCloseTo(x);
    expect(body(0).localY).toBeCloseTo(low[3] + 0.4);
    const [row] = visibleCrewStance(as(0));
    expect(row).toMatchObject({
      characterId: "c0",
      crouched: false,
      vaultMicros: now,
      fromY: before.y,
      quick: false,
    });
    expect(row).not.toHaveProperty("shipId");
  });
  test("is refused in the open, onto a person, and somewhere else than asked", () => {
    expect(() => over(0, { bearing: Math.PI, sprint: false })).toThrow(/way/);
    expect(() =>
      over(
        0,
        undefined,
        [x - 0.4, x + 0.4].map((at) => ({ x: at, y: low[3] + 0.6 })),
      ),
    ).toThrow(/way/);
    expect(() => over(0, { bearing: NaN, sprint: false })).toThrow(/input/);
    put(0, { x, y: low[1] - 3 });
    expect(() => over(0)).toThrow(/way/);
    expect(body(0).localY).toBe(low[1] - 3);
    expect(db.crewStance.rows).toEqual([]);
  });
  test("a second press on the way does nothing, and nobody walks meanwhile", () => {
    over(0);
    const landed = body(0).localY,
      first = db.crewStance.rows[0];
    now += 300_000n;
    over(0, { bearing: Math.PI, sprint: false });
    expect(body(0).localY).toBe(landed);
    expect(db.crewStance.rows[0]).toEqual(first);
    expect(isVaulting(db, "c0", now)).toBe(true);
    expect(walkInStance(db, "c0", walk, 50_000n, now).micros).toBe(0n);
    // Only the time since the landing is walked.
    now = 5_000_000n + BigInt(Math.round(vaultSeconds(first) * 1e6)) + 20_000n;
    expect(walkInStance(db, "c0", walk, 50_000n, now)).toEqual({
      command: walk,
      micros: 20_000n,
    });
  });
  test("a shot meets the body on the way, not where it will land", () => {
    over(0);
    const half = now + 500_000n,
      seen = bodyInStance(db, body(0), half);
    expect(seen.y).toBeGreaterThan(before.y + 0.2);
    expect(seen.y).toBeLessThan(low[3]);
  });
  test("gets a crouched body up", () => {
    setCrouch(as(0), { crouched: true });
    over(0);
    expect(db.crewStance.rows).toHaveLength(1);
    expect(db.crewStance.rows[0].crouched).toBe(false);
  });
});

describe("crouching", () => {
  test("is slower, never a sprint, and leaves no row behind", () => {
    setCrouch(as(0), { crouched: true });
    const { command } = walkInStance(
      db,
      "c0",
      { dx: 1, dy: 1, sprint: true },
      50_000n,
      now,
    );
    expect(Math.hypot(command.dx, command.dy)).toBeCloseTo(0.6);
    expect(command.sprint).toBe(false);
    setCrouch(as(0), { crouched: false });
    expect(db.crewStance.rows).toEqual([]);
  });
  test("a level shot passes over it, and one aimed down does not", () => {
    setCrouch(as(0), { crouched: true });
    const { x, y, topM } = bodyInStance(db, body(0), now);
    expect(topM).toBe(BODY_HEIGHT_M.crouched);
    const shot = (rise: number) =>
      castCharacterBeam(
        [x, y - 5],
        0,
        20,
        [{ id: "c0", x, y, topM }],
        undefined,
        rise,
      )?.id;
    expect(shot(0)).toBeUndefined();
    expect(shot(-0.12)).toBe("c0");
  });
  test("aiming over the cover, or a seat, ends its protection", () => {
    setCrouch(as(0), { crouched: true });
    db.combatAim.insert({ characterId: "c0", active: true });
    expect(bodyInStance(db, body(0), now).topM).toBe(BODY_HEIGHT_M.standing);
    db.combatAim.characterId.update({ characterId: "c0", active: false });
    expect(bodyInStance(db, body(0), now).topM).toBe(BODY_HEIGHT_M.crouched);
    db.couchSeat.insert({ characterId: "c0" });
    expect(bodyInStance(db, body(0), now).topM).toBe(BODY_HEIGHT_M.standing);
  });
  test("others in view see it, and nobody's place is read without need", () => {
    setCrouch(as(0), { crouched: true });
    expect(visibleCrewStance(as(1)).map((r) => r.characterId)).toEqual(["c0"]);
    // Alone with a row: no other body is looked at.
    db.stationVisit = undefined;
    expect(visibleCrewStance(as(0)).map((r) => r.characterId)).toEqual(["c0"]);
  });
  test("the row goes with the next command after a vault, or in another place", () => {
    over(0);
    tidyStance(as(0), { id: "c0", shipId: STATION });
    expect(db.crewStance.rows).toHaveLength(1);
    now += 10_000_000n;
    tidyStance(as(0), { id: "c0", shipId: STATION });
    expect(db.crewStance.rows).toEqual([]);
    setCrouch(as(0), { crouched: true });
    tidyStance(as(0), { id: "c0", shipId: STATION });
    expect(db.crewStance.rows).toHaveLength(1);
    tidyStance(as(0), { id: "c0", shipId: "a-ship" });
    expect(db.crewStance.rows).toEqual([]);
  });
});
