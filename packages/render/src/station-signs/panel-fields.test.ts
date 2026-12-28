import {
  PLACE_LOOKS,
  STATION_AT_REST,
  type PlaceState,
  type StationNow,
} from "@sidereal/content/station-panels";
import {
  stationBerthBoards,
  type BerthNow,
} from "@sidereal/content/station-berth-board";
import { KEYSTONE_PLAN, TUMBE_PLAN } from "@sidereal/content/station-plan";
import {
  KEYSTONE_FURNISH,
  TUMBE_FURNISH,
} from "@sidereal/content/station-furnish";
import { neonStrokes } from "@sidereal/content/station-neon-strokes";
import { roomIcon } from "@sidereal/content/station-sign-icons";
import {
  doorSignReader,
  stationDoorSigns,
  stationSigns,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import {
  doorBoardAt,
  LOW_BOARD_M,
  NEON_BOARD,
  NEON_CODE_M,
  neonBoardWidth,
  neonSize,
  STATION_CUT_WALL_M,
  stationNeons,
} from "@sidereal/sim/station-sign-shadow";
import { ARMOURY_ROOM, uniquesRacks } from "@sidereal/sim/station-armoury";
import { stationSignKit } from "@sidereal/canvas-ui/screens";
import { expect, it } from "vitest";
import { drawSignAtlas } from "./atlas";
import { panelsNow } from "./now";
import {
  berthBoard,
  boardFacings,
  doorSign,
  drillPanel,
  gateSign,
  noNeon,
  overheadSign,
  supplyBoard,
} from "./overhead";
import { SIGN_MARGIN_M, signMargin, type WayOut } from "./pages";
import { SignQuads, type SignInk } from "./quads";
import { routeMap } from "./route-map";
import { wallPrintsOf } from "@sidereal/sim/station-wall-signs";
import { uniquesSign } from "./uniques";
import { wallPrint } from "./walls";

/** A canvas that draws nothing: only the places on the panels matter here. */
const canvas = new Proxy(
  {},
  {
    get: (_canvas, name) =>
      name === "measureText"
        ? () => ({ width: 1 })
        : String(name).startsWith("create")
          ? () => ({ addColorStop() {} })
          : () => {},
    set: () => true,
  },
) as CanvasRenderingContext2D;
const atlas = drawSignAtlas(canvas);

/** Clear floor between two things on a panel, metres. Two centimetres are a pixel in the game. */
const APART_M = 0.03;
type Box = SignInk["box"];
const apart = (a: Box, b: Box, by: number) =>
  a[0] >= b[2] + by ||
  b[0] >= a[2] + by ||
  a[1] >= b[3] + by ||
  b[1] >= a[3] + by;
const within = (a: Box, b: Box, by = 0) =>
  a[0] >= b[0] + by &&
  a[1] >= b[1] + by &&
  a[2] <= b[2] - by &&
  a[3] <= b[3] - by;
const EPS = 1e-4;

/** Compare the renderer fallback and both kinds of themed sign with the same ruler. */
function faults(
  draw: (out: SignQuads) => void,
  options: { map?: boolean } = {},
) {
  return (["legacy", "federation", "riftjack"] as const).flatMap((theme) => {
    const painter = theme === "legacy" ? undefined : stationSignKit(theme);
    return measure(draw, painter, options).map((fault) => theme + " " + fault);
  });
}
function measure(
  draw: (out: SignQuads) => void,
  painter: SignQuads["painter"],
  { map = false } = {},
) {
  const out = new SignQuads(atlas, painter),
    wrong: string[] = [];
  out.ink = [];
  draw(out);
  let panel: SignInk | undefined,
    before: SignInk[] = [];
  for (const one of out.ink) {
    if (one.kind === "panel") {
      [panel, before] = [one, []];
      continue;
    }
    const { box, kind, what } = one,
      [, , w, h] = panel!.box,
      edge =
        kind === "edge" ? 0.06 : kind === "line" ? 0.06 : signMargin(h * 2);
    if (!within(box, panel!.box, edge - EPS))
      wrong.push(`${what} in the margin`);
    // The corners are cut off at 45 degrees.
    const reach =
      Math.max(-box[0], box[2]) + Math.max(-box[1], box[3]) - (w + h);
    if (reach > -panel!.cut! - 0.08 && kind !== "edge" && kind !== "line")
      wrong.push(`${what} in a corner`);
    if (kind !== "line")
      for (const other of before) {
        // The running arrows lie one in the other, as one picture; so do the stripes of the edge.
        if (/chevron|stripe/.test(what) && other.what === what) continue;
        if (other.kind === "plate" && within(box, other.box, -EPS)) continue;
        // On the map of the deck names lie on the rooms and lines they belong to.
        if (map && other.kind !== "text") continue;
        if (!apart(box, other.box, map ? 0 : APART_M - EPS))
          wrong.push(`${what} on ${other.what}`);
      }
    if (kind !== "line") before.push(one);
  }
  return wrong;
}

const STATES = Object.keys(PLACE_LOOKS) as PlaceState[];
for (const [name, plan, furnish] of [
  ["Keystone", KEYSTONE_PLAN, KEYSTONE_FURNISH],
  ["Tumbe", TUMBE_PLAN, TUMBE_FURNISH],
] as const) {
  const rooms = new Map(plan.rooms.map((room) => [room.id, room])),
    icon = (room: string) => roomIcon(rooms.get(room)!),
    everyRoom = new Set(rooms.keys());
  const halfShut = plan.rooms
    .filter((_, i) => i % 2)
    .map(({ id }, i) => ({ place: id, why: STATES[i % STATES.length]! }));
  const nows: Record<string, StationNow> = {
    rest: STATION_AT_REST,
    notice: { ...STATION_AT_REST, level: "notice", closed: halfShut },
    alert: { ...STATION_AT_REST, level: "alert", closed: halfShut },
    evacuation: { ...STATION_AT_REST, level: "evacuation" },
    drill: { ...STATION_AT_REST, level: "evacuation", drill: true },
  };

  it(`${name}: every guide keeps its words, pictures and frame apart in every state`, () => {
    const wrong: string[] = [];
    for (const [state, now] of Object.entries(nows)) {
      const station = panelsNow(plan, now, new Set(), everyRoom);
      for (const sign of stationSigns(plan))
        for (const one of sign.second ? [sign, sign.second] : [sign])
          for (const fault of faults((out) =>
            overheadSign(
              out,
              one,
              rooms.get(one.room)!.rect,
              0,
              "#ffffff",
              icon,
              undefined,
              station.guide(one),
            ),
          ))
            wrong.push(`${state} ${one.id}: ${fault}`);
    }
    expect([...new Set(wrong)]).toEqual([]);
  });

  it(`${name}: every door sign does so too, with each thing that a door can say`, () => {
    const doors = stationDoorSigns(plan),
      neons = new Map(
        stationNeons(plan, doors).map(({ fixture, door }) => [
          door,
          neonSize(fixture, door.name).width,
        ]),
      ),
      wrong: string[] = [];
    const ways = (at: WayOut["at"]): (WayOut | undefined)[] => [
      undefined,
      // Up, to the side, across, and no way at all; near and far.
      ...[
        [0, 9],
        [9, 0],
        [-9, 9],
        [-9, 0],
      ].map(([x, y], i) => ({
        at,
        aim: [at[0] + x!, at[1] + y!] as WayOut["at"],
        toDeck: i === 2 ? 3 : undefined,
        metres: i % 2 ? 5 : 195,
        exit: i % 2 ? "N2" : "AIRLOCK",
        drill: i !== 1,
      })),
      { at, metres: 0, exit: "", drill: true },
    ];
    for (const door of doors)
      for (const low of [false, true])
        for (const state of STATES)
          for (const way of state === "open"
            ? ways(doorSignReader(door))
            : [undefined])
            for (const fault of faults((out) =>
              doorSign(out, door, 0, low, {
                neon: neons.get(door) ?? 0,
                icon: icon(door.to),
                state,
                way,
                room: rooms.get(door.from)!.rect,
                cutHeight: 1,
              }),
            ))
              wrong.push(
                `${door.door} ${low ? "low" : "high"} ${way ? "way out" : state}: ${fault}`,
              );
    expect([...new Set(wrong)]).toEqual([]);
  });

  it(`${name}: so do the boards that stand on the floor`, () => {
    const wrong: string[] = [];
    const out = (at: WayOut["at"], drill: boolean): WayOut => ({
      at,
      aim: [at[0] + 9, at[1]],
      metres: 130,
      exit: "AIRLOCK",
      drill,
    });
    const check = (
      what: string,
      at: WayOut["at"],
      rotationDeg: number,
      draw: (
        page: SignQuads,
        facing: ReturnType<typeof boardFacings>[number],
        way?: WayOut,
      ) => void,
      map = false,
    ) => {
      for (const facing of boardFacings(rotationDeg))
        for (const way of [undefined, out(at, false), out(at, true)])
          for (const fault of faults((page) => draw(page, facing, way), {
            map: map && !way,
          }))
            wrong.push(`${what}${way ? " way out" : ""}: ${fault}`);
    };
    const berths = new Map<string, BerthNow>();
    if (plan.fixtures.some(({ kind }) => kind === "berth-board"))
      for (const spec of stationBerthBoards(plan, stationWays(plan))) {
        for (const { berth } of spec.rows)
          berths.set(berth, {
            berthId: berth,
            shipName: "Second breakfast",
            state: "arriving",
            lines: ["Arriving"],
            tone: "warn",
          });
        check(spec.id, spec.at, spec.rotationDeg, (page, facing, way) =>
          berthBoard(
            page,
            spec,
            facing,
            0,
            "#ffffff",
            plan.name,
            page.painter ? berths : new Map(),
            way,
          ),
        );
      }
    for (const spec of plan.fixtures)
      if (spec.kind === "supply-board")
        check(spec.id, spec.at, spec.rotationDeg, (page, facing, way) =>
          supplyBoard(
            page,
            spec,
            facing,
            0,
            "#ffffff",
            plan.name,
            page.painter
              ? [
                  {
                    route: "supply",
                    name: "Supply ship",
                    when: "in 2 h 10 min",
                    news: "late",
                    brings: ["Food", "Water"],
                  },
                  {
                    route: "metal",
                    name: "Metal ship",
                    when: "in 3 h",
                    news: "lost",
                  },
                ]
              : [],
            way,
          ),
        );
      else if (spec.kind === "drill-panel")
        check(spec.id, spec.at, spec.rotationDeg, (page, facing, way) =>
          drillPanel(page, spec, facing, 0, "#ffffff", way),
        );
      else if (spec.kind === "scanner-gate")
        check(spec.id, spec.at, spec.rotationDeg, (page) =>
          gateSign(page, spec, 0, false),
        );
      else if (spec.kind === "route-map")
        check(
          spec.id,
          spec.at,
          spec.rotationDeg,
          (page, facing, way) =>
            routeMap(page, plan, [], spec, facing, 0, "#ffffff", way),
          true,
        );
    expect([...new Set(wrong)]).toEqual([]);
  });

  it(`${name}: a neon name stands clear of its board and of the code beside it`, () => {
    for (const { fixture, door } of stationNeons(plan)) {
      const { cap, width } = neonSize(fixture, door.name),
        { high, low } = neonStrokes(fixture.text ?? door.name, fixture.icon),
        side = (NEON_CODE_M + 0.5) / 2 - NEON_CODE_M / 2;
      expect(side).toBeGreaterThanOrEqual(SIGN_MARGIN_M);
      expect([
        fixture.text,
        NEON_BOARD.height - (high - low) * cap >= SIGN_MARGIN_M * 2,
      ]).toEqual([fixture.text, true]);
      expect(width).toBeGreaterThan(0);
    }
  });

  it(`${name}: nothing in a shop stands before the sign over its door`, () => {
    const wrong: string[] = [];
    for (const { fixture, door } of stationNeons(plan)) {
      // Seen from the south: only the sign on a wall that is cut low, with the shop before it.
      if (door.facing !== 2) continue;
      const wide = neonBoardWidth(neonSize(fixture, door.name).width),
        [x, y] = doorBoardAt(door, wide, rooms.get(door.from)!.rect),
        foot = STATION_CUT_WALL_M + LOW_BOARD_M;
      for (const [bx, by, w, d, top, turn = 0] of furnish.blockers[door.to] ??
        []) {
        const across = Math.round(turn / 90) % 2 !== 0,
          half = (across ? d : w) / 2,
          deep = (across ? w : d) / 2;
        // A metre of height hides a metre and a half of floor behind it.
        const hides = by + deep + top * 1.5 > y + foot * 1.5;
        if (hides && Math.abs(bx - x) < half + wide / 2)
          wrong.push(`${door.name}: a thing of ${top} m at ${bx}, ${by}`);
      }
    }
    expect(wrong).toEqual([]);
  });
}

it("the strip over each rack of the armoury does so too", () => {
  const wrong = uniquesRacks(KEYSTONE_FURNISH, ARMOURY_ROOM).flatMap((rack) =>
    faults((out) => uniquesSign(out, rack, 0)),
  );
  expect(wrong).toEqual([]);
});

it("only a shop that nobody may enter loses its neon", () => {
  expect(STATES.filter(noNeon)).toEqual([
    "restricted",
    "no-power",
    "locked",
    "cycling",
    "no-air",
    "danger",
  ]);
});

it("the west lift sign keeps WAY OUT at full size and prints the stop chosen around the atrium", () => {
  const plan = KEYSTONE_PLAN,
    sign = stationSigns(plan).find((s) => s.room === "wlobby")!,
    room = plan.rooms.find((r) => r.id === sign.room)!,
    now = panelsNow(
      plan,
      { ...STATION_AT_REST, level: "evacuation", danger: ["atrium"] },
      new Set(),
    ).guide(sign);
  function print(kit: boolean) {
    const out = new SignQuads(
      atlas,
      kit ? stationSignKit("federation") : undefined,
    );
    out.ink = [];
    overheadSign(
      out,
      sign,
      room.rect,
      0,
      "#ffffff",
      () => "",
      undefined,
      kit ? now : { way: { ...now.way!, toDeck: undefined } },
    );
    return out.ink;
  }
  const height = (ink: SignInk[]) => {
    const { box } = ink.find((i) => i.what === "WAY OUT")!;
    return box[3] - box[1];
  };
  const ink = print(true);
  expect(ink.map((i) => i.what)).toContain("DECK 3");
  expect(height(ink)).toBeGreaterThanOrEqual(height(print(false)) - EPS);
});

it("sets the name over the way out of an own hangar on one line (#2479)", () => {
  const plan = KEYSTONE_PLAN,
    door = stationDoorSigns(plan).find((d) => d.from === "own-hangar-P1")!,
    words = (hall: boolean) => {
      const out = new SignQuads(atlas, stationSignKit("federation"));
      out.ink = [];
      doorSign(out, door, 0, false, {
        ...{ neon: 0, icon: "", state: "open", hall, cutHeight: 1 },
        room: plan.rooms.find((r) => r.id === door.from)!.rect,
      });
      return out.ink.filter((i) => i.kind === "text").map((i) => i.what);
    };
  expect(words(true)).toContain(door.name);
  expect(words(false)).not.toContain(door.name);
});

it("uses the full width over the Cargo bay for the way, metres and exit", () => {
  const plan = KEYSTONE_PLAN,
    door = stationDoorSigns(plan).find(
      (d) => d.from === "street" && d.name === "Cargo bay",
    )!,
    way = panelsNow(
      plan,
      { ...STATION_AT_REST, level: "evacuation", danger: ["atrium"] },
      new Set(),
    ).way(door.from, doorSignReader(door))!,
    out = new SignQuads(atlas, stationSignKit("federation"));
  out.ink = [];
  doorSign(out, door, 0, false, {
    neon: 0,
    icon: "",
    state: "open",
    way,
    room: plan.rooms.find((r) => r.id === door.from)!.rect,
    cutHeight: 1,
  });
  const words = out.ink.filter((i) => i.kind === "text");
  expect(words.map((i) => i.what)).toEqual([
    "WAY OUT",
    expect.stringMatching(/^\d+ m$/),
    "N4",
  ]);
  for (const [i, { box }] of words.entries()) {
    expect(box[3] + box[1]).toBeCloseTo(0);
    expect(box[3] - box[1]).toBeGreaterThanOrEqual(i ? 0.425 : 0.5);
  }
});

it("wears paint on a wall across and along, whichever way the wall faces", () => {
  for (const facing of [0, 1] as const) {
    const out = new SignQuads(atlas);
    wallPrint(
      out,
      {
        ...wallPrintsOf(KEYSTONE_PLAN).find((p) => p.kind === "room")!,
        facing,
      },
      0,
      0.1,
    );
    const range = (axis: number) => {
      const on = out.uvs2.filter((_, i) => i % 2 === axis);
      return Math.max(...on) - Math.min(...on);
    };
    expect(range(0)).toBeGreaterThan(0.1);
    expect(range(1)).toBeGreaterThan(0.1);
  }
});
