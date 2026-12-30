import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { stationToWorld } from "@sidereal/sim/station-docking";
import type { HatchUse } from "@sidereal/sim/station-airlock";
import {
  airlockBearings,
  airlockCycleNow,
  stationAirlockAction,
  stationHatchCues,
  type HatchesNow,
} from "./station-airlock";

const station = {
  stationId: "k",
  planId: plan.id,
  planRevision: plan.revision,
  systemId: "sol",
  name: "Keystone",
  x: 1000,
  y: -400,
  heading: 0.6,
};
/** Berths with a ship or a sign, hatches in use, and the berth of the player's own ship. */
const now = (
  uses: Record<string, HatchUse> = {},
  phases: Record<string, string> = {},
  own?: string,
): HatchesNow => ({
  use: (_, id) => uses[id] ?? "free",
  phase: (_, id) => phases[id],
  since: () => 5_000_000n,
  own: new Set(own ? [`k/${own}`] : []),
});
/** What it says: the way through, or why not. */
const ask = (input: object) => {
  const offer = stationAirlockAction({
    stations: [station],
    suited: true,
    hatches: now(),
    ...input,
  });
  return offer && (offer.refusal ?? offer.label);
};
const inside = (x: number, y: number, deck = 2) => ({
  here: { station, deck, x, y },
});
const outside = (x: number, y: number, v = 0) => {
  const [wx, wy] = stationToWorld(station, [x, y]);
  return { body: { systemId: "sol", x: wx, y: wy, vx: v, vy: 0 } };
};

it("says at every hatch without a ship that it leads into space", () => {
  for (const [x, y] of [
    [59, 21],
    [72, 136],
    [134, 136],
    [218, 122],
  ] as const) {
    expect(ask(inside(x, y))).toBe("Walk in first");
    expect(ask({ ...inside(x, y), suited: false })).toBe(
      "Put on a space suit: see the suit locker",
    );
  }
  expect(ask(inside(59, 26))).toBeUndefined();
  expect(ask(inside(59, 21, 1))).toBeUndefined();
  // In the chamber it goes on.
  expect(ask(inside(134, 140))).toBe("Go out into space");
  const busy = (phase: string) => now({}, { N2: phase });
  expect(ask({ ...inside(134, 140), hatches: busy("venting") })).toBe(
    "The air goes out",
  );
  expect(ask({ ...inside(134, 140), hatches: busy("filling") })).toBe(
    "The air comes back",
  );
  expect(ask({ ...inside(134, 136), hatches: busy("space") })).toBe(
    "In use, wait",
  );
});

it("leaves a hatch with a ship to the ship", () => {
  const ship = now({ N2: "ship" });
  expect(ask({ ...inside(134, 136), hatches: ship })).toBe("A ship is docked");
  expect(
    ask({ ...inside(134, 136), hatches: now({ N2: "ship" }, {}, "N2") }),
  ).toBeUndefined();
  expect(ask({ ...outside(134, 144), hatches: ship })).toBeUndefined();
  expect(ask({ ...inside(134, 136), hatches: now({ N2: "closed" }) })).toBe(
    "Closed",
  );
});

it("offers the way in to somebody who floats at the hatch", () => {
  expect(ask(outside(59, 15))).toBe("Enter");
  // Its place is known too, for the words beside it.
  const { at, object, spoken } = stationAirlockAction({
    stations: [station],
    suited: true,
    hatches: now(),
    ...outside(59, 15),
  })!;
  expect(object).toBe("Keystone");
  expect(spoken).toBe("Go into Keystone");
  const [wx, wy] = stationToWorld(station, [59, 15]);
  expect(Math.hypot(at![0] - wx, at![1] - wy)).toBeLessThan(6);
  expect(ask(outside(72, 143))).toBe("Enter");
  expect(ask(outside(134, 145))).toBe("Enter");
  expect(ask(outside(59, 15, 5))).toBe("Slow down first");
  expect(ask(outside(59, 8))).toBeUndefined();
  expect(ask(outside(70, 17))).toBeUndefined();
  expect(
    ask({ ...outside(59, 15), hatches: now({}, { "EVA-S": "filling" }) }),
  ).toBe("In use, wait");
  const elsewhere = outside(59, 15);
  elsewhere.body.systemId = "other";
  expect(ask(elsewhere)).toBeUndefined();
});

