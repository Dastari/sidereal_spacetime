import { expect, it, describe } from "vitest";
import {
  KEYSTONE_PLAN as plan,
  NELCYNDA_PLAN,
} from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { prefabEvaModel } from "./eva";
import {
  berthFrame,
  fitBerth,
  shipBerths,
  shipDockProfile,
} from "./station-docking";
import {
  approachAdvice,
  berthLamps,
  berthRoute,
  gateFor,
  gateSignal,
  holdRings,
  lampLevel,
  lampSignal,
  laneGates,
  laneLamps,
  laneSignals,
  lineLength,
  nearestAlong,
  pointAlong,
  wayAhead,
} from "./station-lanes";

const none = { taken: new Set<string>(), closed: new Set<string>() };
const profileOf = (id: string) => {
  const doc = prefabById(id)!;
  return shipDockProfile(
    prefabEvaModel(doc, prefabComponentCatalogFor("ship-components-v1@4")),
    doc.sizeClass,
  );
};
const wren = profileOf("fed.s.wren");
const fitOf = (id: string, ship = wren, of = plan) => {
  const r = fitBerth(of, id, ship);
  if (!r.ok) throw Error(r.code);
  return r.fit;
};

describe("the way in and out", () => {
  it("leads from the lane's open end to every berth and out again", () => {
    for (const { id, lane, at } of shipBerths(plan)) {
      const route = berthRoute(plan, id)!;
      const points = plan.lanes.find((l) => l.id === lane)!.points;
      expect(route.inbound[0], id).toEqual(points[0]);
      const end = route.inbound.at(-1)!;
      expect(Math.hypot(end[0] - at[0], end[1] - at[1])).toBeLessThan(14.1);
      expect(route.outbound[0]).toEqual(end);
      expect(route.outbound.at(-1)).toEqual(
        route.lane.oneWay ? points.at(-1) : points[0],
      );
    }
  });
  it("turns off the people lane straight above N2", () => {
    const route = berthRoute(plan, "N2")!;
    expect(route.spur).toEqual([
      [134, 186],
      [134, 152],
    ]);
    expect(route.turnOffM).toBe(299);
  });
  it("measures along and beside a line", () => {
    const line = [
      [0, 0],
      [10, 0],
      [10, 10],
    ] as [number, number][];
    expect(lineLength(line)).toBe(20);
    expect(pointAlong(line, 15).at).toEqual([10, 5]);
    expect(nearestAlong(line, [5, 2])).toMatchObject({ along: 5, beside: 2 });
    expect(nearestAlong(line, [12, 5])).toMatchObject({
      along: 15,
      beside: -2,
    });
  });
});

