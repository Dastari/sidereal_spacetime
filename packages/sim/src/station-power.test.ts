import { describe, expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  KEYSTONE_SERVICES,
  type StationServices,
} from "@sidereal/content/station-services";
import { LINE_DESIGNS, lanesLoadKw, lineLoadKw } from "./factory-line-designs";
import { shipComponentCatalogFor } from "./prefab-ship-systems";
import {
  advanceStationPower,
  changeStationPower,
  compileStationPower,
  freshStationPower,
  settleStationPower,
  solveStationPower,
  stationBreakerId,
  type StationPowerState,
} from "./station-power";
import { stationPowerAnswers, stationSections } from "./station-sections";

const net = compileStationPower(KEYSTONE_PLAN, KEYSTONE_SERVICES);
const fresh = freshStationPower(net);
const lines = LINE_DESIGNS.filter(({ place }) => "room" in place);
const works = (loadKw: (line: (typeof lines)[number]) => number) => ({
  ...fresh,
  linesW: new Map([["works", sumOf(lines.map(loadKw)) * 1000]]),
});
const sumOf = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
/** Every lane of every machine of the hall at work. */
const busy: StationPowerState = works(({ layout }) => lineLoadKw(layout));
/** The lines as they are set up: one lane of each machine has an order. */
const usual: StationPowerState = works(({ layout, orders }) =>
  lanesLoadKw(layout, new Set(Object.keys(orders))),
);
const REACTORS = ["reactor-1", "reactor-2", "reactor-3"];
const SECTIONS = KEYSTONE_SERVICES.sections.map(({ id }) => id);
const boards = new Set(KEYSTONE_SERVICES.nodes.map(({ id }) => id));
/** Lines of the two rings, from board to board. */
const ring = KEYSTONE_SERVICES.routes.filter(
  ({ channel, from, to }) =>
    channel === "power" && boards.has(from) && boards.has(to),
);
const touching = (board: string) =>
  ring.filter(({ from, to }) => from === board || to === board);
const after = (
  change: Partial<Record<"off" | "cut" | "broken", readonly string[]>>,
  state: StationPowerState = fresh,
): StationPowerState => ({
  ...state,
  off: new Set(change.off ?? state.off),
  cut: new Set(change.cut ?? state.cut),
  broken: new Set(change.broken ?? state.broken),
});
const dark = (state: StationPowerState) =>
  [...solveStationPower(net, state).sections]
    .filter(([, { level }]) => level !== "mains")
    .map(([id, { level }]) => `${id}:${level}`);
/** Solves and lets time pass until nothing changes any more. */
const run = (state: StationPowerState, seconds: number) => {
  const { state: now, solve, atS } = settleStationPower(net, state, 0, seconds);
  return { state: now, solve: solve!, atS };
};

