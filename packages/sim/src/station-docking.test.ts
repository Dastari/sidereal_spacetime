import { expect, it, describe } from "vitest";
import {
  KEYSTONE_PLAN as plan,
  STATION_PLANS,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { STATION_ARM_HEAD_M } from "@sidereal/content/station-services";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  prefabById,
} from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { prefabEvaModel, rotate, wrapAngle } from "./eva";
import { segmentDistance } from "./cargo-carrier-collision";
import {
  STATION_DOCKING,
  assignBerth,
  berthRefusal,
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

  it("slides the Bastion away from Keystone's gun without losing its airlock (#2990)", () => {
    const ship = profile("fed.l.bastion-plan");
    const original = fitBerth({ ...plan, outside: [] }, "L1", ship);
    if (!original.ok) throw Error(original.code);
    expect(original.fit.pose).toEqual({ x: 236, y: 125, heading: Math.PI });
    const gun = plan.outside!.find((o) => o.id === "turret-4")!;
    const gap = (fit: BerthFit) => {
      const tip = stationToWorld(fit.pose, [4.5, -28.25]);
      return segmentDistance(tip, tip, gun.at, gun.at) - STATION_ARM_HEAD_M;
    };
    expect(gap(original.fit)).toBeCloseTo(-1.805, 3);
    const fit = fitted("L1", ship);
    // Even the nearest corner of the engine clears the 6.53 m outer armour.
    const corner = stationToWorld(fit.pose, [6.5, -28.25]);
    expect(segmentDistance(corner, corner, gun.at, gun.at)).toBeGreaterThan(
      7.53,
    );
    expect(fitted("L1", ship)).toEqual(fit);
    expect(fit.shiftM).toBeGreaterThan(0);
    expect(fit.shiftM).toBeLessThanOrEqual(STATION_DOCKING.collarShiftM);
    expect(fit.collarM).toBeLessThanOrEqual(STATION_DOCKING.collarMaxM);
    const door = ship.airlocks.find((a) => a.id === fit.entryId)!;
    const [x, y] = stationToWorld(fit.pose, door.hatch);
    expect(x).toBeCloseTo(220 + fit.collarM, 5);
    expect(y).toBeCloseTo(122 - fit.shiftM, 5);
    expect(inCollar(berthFrame(plan, berthOf("L1")), fit, [x, y], 1e-5)).toBe(
      true,
    );
  });

  it.each(["fed.l.albatross-plan", "rj.l.maw", "au.l.cathedral-plan"])(
    "refuses an impossible slide for %s and still offers the other gate",
    (id) => {
      const ship = profile(id);
      expect(fitBerth(plan, "L1", ship)).toEqual({
        ok: false,
        code: "no-room",
      });
      expect(fitted("L2", ship).kind).toBe("gate");
      expect(
        assignBerth(
          berthOffers(plan, ship, none).filter((o) => o.kind === "gate"),
        ),
      ).toBe("L2");
    },
  );

  it("keeps the whole straight approach clear even when the final pose alone would fit", () => {
    // Both long edges pass the gun between vertices. Its arm also reaches across the approach.
    const ship: ShipDockProfile = {
      shipClass: "L",
      hull: [
        [0, -12],
        [4, -12],
        [4, 12],
        [0, 12],
      ],
      airlocks: [{ id: "door", hatch: [0, 0], normal: [-1, 0] }],
    };
    const blocked = structuredClone(plan);
    const arm = blocked.outside!.find((o) => o.mount)!;
    arm.at = [260, 122];
    arm.mount = [260, 152];
    expect(fitBerth(blocked, "L1", ship)).toEqual({
      ok: false,
      code: "no-room",
    });
    arm.at = [260, 92]; // The platform clears the ship. Its support still crosses the route.
    expect(fitBerth(blocked, "L1", ship)).toEqual({
      ok: false,
      code: "no-room",
    });
    arm.mount = [220, 92];
    expect(fitBerth(blocked, "L1", ship).ok).toBe(true);
  });

  it.each(["C1", "P2"])(
    "rejects a fixed target at %s when a platform blocks it",
    (berth) => {
      const ship = profile("fed.l.bastion-plan");
      const { pose } = fitted(berth, ship);
      const blocked = structuredClone(plan);
      const arm = blocked.outside!.find((item) => item.mount)!;
      arm.kind = "shield-pylon";
      arm.at = [pose.x, pose.y];
      expect(fitBerth(blocked, berth, ship)).toEqual({
        ok: false,
        code: "no-room",
      });
    },
  );

  it("clears arms with every hull and projecting part on approach at every shipped berth", () => {
    for (const doc of [...PREFAB_SHIPS, ...SHIP_PLANS]) {
      const ship = shipDockProfile(prefabEvaModel(doc, catalog), doc.sizeClass);
      for (const station of STATION_PLANS) {
        const accepted = [];
        for (const berth of shipBerths(station)) {
          const result = fitBerth(station, berth.id, ship);
          if (!result.ok) continue;
          accepted.push(berth.id);
          const { out } = berthFrame(station, berth);
          for (const { at, mount, kind } of station.outside ?? []) {
            if (!mount) continue;
            let gap = Infinity;
            for (const p of [...ship.hull, ...(ship.outside ?? [])]) {
              const start = stationToWorld(result.fit.pose, p);
              const end: StationPoint = [
                start[0] + out[0] * STATION_DOCKING.clearedM,
                start[1] + out[1] * STATION_DOCKING.clearedM,
              ];
              gap = Math.min(
                gap,
                segmentDistance(start, end, mount, at) -
                  STATION_DOCKING.strutHalfM,
              );
              if (kind === "turret")
                gap = Math.min(
                  gap,
                  segmentDistance(start, end, at, at) -
                    STATION_DOCKING.gunPlatformM,
                );
            }
            expect(
              gap,
              `${doc.id} at ${station.id}/${berth.id}`,
            ).toBeGreaterThanOrEqual(STATION_DOCKING.slotClearanceM - 1e-5);
          }
        }
        expect(accepted.length, `${doc.id} at ${station.id}`).toBeGreaterThan(
          0,
        );
      }
    }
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

  it("keeps the large berths for large ships and refuses a ship that is too big", () => {
    const code = (berth: string, id: string) => {
      const r = fitBerth(plan, berth, profile(id));
      return r.ok ? "ok" : r.code;
    };
    expect(code("L1", "fed.m.crest")).toBe("kept-for-large");
    expect(code("N1", "fed.l.bastion")).toBe("too-big");
    expect(code("L1", "fed.l.bastion")).toBe("ok");
    expect(code("P1", "fed.s.wren")).toBe("ok");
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
    // A pad first: its ship is out of everybody's way within seconds.
    expect(assignBerth(offers)).toBe("P1");
    expect(assignBerth(offers, "N2")).toBe("N2");
    expect(assignBerth(offers, "L1")).toBeUndefined();
  });

  it("gives the nearest of the same kind", () => {
    const offers = berthOffers(plan, wren, none),
      near = (id: string) => (berthId: string) => (berthId === id ? 1 : 9);
    // A pad still comes before a collar next to the ship.
    expect(assignBerth(offers, "", near("P2"))).toBe("P2");
    expect(assignBerth(offers, "", near("N3"))).toBe("P1");
    const collars = offers.filter(({ kind }) => kind !== "pad");
    expect(assignBerth(collars, "", near("N3"))).toBe("N3");
    expect(assignBerth(offers, "N2", near("N3"))).toBe("N2");
  });

  it("says why a ship cannot dock, and where it can", () => {
    const large = { ...wren, shipClass: "L" as const },
      small = {
        ...plan,
        berths: plan.berths.filter(({ maxClass }) => maxClass !== "XL"),
      };
    expect(berthRefusal(plan, wren)).toBeUndefined();
    expect(berthRefusal(plan, wren, "N2")).toBeUndefined();
    expect(berthRefusal(plan, wren, "L1")).toMatch(
      /^L1: Kept for large ships\. Dock at N1 or /,
    );
    expect(berthRefusal(plan, large, "N1")).toMatch(
      /^N1: Too small for your ship\. Dock at .*L1/,
    );
    const collars = {
      ...small,
      berths: small.berths.filter(({ kind }) => kind === "collar"),
    };
    expect(berthRefusal(collars, large)).toBe(
      "Your ship is too large to dock here. It is class L, and the berths take up to M",
    );
    // Asked for one of them, it is not sent to another that is just as small.
    expect(berthRefusal(collars, large, "N1")).toMatch(
      /too large to dock here/,
    );
    expect(berthRefusal(plan, wren, "nope")).toBe("No such berth");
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
    expect(berthState(plan, "P1", traffic)).toBe("free");
  });

  it("does not offer a closed berth", () => {
    const traffic = {
      taken: new Set(["N1"]),
      closed: new Set(["N2", "P1", "P2"]),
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

it("tells the boards about every berth, and names no ship that has only a reservation", () => {
  const info = berthInfo(plan, [
    { berthId: "N2", state: "assigned", shipName: "Secret" },
    { berthId: "N3", state: "docked", shipName: "Wren" },
    { berthId: "P1", state: "closed" },
    { berthId: "P2", state: "departing" },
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
  expect(of("P1")).toMatchObject({ tone: "bad", lines: ["Closed"] });
  expect(of("P2")).toMatchObject({ state: "leaving" });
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