describe("lamps", () => {
  const lamps = laneLamps(plan);
  it("lead only to the large cargo bay and the landing pads, in two rows, few enough to draw cheaply", () => {
    expect(lamps.length).toBeLessThan(700);
    for (const lane of plan.lanes) {
      const own = lamps.filter((l) => l.laneId === lane.id && !l.berthId);
      for (const { at } of own)
        expect(nearestAlong(lane.points, at).distance).toBeGreaterThan(
          lane.width / 2 - 2,
        );
    }
    expect(new Set(lamps.map((l) => l.laneId))).toEqual(
      new Set(["freight", "cargo"]),
    );
    expect(new Set(lamps.map((l) => l.berthId))).toEqual(
      new Set(["", "C1", "P1", "P2"]),
    );
    // Every other berth has two lamps in its frame, and no more.
    const frames = berthLamps(plan);
    for (const berth of shipBerths(plan)) {
      const own = frames.filter((l) => l.berthId === berth.id);
      expect(own).toHaveLength(2);
      const [height, depth] =
        berth.kind === "cargo"
          ? [6.5, 1.1]
          : berth.kind === "pad"
            ? [1.4, 0.6]
            : [3.02, 2.5];
      expect(own.every(({ up }) => up === height)).toBe(true);
      for (const { at } of own)
        expect(
          Math.abs((at[0] - berth.at[0]) * berth.normal[0]) +
            Math.abs((at[1] - berth.at[1]) * berth.normal[1]),
          berth.id,
        ).toBeCloseTo(depth);
    }
  });
  it("marks the T2 porch without outlining its XL clearance or changing the gate", () => {
    const port = NELCYNDA_PLAN;
    const ship = profileOf("fed.l.bastion");
    expect(gateFor(port, "T2", ship)).toMatchObject({
      laneId: "liners",
      at: [282, 82],
      halfM: 44,
    });
    expect(berthRoute(port, "T2")!.inbound).toEqual([
      [310, 82],
      [135, 82],
      [69, 82],
    ]);
    expect(laneLamps(port).some((l) => l.laneId === "liners")).toBe(false);
    const pair = berthLamps(port).filter((l) => l.berthId === "T2");
    expect(pair.map((l) => l.at)).toEqual(
      expect.arrayContaining([
        [57.5, 80.4],
        [57.5, 83.6],
      ]),
    );
    const advice = approachAdvice(
      port,
      { phase: "assigned", berthId: "T2" },
      fitOf("T2", ship, port),
      { x: 225, y: 82, heading: 0, vx: -10, vy: 0, omega: 0 },
    );
    expect(advice.text).toBe("Fly down the lane to T2.");
  });
  it("run green to your bay only", () => {
    const signals = laneSignals(plan, none, {
      phase: "assigned",
      berthId: "P1",
    });
    const { turnOffM } = berthRoute(plan, "P1")!;
    const shown = (x: (l: (typeof lamps)[0]) => boolean) =>
      new Set(lamps.filter(x).map((l) => lampSignal(l, signals, true).signal));
    expect(
      shown((l) => l.laneId === "freight" && !l.berthId && l.s < turnOffM),
    ).toEqual(new Set(["inbound"]));
    expect(
      shown(
        (l) => l.laneId !== "freight" || (!l.berthId && l.s > turnOffM + 5),
      ),
    ).toEqual(new Set(["idle"]));
    expect(shown((l) => l.berthId === "P1")).toEqual(new Set(["inbound"]));
  });
  it("stay quiet for a ship that goes to a collar; its frame lamps show green", () => {
    const signals = laneSignals(plan, none, {
      phase: "assigned",
      berthId: "N2",
    });
    expect(
      new Set(lamps.map((l) => lampSignal(l, signals, true).signal)),
    ).toEqual(new Set(["idle"]));
    expect(signals.berths.get("N2")).toBe("inbound");
    expect(signals.berths.get("N3")).toBe("idle");
  });
  it("run white the other way when you leave", () => {
    const signals = laneSignals(
      plan,
      { taken: new Set(["P1"]), closed: new Set() },
      { phase: "departing", berthId: "P1" },
    );
    const runs = lamps
      .filter((l) => l.berthId === "P1")
      .map((l) => lampSignal(l, signals, true));
    expect(runs.every(({ signal }) => signal === "outbound")).toBe(true);
    expect(runs[0]!.run).toBeGreaterThan(runs.at(-1)!.run);
  });
  it("light a gate only for a ship that flies through it", () => {
    const lane = (id: string) => plan.lanes.find((l) => l.id === id)!,
      sign = (berthId: string, phase: string, wide: boolean) => {
        const viewer = { phase, berthId, wide };
        return gateSignal(
          lane(berthRoute(plan, berthId)!.lane.id),
          laneSignals(plan, none, viewer),
          viewer,
        );
      };
    expect(sign("P1", "assigned", false)).toBe("inbound");
    expect(sign("P1", "assigned", true)).toBe("idle");
    // Ships leave the freight lane at its other end, the large lane by its gate.
    expect(sign("P1", "departing", false)).toBe("idle");
    expect(sign("L1", "departing", false)).toBe("outbound");
    const fits = (id: string, berthId: string) =>
      !!gateFor(plan, berthId, profileOf(id));
    expect(fits("fed.s.wren", "P1")).toBe(true);
    expect(fits("fed.l.bastion", "P2")).toBe(true);
    expect(fits("fed.l.albatross-fleet", "P2")).toBe(false);
    expect(fits("fed.l.albatross-fleet", "L1")).toBe(true);
  });
  it("blink amber on hold, show red when taken or closed", () => {
    expect(
      laneSignals(plan, none, { phase: "hold", berthId: "" }).lanes.get(
        "people",
      )!.signal,
    ).toBe("hold");
    const all = laneSignals(plan, {
      taken: new Set(["N3"]),
      closed: new Set(["C1"]),
    });
    expect(all.lanes.get("cargo")!.signal).toBe("closed");
    expect(all.lanes.get("people")!.signal).toBe("idle");
    expect(all.berths.get("N3")).toBe("closed");
    expect(all.berths.get("N2")).toBe("idle");
  });
  it("stay calm: smooth, no flash faster than 1 Hz, steady with reduced motion", () => {
    for (const signal of ["inbound", "outbound", "hold"] as const) {
      let turns = 0,
        up = true,
        prior = lampLevel(signal, 0, 0);
      for (let t = 0.02; t < 10; t += 0.02) {
        const v = lampLevel(signal, 0, t);
        expect(v).toBeGreaterThanOrEqual(0.09);
        expect(v).toBeLessThanOrEqual(1);
        if (v > prior !== up && v !== prior) {
          turns++;
          up = v > prior;
        }
        prior = v;
      }
      expect(turns / 2 / 10).toBeLessThan(1);
      expect(lampLevel(signal, 0, 1, true)).toBe(lampLevel(signal, 9, 7, true));
    }
    expect(lampLevel("closed", 0, 3)).toBe(1);
  });
  it("has a unique non-overlapping gate on every lane and hold rings from the plan", () => {
    const gates = laneGates(plan);
    expect(gates.map((g) => g.letter)).toEqual(["A", "F1", "S", "F2"]);
    expect(new Set(gates.map((g) => g.letter)).size).toBe(gates.length);
    for (let i = 0; i < gates.length; i++)
      for (let j = i + 1; j < gates.length; j++) {
        const a = gates[i]!,
          b = gates[j]!;
        expect(
          Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]),
        ).toBeGreaterThan(25);
      }
    expect(gates[0]!.at).toEqual([-137, 186]);
    expect(holdRings(plan, plan.lanes[1])[0]!.id).toBe("hold-freight");
  });
});

