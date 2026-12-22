import { describe, expect, it } from "vitest";
import {
  KEYSTONE_PLAN as plan,
  stationDoorPassable,
  stationLinkOpening,
  type StationPoint,
} from "./station-plan";
import {
  SIGN_CELL,
  signCharacters,
  signRowWidth,
  signTextWidth,
} from "./station-sign-text";
import {
  berthCode,
  LINK_COST_M,
  signArrow,
  SIGN_MOST_LINES,
  stationDoorSigns,
  stationGuide,
  stationEscapes,
  stationLinkSigns,
  stationSigns,
  stationWays,
  walkingDistance,
  walkLength,
} from "./station-wayfinding";
import { strangerWalks } from "./station-wayfinding-review";

const ways = stationWays(plan);
const signs = stationSigns(plan, ways);

/**
 * A second, unrelated way finder: a flood over half-metre squares that only
 * knows walls, public doors, the tree and lifts. The signs are checked by it.
 */
const STEP = 0.5;
const [W, H] = [240, 160].map((m) => m / STEP);
const DECKS = 3;
const cell = (deck: number, x: number, y: number) =>
  (deck - 1) * W * H + Math.floor(y / STEP) * W + Math.floor(x / STEP);
const room = new Int16Array(W * H * DECKS).fill(-1);
plan.rooms.forEach((r, i) => {
  if (r.kind === "void" || r.access !== "public") return;
  for (let y = r.rect[1] + STEP / 2; y < r.rect[3]; y += STEP)
    for (let x = r.rect[0] + STEP / 2; x < r.rect[2]; x += STEP)
      room[cell(r.deck, x, y)] = i;
});
for (const f of plan.fixtures)
  if (f.kind === "tree")
    for (let y = f.at[1] - 6; y < f.at[1] + 6; y += STEP)
      for (let x = f.at[0] - 6; x < f.at[0] + 6; x += STEP)
        if (Math.hypot(x - f.at[0], y - f.at[1]) < f.size![0] / 2 - STEP)
          room[cell(f.deck, x, y)] = -1;
const doorway = new Set<string>();
for (const d of plan.doors) {
  if (!stationDoorPassable(d.kind) || d.kind === "staff") continue;
  for (let s = -d.width / 2 + STEP / 2; s < d.width / 2; s += STEP) {
    const [x, y] =
      d.axis === "x" ? [d.at[0] + s, d.at[1]] : [d.at[0], d.at[1] + s];
    const e = STEP / 2;
    const [a, b] =
      d.axis === "x"
        ? [cell(d.deck, x, y - e), cell(d.deck, x, y + e)]
        : [cell(d.deck, x - e, y), cell(d.deck, x + e, y)];
    doorway.add(`${a}>${b}`).add(`${b}>${a}`);
  }
}
const lifts = new Map<number, { to: number; cost: number }[]>();
const COST = LINK_COST_M as Record<string, number>;
for (const link of plan.links) {
  if (!Number.isFinite(COST[link.kind])) continue;
  const fronts = link.stops.flatMap(({ deck }) => {
    const open = stationLinkOpening(link, deck)!;
    const n = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] }[open.side];
    const at = cell(
      deck,
      (open.a[0] + open.b[0]) / 2 + n[0] * 0.3,
      (open.a[1] + open.b[1]) / 2 + n[1] * 0.3,
    );
    return room[at] >= 0 ? [{ at, deck }] : [];
  });
  for (const a of fronts)
    for (const b of fronts)
      if (a !== b)
        lifts.set(a.at, [
          ...(lifts.get(a.at) ?? []),
          { to: b.at, cost: COST[link.kind] * Math.abs(a.deck - b.deck) },
        ]);
}
const NEAR = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
] as const;
/** Metres from everywhere to the given squares. */
function flood(starts: number[]) {
  const far = new Float64Array(room.length).fill(Infinity);
  // Queue by tenths of a metre: near enough in order, and quick.
  const queue: number[][] = [];
  const put = (at: number, d: number) => {
    if (d >= far[at] - 1e-9) return;
    far[at] = d;
    (queue[Math.floor(d * 10)] ??= []).push(at);
  };
  for (const s of starts) put(s, 0);
  for (let q = 0; q < queue.length; q++)
    for (let i = 0; i < (queue[q]?.length ?? 0); i++) {
      const at = queue[q][i],
        d = far[at];
      if (Math.floor(d * 10) < q) continue;
      for (const [dx, dy, len] of NEAR) {
        const to = at + dx + dy * W;
        if (room[to] === undefined || room[to] < 0) continue;
        if (room[to] !== room[at] && (dx * dy || !doorway.has(`${at}>${to}`)))
          continue;
        if (
          dx * dy &&
          (room[at + dx] !== room[at] || room[at + dy * W] !== room[at])
        )
          continue;
        put(to, d + len * STEP);
      }
      for (const { to, cost } of lifts.get(at) ?? []) put(to, d + cost);
    }
  return far;
}
const floods = new Map<string, Float64Array>();
const toRoom = (id: string) => {
  let far = floods.get(id);
  if (!far) {
    const i = plan.rooms.findIndex((r) => r.id === id);
    far = flood([...room.keys()].filter((c) => room[c] === i));
    floods.set(id, far);
  }
  return far;
};

