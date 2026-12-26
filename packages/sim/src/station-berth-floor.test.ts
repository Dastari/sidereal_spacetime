import { expect, it } from "vitest";
import { every } from "@sidereal/content/test-every";
import {
  KEYSTONE_PLAN as plan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { evaExitThrough, prefabEvaModel, rotate } from "./eva";
import { sweepDeckCircle } from "./construction-collision";
import { hatchOffsets, hatchPlace, stationChamber } from "./station-airlock";
import { berthFrame, fitBerth, shipDockProfile } from "./station-docking";
import {
  CLOSED_PASSAGES,
  stationStructure,
  type StationPassages,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import {
  berthBoarding,
  berthPassages,
  shipToStation,
  stationToShip,
  withBerthPassages,
  type BerthedShip,
} from "./station-berth-floor";

import { createStationFooting, stationLiveOfRows } from "./station-ways-client";

const station = stationStructure("keystone", plan.revision)!;
function berthed(berthId: string, prefab: string, open = true): BerthedShip {
  const doc = prefabById(prefab)!;
  const model = prefabEvaModel(
    doc,
    prefabComponentCatalogFor("ship-components-v1@4"),
  );
  const r = fitBerth(plan, berthId, shipDockProfile(model, doc.sizeClass));
  if (!r.ok) throw Error(r.code);
  return {
    ...r.fit,
    shipId: prefab,
    model,
    openEntries: new Set(open ? [r.fit.entryId] : []),
    open,
  };
}
const passages = (ships: BerthedShip[]): StationPassages => {
  const { doors, extra } = berthPassages(plan, ships);
  return { doors: new Set(doors), extra };
};
/** Walk in 0.24 m steps until the ship takes the walker, or the steps run out. */
function walkTo(
  ship: BerthedShip,
  from: StationPoint,
  way: StationPoint[],
  steps = 400,
) {
  let at = from;
  for (const goal of way)
    for (let i = 0; i < steps; i++) {
      const d: StationPoint = [goal[0] - at[0], goal[1] - at[1]],
        l = Math.hypot(...d);
      if (l < 0.15) break;
      const walk: StationPoint = [d[0] / l, d[1] / l];
      const board = berthBoarding([ship], at, walk);
      if (board) return { at, board };
      const here = { x: at[0], y: at[1] };
      const frame = stationDeckFrame(station, "s", 2, passages([ship]), here)!;
      at = sweepDeckCircle(
        frame,
        { shipId: "s", deckId: frame.deckId, position: at },
        [walk[0] * Math.min(l, 0.24), walk[1] * Math.min(l, 0.24)],
        0.3,
      ).position;
    }
  return { at, board: undefined };
}

it("walks from the Wharf through the collar into a ship at one unbroken point", () =>
  every(["fed.s.wren", "fed.m.crest", "fed.m.heron-fleet"], (prefab) => {
    const ship = berthed("N2", prefab);
    const inside = ship.collarM + 1;
    const { at, board } = walkTo(
      ship,
      [134, 133],
      [
        [134, 139.5],
        [134 + ship.shiftM, 139.5],
        [134 + ship.shiftM, 138 + inside],
      ],
    );
    expect(board?.entry.id).toBe(ship.entryId);
    const back = shipToStation(ship.pose, board!.point);
    expect(Math.hypot(back[0] - at[0], back[1] - at[1])).toBeLessThan(1e-9);
  }));

it.each([-0.7, -0.3, 0.3, 0.7])(
  "leads a walker %s m beside the middle of the collar through the ship door",
  (aside) => {
    const ship = berthed("N2", "fed.s.wren"),
      x = 134 + ship.shiftM + aside;
    const { board } = walkTo(
      ship,
      [x, 138 + ship.collarM - 3],
      [[x, 138 + ship.collarM + 1]],
      60,
    );
    expect(board?.entry.id).toBe(ship.entryId);
  },
);

it("has a solid wall while the collar is not out", () => {
  const ship = berthed("N2", "fed.s.wren", false);
  const { at, board } = walkTo(ship, [134, 133], [[134, 146]], 60);
  expect(board).toBeUndefined();
  expect(at[1]).toBeLessThan(137.7);
  const shut = passages([ship]);
  expect(shut.doors.size).toBe(0);
  expect(shut.extra!(1)).toEqual({});
});

it("lets people into a chamber and no further, while its inner door is open (#772)", () =>
  every(["N2", "L1", "EVA", "EVA-S"], (id) => {
    const hatch = plan.berths.find((berth) => berth.id === id)!,
      f = berthFrame(plan, hatch),
      { endM } = stationChamber(hatch.kind);
    const walkOut = (open: boolean) => {
      const { doors, extra } = berthPassages(
          plan,
          [],
          new Set(open ? [id] : []),
        ),
        ways = { doors: new Set(doors), extra };
      let at: StationPoint = [f.at[0] - f.out[0] * 2, f.at[1] - f.out[1] * 2];
      for (let i = 0; i < 60; i++) {
        const frame = stationDeckFrame(station, "s", 2, ways, {
          x: at[0],
          y: at[1],
        })!;
        at = sweepDeckCircle(
          frame,
          { ...frame, position: at },
          [f.out[0] * 0.2, f.out[1] * 0.2],
          0.3,
        ).position;
      }
      return at;
    };
    const { out } = hatchOffsets(f, walkOut(true));
    expect(out).toBeGreaterThan(endM - 0.7);
    expect(out).toBeLessThan(endM);
    const [x, y] = walkOut(true);
    expect(hatchPlace(plan, hatch, { deck: 2, x, y })).toBe("chamber");
    expect(hatchOffsets(f, walkOut(false)).out).toBeLessThan(0);
  }));

it("ends the collar at a shut ship door, with floor to stand on", () => {
  const ship = {
    ...berthed("N2", "fed.s.wren"),
    openEntries: new Set<string>(),
  };
  const { at, board } = walkTo(
    ship,
    [134, 133],
    [
      [134, 139.5],
      [134 + ship.shiftM, 150],
    ],
    60,
  );
  expect(board).toBeUndefined();
  expect(at[1]).toBeGreaterThan(143);
  expect(at[1]).toBeLessThan(138 + ship.collarM);
});

it("cannot step off the side of a collar", () => {
  const ship = berthed("N2", "fed.m.crest");
  const x = 134 + ship.shiftM;
  for (const side of [-1, 1]) {
    const { at } = walkTo(
      ship,
      [134, 133],
      [
        [134, 139.5],
        [x, 139.5],
        [x, 143],
        [x + side * 9, 143],
      ],
      60,
    );
    expect(Math.abs(at[0] - x)).toBeLessThan(1);
  }
});

it("walks round a ship in a hangar and in through its open door only", () => {
  const ship = berthed("H2", "fed.m.heron-fleet");
  const entry = ship.model.entries.find(({ id }) => id === ship.entryId)!;
  const out = (m: number) =>
    shipToStation(ship.pose, [
      entry.hatch[0] + entry.normal[0] * m,
      entry.hatch[1] + entry.normal[1] * m,
    ]);
  const { board } = walkTo(ship, out(2.5), [out(-1)]);
  expect(board?.entry.id).toBe(ship.entryId);
  const shut = { ...ship, openEntries: new Set<string>() };
  const blocked = walkTo(shut, out(2.5), [out(-1)], 40);
  expect(blocked.board).toBeUndefined();
  expect(
    Math.hypot(blocked.at[0] - out(0)[0], blocked.at[1] - out(0)[1]),
  ).toBeGreaterThan(0.29);
});

it("does not take a walker aboard who is on the way out", () => {
  const ship = berthed("N2", "fed.s.wren");
  const entry = ship.model.entries.find(({ id }) => id === ship.entryId)!;
  // Where the ship lets go of a walker, the station must have floor.
  const p: StationPoint = [
    entry.hatch[0] - entry.normal[0] * 0.3,
    entry.hatch[1] - entry.normal[1] * 0.3,
  ];
  expect(
    evaExitThrough(ship.model as never, p, entry.normal, ship.openEntries)?.id,
  ).toBe(entry.id);
  const at = shipToStation(ship.pose, p);
  expect(stationToShip(ship.pose, at)[0]).toBeCloseTo(p[0]);
  const outward = rotate(entry.normal, ship.pose.heading);
  expect(berthBoarding([ship], at, outward)).toBeUndefined();
  const { at: end } = walkTo(ship, at, [
    [134 + ship.shiftM, 139.5],
    [134, 139.5],
    [134, 133],
  ]);
  expect(end[1]).toBeLessThan(133.5);
});

it("leaves the stairs, doors and lifts of the station as they are", () => {
  const pace = () => 0.7,
    obstacles = [{ id: "crate" }] as never[];
  const both = withBerthPassages(
    {
      doors: new Set(["a"]),
      ownDoors: true,
      extra: () => ({ pace, obstacles }),
    },
    berthPassages(plan, [berthed("N2", "fed.s.wren")]),
  );
  expect(both.ownDoors).toBe(true);
  expect([...both.doors]).toEqual(["a", "N2"]);
  const extra = both.extra!(2);
  expect(extra).toMatchObject({ pace, obstacles });
  expect(extra.floors!.length).toBeGreaterThan(0);
});

it("lets the client walk through a collar that has just opened", () => {
  const live = stationLiveOfRows({ doors: [], lifts: [], gates: [] }),
    footing = createStationFooting();
  const frame = (ship?: BerthedShip) =>
    footing.frame(
      station,
      "k",
      live,
      0n,
      0.01,
      ship && berthPassages(plan, [ship]),
    )!;
  footing.settle(station, live, "v", { deck: 2 }, { x: 134, y: 133 }, 0n);
  const north = (f: ReturnType<typeof frame>) => {
    let at: StationPoint = [134, 136];
    for (let i = 0; i < 20; i++)
      at = sweepDeckCircle(f, { ...f, position: at }, [0, 0.2], 0.3).position;
    return at[1];
  };
  expect(north(frame())).toBeLessThan(138);
  expect(north(frame(berthed("N2", "fed.s.wren")))).toBeCloseTo(140);
  expect(north(frame())).toBeLessThan(138);
});
