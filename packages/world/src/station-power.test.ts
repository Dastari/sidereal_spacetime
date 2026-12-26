import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { stationBreakerId } from "@sidereal/sim/station-power";
import { stationSections } from "@sidereal/sim/station-sections";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { stationStructure } from "@sidereal/sim/station-structure";
import { placeOnStation, stepStations } from "./station-plan-host";
import {
  changeStationFault,
  ownStationPower,
  setStationMode,
  setStationSwitch,
  stationPower,
  stationPowered,
  visibleStationBatteries,
  visibleStationMachines,
  visibleStationSections,
} from "./station-power";
import { callLift, pressDoor } from "./station-ways";

const changes: { section: string; level: string; at: bigint }[] = [];
vi.mock("./station-hooks", async (original) => ({
  ...(await original<typeof import("./station-hooks")>()),
  onStationSectionPower: (
    _ctx: unknown,
    _station: string,
    section: string,
    level: string,
    at: bigint,
  ) => changes.push({ section, level, at }),
}));

const keyOf = (v: any) => (v?.toHexString ? v.toHexString() : v);
let writes = 0,
  reads = 0;
function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    iter: () => (reads++, [...rows.values()]),
    insert: (r: any) => (writes++, rows.set(keyOf(r[primary]), r), r),
    [primary]: {
      find: (id: any) => (reads++, rows.get(keyOf(id))),
      update: (r: any) => (writes++, rows.set(keyOf(r[primary]), r), r),
      delete: (id: any) => (writes++, rows.delete(keyOf(id))),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) => (
        reads++,
        [...rows.values()].filter((r) => keyOf(r[column]) === keyOf(v))
      ),
    };
  return t;
}
const owners = ["1", "2"].map((n) => Identity.fromString(n.repeat(64)));
let db: any, ctx: any;
const as = (n: number) => ({ ...ctx, sender: owners[n] });
const MINUTE = 60_000_000n;
const panel = KEYSTONE_SERVICES.consoles.find(({ room }) => room === "plant")!;

