import { expect, it } from "vitest";
import {
  berthLine,
  fitText,
  stationBerthBoards,
  walkToBerth,
} from "./station-berth-board";
import { KEYSTONE_PLAN as plan } from "./station-plan";
import { stationWays } from "./station-wayfinding";
import { signTextWidth } from "./station-sign-text";

const ways = stationWays(plan);
const board = {
  id: "board",
  wing: "main",
  deck: 2,
  room: "arrivals",
  kind: "berth-board",
  at: [121, 117] as [number, number],
  rotationDeg: 0,
  text: "Departures",
};

it("lists every berth a visitor can walk to, with the way in metres", () => {
  const [all] = stationBerthBoards({ ...plan, fixtures: [board] }, ways);
  const reachable = plan.berths.filter(
    (b) => b.kind !== "eva" && walkToBerth(ways, board, b.id) !== undefined,
  );
  expect(all.rows.map((r) => r.berth)).toEqual(reachable.map((b) => b.id));
  expect(all.title).toBe("DEPARTURES");
  // Never shorter than the crow flies.
  for (const { berth, walk } of all.rows) {
    const { at } = plan.berths.find((b) => b.id === berth)!;
    expect(parseInt(walk)).toBeGreaterThanOrEqual(
      Math.hypot(at[0] - board.at[0], at[1] - board.at[1]) - 2.5,
    );
  }
});
it("lists only the lanes it is asked for", () => {
  const [freight] = stationBerthBoards(
    { ...plan, fixtures: [{ ...board, group: "freight" }] },
    ways,
  );
  expect(freight.rows.map((r) => r.berth)).toContain("H1");
  expect(freight.rows.map((r) => r.berth)).not.toContain("N1");
});
it("says in a word what a berth does, and never names a reserved ship", () => {
  expect(berthLine(undefined).word).toBe("");
  expect(
    berthLine({
      berthId: "N1",
      state: "assigned",
      tone: "warn",
      lines: ["Reserved"],
    }),
  ).toEqual({ ship: "", word: "RESERVED", tone: "warn" });
  expect(
    berthLine({ berthId: "N2", state: "docked", shipName: "Wayfarer" }),
  ).toEqual({ ship: "WAYFARER", word: "DOCKED", tone: "on" });
});
it("cuts a long ship's name to its column", () => {
  const cut = fitText("THE UNREASONABLY LONG NAME OF A SHIP", 0.3, 2);
  expect(cut.endsWith("...")).toBe(true);
  expect(signTextWidth(cut, 0.3, "label")).toBeLessThanOrEqual(2);
  expect(fitText("WREN", 0.3, 2)).toBe("WREN");
});
it("keeps the boards of Keystone as large in the plan as they are drawn", () => {
  const boards = stationBerthBoards(plan, ways);
  expect(boards.length).toBeGreaterThan(1);
  for (const { id, size } of boards) {
    const planned = plan.fixtures.find((f) => f.id === id)!.size!;
    size.forEach((v, i) => expect(planned[i]).toBeCloseTo(v, 5));
  }
});
