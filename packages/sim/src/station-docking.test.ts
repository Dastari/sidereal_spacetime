import { expect, it, describe } from "vitest";
import {
  KEYSTONE_PLAN as plan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { prefabEvaModel, rotate, wrapAngle } from "./eva";
import { segmentDistance } from "./cargo-carrier-collision";
import {
  STATION_DOCKING,
  assignBerth,
  berthFrame,
  berthGroup,
  berthInfo,
  berthOffers,
  berthState,
  captureProblem,
  clampMove,
  clampPose,
  collarExtension,
  collarFloor,
  collarOpen,
  fitBerth,
  inCollar,
  gunMayFire,
  MOORING,
  inNoWeaponsZone,
  motionInStation,
  motionInWorld,
  releaseMove,
  stationToWorld,
  shipBerths,
  shipDockProfile,
  type BerthFit,
  type ShipDockProfile,
  type StationMotion,
} from "./station-docking";

const catalog = prefabComponentCatalogFor("ship-components-v1@4");
const profile = (id: string): ShipDockProfile => {
  const doc = prefabById(id)!;
  return shipDockProfile(prefabEvaModel(doc, catalog), doc.sizeClass);
};
const none = { taken: new Set<string>(), closed: new Set<string>() };
const fitted = (berth: string, ship: ShipDockProfile): BerthFit => {
  const result = fitBerth(plan, berth, ship);
  if (!result.ok) throw Error(result.code);
  return result.fit;
};
const berthOf = (id: string) => plan.berths.find((b) => b.id === id)!;
const hullAt = (ship: ShipDockProfile, fit: BerthFit) =>
  ship.hull.map((p): StationPoint => {
    const q = rotate(p, fit.pose.heading);
    return [q[0] + fit.pose.x, q[1] + fit.pose.y];
  });
const rest = (pose: { x: number; y: number; heading: number }) => ({
  ...pose,
  vx: 0,
  vy: 0,
  omega: 0,
});

describe("which berth fits", () => {
  it("puts the ship's own airlock on the end of the collar", () => {
    const ship = profile("fed.s.wren");
    const fit = fitted("N2", ship);
    const lock = ship.airlocks.find(({ id }) => id === fit.entryId)!;
    const hatch = rotate(lock.hatch, fit.pose.heading);
    expect(fit.pose.x + hatch[0]).toBeCloseTo(134 + fit.shiftM, 5);
    expect(fit.pose.y + hatch[1]).toBeCloseTo(138 + fit.collarM, 5);
    const [nx, ny] = rotate(lock.normal, fit.pose.heading);
    expect([nx, ny].map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, -1]);
  });

  it("keeps every registered ship clear of the wall and in its own slot", () => {
    let docked = 0;
    for (const { id } of PREFAB_SHIPS) {
      const ship = profile(id);
      for (const berth of ["N1", "N2", "N3", "N4"]) {
        const result = fitBerth(plan, berth, ship);
        if (!result.ok) continue;
        docked++;
        const x0 = berthOf(berth).at[0];
        for (const [x, y] of hullAt(ship, result.fit)) {
          expect(Math.abs(x - x0), `${id} at ${berth}`).toBeLessThanOrEqual(16);
          expect(y).toBeGreaterThanOrEqual(138 + 3.4);
          expect(y).toBeLessThan(175);
        }
      }
    }
    expect(docked).toBeGreaterThan(40);
  });

  it("gives every registered ship at least one berth", () => {
    for (const { id, authoredGameplay } of PREFAB_SHIPS) {
      if (!profile(id).airlocks.length && authoredGameplay) continue;
      expect(
        berthOffers(plan, profile(id), none).filter(
          ({ state }) => state === "free",
        ).length,
        id,
      ).toBeGreaterThan(0);
    }
  });

  it("stands a ship in a bay nose first, inside the walls", () => {
    for (const [berth, id] of [
      ["H1", "fed.l.albatross-fleet"],
      ["H2", "fed.m.crest"],
      ["ORE", "fed.m.crest"],
      ["REFIT", "fed.l.bastion"],
    ] as const) {
      const ship = profile(id),
        fit = fitted(berth, ship),
        [x0, y0, x1, y1] = plan.rooms.find(
          (r) => r.id === berthOf(berth).room,
        )!.rect;
      for (const [x, y] of hullAt(ship, fit)) {
        expect(x).toBeGreaterThanOrEqual(x0 + 2 - 1e-6);
        expect(x).toBeLessThanOrEqual(x1 - 2 + 1e-6);
        const side = STATION_DOCKING.bayLeastM - 1e-6;
        expect(y).toBeGreaterThanOrEqual(y0 + side);
        expect(y).toBeLessThanOrEqual(y1 - side);
      }
      const nose = rotate([0, 1], fit.pose.heading),
        n = berthOf(berth).normal;
      expect(nose[0] * n[0] + nose[1] * n[1]).toBeCloseTo(-1);
    }
  });

  it("keeps the large berths for large ships and refuses a ship that is too big", () => {
    const code = (berth: string, id: string) => {
      const r = fitBerth(plan, berth, profile(id));
      return r.ok ? "ok" : r.code;
    };
    expect(code("H1", "fed.s.wren")).toBe("kept-for-large");
    // Its lower hull would leave nobody a way beside it (#903).
    expect(code("ORE", "fed.m.heron-fleet")).toBe("no-room");
    expect(code("H2", "fed.m.heron-fleet")).toBe("ok");
    expect(code("L1", "fed.m.crest")).toBe("kept-for-large");
    expect(code("N1", "fed.l.bastion")).toBe("too-big");
    expect(code("L1", "fed.l.bastion")).toBe("ok");
    expect(code("REFIT", "fed.s.wren")).toBe("ok");
    expect(code("EVA", "fed.s.wren")).toBe("no-such-berth");
    expect(code("Z9", "fed.s.wren")).toBe("no-such-berth");
  });

  it("works on a wing that stands at an angle", () => {
    const turned = structuredClone(plan);
    turned.wings[0]!.angleDeg = 30;
    turned.wings[0]!.origin = [50, -20];
    const ship = profile("fed.s.wren");
    const a = fitted("N2", ship),
      r = fitBerth(turned, "N2", ship);
    if (!r.ok) throw Error(r.code);
    const [x, y] = rotate([a.pose.x, a.pose.y], Math.PI / 6);
    expect(r.fit.pose.x).toBeCloseTo(x + 50, 4);
    expect(r.fit.pose.y).toBeCloseTo(y - 20, 4);
    expect(
      wrapAngle(r.fit.pose.heading - a.pose.heading - Math.PI / 6),
    ).toBeCloseTo(0, 5);
  });
});