beforeEach(() => {
  let uuid = 0;
  const byStation = { by_station: "stationId" };
  db = {
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    stationPlanHost: table("stationId", { by_system: "systemId" }),
    stationVisit: table("characterId", byStation),
    stationTester: table("owner"),
    stationDoorState: table("id", byStation),
    stationLiftState: table("id", byStation),
    stationGateState: table("id", byStation),
    stationRoomFight: table("id", byStation),
    stationPower: table("stationId"),
    stationPowerDevice: table("id", byStation),
    stationPowerFault: table("id", byStation),
    stationSectionPower: table("id", byStation),
    // Nobody is in the drone arena here.
    droneArena: table("arenaId"),
    arenaFighter: table("characterId"),
    constructionLocation: table("characterId", { by_instance: "instanceId" }),
    constructionFlightBinding: table("shipId"),
    constructionInstance: table("id"),
    constructionTraversal: table("characterId"),
    constructionStairWalk: table("characterId"),
    characterVitals: table("characterId"),
    evaBody: table("characterId"),
    input: table("characterId"),
    combatAim: table("characterId"),
    activeCharacterSession: table("owner"),
    inventoryContainer: table("id", { by_ship: "shipId" }),
    storageBinding: table("id"),
  };
  ctx = {
    db,
    sender: owners[0],
    timestamp: { microsSinceUnixEpoch: MINUTE },
    newUuidV4: () => "uuid-" + ++uuid,
  };
  db.stationPlanHost.insert({
    stationId: "keystone",
    planId: "keystone",
    planRevision: 3,
    systemId: "sol",
    stage: "testers",
  });
  db.stationTester.insert({ owner: owners[0], addedMicros: 0n });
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
const put = (n: number, deck: number, x: number, y: number) =>
  expect(placeOnStation(ctx, "c" + n, "keystone", { deck, x, y })).toBe(true);
/** In front of the switch panel. */
const atPanel = (n: number) => {
  for (const [dx, dy] of [
    [0, -1.6],
    [0, 1.6],
    [1.6, 0],
    [-1.6, 0],
  ] as const)
    if (
      placeOnStation(ctx, "c" + n, "keystone", {
        deck: panel.deck,
        x: panel.at[0] + dx,
        y: panel.at[1] + dy,
      })
    )
      return;
  throw Error("no room at the panel");
};
const tick = (count = 1, micros = 50_000n) => {
  for (let i = 0; i < count; i++) {
    ctx.timestamp.microsSinceUnixEpoch += micros;
    stepStations(ctx);
  }
};
const revision = () => db.stationPower.stationId.find("keystone").revision;
const flip = (targetId: string, on: boolean, n = 0) =>
  setStationSwitch(as(n), { targetId, on, expectedRevision: revision() });
const market = stationBreakerId("market");
const sections = stationSections(KEYSTONE_PLAN)!;
const ways = stationWaysOf(stationStructure("keystone", 3)!);

describe("station power on the server", () => {
  it("is fully on before anybody looked, and quiet after that", () => {
    expect(stationPower(ctx, "keystone").room("street").level).toBe("mains");
    atPanel(0);
    tick(3);
    expect(db.stationSectionPower.iter()).toHaveLength(10);
    expect(visibleStationSections(ctx)).toEqual([]);
    writes = 0;
    tick(1200);
    expect(writes).toBe(0);
  });

  it("darkens one section for everybody aboard and lights it again", () => {
    atPanel(0);
    put(1, 2, 134, 82);
    tick();
    flip(market, false);
    for (const n of [0, 1])
      expect(visibleStationSections(as(n))).toMatchObject([
        { sectionId: "market", level: "emergency", motion: false },
      ]);
    const power = stationPower(ctx, "keystone");
    expect(power.room("atrium").level).toBe("mains");
    const room = sections.sections.get("market")!.rooms[0]!;
    expect(power.room(room)).toMatchObject({
      level: "emergency",
      sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    tick(10);
    flip(market, true);
    expect(visibleStationSections(ctx)).toEqual([]);
    expect(stationPower(ctx, "keystone").room(room).level).toBe("mains");
  });

  it("listens only to staff at a panel who saw the last change", () => {
    atPanel(0);
    atPanel(1);
    tick();
    expect(() => flip(market, false, 1)).toThrow("Staff only");
    expect(() => flip("board-market", false)).toThrow("No such switch");
    const old = revision();
    flip(market, false);
    expect(() =>
      setStationSwitch(ctx, {
        targetId: market,
        on: true,
        expectedRevision: old,
      }),
    ).toThrow("Somebody else");
    put(0, 2, 134, 82);
    expect(() => flip(market, true)).toThrow("power console");
    // Beside a machine: its own switch works, no other one does.
    put(0, 1, 162, 119.4);
    expect(() => flip("reactor-2", false)).toThrow("power console");
    flip("reactor-1", false);
    expect(ownStationPower(ctx)).toMatchObject([
      { faults: expect.arrayContaining([{ kind: "off", id: "reactor-1" }]) },
    ]);
    expect(ownStationPower(as(1))).toEqual([]);
    expect(ownStationPower(ctx)).toMatchObject([
      { faults: expect.arrayContaining([{ kind: "off", id: market }]) },
    ]);
  });

  it("runs batteries down by the clock with a handful of writes", () => {
    atPanel(0);
    tick();
    for (const id of ["reactor-1", "reactor-2", "reactor-3"]) flip(id, false);
    const full = ownStationPower(ctx)[0]!;
    const battery = full.devices.find(({ id }) => id === "battery-1")!;
    expect(battery.rateW).toBeLessThan(0);
    writes = 0;
    tick(3600, 1_000_000n);
    const steps = writes;
    expect(steps).toBeGreaterThan(0);
    expect(steps).toBeLessThan(200);
    const empty = ownStationPower(ctx)[0]!;
    expect(
      empty.devices.find(({ id }) => id === "battery-1")!.energyJ,
    ).toBeCloseTo(0, 3);
    expect(visibleStationSections(ctx).length).toBeGreaterThan(0);

    for (const id of ["reactor-1", "reactor-2", "reactor-3"]) flip(id, true);
    tick(3600, 1_000_000n);
    expect(visibleStationSections(ctx)).toEqual([]);
  });

  it("tells people aboard which machines run, and how hard the reactors work", () => {
    atPanel(0);
    tick();
    expect(visibleStationMachines(as(1))).toEqual([]);
    put(1, 2, 134, 82);
    const seen = () =>
      new Map(visibleStationMachines(as(1)).map((m) => [m.deviceId, m]));
    const all = seen();
    expect(all.has("battery-1")).toBe(false);
    expect([...all.values()].every(({ running }) => running)).toBe(true);
    const { load } = all.get("reactor-1")!;
    expect(load).toBeGreaterThan(0);
    expect(all.get("pump-1")!.load).toBe(0);
    for (const id of ["reactor-1", "reactor-3", "pump-1"]) flip(id, false);
    tick(2, 1_000_000n);
    const now = seen();
    expect(
      [...now.values()].filter((m) => !m.running).map((m) => m.deviceId),
    ).toEqual(["reactor-1", "reactor-3", "pump-1"]);
    // The others take over.
    expect(now.get("reactor-2")!.load).toBeGreaterThan(load);
  });

  it("tells people aboard what the lamps of the batteries show, without a write for each step", () => {
    atPanel(0);
    tick();
    expect(visibleStationBatteries(as(1))).toEqual([]);
    put(1, 2, 134, 82);
    const seen = () =>
      visibleStationBatteries(as(1)).find((b) => b.deviceId === "battery-1")!;
    expect(seen()).toMatchObject({ charge: 1, perSecond: 0, working: true });
    for (const id of ["reactor-1", "reactor-2", "reactor-3"]) flip(id, false);
    // It looks once more a second after a switch.
    tick(2, 1_000_000n);
    const start = seen(),
      later = 300;
    expect(start.perSecond).toBeLessThan(0);
    tick(later, 1_000_000n);
    expect(seen()).toEqual(start);
    // The same row says what is in it now, as the next solve finds it.
    flip(market, false);
    const seconds = Number(seen().sinceMicros - start.sinceMicros) / 1e6;
    expect(seconds).toBeGreaterThanOrEqual(later);
    expect(seen().charge).toBeCloseTo(
      start.charge + start.perSecond * seconds,
      1,
    );
    flip("battery-1", false);
    expect(seen()).toMatchObject({ perSecond: 0, working: false });
  });

  it("catches up after hours without anybody aboard", () => {
    atPanel(0);
    tick();
    for (const id of ["reactor-1", "reactor-2", "reactor-3"]) flip(id, false);
    const before = ctx.timestamp.microsSinceUnixEpoch;
    changes.length = 0;
    tick(1, 24n * 60n * MINUTE);
    expect(
      ownStationPower(ctx)[0]!.devices.find(({ id }) => id === "battery-1")!
        .energyJ,
    ).toBeCloseTo(0, 3);
    // Every section went dark, and at the moment when it did, not now.
    const dark = changes.filter(({ level }) => level === "emergency");
    expect(new Set(dark.map(({ section }) => section)).size).toBe(10);
    expect(changes.map(({ at }) => at)).toEqual(
      changes.map(({ at }) => at).sort((a, b) => Number(a - b)),
    );
    for (const { section, at } of dark) {
      expect(at).toBeGreaterThan(before);
      expect(at).toBeLessThan(before + 6n * 60n * MINUTE);
      expect(
        db.stationSectionPower.id.find("keystone/" + section).sinceMicros,
      ).toBeGreaterThanOrEqual(at);
    }
    writes = 0;
    tick(100);
    expect(writes).toBe(0);
  });

  it("stops the lift and leaves the stairs", () => {
    atPanel(0);
    tick();
    const [liftId, section] = [...sections.ofLink].find(
      ([id]) => ways.shafts.get(id)?.link.kind === "lift",
    )!;
    const shaft = ways.shafts.get(liftId)!,
      stop = shaft.link.stops[0]!,
      { side } = shaft.doors.get(stop.deck)!,
      [x0, y0, x1, y1] = shaft.link.rect,
      out = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] }[side]!;
    put(
      1,
      stop.deck,
      (x0 + x1) / 2 + out[0]! * ((x1 - x0) / 2 + 1.4),
      (y0 + y1) / 2 + out[1]! * ((y1 - y0) / 2 + 1.4),
    );
    const call = () => callLift(as(1), { liftId, deck: stop.deck });
    flip(stationBreakerId(section), false);
    expect(call).toThrow("No power. Use the stairs");
    flip(stationBreakerId(section), true);
    call();
  });

  it("stops the cargo bay's beams and lifts with their switchboard", () => {
    atPanel(0);
    tick();
    const [bay] = KEYSTONE_PLAN.cargoBays!,
      beams = bay!.emitters.map(({ id }) => id);
    const working = () => [
      ...beams.filter((id) =>
        stationPowered(ctx, "keystone", { kind: "beam", id }),
      ),
      ...bay!.lifts.filter((id) =>
        stationPowered(ctx, "keystone", { kind: "lift", id }),
      ),
    ];
    expect(working()).toEqual([...beams, ...bay!.lifts]);
    flip(beams[0]!, false);
    expect(working()).toEqual([...beams.slice(1), ...bay!.lifts]);
    const board = stationBreakerId(sections.ofRoom.get("cargo")!);
    flip(board, false);
    expect(working()).toEqual([]);
    flip(board, true);
    flip(beams[0]!, true);
    expect(working()).toEqual([...beams, ...bay!.lifts]);
  });

  it("drives doors from their own cells for ten minutes, then by crank", () => {
    atPanel(0);
    const door = KEYSTONE_PLAN.doors.find(
      ({ id, kind }) =>
        ["sliding", "glass"].includes(kind) &&
        sections.ofDoor.get(id)!.join() === "market",
    )!;
    const [x, y] = door.at,
      along = ways.doorways.get(door.id)!.axis === 0;
    put(1, door.deck, along ? x : x + 1.5, along ? y + 1.5 : y);
    tick(40);
    const row = () => db.stationDoorState.id.find(`keystone/${door.id}`);
    expect(row().open).toBe(true);
    flip(market, false);
    tick(20);
    expect(row().open).toBe(true);
    expect(() => pressDoor(as(1), { doorId: door.id })).toThrow("by itself");

    // Its cell runs out while it stands open: it stays open. Cranked shut, it
    // stays shut until somebody cranks again.
    tick(1, 10n * MINUTE);
    tick(100);
    expect(row().open).toBe(true);
    pressDoor(as(1), { doorId: door.id });
    tick(100);
    expect(row()?.open ?? false).toBe(false);
    pressDoor(as(1), { doorId: door.id });
    tick(100);
    expect(row().open).toBe(true);
    flip(market, true);
    put(1, 2, 134, 82);
    tick(200);
    expect(row()).toBeUndefined();
  });

  it("keeps switches and charge when the services list changes", () => {
    atPanel(0);
    tick();
    flip("reactor-1", false);
    flip(market, false);
    const row = db.stationPower.stationId.find("keystone");
    db.stationPower.stationId.update({ ...row, services: "older" });
    changeStationFault(ctx, "keystone", "off", "reactor-1", false);
    const now = ownStationPower(ctx)[0]!;
    expect(now.faults.filter(({ id }) => !id.startsWith("gun-"))).toEqual([
      { kind: "off", id: market },
    ]);
    expect(visibleStationSections(ctx)).toHaveLength(1);
  });

  it("delivers guns switched off, to a station that stands already too, and leaves them as staff set them", () => {
    const guns = () =>
      ownStationPower(ctx)[0]!
        .faults.filter(({ kind, id }) => kind === "off" && /^gun-/.test(id))
        .map(({ id }) => id);
    atPanel(0);
    tick();
    expect(guns()).toHaveLength(18);
    // A station of the release before: it has never heard of guns.
    for (const table of [db.stationPowerFault, db.stationPowerDevice])
      for (const row of [...table.iter()])
        if (/gun-/.test(row.id)) table.id.delete(row.id);
    const old = db.stationPower.stationId.find("keystone");
    db.stationPower.stationId.update({ ...old, services: "older" });
    tick();
    expect(guns()).toHaveLength(18);
    expect(visibleStationSections(ctx)).toEqual([]);
    flip("gun-1-laser", true);
    const now = db.stationPower.stationId.find("keystone");
    db.stationPower.stationId.update({ ...now, services: "older" });
    tick();
    expect(guns()).toHaveLength(17);
  });

  it("keeps every room lit at action stations with all guns on", () => {
    atPanel(0);
    tick();
    for (const row of [...db.stationPowerFault.iter()])
      changeStationFault(ctx, "keystone", "off", row.targetId, false);
    setStationMode(ctx, "keystone", "combat");
    const row = ownStationPower(ctx)[0]!;
    expect(row.sections.filter(({ level }) => level !== "mains")).toEqual([]);
    const guns = row.devices.filter(({ id }) => /^gun-/.test(id));
    expect(guns).toHaveLength(24);
    for (const { id, supply } of guns) expect(supply, id).toBeCloseTo(1, 6);
    setStationMode(ctx, "keystone", "industry");
    expect(ownStationPower(ctx)[0]!.demandW).toBeLessThan(row.demandW);
  });
});
