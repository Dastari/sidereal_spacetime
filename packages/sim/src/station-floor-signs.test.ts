import { describe, expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import {
  KEYSTONE_PLAN as plan,
  stationPlanErrors,
  type StationPlan,
  type StationRect,
} from "@sidereal/content/station-plan";
import {
  STATION_SIGN_RULES,
  stationSignGaps,
} from "@sidereal/content/station-sign-rules";
import {
  FLOOR_LINE_WIDTH_M,
  stationDoorSigns,
  stationSigns,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import {
  FLOOR_CAPS,
  FLOOR_LEAST_CAP_M,
  floorCapPixels,
  floorPrintSize,
  floorWords,
  segmentHits,
  stationFloor,
  type FloorPrint,
} from "./station-floor-signs";
import {
  stationNeons,
  stationSignShadows,
  tallShadows,
} from "./station-sign-shadow";
import { wallPrintsOf } from "./station-wall-signs";
import { compileStation, stationFixtureSize } from "./station-structure";

const floor = stationFloor(plan, KEYSTONE_FURNISH);
const roomOf = new Map(plan.rooms.map((r) => [r.id, r]));
const box = (p: FloorPrint): StationRect => {
  const [w, d] = p.facing % 2 ? [p.depth, p.width] : [p.width, p.depth];
  return [p.at[0] - w / 2, p.at[1] - d / 2, p.at[0] + w / 2, p.at[1] + d / 2];
};
const overlap = (a: StationRect, b: StationRect) =>
  Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1e-6 &&
  Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1e-6;
it("keeps the plan sound", () => expect(stationPlanErrors(plan)).toEqual([]));

it("lays few words behind lifts, stairs, kiosks and high furniture", () => {
  const tall = tallShadows(plan, KEYSTONE_FURNISH);
  const behind = floor.prints.filter((p) => {
    const [x0, y0, x1, y1] = roomOf.get(p.room)!.rect;
    return tall.some(
      ({ wing, deck, rect: [a, b, c, d] }) =>
        wing === p.wing &&
        deck === p.deck &&
        Math.max(a, x0) < Math.min(c, x1) &&
        Math.max(b, y0) < Math.min(d, y1) &&
        overlap(box(p), [a, b, c, d]),
    );
  });
  // Where a room has no other place; it was 80 before words kept off.
  expect(behind.length).toBeLessThanOrEqual(30);
});

describe("Keystone's floor", () => {
  it("shows the way at every junction from each berth to each area", () => {
    const { gaps, junctions } = stationSignGaps(
      plan,
      stationWays(plan),
      stationSigns(plan),
      floor.lines,
    );
    expect(junctions).toBeGreaterThan(150);
    // Hanging signs and lines do nearly all of it; a floor word does the rest.
    expect(gaps.length).toBeLessThan(junctions / 20);
    const untold = gaps.filter(
      ({ room, onward, district }) =>
        !floor.prints.some(
          (p) => p.id === `way/${room}/${onward.id}/${district}` && p.name,
        ),
    );
    expect(untold.map((g) => `${g.room} to ${g.district}`)).toEqual([]);
    // The check does see a way that nothing shows.
    expect(
      stationSignGaps(plan, stationWays(plan), [], []).gaps.length,
    ).toBeGreaterThan(50);
  });

  it("says at most four things on the floor in any normal view, none twice", () => {
    const [w, h] = STATION_SIGN_RULES.view;
    const faults = new Set<string>();
    let most = 0;
    for (const { wing, decks, bounds } of plan.wings.map((x) => ({
      ...x,
      wing: x.id,
    })))
      for (const deck of decks) {
        const here = floor.prints.filter(
          (p) => p.wing === wing && p.deck === deck,
        );
        for (let x = bounds[0] - w; x < bounds[2]; x += 1)
          for (let y = bounds[1] - h; y < bounds[3]; y += 1) {
            const seen = here.filter(
              ({ at }) =>
                at[0] >= x && at[0] < x + w && at[1] >= y && at[1] < y + h,
            );
            most = Math.max(most, seen.length);
            const words = seen.map(floorWords);
            words.forEach((word, i) => {
              if (words.indexOf(word) !== i)
                faults.add(`${seen[i].id} says ${word} again`);
            });
          }
      }
    expect([...faults]).toEqual([]);
    expect(most).toBeLessThanOrEqual(STATION_SIGN_RULES.words);
  });

  it("lays at most three lines side by side", () => {
    const { linesBeside, besideM } = STATION_SIGN_RULES;
    const faults: string[] = [];
    for (const line of floor.lines)
      for (let i = 1; i < line.points.length; i++) {
        const [a, b] = [line.points[i - 1], line.points[i]];
        const axis = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 0 : 1;
        for (let t = 0.05; t < 1; t += 0.1) {
          const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          const beside = floor.lines.filter(
            (other) =>
              other.wing === line.wing &&
              other.deck === line.deck &&
              other.points.some((d, k) => {
                const c = other.points[k - 1];
                if (!c || Math.abs(d[1 - axis] - c[1 - axis]) > 0.1)
                  return false;
                return (
                  Math.min(c[axis], d[axis]) <= p[axis] &&
                  Math.max(c[axis], d[axis]) >= p[axis] &&
                  // The whole bundle, from the line at one side of it.
                  d[1 - axis] >= p[1 - axis] - 1e-6 &&
                  d[1 - axis] <= p[1 - axis] + besideM
                );
              }),
          );
          if (beside.length > linesBeside)
            faults.push(
              `${beside.map((l) => l.id).join()} at ${p.map(Math.round)}`,
            );
        }
      }
    expect([...new Set(faults)]).toEqual([]);
  });

  it("puts one large code of each area at an entrance on every deck it has", () => {
    const doors = stationDoorSigns(plan);
    for (const { id, letter } of plan.districts) {
      const decks = new Set(
        plan.rooms
          .filter((r) => r.district === id && r.access === "public")
          .filter((r) => r.kind !== "void")
          .map((r) => r.deck),
      );
      const codes = floor.prints.filter(
        (p) => p.kind === "area" && p.tile.district === id,
      );
      expect(codes.map((p) => p.deck).sort(), id).toEqual([...decks].sort());
      for (const p of codes) {
        expect(p.icon === "medical" ? undefined : p.code, p.id).toBe(
          p.icon === "medical" ? undefined : letter,
        );
        const near = [
          ...doors
            .filter((d) => d.deck === p.deck && d.to === p.room)
            .map((d) => Math.hypot(d.at[0] - p.at[0], d.at[1] - p.at[1])),
          ...plan.links
            .filter((l) => l.stops.some((s) => s.deck === p.deck))
            .map(({ rect: [a, b, c, d] }) =>
              Math.hypot((a + c) / 2 - p.at[0], (b + d) / 2 - p.at[1]),
            ),
        ];
        expect(Math.min(...near), p.id).toBeLessThan(15);
      }
    }
  });

  it("paints a room's name only where no board or wall says it", () => {
    const doors = stationDoorSigns(plan),
      neons = new Set(stationNeons(plan, doors).map(({ door }) => door));
    const told = new Set([
      ...doors
        .filter((d) => d.kind !== "arch" || neons.has(d))
        .map(({ to }) => to),
      ...wallPrintsOf(plan, KEYSTONE_FURNISH).map(({ room }) => room),
    ]);
    for (const p of floor.prints)
      if (p.kind === "room") expect(told.has(p.room), p.id).toBe(false);
    // No public room is without a name anywhere.
    const named = new Set([
      ...told,
      ...floor.prints
        .filter((p) => p.kind !== "way" && p.kind !== "deck")
        .map((p) => p.room),
    ]);
    const bare = plan.rooms.filter(
      (r) => r.kind !== "void" && r.access === "public" && !named.has(r.id),
    );
    expect(bare.map((r) => r.id)).toEqual([]);
  });

  it("ends each coloured line at its own area, a lift or a line that leads on", () => {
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
      // A line back to the middle joins the one that runs there.
      const joins =
        line.tile.district === "atrium" &&
        floor.lines.some(
          (other) =>
            other !== line &&
            other.wing === line.wing &&
            other.deck === line.deck &&
            other.points.some(
              (p, k) =>
                k > 0 &&
                segmentHits(
                  other.points[k - 1],
                  p,
                  [x, y, x, y],
                  STATION_SIGN_RULES.besideM,
                ),
            ),
        );
      expect(near || link || joins, line.id).toBe(true);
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
    const sign = stationSigns(plan).find((s) => s.across[0] === 0)!;
    const { rect } = shadows.find((s) => s.sign === sign.id)!;
    expect(rect[1]).toBeCloseTo(sign.at[1] + 2.45 * 1.2 - 0.2);
    // One that hangs across an east-west street is seen from its end.
    const end = stationSigns(plan).find((s) => s.across[0] === 1)!,
      strip = shadows.find((s) => s.sign === end.id)!.rect;
    expect(strip[2] - strip[0]).toBeLessThan(1.5);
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

  it("finds a place for every word the rules leave", () =>
    expect(floor.missing).toEqual([]));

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
  // The area's code inside its door, and names where no door has a board.
  expect(prints.filter((p) => p.kind === "area").map((p) => p.room)).toEqual([
    "Hall",
    "Shop",
  ]);
  expect(prints.length).toBeLessThanOrEqual(2 * STATION_SIGN_RULES.words);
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
