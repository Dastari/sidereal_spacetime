import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { berthLine } from "@sidereal/content/station-berth-board";
import { stationBerthsNow } from "./station-berth-board";

const station = {
  stationId: "keystone",
  planId: plan.id,
  planRevision: plan.revision,
};
const row = (berthId: string, state: string, shipId = "") => ({
  stationId: "keystone",
  berthId,
  state,
  shipId,
});
const names = new Map([["wren", "Second Breakfast"]]);
const now = (rows: ReturnType<typeof row>[]) =>
  stationBerthsNow(station, rows, (id) => names.get(id))!;

it("tells the boards which berths are free, reserved or taken, and by whom", () => {
  const list = now([
    row("N1", "docked", "wren"),
    row("N2", "assigned"),
    row("N3", "closed"),
    row("N4", "docked", "out-of-sight"),
    { ...row("L1", "docked", "wren"), stationId: "another" },
  ]);
  const says = (id: string) => {
    const { ship, word } = berthLine(list.find((b) => b.berthId === id));
    return [ship, word];
  };
  expect(says("N1")).toEqual(["SECOND BREAKFAST", "DOCKED"]);
  expect(says("N2")).toEqual(["", "RESERVED"]);
  expect(says("N3")).toEqual(["", "CLOSED"]);
  expect(says("N4")).toEqual(["", "DOCKED"]);
  expect(says("L1")).toEqual(["", "FREE"]);
});

it("gives the same list while nothing on a board changes", () => {
  const list = now([row("N1", "docked", "wren")]);
  expect(now([row("N1", "docked", "wren")])).toBe(list);
  expect(now([])).not.toBe(list);
});

it("says nothing of a station it does not know", () => {
  expect(
    stationBerthsNow({ ...station, planId: "none" }, [], () => undefined),
  ).toBeUndefined();
});