describe("station power", () => {
  it("runs Keystone on its reactors and then has nothing left to do", () => {
    const solve = solveStationPower(net, fresh);
    expect(dark(fresh)).toEqual([]);
    expect(solve.generationW).toBeGreaterThanOrEqual(solve.demandW - 1);
    expect(solve.availableW).toBeGreaterThan(solve.demandW * 1.2);
    expect(solve.nextS).toBeUndefined();
  });

  it("gives a full factory hall all of its power", () => {
    const { supply, demandW } = solveStationPower(net, busy);
    expect(demandW).toBeGreaterThan(solveStationPower(net, fresh).demandW);
    expect(Object.entries(supply).filter(([, v]) => v < 1)).toEqual([]);
  });

  it("has enough for a fight that lasts a whole day", () => {
    const { solve, state } = run({ ...fresh, mode: "combat" }, 24 * 3600);
    expect(dark(state)).toEqual([]);
    expect(solve.demandW).toBeGreaterThan(
      solveStationPower(net, fresh).demandW,
    );
    expect(solve.availableW).toBeGreaterThan(solve.demandW);
    expect(Object.entries(solve.supply).filter(([, v]) => v < 1)).toEqual([]);
  });

  it("uses the stats of the ship catalogue", () => {
    const catalog = shipComponentCatalogFor(KEYSTONE_SERVICES.catalog);
    const reactor = catalog.components.find(({ id }) => id === "reactor.xl")!;
    const devices = net.devices("industry");
    const one = devices.find(({ id }) => id === "reactor-1")!;
    expect(one.generationW).toBe(reactor.power.generationKw * 1000);
    expect(one.definition).toMatch(/^reactor\.xl@/);
  });

  it("builds with the parts of ships, each in the size of the catalogue", () => {
    const parts = new Map(
      shipComponentCatalogFor(KEYSTONE_SERVICES.catalog).components.map((c) => [
        c.id,
        c,
      ]),
    );
    for (const { id, component, size, arm } of KEYSTONE_SERVICES.equipment) {
      if (arm) continue; // The gun mounts give these their size.
      const [low, high] = parts.get(component)!.mount.envelopeM;
      size.forEach((v, axis) =>
        expect(v, `${id} is a ${component}`).toBeCloseTo(
          high[axis]! - low[axis]!,
          3,
        ),
      );
    }
  });

  it("opens one breaker and only that section goes dark", () => {
    for (const id of SECTIONS) {
      const state = after({ off: [stationBreakerId(id)] });
      expect(dark(state)).toEqual([`${id}:emergency`]);
      expect(solveStationPower(net, state).sections.get(id)).toMatchObject({
        motion: false,
        reason: "breaker",
        suppliedW: 0,
      });
    }
    expect(dark(after({ off: [] }))).toEqual([]);
  });

  it("survives any single cut of the ring, and two cuts darken what is between", () => {
    for (const { id } of ring)
      expect(dark(after({ cut: [id] })), id).toEqual([]);
    const lines = touching("board-market").map(({ id }) => id);
    expect(lines).toHaveLength(2);
    expect(dark(after({ cut: lines }))).toEqual(["market:emergency"]);
    expect(
      solveStationPower(net, after({ cut: lines })).sections.get("market")!
        .reason,
    ).toBe("no-feed");
  });

  it("feeds a stretch through one trunk after a cut at both main boards", () => {
    // The whole ring hangs on one end now: the trunk still carries it.
    const [cut] = touching("main-b").filter(
      ({ from, to }) => ![from, to].includes("main-a"),
    );
    expect(dark(after({ cut: [cut!.id] }))).toEqual([]);
  });

  it("sheds the last in the ship's order when a trunk is too narrow", () => {
    const board = "board-market",
      [kept, lost] = touching(board).map(({ id }) => id);
    const narrow = (kw: number) => {
      const tight = {
        ...net,
        lines: net.lines.map((line) =>
          line.routeId === kept
            ? { ...line, capacityPerSecond: kw * 1000 }
            : line,
        ),
      };
      return solveStationPower(tight, after({ cut: [lost!] }));
    };
    const full = narrow(600).sections.get("market")!,
      low = narrow(60).sections.get("market")!,
      none = narrow(5).sections.get("market")!;
    expect(full.level).toBe("mains");
    expect(low).toMatchObject({ level: "low", motion: true, reason: "shed" });
    expect(low.suppliedW).toBeLessThanOrEqual(60e3 + 1);
    expect(none.level).toBe("emergency");
  });

  it("lets batteries carry a lost reactor, then sheds, then recovers", () => {
    const lost = after({ off: REACTORS.slice(0, 2) }, usual);
    const first = solveStationPower(net, lost);
    expect(first.devices.get("battery-1")!.rateW).toBeLessThan(0);
    expect([...first.sections.values()].every((s) => s.level === "mains")).toBe(
      true,
    );
    const later = run(lost, 24 * 3600);
    expect(later.solve.nextS).toBeUndefined();
    expect(later.solve.storedJ).toBeCloseTo(0, 3);
    // One large reactor runs all but the factory while no gun is in use.
    const works = later.solve.supply["load:works:services"]!;
    expect(works).toBeLessThan(1);
    expect(works).toBeGreaterThan(0.45);
    // Only the factory runs low.
    expect(dark(later.state)).toEqual(["works:low"]);

    const fight = run({ ...later.state, mode: "combat" }, 24 * 3600);
    const levels = [...fight.solve.sections.values()];
    expect(levels.some(({ level }) => level === "low")).toBe(true);
    // Doors, lifts and lights go last: they have power as long as one reactor runs.
    expect(levels.every(({ motion }) => motion)).toBe(true);
    expect(levels.every(({ level }) => level !== "emergency")).toBe(true);

    const back = run(after({ off: [] }, later.state), 24 * 3600);
    expect(dark(back.state)).toEqual([]);
    expect(back.solve.storedJ).toBeCloseTo(
      [...net.capacityJ.values()].reduce((a, b) => a + b, 0),
      0,
    );
    expect(back.solve.nextS).toBeUndefined();
  });

  it("goes dark without reactors and starts again from its solar panels", () => {
    const off = run(after({ off: REACTORS }), 24 * 3600);
    expect(off.solve.availableW).toBeLessThan(200e3);
    const on = run(after({ off: [] }, off.state), 3600);
    expect(dark(on.state)).toEqual([]);
    for (const id of REACTORS)
      expect(on.state.devices.get(id)!.running, id).toBe(true);
  });

  it("stops a reactor that no line joins to fuel", () => {
    const fuel = KEYSTONE_SERVICES.routes
      .filter(({ channel }) => channel === "fuel")
      .map(({ id }) => id);
    expect(fuel.length).toBeGreaterThan(0);
    const dry = solveStationPower(net, after({ cut: fuel }));
    for (const id of REACTORS) expect(dry.devices.get(id)!.running).toBe(false);
  });

  it("loses the charge of a destroyed battery", () => {
    const solve = solveStationPower(net, after({ broken: ["battery-1"] }));
    expect(solve.devices.get("battery-1")!.energyJ).toBe(0);
    expect(solve.devices.get("battery-2")!.energyJ).toBeGreaterThan(0);
  });

  it("gives the same answer in one long step as in many short ones", () => {
    // One battery bank is empty before the end, and the other takes over.
    const lost = after({ off: REACTORS.slice(0, 1) }),
      once = run(lost, 900);
    let state = lost,
      nextS: number | undefined = 0,
      at = 0;
    for (let i = 0; i < 90; i++) {
      const step = settleStationPower(net, state, nextS, 10);
      // The remaining seconds of this look.
      state = advanceStationPower(net, step.state, 10 - step.atS);
      nextS = step.solve
        ? step.solve.nextS && step.solve.nextS - (10 - step.atS)
        : nextS! - 10;
      at += 10;
    }
    expect(at).toBe(900);
    const stored = (s: StationPowerState) =>
      [...s.devices.values()].reduce((sum, d) => sum + d.energyJ, 0);
    const end = advanceStationPower(net, once.state, 900 - once.atS);
    expect(stored(state) / stored(end)).toBeCloseTo(1, 6);
  });

  it("switches in the middle of a discharge without losing a joule", () => {
    const lost = run(after({ off: REACTORS.slice(0, 1) }), 1);
    const rate = lost.solve.devices.get("battery-1")!.rateW,
      energy = lost.state.devices.get("battery-1")!.energyJ;
    const on = changeStationPower(net, lost.state, lost.solve.nextS, 100, {
      off: new Set(),
    });
    expect(on.state.devices.get("battery-1")!.energyJ).toBeCloseTo(
      energy + rate * 100,
      3,
    );
    expect(on.solve.nextS).toBe(1);
  });

  it("refuses equipment that no ship has", () => {
    const odd = structuredClone(
      KEYSTONE_SERVICES,
    ) as unknown as StationServices;
    (odd.equipment[0] as { component: string }).component = "station-reactor";
    expect(() => compileStationPower(KEYSTONE_PLAN, odd)).toThrow(/unknown/);
  });
});