describe("asking for a berth", () => {
  const wren = profile("fed.s.wren");
  it("gives the berth asked for, else the first free one", () => {
    const offers = berthOffers(plan, wren, none);
    expect(offers).toHaveLength(shipBerths(plan).length);
    expect(assignBerth(offers)).toBe("N1");
    expect(assignBerth(offers, "N2")).toBe("N2");
    expect(assignBerth(offers, "H1")).toBeUndefined();
  });

  it("one docked small ship never takes a second berth away", () => {
    for (const { berthId, state } of berthOffers(plan, wren, none)) {
      if (state !== "free") continue;
      const traffic = { taken: new Set([berthId]), closed: new Set<string>() };
      for (const other of shipBerths(plan))
        if (other.id !== berthId)
          expect(berthState(plan, other.id, traffic), other.id).toBe("free");
    }
  });

  it("fills the liner hall with one liner", () => {
    expect(berthGroup(plan, "L1")).toEqual(["L1", "L2"]);
    const traffic = { taken: new Set(["L1"]), closed: new Set<string>() };
    expect(berthState(plan, "L2", traffic)).toBe("taken");
    expect(berthState(plan, "H1", traffic)).toBe("free");
  });

  it("does not offer a closed berth", () => {
    const traffic = {
      taken: new Set(["N1"]),
      closed: new Set(["N2"]),
    };
    const offers = berthOffers(plan, wren, traffic);
    expect(offers.find((o) => o.berthId === "N2")).toMatchObject({
      state: "closed",
      note: "Closed",
    });
    expect(assignBerth(offers)).toBe("N3");
    const all = new Set(shipBerths(plan).map(({ id }) => id));
    expect(
      assignBerth(berthOffers(plan, wren, { ...none, taken: all })),
    ).toBeUndefined();
  });
});

