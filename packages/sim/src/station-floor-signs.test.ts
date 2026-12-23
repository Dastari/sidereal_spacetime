import { describe, expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import {
  KEYSTONE_PLAN as plan,
  stationPlanErrors,
  type StationPlan,
  type StationRect,
} from "@sidereal/content/station-plan";
import {
  FLOOR_LINE_WIDTH_M,
  stationSigns,
} from "@sidereal/content/station-wayfinding";
import {
  FLOOR_CAPS,
  FLOOR_LEAST_CAP_M,
  floorCapPixels,
  floorPrintSize,
  segmentHits,
  stationFloor,
  type FloorPrint,
} from "./station-floor-signs";
import { stationSignShadows, tallShadows } from "./station-sign-shadow";
import { wallPrintsOf } from "./station-wall-signs";
import { walkByFloor } from "./station-floor-walk";
import { compileStation, stationFixtureSize } from "./station-structure";

/** As the game draws it: words along the picture of a camera to the south. */
const inPicture = stationFloor(plan, KEYSTONE_FURNISH, 0);
const roomOf = new Map(plan.rooms.map((r) => [r.id, r]));
const box = (p: FloorPrint): StationRect => {
  const [w, d] = p.laid ? [p.depth, p.width] : [p.width, p.depth];
  return [p.at[0] - w / 2, p.at[1] - d / 2, p.at[0] + w / 2, p.at[1] + d / 2];
};
const overlap = (a: StationRect, b: StationRect) =>
  Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1e-6 &&
  Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1e-6;
/** Where people come ashore. At a cargo bay the ship keeps its distance and only
 * crates cross. */
const docks = plan.berths.filter((b) => b.kind !== "cargo");
/** Doors only staff may use: nobody arriving there can walk on. */
const closedIn = (berth: string) => {
  const room = plan.berths.find((b) => b.id === berth)!.room;
  return plan.doors
    .filter((d) => d.a === room || d.b === room)
    .every((d) => d.kind === "staff" || d.kind === "window");
};

it("keeps the plan sound", () => expect(stationPlanErrors(plan)).toEqual([]));

it("lays few words behind lifts, stairs, kiosks and high furniture", () => {
  const tall = tallShadows(plan, KEYSTONE_FURNISH);
  const behind = inPicture.prints.filter((p) => {
    const [x0, y0, x1, y1] = roomOf.get(p.room)!.rect;
    return tall.some(
      ({ wing, deck, rect: [a, b, c, d] }) =>
        wing === p.wing &&
        deck === p.deck &&
        Math.max(a, x0) < Math.min(c, x1) &&
        Math.max(b, y0) < Math.min(d, y1) &&
        Math.abs(p.at[0] - (a + c) / 2) < (p.width + c - a) / 2 &&
        Math.abs(p.at[1] - (b + d) / 2) < (p.depth + d - b) / 2,
    );
  });
  // Where a room has no other place; it was 80 before words kept off.
  expect(behind.length).toBeLessThanOrEqual(30);
});

describe.each([
  ["laid along the picture", inPicture],
  ["laid for a camera from the side", stationFloor(plan, KEYSTONE_FURNISH, 1)],
  ["laid for each walker", stationFloor(plan, KEYSTONE_FURNISH)],
])("Keystone's floor, %s", (_, floor) => {
  it("leads a new player from every dock to every area by the floor alone", () => {
    const lost = docks
      .filter((b) => !closedIn(b.id))
      .flatMap((b) =>
        plan.districts
          .map((d) => walkByFloor(plan, b.id, d.id, floor))
          .filter((w) => !w.ok)
          .map((w) => `${w.from} to ${w.to}: ${w.why}`),
      );
    expect(lost).toEqual([]);
    // Nobody is shut in at a berth.
    expect(docks.filter((b) => closedIn(b.id))).toEqual([]);
  });

  it("does not find the way when the names are taken off the floor", () => {
    const bare = { ...floor, prints: [] };
    expect(walkByFloor(plan, "N2", "market", bare).ok).toBe(false);
  });

  it("ends each coloured line inside its own area or at its door", () => {
    for (const line of floor.lines) {
      if (!line.oneWay) continue;
      const [x, y] = line.points.at(-1)!;
      const near = plan.rooms.some(
        (r) =>
          r.wing === line.wing &&
          r.deck === line.deck &&
          r.district === line.tile.district &&
          x > r.rect[0] - 2.5 &&
          x < r.rect[2] + 2.5 &&
          y > r.rect[1] - 2.5 &&
          y < r.rect[3] + 2.5,
      );
      const link = plan.links.some(
        (l) =>
          l.stops.some((s) => s.deck === line.deck) &&
          x > l.rect[0] - 2.5 &&
          x < l.rect[2] + 2.5 &&
          y > l.rect[1] - 2.5 &&
          y < l.rect[3] + 2.5,
      );
      expect(near || link, line.id).toBe(true);
    }
  });

  it("puts no print under a wall, a fixture, a stair, a line or another print", () => {
    const solids = [
      ...plan.fixtures.flatMap((f) => {
        const size = stationFixtureSize(f);
        if (!size) return [];
        const [w, d] =
          Math.round(f.rotationDeg / 90) % 2 ? [size[1], size[0]] : size;
        return [
          {
            id: f.id,
            deck: f.deck,
            rect: [
              f.at[0] - w / 2,
              f.at[1] - d / 2,
              f.at[0] + w / 2,
              f.at[1] + d / 2,
            ] as StationRect,
          },
        ];
      }),
      ...plan.links.flatMap((l) =>
        l.stops.map((s) => ({ id: l.id, deck: s.deck, rect: l.rect })),
      ),
      ...plan.rooms.filter((r) => r.kind === "void"),
    ];
    const faults: string[] = [];
    floor.prints.forEach((print, i) => {
      const b = box(print),
        [x0, y0, x1, y1] = roomOf.get(print.room)!.rect;
      if (
        b[0] < x0 + 0.5 ||
        b[1] < y0 + 0.5 ||
        b[2] > x1 - 0.5 ||
        b[3] > y1 - 0.5
      )
        faults.push(`${print.id} touches a wall`);
      for (const s of solids)
        if (s.deck === print.deck && overlap(b, s.rect))
          faults.push(`${print.id} under ${s.id}`);
      for (const other of floor.prints.slice(i + 1))
        if (other.deck === print.deck && overlap(b, box(other)))
          faults.push(`${print.id} on ${other.id}`);
      for (const run of floor.runs)
        if (
          run.deck === print.deck &&
          run.points.some(
            (p, k) =>
              k > 0 &&
              segmentHits(run.points[k - 1], p, b, FLOOR_LINE_WIDTH_M / 2),
          )
        )
          faults.push(`${print.id} on line ${run.line}`);
    });
    expect(faults).toEqual([]);
  });

  it("puts no words where a hanging sign or a shop board hides them", () => {
    const shadows = stationSignShadows(plan);
    const faults = floor.prints.flatMap((p) =>
      shadows
        .filter(
          (s) =>
            s.deck === p.deck &&
            s.wing === p.wing &&
            // The far side of a wall is another room.
            overlap(s.rect, box(p)),
        )
        .map((s) => `${p.id} behind ${s.sign}`),
    );
    expect(faults).toEqual([]);
    // Seen north and down at 35.26 degrees, 1 m up hides floor 1.41 m on, in
    // the middle of the picture; and less than that nearer to the camera.
    const sign = stationSigns(plan).find((s) => s.room === "promw")!;
    const { rect } = shadows.find((s) => s.sign === sign.id)!;
    expect(rect[1]).toBeCloseTo(sign.at[1] + 2.45 * 1.2 - 0.2);
  });

  it("hangs at most one direction sign at a crossing", () => {
    const signs = stationSigns(plan);
    const close = signs.flatMap((a, i) =>
      signs
        .slice(i + 1)
        .filter(
          (b) =>
            a.deck === b.deck &&
            Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) < 15,
        )
        .map((b) => `${a.id} and ${b.id}`),
    );
    expect(close).toEqual([]);
  });

  it("stops every line at the walls", () => {
    for (const run of floor.runs) {
      const [x0, y0, x1, y1] = roomOf.get(run.room)!.rect;
      for (const [x, y] of run.points)
        expect(
          (x >= x0 + 0.3 && x <= x1 - 0.3 && y >= y0 + 0.3 && y <= y1 - 0.3) ||
            // Only an open arch lets the paint run on, as far as its line.
            plan.doors.some(
              (d) =>
                d.kind === "arch" &&
                (d.a === run.room || d.b === run.room) &&
                Math.hypot(d.at[0] - x, d.at[1] - y) < d.width / 2 &&
                (d.axis === "x" ? y === d.at[1] : x === d.at[0]),
            ),
          `${run.line} in ${run.room}`,
        ).toBe(true);
    }
  });

  it("names every public room on its floor", () => {
    const named = new Set(
      floor.prints
        .filter((p) => p.kind === "room" || p.kind === "berth")
        // From the side the longest name has only room for its code.
        .filter((p) => p.name || (floor !== inPicture && p.code))
        .map((p) => p.room),
    );
    const bare = plan.rooms
      .filter((r) => r.kind !== "void" && r.access === "public")
      .filter((r) => !named.has(r.id));
    // All floor there lies behind the lift frames; the wall over them names it.
    expect(bare.map((r) => r.id)).toEqual(floor === inPicture ? ["flift"] : []);
    expect(
      wallPrintsOf(plan, KEYSTONE_FURNISH).some(
        (p) => p.room === "flift" && p.facing === 0 && !p.bare,
      ),
    ).toBe(true);
  });

  it("paints a shield at Security and a number at every stair and lift", () => {
    const security = plan.rooms.find((r) => r.name === "Security")!;
    expect(
      floor.prints.find((p) => p.kind === "room" && p.room === security.id)
        ?.icon,
    ).toBe("shield");
    expect(
      inPicture.missing.filter((id) => /^(deck|door|room|berth)/.test(id)),
    ).toEqual([]);
  });

  it("writes a word beside every arrow, never a letter alone", () => {
    for (const print of floor.prints)
      if (print.kind === "way") expect(print.name, print.id).toBeTruthy();
  });

  it("can be read at the normal zoom on both common screens", () => {
    for (const print of floor.prints) {
      const cap =
        print.code && !print.name
          ? FLOOR_CAPS.code
          : print.kind === "way"
            ? FLOOR_CAPS.way
            : FLOOR_CAPS.name;
      expect(cap * print.scale, print.id).toBeGreaterThanOrEqual(
        FLOOR_LEAST_CAP_M - 1e-9,
      );
    }
    expect(floorCapPixels(FLOOR_LEAST_CAP_M, 720)).toBeGreaterThanOrEqual(9);
    expect(floorCapPixels(FLOOR_LEAST_CAP_M, 1080)).toBeGreaterThanOrEqual(13);
    expect(floorCapPixels(FLOOR_CAPS.code * 0.6, 720)).toBeGreaterThan(20);
  });

  it("measures a print the way it is drawn", () => {
    for (const p of floor.prints) {
      const [w, d] = floorPrintSize(p);
      expect(p.width).toBeCloseTo(w * p.scale);
      expect(p.depth).toBeCloseTo(d * p.scale);
    }
  });
});