describe("Keystone's overhead signs", () => {
  it("point every arrow along a shortest walk", { timeout: 60_000 }, () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const sign of signs)
      for (const row of sign.faces[0].rows) {
        if (row.to.berths) continue;
        checked++;
        const far = toRoom(row.to.room);
        const here = far[cell(sign.deck, ...sign.at)];
        // Walk ten metres downhill and see which way that went.
        let at: StationPoint = sign.at,
          best = Infinity;
        const bearings: number[] = [];
        for (let turn = 0; turn < 48; turn++) {
          const a = (turn / 48) * 2 * Math.PI;
          for (const reach of [1, 5]) {
            const p: StationPoint = [
              sign.at[0] + Math.sin(a) * reach,
              sign.at[1] + Math.cos(a) * reach,
            ];
            const c = cell(sign.deck, ...p);
            // Only what can be reached in a straight line in this room.
            if (room[c] !== room[cell(sign.deck, ...sign.at)]) continue;
            const slack = far[c] + reach - here;
            if (slack < 1.2) bearings.push(a);
            if (slack < best) [best, at] = [slack, p];
          }
        }
        if (!bearings.length)
          bearings.push(Math.atan2(at[0] - sign.at[0], at[1] - sign.at[1]));
        const arrow = (row.arrow * Math.PI) / 4;
        const off = Math.min(
          ...bearings.map((b) =>
            Math.abs(Math.atan2(Math.sin(arrow - b), Math.cos(arrow - b))),
          ),
        );
        if (off > Math.PI / 4 + 0.05)
          wrong.push(
            `${sign.id} to ${row.to.room}: ${Math.round((off * 180) / Math.PI)} degrees off`,
          );
      }
    expect(checked).toBeGreaterThan(100);
    expect(wrong).toEqual([]);
  });

  it("tell true walking distances", { timeout: 60_000 }, () => {
    const wrong: string[] = [];
    for (const sign of signs)
      for (const row of sign.faces[0].rows) {
        if (row.to.berths || row.link) continue;
        const walked = toRoom(row.to.room)[cell(sign.deck, ...sign.at)];
        // Signs measure to the middle of a door; a wide one is nearer.
        if (Math.abs(row.distance - walked) > 7 + walked * 0.08)
          wrong.push(
            `${sign.id} to ${row.to.room}: ${row.distance.toFixed()} for ${walked.toFixed()}`,
          );
      }
    expect(wrong).toEqual([]);
    expect(walkingDistance(83)).toBe("85 m");
    expect(walkingDistance(3)).toBe("10 m");
  });

  it("fit every line of text without squeezing it", () => {
    for (const sign of signs)
      for (const { rows } of sign.faces) {
        const cells = rows.reduce((n, r) => n + r.cells, 0);
        expect(cells, sign.id).toBeLessThanOrEqual(
          sign.columns * SIGN_MOST_LINES,
        );
        expect(rows.length, sign.id).toBeGreaterThan(0);
        for (const row of rows)
          expect(
            signRowWidth(row),
            `${sign.id} ${row.name}`,
          ).toBeLessThanOrEqual(row.cells * SIGN_CELL.width + 1e-6);
      }
  });

  it("say the same on every side, turned for the reader", () => {
    for (const sign of signs)
      for (const { facing, rows } of sign.faces)
        for (const row of rows) {
          const front = sign.faces[0].rows.find(
            (r) =>
              r.name === row.name &&
              r.to.room === row.to.room &&
              String(r.to.berths) === String(row.to.berths),
          )!;
          expect((row.arrow + 2 * facing) % 8).toBe(front.arrow);
        }
  });

  it("name every other area on every sign", () => {
    for (const sign of signs) {
      const own = ways.rooms.get(sign.room)!.district;
      const told = new Set(
        sign.faces[0].rows.flatMap((r) => [
          r.to.district,
          ...(r.more ?? []).map((m) => m.district),
        ]),
      );
      for (const d of plan.districts)
        if (d.id !== own)
          expect(told.has(d.id), `${sign.id} ${d.id}`).toBe(true);
    }
  });
});