describe("clamps", () => {
  const ship = profile("fed.s.wren");
  const fit = fitted("N2", ship);
  const f = berthFrame(plan, berthOf("N2"));
  const near = (change: Partial<StationMotion> = {}): StationMotion => ({
    ...rest(fit.pose),
    y: fit.pose.y + 10,
    ...change,
  });
  it("take a ship that is close, straight and slow", () => {
    expect(captureProblem(f, fit, near())).toBeUndefined();
    expect(captureProblem(f, fit, near({ vx: 3 }))).toBeUndefined();
  });
  it.each([
    ["too-far", { y: fit.pose.y + 30 }],
    ["too-far", { y: fit.pose.y - 3 }],
    ["too-far", { x: NaN }],
    ["sideways", { x: fit.pose.x + 9 }],
    ["turn", { heading: fit.pose.heading + Math.PI }],
    ["fast", { vx: 3, vy: 3 }],
    ["spin", { omega: 0.6 }],
  ])("refuse: %s", (problem, change) => {
    expect(captureProblem(f, fit, near(change))).toBe(problem);
  });

  it("move without a jump: own speed at the start, rest at the end", () => {
    const start = near({ vx: 2, vy: -1, omega: 0.1, x: fit.pose.x - 6 });
    const move = clampMove(start, fit.pose);
    expect(clampPose(move, 0)).toEqual(start);
    expect(clampPose(move, move.seconds)).toEqual(rest(fit.pose));
    let prior = start;
    for (let t = 0.05; t <= move.seconds + 0.05; t += 0.05) {
      const now = clampPose(move, t);
      expect(Math.hypot(now.x - prior.x, now.y - prior.y)).toBeLessThan(0.25);
      expect(Math.hypot(now.vx - prior.vx, now.vy - prior.vy)).toBeLessThan(
        0.2,
      );
      prior = now;
    }
  });

  it("never push a ship into the wall while they take it", () => {
    for (const x of [-8, 0, 8])
      for (const y of [-1, 4, 18])
        for (const vy of [-4, 0, 4]) {
          const start = near({ x: fit.pose.x + x, y: fit.pose.y + y, vy });
          if (captureProblem(f, fit, start)) continue;
          const move = clampMove(start, fit.pose);
          for (let t = 0; t < move.seconds; t += 0.05)
            expect(clampPose(move, t).y).toBeGreaterThan(fit.pose.y - 3.4);
        }
  });

  it("push a leaving ship out and let it drift", () => {
    const move = releaseMove(f, fit.pose);
    const end = clampPose(move, move.seconds);
    expect(end.y - fit.pose.y).toBeCloseTo(STATION_DOCKING.pushM);
    expect(end.vy).toBeCloseTo(2);
    expect(end.vx).toBe(0);
  });
});

describe("collar", () => {
  const fit = fitted("N2", profile("fed.m.crest"));
  const f = berthFrame(plan, berthOf("N2"));
  it("opens only when it is all the way out", () => {
    expect(collarExtension("clamping", 9)).toBe(0);
    expect(collarOpen("docked", 1)).toBe(false);
    expect(collarOpen("docked", STATION_DOCKING.collarSeconds)).toBe(true);
    expect(collarOpen("releasing", 0)).toBe(false);
    expect(collarExtension("releasing", 9)).toBe(0);
  });
  it("slides so a long ship stays in its slot, and its floor joins up", () => {
    expect(Math.abs(fit.shiftM)).toBeGreaterThan(1);
    expect(collarFloor(f, fit)).toHaveLength(2);
    for (const y of [138, 140, 141, 141.1, 138 + fit.collarM])
      expect(inCollar(f, fit, [134 + fit.shiftM, y])).toBe(true);
    expect(inCollar(f, fit, [134, 139])).toBe(true);
    expect(inCollar(f, fit, [134 + fit.shiftM + 3, 143])).toBe(false);
    expect(inCollar(f, fit, [134, 137])).toBe(false);
    expect(inCollar(f, fit, [134, 137.5], 0.6)).toBe(true);
  });
});