it("sounds the air of the player's own chamber only", () => {
  const cycle = (where: object, phase: string) =>
    airlockCycleNow({
      stations: [station],
      hatches: now({}, { N2: phase }),
      ...where,
    });
  expect(cycle(inside(134, 140), "venting")).toEqual({
    airlockId: "N2",
    direction: "out",
    startedMicros: 5_000_000n,
    endsMicros: 8_000_000n,
  });
  expect(cycle(inside(134, 140), "filling")?.direction).toBe("in");
  expect(cycle(outside(134, 144), "venting")?.direction).toBe("out");
  expect(cycle(inside(134, 140), "space")).toBeNull();
  expect(cycle(inside(134, 136), "venting")).toBeNull();
  expect(cycle({}, "venting")).toBeNull();
});

it("points somebody in space to the nearest airlock and to their ship", () => {
  const body = (x: number, y: number, systemId = "sol") => {
    const [wx, wy] = stationToWorld(station, [x, y]);
    return { systemId, x: wx, y: wy };
  };
  const [sx, sy] = stationToWorld(station, [95, -70]);
  const home = { name: "Bastion", x: sx, y: sy };
  const ways = (at?: ReturnType<typeof body>) =>
    airlockBearings({
      stations: [station],
      hatches: now(),
      body: at,
      home,
    }).map(({ label, dx, dy }) => [label, Math.round(Math.hypot(dx, dy))]);
  // At the ship only the station shows, half way both, at the hatch only the ship.
  expect(ways(body(87, -68))).toEqual([["Keystone", 92]]);
  expect(ways(body(75, -25))).toEqual([
    ["Keystone", 48],
    ["Bastion", 49],
  ]);
  expect(ways(body(59, 17))).toEqual([["Bastion", 94]]);
  // North of the hull the way in is the Wharf's.
  expect(ways(body(72, 160))[0]).toEqual(["Keystone", 22]);
  expect(ways(body(75, -25, "elsewhere"))).toEqual([["Bastion", 49]]);
  expect(ways(body(75, -900))).toEqual([["Bastion", 830]]);
  expect(ways()).toEqual([]);
});

it("draws the arrows of a hatch in the frame of the ship in view", () => {
  const [x, y] = stationToWorld(station, [59, 10]),
    reference = { x: 900, y: -500, heading: 2.2 };
  const [cue, ...more] = stationHatchCues(
    [station],
    { systemId: "sol", x, y },
    reference as never,
    now(),
  );
  expect(more).toEqual([]);
  // In reach the hint with the key takes over.
  const [nx0, ny0] = stationToWorld(station, [59, 14]);
  expect(
    stationHatchCues(
      [station],
      { systemId: "sol", x: nx0, y: ny0 },
      reference as never,
      now(),
    ),
  ).toEqual([]);
  const turn = (a: number, b: number): [number, number] => [
    a * Math.cos(2.2) - b * Math.sin(2.2),
    a * Math.sin(2.2) + b * Math.cos(2.2),
  ];
  const [hx, hy] = turn(cue!.x, cue!.y),
    [wx, wy] = stationToWorld(station, [59, 20]);
  expect(hx + 900).toBeCloseTo(wx, 6);
  expect(hy - 500).toBeCloseTo(wy, 6);
  // Out of the hull is south in the plan.
  const [nx, ny] = turn(cue!.nx, cue!.ny);
  expect([nx, ny]).toEqual([
    expect.closeTo(Math.sin(station.heading), 6),
    expect.closeTo(-Math.cos(station.heading), 6),
  ]);
});

it("points a blocked suit to a free airlock and offers the return only on the cargo deck", () => {
  const { body } = outside(41, 144.3);
  expect(
    ask({ body: { ...body, phase: "curtain" }, hatches: now({ C1: "ship" }) }),
  ).toBe("EVA 32 m NE");
  expect(
    stationAirlockAction({
      stations: [station],
      hatches: now(),
      suited: true,
      body: { ...outside(1.45, -3).body, phase: "bay" },
    }),
  ).toMatchObject({
    label: "No way in here",
    refusal: expect.stringMatching(/^EVA \d+ m [NEWS]{1,2}$/),
  });
  const onFoot = (x: number, y: number) =>
    ask({ body: { ...outside(x, y).body, phase: "bay" } });
  expect(onFoot(25, 15)).toMatch(/^EVA /);
  expect(onFoot(51, -3)).toMatch(/^EVA /);
  expect(onFoot(25, -3)).toBeUndefined();
  expect(ask(inside(41, 143.4))).toBe("Go out into space");
  expect(ask(inside(41, 143.4, 1))).toBeUndefined();
});