it("names each shop on the floor before it", () => {
  const shops = plan.doors.filter(
    ({ kind, b }) =>
      (kind === "glass" || kind === "counter") &&
      plan.fixtures.some((f) => f.kind === "neon" && f.room === b),
  );
  expect(shops.length).toBeGreaterThan(8);
  for (const { id, at } of shops) {
    const print = inPicture.prints.find((p) => p.id === `door/${id}`);
    expect(print?.name, id).toBeTruthy();
    // An arrow across the way points at the shop, not past it.
    if (print!.arrow !== undefined)
      expect(Math.abs(print!.at[0] - at[0]), id).toBeLessThanOrEqual(5);
  }
});

it("works on a small station with a turned second wing", () => {
  const room = (
    id: string,
    wing: string,
    district: string,
    rect: StationRect,
  ) => ({
    id,
    wing,
    deck: 1,
    rect,
    kind: "room" as const,
    district,
    name: id,
    code: `1-${district[0].toUpperCase()}1`,
    access: "public" as const,
    storeys: 1,
  });
  const small: StationPlan = {
    ...plan,
    id: "small",
    districts: [
      { id: "atrium", letter: "A", color: "#ffffff", name: "Hub" },
      { id: "market", letter: "M", color: "#ff9d3c", name: "Market" },
    ],
    wings: [
      {
        id: "one",
        shape: "rect",
        origin: [0, 0],
        angleDeg: 0,
        bounds: [0, 0, 30, 20],
        decks: [1],
      },
      {
        id: "two",
        shape: "rect",
        origin: [60, 0],
        angleDeg: 30,
        bounds: [0, 0, 30, 20],
        decks: [1],
      },
    ],
    joints: [
      {
        id: "neck",
        deck: 1,
        width: 6,
        a: { wing: "one", room: "Dock", at: [30, 10] },
        b: { wing: "two", room: "Hall", at: [0, 10] },
      },
    ],
    rooms: [
      room("Dock", "one", "atrium", [0, 0, 30, 20]),
      room("Hall", "two", "atrium", [0, 0, 14, 20]),
      room("Shop", "two", "market", [14, 0, 30, 20]),
    ],
    doors: [
      {
        id: "Hall--Shop",
        wing: "two",
        deck: 1,
        a: "Hall",
        b: "Shop",
        axis: "y",
        at: [14, 10],
        width: 2,
        kind: "sliding",
      },
    ],
    links: [],
    berths: [
      {
        id: "A1",
        wing: "one",
        room: "Dock",
        kind: "collar",
        at: [0, 10],
        normal: [-1, 0],
        maxClass: "S",
        lane: "a",
      },
    ],
    lanes: [],
    fixtures: [],
    routes: [
      {
        id: "m1",
        district: "market",
        wing: "one",
        deck: 1,
        points: [
          [3, 10],
          [30, 10],
        ],
      },
      {
        id: "m2",
        district: "market",
        wing: "two",
        deck: 1,
        points: [
          [0, 10],
          [14, 10],
        ],
      },
    ],
  };
  const { prints, runs, missing } = stationFloor(small);
  expect(missing).toEqual([]);
  expect(new Set(runs.map((r) => r.wing))).toEqual(new Set(["one", "two"]));
  expect(
    prints.filter((p) => p.kind === "way" && p.name === "Market").length,
  ).toBeGreaterThanOrEqual(2);
  expect(
    new Set(prints.filter((p) => p.kind === "room").map((p) => p.room)),
  ).toEqual(new Set(["Dock", "Hall", "Shop"]));
});

it("keeps the posts of the overhead signs in the plan, where nobody walks through them", () => {
  // The plan carries them so the server does not have to work out the floor.
  const { frames } = stationFloor(plan);
  for (const fixture of plan.fixtures)
    if (frames.has(fixture.id))
      expect([fixture.id, fixture.posts ?? []]).toEqual([
        fixture.id,
        frames
          .get(fixture.id)!
          .posts.map((p) => p.map((v) => Math.round(v * 100) / 100)),
      ]);
  const blockers = [...compileStation(plan).decks.values()].flatMap((deck) =>
    deck.blockers.filter(({ kind }) => kind === "sign-post"),
  );
  expect(blockers.length).toBe(
    [...frames.values()].reduce((n, { posts }) => n + posts.length, 0),
  );
});