it("turns a world motion into the station frame and back", () => {
  const station = { x: 5000, y: -300, heading: 0.7 };
  const ship = { x: 5100, y: -250, heading: 2, vx: 3, vy: -1, omega: 0.1 };
  const back = motionInWorld(station, motionInStation(station, ship));
  for (const key of Object.keys(ship) as (keyof typeof ship)[])
    expect(back[key]).toBeCloseTo(ship[key], 9);
});

it("knows the 500 m no-weapons zone", () => {
  expect(inNoWeaponsZone(plan, [110, 70])).toBe(true);
  expect(inNoWeaponsZone(plan, [719, 70])).toBe(true);
  expect(inNoWeaponsZone(plan, [721, 70])).toBe(false);
  expect(inNoWeaponsZone(plan, [-400, -400])).toBe(false);
});

it("tells the boards about every berth, and names no ship that has only a reservation", () => {
  const info = berthInfo(plan, [
    { berthId: "N2", state: "assigned", shipName: "Secret" },
    { berthId: "N3", state: "docked", shipName: "Wren" },
    { berthId: "H1", state: "closed" },
    { berthId: "H2", state: "departing" },
  ]);
  const of = (id: string) => info.find(({ berthId }) => berthId === id);
  expect(info).toHaveLength(shipBerths(plan).length);
  expect(of("N1")).toMatchObject({ state: "free", tone: "ok" });
  expect(of("N2")).toEqual({
    berthId: "N2",
    state: "assigned",
    tone: "warn",
    lines: ["Reserved"],
  });
  expect(of("N3")).toMatchObject({ state: "docked", shipName: "Wren" });
  expect(of("H1")).toMatchObject({ tone: "bad", lines: ["Closed"] });
  expect(of("H2")).toMatchObject({ state: "leaving" });
});

describe("the large cargo bay", () => {
  const ship = (id: string) => {
    const doc = prefabById(id)!;
    const model = prefabEvaModel(
      doc,
      prefabComponentCatalogFor("ship-components-v1@4"),
    );
    return { model, profile: shipDockProfile(model, doc.sizeClass) };
  };
  it("takes every ship with a cargo door alongside, clear of the station and the people lane", () => {
    for (const id of [
      "fed.m.wayfarer",
      "fed.m.heron-fleet",
      "fed.l.kestrel-fleet",
      "fed.l.albatross-fleet",
    ]) {
      const { model, profile } = ship(id);
      const result = fitBerth(plan, "C1", profile);
      if (!result.ok) throw Error(`${id}: ${result.code}`);
      const { pose, entryId, kind } = result.fit;
      const door = model.entries.find((entry) => entry.id === entryId)!;
      const at = (p: readonly [number, number]) =>
        stationToWorld(pose, [p[0], p[1]]);
      expect(kind).toBe("cargo");
      expect(door.airlock).toBe(false);
      expect(at(door.hatch)[0]).toBeCloseTo(41);
      const ys = profile.hull.map((p) => at(p)[1]);
      expect(Math.min(...ys)).toBeCloseTo(149);
      expect(Math.max(...ys)).toBeLessThan(175);
    }
  });
  it("sends a ship without a cargo door to a collar, and nobody there unasked", () => {
    const { profile } = ship("fed.s.wren");
    expect(fitBerth(plan, "C1", profile)).toEqual({
      ok: false,
      code: "no-cargo-door",
    });
    const only = berthOffers(plan, ship("fed.m.heron-fleet").profile, {
      taken: new Set(
        shipBerths(plan)
          .map(({ id }) => id)
          .filter((id) => id !== "C1"),
      ),
      closed: new Set(),
    });
    expect(only.find(({ berthId }) => berthId === "C1")!.state).toBe("free");
    expect(assignBerth(only)).toBeUndefined();
    expect(assignBerth(only, "C1")).toBe("C1");
  });
});

