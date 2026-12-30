import { expect, test, vi } from "vitest";
import { shipSizeClass } from "./station-docking";
import {
  createStarChart,
  createStarCourse,
  type KnownStars,
} from "./star-chart";

vi.mock("./station-docking", () => ({ shipSizeClass: vi.fn(() => "S") }));

const system = (id: string, x: number, more = {}) => ({
    ...{ id, name: id.toUpperCase(), x, y: 0, radiusM: 100 },
    ...{ law: "watch", star: "", visited: true, bodiesJson: "[]" },
    ...more,
  }),
  lane = (from: string, to: string, more = {}) => ({
    ...{ id: `${from}-${to}`, fromSystemId: from, toSystemId: to },
    ...{ fromGateId: `gate-${from}-${to}`, toGateId: `gate-${to}-${from}` },
    ...{ look: "halves", seconds: 20, open: true },
    ...more,
  }),
  table = (rows: object[]) => ({ iter: () => rows.values() }),
  database = (
    systems: object[],
    lanes: object[] = [],
    ships: object[] = [],
    stations: object[] = [],
  ) =>
    ({
      ...{ ownStarSystems: table(systems), ownStarLanes: table(lanes) },
      ...{ ownShips: table(ships), visibleOwnStations: table(stations) },
    }) as unknown as Parameters<ReturnType<typeof createStarChart>>[0];

test("who knows only the own system gets no chart of the stars", () => {
  const chart = createStarChart();
  expect(chart(database([]), "a")).toBeUndefined();
  expect(chart(database([system("a", 0)]), "a")).toBeUndefined();
  // The own system comes a moment later than the rest after a jump.
  expect(
    chart(database([system("a", 0), system("b", 900)]), "c"),
  ).toBeUndefined();
});

test("the chart has the price for this ship, what belongs to the player, and no planets of a strange system", () => {
  const read = createStarChart(),
    planet = { id: "p", kind: "planet", name: "P", x: 1, y: 2, appearance: "" },
    rows = [
      system("a", 0, { bodiesJson: JSON.stringify([planet]) }),
      system("b", 900, { law: "wild", visited: false }),
    ],
    lanes = [lane("a", "b", { look: "wild", toGateId: "" })],
    ships = [
      { id: "s1", name: "One", x: 5, y: 5 },
      { id: "s2", name: "Two", x: 890, y: 5 },
      { id: "st", name: "Home", x: 0, y: 9 },
    ],
    stations = [
      { shipId: "st", name: "Home", systemId: "a", mine: true },
      { shipId: "x", name: "Not mine", systemId: "b", mine: false },
    ],
    db = database(rows, lanes, ships, stations),
    chart = read(db, "a", "s1")!;
  expect(chart.systems).toMatchObject([
    { id: "a", ships: ["One"], stations: ["Home"], law: "watch" },
    { id: "b", ships: ["Two"], stations: [], law: "wild" },
  ]);
  expect(chart.systems[0]!.bodies).toHaveLength(1);
  expect(chart.systems[1]!.bodies).toBeUndefined();
  expect(chart.lanes).toMatchObject([
    { from: "a", to: "b", law: "wild", oneWay: true, seconds: 20 },
  ]);
  expect(chart.lanes[0]!.fare).toBeGreaterThanOrEqual(0);
  expect(chart.lanes[0]!.shut).toBeUndefined();
  // The same object while nothing changes: the map is not painted again.
  expect(read(db, "a", "s1")).toBe(chart);
  vi.mocked(shipSizeClass).mockReturnValue("XL");
  expect(read(db, "a", "s1")!.lanes[0]!.shut).toMatch(/up to size M/);
  vi.mocked(shipSizeClass).mockReturnValue("S");
  const broken = database(rows, [lane("a", "b", { open: false })]);
  expect(read(broken, "a")!.lanes[0]!.shut).toBeTruthy();
});

test("a course leads from gate to gate and ends in the system it was set to", () => {
  const read = createStarChart(),
    course = createStarCourse(),
    db = database(
      [system("a", 0), system("b", 900), system("c", 1800)],
      [lane("a", "b"), lane("c", "b")],
    ),
    marks: string[] = [],
    at = (here: string, there = true): KnownStars => {
      const chart = read(db, here, "ship", course.goalOf("me"))!;
      course.follow(chart, (gate) => {
        if (there) marks.push(gate);
        return there;
      });
      return chart;
    };
  course.set("me", "c");
  expect(at("a").goal).toBe("c");
  at("a");
  expect(marks).toEqual(["gate-a-b"]);
  // The gate of the next system may come a moment later than the ship.
  at("b", false);
  at("b");
  at("b");
  expect(marks).toEqual(["gate-a-b", "gate-b-c"]);
  at("c");
  expect(course.goalOf("me")).toBeUndefined();
  course.set("me", "a");
  expect(course.goalOf("somebody else")).toBeUndefined();
  course.clear();
  expect(at("c").goal).toBeUndefined();
  expect(marks).toHaveLength(2);
});

test("nobody is sent to a gate that they do not know", () => {
  const course = createStarCourse(),
    go = vi.fn(() => true);
  course.set("me", "a");
  const chart = createStarChart()(
    database(
      [system("a", 0), system("b", 900)],
      [lane("a", "b", { toGateId: "" })],
    ),
    "b",
    "ship",
    course.goalOf("me"),
  );
  course.follow(chart, go);
  expect(go).not.toHaveBeenCalled();
});