describe("approach helper", () => {
  const fit = fitOf("N2");
  const me = { phase: "assigned", berthId: "N2" };
  const at = (x: number, y: number, change = {}) => ({
    x,
    y,
    heading: fit.pose.heading,
    vx: 0,
    vy: 0,
    omega: 0,
    ...change,
  });
  const step = (ship: ReturnType<typeof at>, viewer = me) =>
    approachAdvice(plan, viewer, fit, ship).step;
  it("names one next thing to do all the way in", () => {
    expect(approachAdvice(plan, me, fit, at(-600, 400))).toMatchObject({
      step: "gate",
      text: "Fly to Gate A.",
    });
    expect(
      approachAdvice(
        plan,
        { phase: "assigned", berthId: "P1" },
        fitOf("P1"),
        at(-600, 400),
      ),
    ).toMatchObject({ step: "gate", text: "Fly to Gate F1." });
    expect(
      approachAdvice(
        plan,
        { phase: "assigned", berthId: "L1" },
        fitOf("L1", profileOf("fed.l.bastion")),
        at(600, 400),
      ),
    ).toMatchObject({ step: "gate", text: "Fly to Gate S." });
    expect(
      approachAdvice(
        plan,
        { phase: "assigned", berthId: "C1" },
        fitOf("C1", profileOf("fed.m.wayfarer")),
        at(-600, 400),
      ),
    ).toMatchObject({ step: "gate", text: "Fly to Gate F2." });
    // Far off on the other side of the station is not "too close".
    expect(
      approachAdvice(
        plan,
        { phase: "assigned", berthId: "P1" },
        fitOf("P1"),
        at(700, 80),
      ),
    ).toMatchObject({ step: "gate", text: "Fly to Gate F1." });
    expect(step(at(-100, 188, { vx: 20 }))).toBe("lane");
    expect(step(at(-100, 188, { vx: 60 }))).toBe("slow");
    expect(step(at(fit.pose.x - 15, 180, { vx: 15 }))).toBe("slow");
    expect(step(at(fit.pose.x, 176, { vy: -3 }))).toBe("come-in");
    // Too far from the clamps to turn yet: there is no way in sideways.
    expect(step(at(fit.pose.x, 165, { heading: 0 }))).toBe("come-in");
    expect(step(at(fit.pose.x, 158, { heading: 0 }))).toBe("turn");
    expect(step(at(fit.pose.x, 160))).toBe("steady");
  });
  it("lets a large ship turn beside the wall only where the clamps then reach it", () => {
    const L1 = { phase: "assigned", berthId: "L1" } as const,
      { pose, ...rest } = fitOf("L1", profileOf("fed.l.bastion-plan")),
      told = [];
    for (let out = 40; out > 0; out--) {
      const place = { x: pose.x + out, y: pose.y, vx: 0, vy: 0, omega: 0 },
        next = (heading: number) =>
          approachAdvice(plan, L1, { pose, ...rest }, { ...place, heading });
      if (next(Math.PI / 2).step !== "turn") continue;
      told.push(out);
      expect(next(pose.heading).step).toBe("steady");
    }
    expect(told).toContain(20);
  });
  it("leads round the corner to the landing pad, not through the hangars beside it", () => {
    const way = plan.rooms.filter((r) => r.deck === 2 && r.rect[1] > 17),
      pad = fitOf("P1", profileOf("fed.m.wayfarer-plan")),
      { pose } = pad,
      ship = { x: -16, y: 78, vx: 5, vy: 0, omega: 0, heading: 0 },
      says = () =>
        approachAdvice(plan, { phase: "assigned", berthId: "P1" }, pad, ship)
          .text;
    let flown = 0;
    while (Math.hypot(pose.x - ship.x, pose.y - ship.y) > 1 && ++flown < 500) {
      const [x, y] = wayAhead(plan, pad, ship),
        far = Math.hypot(x - ship.x, y - ship.y);
      ship.x += (x - ship.x) / far;
      ship.y += (y - ship.y) / far;
      if (ship.y > 17) {
        expect(says()).toBe("Follow the green lights to P1.");
        // The ship is 22 m wide.
        for (const { rect } of way)
          expect(ship.x < rect[0] - 11 || ship.y < rect[1]).toBe(true);
      }
    }
    expect(flown).toBeLessThan(300);
    expect(says()).not.toMatch(/green|Line up/);
  });
  it("says when to turn, brake and stop turning over the pad", () => {
    const pad = fitOf("P1"),
      ship = { ...pad.pose, vx: 0, vy: 0, omega: 0 };
    const advice = (motion: Partial<typeof ship>) =>
      approachAdvice(plan, { phase: "assigned", berthId: "P1" }, pad, {
        ...ship,
        ...motion,
      }).text;
    const { out } = berthFrame(
      plan,
      shipBerths(plan).find((b) => b.id === "P1")!,
    );
    const linedUp = { x: ship.x + 55 * out[0], y: ship.y + 55 * out[1] };
    expect(advice({ ...linedUp, heading: ship.heading + 1 })).toMatch(/^Turn /);
    expect(advice({ ...linedUp, vx: 21 })).toMatch(/^Slow down/);
    expect(advice({ heading: ship.heading + 1 })).toMatch(/^Turn /);
    expect(advice({ vx: 6 })).toBe("Stop over the pad.");
    expect(advice({ omega: 1 })).toBe("Stop turning.");
    expect(advice({})).toMatch(/clamps/);
  });
  it("leads a ship that overshot over the pad back to the mark, by its own words", () => {
    const pad = fitOf("P1"),
      { pose } = pad,
      { out, along } = berthFrame(
        plan,
        shipBerths(plan).find((b) => b.id === "P1")!,
      );
    // Beside the mark and past it, whatever way it looks.
    for (const side of [-13, 13])
      for (const beyond of [-8, 0, 8])
        for (const turned of [0, 0.25, 1.6, 3]) {
          const ship = {
              x: pose.x + along[0] * side - out[0] * beyond,
              y: pose.y + along[1] * side - out[1] * beyond,
              ...{ vx: 0, vy: 0, omega: 0, heading: pose.heading + turned },
            },
            told: string[] = [];
          let text = "";
          for (let n = 0; n < 60 && !/clamps/.test(text); n++) {
            text = approachAdvice(
              plan,
              { phase: "assigned", berthId: "P1" },
              pad,
              ship,
            ).text;
            told.push(text);
            const [, way, by] = /^Turn (left|right) (\d+)/.exec(text) ?? [],
              ahead = /^(Forward|Straight)/.test(text)
                ? 1
                : /back/i.test(text)
                  ? -1
                  : 0;
            if (way)
              ship.heading +=
                ((way === "left" ? 1 : -1) * Number(by) * Math.PI) / 180;
            ship.x -= Math.sin(ship.heading) * ahead;
            ship.y += Math.cos(ship.heading) * ahead;
          }
          expect(told.join(" "), `${side} ${beyond} ${turned}`).not.toMatch(
            /Gate|green|Line up/,
          );
          expect(text, told.join(" ")).toMatch(/clamps/);
        }
  });
  it("tells forward from back as the pilot sees it", () => {
    const forward = [-Math.sin(fit.pose.heading), Math.cos(fit.pose.heading)];
    expect(step(at(fit.pose.x - forward[0]! * 12, 160))).toBe("forward");
    expect(step(at(fit.pose.x + forward[0]! * 12, 160))).toBe("back");
  });
  it("gives the distance along the lane and the side you are off", () => {
    const a = approachAdvice(plan, me, fit, at(34, 191, { vx: 10 }));
    expect(a.distanceM).toBeCloseTo(134);
    expect(a.offsetM).toBeCloseTo(5);
    expect(a.speedMs).toBe(10);
  });
  it("speaks of lights only where there are some", () => {
    const along = at(34, 186, { vx: 10 });
    expect(approachAdvice(plan, me, fit, along).text).toBe(
      "Fly down the lane to N2.",
    );
    const pad = fitOf("P1"),
      to = { phase: "assigned", berthId: "P1" };
    expect(approachAdvice(plan, to, pad, at(-120, 84, { vx: 10 })).text).toBe(
      "Follow the green lights to P1.",
    );
  });
  it("covers waiting, held and leaving ships", () => {
    expect(step(at(0, 250), { phase: "hold", berthId: "" })).toBe("hold");
    expect(step(at(0, 0), { ...me, phase: "clamping" })).toBe("clamps");
    expect(step(at(0, 0), { ...me, phase: "docked" })).toBe("docked");
    // Also for a ship whose hull the page does not know (#1603).
    expect(
      approachAdvice(plan, { ...me, phase: "docked" }, undefined, at(0, 0))
        .text,
    ).toBe("Docked at N2. The way out is open.");
    expect(step(at(134, 170), { ...me, phase: "departing" })).toBe("leave");
  });
});