it("keeps gun 1 from firing over the cargo lane, the held ship and the people lane", () => {
  const may = (x: number, y: number) => gunMayFire(plan, "turret-1", [x, y]);
  // Into, and across, the lanes to the north and west.
  expect(may(-80, 164)).toBe(false);
  expect(may(-80, 186)).toBe(false);
  expect(may(6, 600)).toBe(false);
  expect(may(-400, 400)).toBe(false);
  // Every ship that the bay can hold, at each corner of its hull.
  for (const id of [
    "fed.m.wayfarer",
    "fed.m.heron-fleet",
    "fed.l.kestrel-fleet",
    "fed.l.albatross-fleet",
  ]) {
    const own = profile(id);
    for (const [x, y] of hullAt(own, fitted("C1", own)))
      expect(may(x, y), `${id} ${x} ${y}`).toBe(false);
  }
  // West and south-west stay free, and the other guns have no such rule.
  expect(may(-300, 140)).toBe(true);
  expect(may(-100, 60)).toBe(true);
  expect(gunMayFire(plan, "turret-4", [300, 300])).toBe(true);
  expect(gunMayFire(plan, "no-gun", [0, 0])).toBe(false);
});

describe("the ship parked for good south of the station", () => {
  const [spot] = plan.outside!.filter(({ kind }) => kind === "mooring");
  const door = berthOf(spot!.airlock!);
  const bastion = profile("fed.l.bastion");
  const turns = [Math.PI / 2, (129 * Math.PI) / 180];
  const parked = (heading: number) => ({
    berthId: "",
    pose: { x: spot!.at[0], y: spot!.at[1], heading },
  });

  it("is clear of every lane and near its airlock", () => {
    for (const { points, width } of plan.lanes)
      for (let i = 1; i < points.length; i++)
        expect(
          segmentDistance(spot!.at, spot!.at, points[i - 1]!, points[i]!),
        ).toBeGreaterThan(width / 2 + MOORING.shipM);
    for (const heading of turns) {
      const lock = rotate(bastion.airlocks[0]!.hatch, heading),
        off = Math.hypot(
          spot!.at[0] + lock[0] - door.at[0],
          spot!.at[1] + lock[1] - door.at[1],
        );
      expect(off).toBeGreaterThan(60);
      expect(off).toBeLessThan(120);
    }
  });

  it("is not shot at, nor anybody on the way to it, by any gun that can reach", () => {
    const guns = ["turret-2", "turret-3", "turret-5", "turret-6"];
    for (const heading of turns) {
      const hull = hullAt(bastion, parked(heading) as BerthFit);
      for (const [x, y] of hull) {
        expect(Math.hypot(x - spot!.at[0], y - spot!.at[1])).toBeLessThan(
          MOORING.shipM,
        );
        for (const gun of guns)
          expect(gunMayFire(plan, gun, [x, y]), `${gun} ${x} ${y}`).toBe(false);
      }
      const lock = rotate(bastion.airlocks[0]!.hatch, heading);
      for (let t = 0; t <= 1; t += 0.1) {
        const at: StationPoint = [
          door.at[0] + (spot!.at[0] + lock[0] - door.at[0]) * t,
          door.at[1] + (spot!.at[1] + lock[1] - door.at[1]) * t,
        ];
        for (const gun of guns)
          expect(gunMayFire(plan, gun, at), `${gun} ${t}`).toBe(false);
      }
    }
    // They still defend the other ways in.
    expect(gunMayFire(plan, "turret-2", [-300, -100])).toBe(true);
    expect(gunMayFire(plan, "turret-5", [400, 0])).toBe(true);
    expect(gunMayFire(plan, "turret-6", [400, -300])).toBe(true);
  });
});
