import { describe, expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { callStationLift, stationLiftHeight } from "./station-lift";
import {
  liftOf,
  stationDoorSeesThrough,
  stationHeight,
  stationLiftInReach,
  stationPlaceRooms,
  stationStairTread,
} from "./station-ways";
import { StationWaysDouble } from "./station-ways-double";

const world = () => new StationWaysDouble();
const { ways } = world();
const door = (id: string) => KEYSTONE_PLAN.doors.find((d) => d.id === id)!;

describe("doors", () => {
  it("the works, goods lifts and service desks are on public routes", () => {
    for (const id of [
      "recycle",
      "ware",
      "silos",
      "hopper",
      "cargolift",
      "wlock",
      "life",
      "dcontrol",
      "fcontrol",
    ]) {
      const room = ways.rooms.get(id)!;
      expect(room.access, id).toBe("public");
      expect(room.area ?? "public", id).toBe("public");
      const publicWay = [...ways.doorways.values()].some(
        ({ door, staffOnly }) => !staffOnly && [door.a, door.b].includes(id),
      );
      expect(publicWay, id).toBe(true);
    }
    expect(ways.doorways.get("dcontrol--hq")?.staffOnly).toBe(true);
  });
  it("let a running person through without a stop and shut behind them", () => {
    const w = world();
    // From the Atrium through the 12 m sliding door into the lobby.
    w.add("a", 2, 134, 66);
    const ticks = w.walkTo("a", 134, 56, { speed: 6.72 });
    expect(ticks).toBeLessThanOrEqual(Math.ceil(10 / 6.72 / 0.05) + 1);
    expect(w.doors.size).toBeGreaterThan(0);
    w.walkTo("a", 120, 56);
    for (let i = 0; i < 100; i++) w.step();
    expect(w.doors.size).toBe(0);
    expect(stationDoorSeesThrough(ways, w.live, door("atrium--lobby"))).toBe(
      false,
    );
  });
  it("cost nothing where nobody is", () => {
    const w = world();
    w.add("a", 2, 134, 82);
    for (let i = 0; i < 50; i++) w.step();
    expect(w.writes).toBe(0);
  });
  it("never close on somebody who stands in them", () => {
    const w = world();
    w.add("a", 2, 110, 54);
    w.walkTo("a", 110, 52);
    for (let i = 0; i < 400; i++) w.step();
    w.walkTo("a", 110, 50);
  });
  it("private rooms admit a visitor and restricted rooms allow free exit", () => {
    const w = world();
    w.add("guest", 2, 124, 103);
    w.walkTo("guest", 119.6, 103);
    const red = world();
    red.add("guest", 3, 134, 125);
    expect(() => red.walkTo("guest", 134, 129, { ticks: 60 })).toThrow("is at");
    expect(red.doors.get("council--traffic")?.refused).toBe(true);
    const back = world();
    back.add("guest", 3, 134, 129);
    back.walkTo("guest", 134, 125);
    const s = world();
    s.add("staff", 2, 124, 103, true);
    s.walkTo("staff", 119.6, 103);
    const out = world();
    out.add("guest", 2, 119.6, 103);
    out.walkTo("guest", 126, 103);
  });
  it("a lock keeps visitors out and nobody in", () => {
    const w = world();
    const locked = {
      open: false,
      from: 0,
      since: 0n,
      clearedAt: 0n,
      locked: true,
      refused: false,
    };
    w.doors.set("promw--guns", locked);
    w.add("guest", 2, 92, 84);
    expect(() => w.walkTo("guest", 92, 92, { ticks: 60 })).toThrow("is at");
    w.walkTo("guest", 92, 84);
    w.add("shopper", 2, 92, 94);
    w.walkTo("shopper", 92, 85);
    for (let i = 0; i < 100; i++) w.step();
    expect(w.doors.get("promw--guns")).toMatchObject({
      locked: true,
      open: false,
    });
  });
  it("without power an airlock opens one side for each turn of a crank", () => {
    const w = world();
    const power = { door: () => "crank" as const, lift: () => false };
    const { id } = KEYSTONE_PLAN.doors.find((d) => d.kind === "airlock")!;
    const other = `${id}~b`;
    const wait = (pressed?: string) => {
      for (let i = 0; i < 120; i++) {
        w.step(
          {},
          i
            ? { power }
            : { power, pressed: pressed ? new Set([pressed]) : undefined },
        );
        expect(!!w.doors.get(id)?.open && !!w.doors.get(other)?.open).toBe(
          false,
        );
      }
    };
    wait(id);
    expect(w.doors.get(id)?.open).toBe(true);
    wait();
    expect(w.doors.get(id)?.open).toBe(true);
    // The far crank first shuts this side, then opens its own.
    wait(other);
    expect(w.doors.get(id)?.open ?? false).toBe(false);
    wait(other);
    expect(w.doors.get(other)?.open).toBe(true);
  });
  it("somebody who stays in front of an airlock does not keep others in", () => {
    const w = world(),
      far = ways.doorways.get("arena--vacuum~b")!,
      near = ways.doorways.get("arena--vacuum")!,
      out = Math.sign(far.a[0] - near.a[0]);
    w.add("first", 2, near.a[0] - out * 4, 11);
    w.walkTo("first", far.a[0] + out * 1.5, 11);
    w.add("second", 2, near.a[0] - out, 11);
    // They wait beside the lock for as long as it takes.
    for (let i = 0; i < 20 * 15; i++) w.step();
    expect(w.doors.get(near.id)?.open).toBe(true);
    w.walkTo("second", (near.a[0] + far.a[0]) / 2, 11);
  });
  it("an airlock never has both sides open", () => {
    const w = world();
    w.add("a", 2, 168, 11);
    let both = 0;
    const each = () => {
      const open = ["arena--vacuum", "arena--vacuum~b"].filter((id) => {
        const s = w.doors.get(id);
        const t = ways.doorways.get(id)!.timing;
        return (
          s && (s.open || Number(w.now - s.since) / 1e6 < t.closeS * s.from)
        );
      });
      if (open.length > 1) both++;
    };
    w.walkTo("a", 180, 11, { each });
    w.walkTo("a", 168, 11, { each });
    expect(both).toBe(0);
  });
});

describe("stairs", () => {
  it.each([
    ["l1-stair-1", [118, 61], [118, 74], [112, 74], 3],
    ["l1-stair-4", [144.5, 100.5], [144.5, 91], [144.5, 88.5], 2],
    ["l2-stair-5", [82.5, 57], [82.5, 46], [80, 46], 2],
    ["l3-stair-8", [178.5, 59.5], [178.5, 70], [184, 70], 2],
    ["l4-stair-10", [160, 53], [148.7, 53], [148.7, 50], 3],
    ["l5-stair-12", [166, 127], [178.8, 127], [178.8, 122], 3],
  ] as const)(
    "%s climbs without a jump, and back down",
    (id, foot, top, off, deck) => {
      const w = world();
      const lower = ways.stairs.get(id)!.lower;
      w.add("a", lower, foot[0], foot[1]);
      const heights: number[] = [];
      const each = () =>
        heights.push(stationHeight(ways, w.live, w.people.get("a")!, w.now));
      w.walkTo("a", top[0], top[1], { each });
      w.walkTo("a", off[0], off[1], { each });
      expect(w.people.get("a")).toMatchObject({ deck, link: "" });
      w.walkTo("a", top[0], top[1], { each });
      w.walkTo("a", foot[0], foot[1], { each });
      expect(w.people.get("a")).toMatchObject({ deck: lower, link: "" });
      const jumps = heights.slice(1).map((h, i) => Math.abs(h - heights[i]!));
      // 0.24 m a step on the steepest stair is at most 0.18 m of height.
      expect(Math.max(...jumps)).toBeLessThan(0.18);
      expect(Math.max(...heights)).toBe((deck - 2) * 5);
    },
  );
  it("take 70% of the speed, walking and running, however the time is cut", () => {
    const stair = ways.stairs.get("l1-stair-1")!,
      top = stair.link.rect[1] + stair.run;
    for (const speed of [4.8, 6.72]) {
      const ends = [1, 3, 12].map((cuts) => {
        const w = world();
        w.add("a", 2, 118, 60.8);
        for (let i = 0; i < 24 * cuts; i++)
          w.walk("a", 0, (speed * 0.05) / cuts);
        return w.people.get("a")!.y;
      });
      expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(0.005);
      const w = world();
      w.add("a", 2, 118, 60.8);
      const paces: [number, number][] = [];
      while (w.people.get("a")!.y < 73.4) {
        const { y } = w.people.get("a")!;
        w.step({ a: [0, speed] });
        paces.push([y, (w.people.get("a")!.y - y) / 0.05 / speed]);
      }
      for (const [y, pace] of paces)
        if (y > stair.link.rect[1] + 0.5 && y < top - 1)
          expect(pace, `at ${y}`).toBeCloseTo(0.7, 6);
        else if (y < stair.link.rect[1] - 0.4 || y > top)
          expect(pace, `at ${y}`).toBeCloseTo(1, 6);
    }
  });
  it("leave the freight lifts and doors free", () => {
    const w = world();
    // From the street to the front of both goods lifts, and to the head of the stair.
    w.add("a", 2, 60, 53, true);
    w.walkTo("a", 68, 53);
    w.walkTo("a", 76, 53);
    w.walkTo("a", 80, 53);
    w.walkTo("a", 80, 46);
    w.walkTo("a", 82.5, 46);
    w.walkTo("a", 82.5, 57);
    expect(w.people.get("a")).toMatchObject({ deck: 1, link: "" });
    // Factory and recycling, on deck 1.
    w.walkTo("a", 82.5, 60);
    w.walkTo("a", 88, 60);
    w.walkTo("a", 72, 60);
    w.walkTo("a", 72, 40);
    expect(w.people.get("a")).toMatchObject({ deck: 1, link: "" });
  });
  it("passes under the upper steps from the side but cannot climb them there", () => {
    const w = world();
    w.add("a", 2, 123, 70);
    w.walkTo("a", 118, 70);
    expect(w.people.get("a")).toMatchObject({ deck: 2, link: "" });
    expect(stationPlaceRooms(ways, w.live, w.people.get("a")!)).toEqual([
      "atrium",
    ]);
    for (let i = 0; i < 40; i++) w.walk("a", 0, -0.2);
    expect(w.people.get("a")!.y).toBeGreaterThan(67);
    expect(w.people.get("a")!.link).toBe("");
    w.walkTo("a", 118, 70);
    w.walkTo("a", 123, 70);
  });
  it("show both ends while somebody is on them, and have treads for feet", () => {
    const w = world();
    w.add("a", 2, 118, 62);
    w.walkTo("a", 118, 68);
    const a = w.people.get("a")!;
    expect(stationPlaceRooms(ways, w.live, a)).toEqual(["atrium", "ring"]);
    const stair = ways.stairs.get("l1-stair-1")!;
    expect(stationStairTread(stair, 118, 63)).toMatchObject({ index: 0 });
    expect(stationStairTread(stair, 118, 73).heightM).toBeCloseTo(5);
  });
});

describe("lifts", () => {
  const press = (
    w: StationWaysDouble,
    id: string,
    deck: number,
    who: string,
  ) => {
    const shaft = ways.shafts.get(id)!,
      where = stationLiftInReach(shaft, w.people.get(who)!);
    expect(where).toBeDefined();
    w.lifts.set(
      id,
      callStationLift(
        shaft.spec,
        liftOf(shaft, w.live),
        deck,
        where === "cabin",
        w.now,
      ),
    );
  };
  it("carry two people from deck 3 to deck 1, out of sight on the way", () => {
    const w = world(),
      id = "l1-lift-2";
    w.add("a", 3, 114, 92);
    w.add("b", 3, 114, 93);
    press(w, id, 3, "a");
    for (let i = 0; i < 100; i++) w.step();
    expect(liftOf(ways.shafts.get(id)!, w.live)).toMatchObject({
      phase: "open",
      to: 3,
    });
    w.walkTo("a", 118, 92.5);
    w.walkTo("b", 117.5, 91.5);
    press(w, id, 1, "b");
    let hidden = 0;
    for (let i = 0; i < 160; i++) {
      w.step();
      const a = w.people.get("a")!;
      if (!stationPlaceRooms(ways, w.live, a).length) hidden++;
      expect(stationHeight(ways, w.live, a, w.now)).toBe(
        stationLiftHeight(
          ways.shafts.get(id)!.spec,
          liftOf(ways.shafts.get(id)!, w.live),
          w.now,
        ),
      );
    }
    expect(hidden).toBeGreaterThan(80);
    expect(w.people.get("a")).toMatchObject({ deck: 1, link: id });
    w.walkTo("a", 124, 92);
    w.walkTo("b", 124, 91);
    expect(w.people.get("b")).toMatchObject({ deck: 1, link: "" });
  });
  it("keep people out of an empty shaft and away from goods hoists", () => {
    const w = world();
    w.add("a", 3, 113, 92);
    expect(() => w.walkTo("a", 118, 92, { ticks: 60 })).toThrow(
      "is at 3: 115.",
    );
    w.add("b", 1, 95, 66);
    expect(() => w.walkTo("b", 93, 61, { ticks: 60 })).toThrow("is at 1");
    expect(
      stationLiftInReach(ways.shafts.get("hoist-92-60")!, w.people.get("b")!),
    ).toBeUndefined();
  });
});

describe("scanner gates", () => {
  it("scan a person who may pass, and hold back one who may not", () => {
    const w = world();
    w.add("a", 2, 131.3, 107);
    let scans = 0;
    w.walkTo("a", 131.3, 98, {
      each: () =>
        (scans += Number(w.gates.get("scanner-gate-2")?.shows === "scan")),
    });
    expect(scans).toBeGreaterThan(5);
    for (let i = 0; i < 40; i++) w.step();
    expect(w.gates.size).toBe(0);
    w.add("b", 2, 131.3, 106.5);
    const refuse = { mayPass: (p: { id: string }) => p.id !== "b" };
    for (let i = 0; i < 60; i++) w.step({ b: [0, -4.8] }, refuse);
    expect(w.gates.get("scanner-gate-2")).toMatchObject({ shows: "refused" });
    expect(w.people.get("b")!.y).toBeGreaterThan(103.5);
  });

  it("sense a walker who crossed a gate or doorway along a long swept step (#639)", () => {
    const w = world();
    const walker = w.add("fast", 2, 131.3, 101.8);
    // Moved from y=105.4 (before gate) to y=101.8 (after gate) in one late step.
    w.people.set("fast", { ...walker, from: [131.3, 105.4] });
    w.step();
    expect(w.gates.get("scanner-gate-2")).toMatchObject({ shows: "scan" });

    // A refused walker crossing in one swept step also trips the refusal.
    const w2 = world();
    const bad = w2.add("bad", 2, 131.3, 101.8);
    w2.people.set("bad", { ...bad, from: [131.3, 105.4] });
    w2.step({}, { mayPass: () => false });
    expect(w2.gates.get("scanner-gate-2")).toMatchObject({ shows: "refused" });

    // Sweeping past an automatic doorway senses it even if the step ended past the sensor.
    const w3 = world();
    const runner = w3.add("run", 2, 134, 53);
    w3.people.set("run", { ...runner, from: [134, 67] });
    w3.step();
    expect(w3.doors.get("atrium--lobby")?.open).toBe(true);
  });
});

it("finds every door from as far as its sensor reaches", () => {
  // The lookup holds what is near to a cell of 8 m; a sensor must not outgrow it.
  const { ways } = new StationWaysDouble();
  for (const way of ways.doorways.values())
    expect(way.timing.senseM, way.id).toBeLessThanOrEqual(4);
});