describe("asking for power", () => {
  const sections = stationSections(KEYSTONE_PLAN)!;
  const ask = (...dead: string[]) =>
    stationPowerAnswers(KEYSTONE_PLAN, (sectionId) =>
      dead.includes(sectionId)
        ? { sectionId, level: "emergency", motion: false, sinceMicros: 5n }
        : undefined,
    );
  it("answers for rooms, doors and lifts by section", () => {
    const room = KEYSTONE_SERVICES.sections.find(({ id }) => id === "market")!
      .rooms[0]!;
    expect(ask().room(room).level).toBe("mains");
    expect(ask("market").room(room)).toMatchObject({
      level: "emergency",
      sinceMicros: 5n,
    });
    for (const link of KEYSTONE_PLAN.links)
      expect(sections.ofLink.has(link.id), link.id).toBe(true);
    const lift = [...sections.ofLink].find(([, id]) => id === "market")!;
    expect(ask("market").link(lift[0]).level).toBe("emergency");
    expect(ask("works").link(lift[0]).level).toBe("mains");
  });
  it("counts the open space over a hall as the hall", () => {
    for (const { id, kind, district } of KEYSTONE_PLAN.rooms)
      if (kind === "void")
        expect(sections.ofRoom.get(id), id).toBe(
          id.startsWith("v-P") ? "hangars" : district,
        );
  });
  it("keeps a door between two sections alive until both are dark", () => {
    const [door, [a, b]] = [...sections.ofDoor].find(
      ([, ids]) => ids.length === 2,
    )! as [string, string[]];
    expect(ask(a!).door(door).level).toBe("mains");
    expect(ask(a!, b!).door(door).level).toBe("emergency");
    for (const { id } of KEYSTONE_PLAN.doors)
      expect(sections.ofDoor.get(id)!.length, id).toBeGreaterThan(0);
  });
});