it("puts a plate with name and code on a way into every public room", () => {
  const plates = new Set(stationDoorSigns(plan).map((d) => d.to));
  const bare = [...ways.rooms.values()].filter((r) => !plates.has(r.id));
  expect(bare.map((r) => r.id)).toEqual([]);
  for (const id of ways.rooms.keys())
    if (id !== "ore") expect(ways.reachable(id), id).toBe(true);
});

it("uses only letters the sign fonts have", () => {
  const known = new Set(signCharacters("label"));
  const words = [
    ...plan.rooms.flatMap((r) => [r.name, r.name.toUpperCase(), r.code]),
    ...plan.districts.map((d) => d.name.toUpperCase()),
    ...plan.fixtures.map((f) => f.text ?? ""),
  ].join("");
  expect([...new Set(words)].filter((c) => !known.has(c))).toEqual([]);
  expect(() => signTextWidth("漢", 1, "label")).toThrow(/no "漢"/);
});

it("lists other decks at each stair and lift, highest first", () => {
  for (const sign of stationLinkSigns(plan)) {
    expect(sign.stops.length, sign.link).toBeGreaterThan(0);
    const decks = sign.stops.map((s) => s.deck);
    expect(decks).toEqual([...decks].sort((a, b) => b - a));
    for (const stop of sign.stops) expect(stop.up).toBe(stop.deck > sign.deck);
  }
});

it("draws the lit way across lifts to a room on another deck", () => {
  const berth = plan.berths.find((b) => b.id === "N2")!;
  const from = { wing: "main", deck: 2, room: berth.room, at: berth.at };
  const target = [...ways.rooms.values()].find((r) => r.deck === 3)!;
  const guide = stationGuide(ways, from, target.id)!;
  expect(guide.legs.at(-1)!.deck).toBe(3);
  expect(guide.legs.some((leg) => leg.link?.toDeck === 3)).toBe(true);
  // Unbroken: each leg starts where the last ended, or across a lift.
  guide.legs.slice(1).forEach((leg, i) => {
    const before = guide.legs[i];
    if (before.link) expect(leg.deck).toBe(before.link.toDeck);
    else {
      const [a, b] = [before.points.at(-1)!, leg.points[0]];
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.01);
    }
  });
});

it("leads out of an unsafe area to the nearest safe room", () => {
  const unsafe = new Set(
    plan.rooms.filter((r) => r.district === "market").map((r) => r.id),
  );
  const guides = stationEscapes(plan, (id) => unsafe.has(id));
  expect(guides.length).toBeGreaterThan(0);
  for (const guide of guides) expect(unsafe.has(guide.to)).toBe(false);
});

it("counts how many strangers still get lost, so it cannot get worse", () => {
  const { walks, found, lost } = strangerWalks(plan);
  expect(walks).toBe(found + lost.length);
  expect(found / walks).toBeGreaterThan(0.71);
});

it("walks round a tree, turns arrows for the reader, shortens berth lists", () => {
  const tree = [{ at: [0, 0] as StationPoint, radius: 2 }];
  expect(walkLength([-10, 0], [10, 0], tree)).toBeGreaterThan(20);
  expect(walkLength([-10, 5], [10, 5], tree)).toBeCloseTo(20);
  expect(signArrow([0, 0], [0, 5], 0)).toBe(0);
  expect(signArrow([0, 0], [5, 0], 0)).toBe(2);
  expect(signArrow([0, 0], [5, 0], 2)).toBe(6);
  expect(berthCode(plan.berths.filter((b) => /^N/.test(b.id)))).toBe("N1–N4");
});
