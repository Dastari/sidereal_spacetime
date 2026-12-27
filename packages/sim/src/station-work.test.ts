import { expect, test } from "vitest";
import {
  KEYSTONE_PLAN as plan,
  type StationFixture,
} from "@sidereal/content/station-plan";
import { stationShop } from "@sidereal/content/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { editStation, readStationCommands } from "./station-draft";
import { stationPageScreens } from "./page-screens";
import { compileStation, furnishOf } from "./station-structure";
import { compileStationWays, stationLiftInReach } from "./station-ways";
import { workFault } from "./station-work";

test("a moved shop uses its actual stock and staff, and a landing button only calls its own lift", () => {
  const counter: StationFixture = {
    id: "work-1",
    wing: "main",
    deck: 2,
    room: "guns",
    kind: "work-counter",
    connection: "weapons",
    at: [92, 92],
    rotationDeg: 0,
  };
  const fixtures = [
    counter,
    { ...counter, id: "work-2", kind: "work-shelf", at: [86, 102] },
    {
      ...counter,
      id: "work-3",
      room: "atrium",
      kind: "work-lift",
      at: [118, 62],
      connection: "l1-lift-2",
    },
  ];
  const done = editStation(
    plan,
    readStationCommands(
      fixtures.map((fixture) => ({ do: "add-fixture", fixture })),
    ),
    { baseline: plan },
  );
  if (!done.ok) throw Error(done.problems[0]!.text);
  const station = compileStation(done.document, furnishOf(done.document)),
    layout = shopLayout(station, stationShop("weapons")!)!;
  expect(layout.desks[0]?.piece).toBe(counter.id);
  expect(layout.pieces.find((p) => p.kind === "keeper")?.at).toEqual([
    92, 93.1,
  ]);
  expect(layout.displays.some((d) => d.piece === "work-2")).toBe(true);
  expect(stationPageScreens(station).some((p) => p.id === "page:weapons")).toBe(
    true,
  );
  const place = { wing: "main", deck: 2, x: 118, y: 61, link: "" };
  const reach = (p: typeof plan) =>
    stationLiftInReach(compileStationWays(p).shafts.get("l1-lift-2")!, place);
  expect(reach(plan)).toBeUndefined();
  expect(reach(done.document)).toBe("landing");
  expect(workFault(plan, { ...counter, connection: "general" })).toMatch(
    /shop/,
  );
  expect(workFault({ ...plan, id: "unpowered" }, counter)).toMatch(/No power/);
});

test("a drill panel uses the same size after saving and undo restores the room", () => {
  const fixture = {
    id: "work-panel",
    wing: "main",
    room: "guns",
    deck: 2,
    at: [92, 92],
    rotationDeg: 0,
    kind: "drill-panel",
    connection: "drill",
  };
  const added = editStation(
    plan,
    readStationCommands([{ do: "add-fixture", fixture }]),
    { baseline: plan },
  );
  if (!added.ok) throw Error(added.problems[0]!.text);
  const placed = added.document.fixtures.find((f) => f.id === fixture.id)!;
  expect(placed.size).toEqual(
    plan.fixtures.find((f) => f.kind === "drill-panel")!.size,
  );
  expect(workFault(plan, { ...placed, connection: "deliveries" })).toBeTruthy();
  const undone = editStation(added.document, added.undo, { baseline: plan });
  expect(undone.ok && undone.document.fixtures).toEqual(plan.fixtures);
});
