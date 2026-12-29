/**
 * The ways of somebody who has a round (#876 #879): searched once in the editor, around walls and
 * furniture with the doors open, and kept in the plan as corners. The server never searches. It only
 * walks along what it is given, which is cheap.
 */
import type { StationPoint } from "@sidereal/content/station-plan";
import type { PostRound, VisitorStop } from "@sidereal/content/station-rounds";
import { canOccupyDeck } from "./construction-collision";
import { stationSeat, stationSeatExits } from "./station-seats";
import { stationLinkKey, type CompiledStation } from "./station-structure";
import { stationWaysOf } from "./station-ways-passages";
import { stationDeckFrame, stationHeadroom } from "./station-walk";

const BODY_M = 0.28,
  /** A little more than the body, so that a found way passes the check. */
  SEARCH_M = 0.3,
  /** They keep this much room where they can. */
  EASY_M = 0.55,
  /** How much longer a way may be that keeps it. */
  TIGHT = 2,
  GRID_M = 0.25,
  STEP_M = 0.2,
  /** So many places are looked at before a search may stop for a moment. */
  LOOKS = 16,
  /** More than the largest deck has. */
  LOOKED_MOST = 150_000;

/** Whether a body has room at a place, with all doors open. */
function floorOf(station: CompiledStation, deck: number) {
  const doors = new Set(
    (station.decks.get(deck)?.openings ?? [])
      .filter(({ kind }) => kind !== "berth")
      .map(({ id }) => id),
  );
  // A route on one floor may pass under a flight but never board it.
  // The upper opening and every lift remain closed to this search.
  const ways = stationWaysOf(station);
  const links = new Set(
    [...ways.stairs.values()]
      .filter((s) => s.lower === deck)
      .map((s) => stationLinkKey(s.link.id, deck)),
  );
  const overhead =
    links.size > 0 ||
    [...ways.gantries.values()].some((m) => m.gantry.deck === deck);
  const fits = (x: number, y: number, radiusM: number) => {
    const frame = stationDeckFrame(
      station,
      "",
      deck,
      { doors, links },
      { x, y },
    );
    return (
      !!frame &&
      (!overhead ||
        stationHeadroom(station, { x, y, deck }, "standing", radiusM)) &&
      canOccupyDeck(
        frame,
        { shipId: "", deckId: frame.deckId, position: [x, y] },
        radiusM,
      )
    );
  };
  function* clear(
    a: StationPoint,
    b: StationPoint,
    radiusM: number,
  ): Generator<void, boolean> {
    const steps = Math.max(
      1,
      Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP_M),
    );
    for (let i = 0; i <= steps; i++) {
      if (i % LOOKS === LOOKS - 1) yield;
      const part = i / steps;
      if (
        !fits(a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part, radiusM)
      )
        return false;
    }
    return true;
  }
  return {
    fits,
    clear,
    /** Room at the places of the grid, as far as somebody looked. */
    rooms: new Map<number, 0 | 1 | 2>(),
  };
}
type Floor = ReturnType<typeof floorOf>;
const rounded = (v: number) => Math.round(v * 100) / 100;

/** Where they stand up from a stop, or stand all along. */
export function stopStand(
  station: CompiledStation,
  stop: VisitorStop,
): StationPoint | undefined {
  if ("at" in stop) return stop.at;
  const seat = stationSeat(station, stop.seat),
    exit = seat && stationSeatExits(station, seat)[0];
  return exit && [rounded(exit.x), rounded(exit.y)];
}

/** The first `n` of a heap is the smallest. */
function heap() {
  const list: { key: number; f: number }[] = [];
  return {
    get size() {
      return list.length;
    },
    push(key: number, f: number) {
      let i = list.push({ key, f }) - 1;
      while (i) {
        const up = (i - 1) >> 1;
        if (list[up]!.f <= list[i]!.f) break;
        [list[up], list[i]] = [list[i]!, list[up]!];
        i = up;
      }
    },
    pop() {
      const top = list[0]!,
        last = list.pop()!;
      if (!list.length) return top.key;
      list[0] = last;
      for (let i = 0; ;) {
        let least = i;
        for (const kid of [2 * i + 1, 2 * i + 2])
          if (kid < list.length && list[kid]!.f < list[least]!.f) least = kid;
        if (least === i) return top.key;
        [list[least], list[i]] = [list[i]!, list[least]!];
        i = least;
      }
    },
  };
}
const WIDE = 1 << 16;
const keyOf = (i: number, j: number) => (i + WIDE / 2) * WIDE + j + WIDE / 2;
const cellOf = (key: number) =>
  [Math.floor(key / WIDE) - WIDE / 2, (key % WIDE) - WIDE / 2] as const;
const NEXT = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/** Runs a search to its end at once. */
function atOnce<T>(search: Generator<void, T>): T {
  for (;;) {
    const { done, value } = search.next();
    if (done) return value;
  }
}
const searchWay = (...how: Parameters<typeof searchSteps>) =>
  atOnce(searchSteps(...how));
/** Stops now and then, so that a game can spread it over many frames. */
function* searchSteps(
  { fits, clear, rooms }: Floor,
  from: StationPoint,
  to: StationPoint,
  /** Then any place at ease so close to the end will do, and only that is the answer. */
  within = 0,
): Generator<void, StationPoint[] | undefined> {
  if (!within && (yield* clear(from, to, EASY_M))) return [from, to];
  const point = (key: number): StationPoint => {
    const [i, j] = cellOf(key);
    return [i * GRID_M, j * GRID_M];
  };
  /** Room there: 0 none, 1 just enough, 2 enough to walk at ease. */
  const roomAt = (key: number) => {
    let room = rooms.get(key);
    if (room === undefined) {
      const [x, y] = point(key);
      room = !fits(x, y, SEARCH_M) ? 0 : fits(x, y, EASY_M) ? 2 : 1;
      rooms.set(key, room);
    }
    return room;
  };
  const apart = (key: number, at: StationPoint) => {
    const [x, y] = point(key);
    return Math.hypot(at[0] - x, at[1] - y);
  };
  function* near(at: StationPoint, aroundM = 0): Generator<void, number[]> {
    const list: number[] = [],
      ci = Math.round(at[0] / GRID_M),
      cj = Math.round(at[1] / GRID_M),
      n = aroundM ? Math.ceil(aroundM / GRID_M) : 3;
    for (let i = -n; i <= n; i++)
      for (let j = -n; j <= n; j++) {
        const key = keyOf(ci + i, cj + j);
        if (
          aroundM
            ? apart(key, at) <= aroundM && roomAt(key) > 1
            : roomAt(key) && (yield* clear(at, point(key), SEARCH_M))
        )
          list.push(key);
        yield;
      }
    return list;
  }
  const goals = new Set(yield* near(to, within));
  if (!goals.size) return undefined;
  const came = new Map<number, number>(),
    cost = new Map<number, number>(),
    done = new Set<number>(),
    open = heap();
  for (const key of yield* near(from)) {
    cost.set(key, apart(key, from));
    open.push(key, apart(key, from) + apart(key, to));
  }
  let end: number | undefined;
  while (open.size && done.size < LOOKED_MOST) {
    const key = open.pop();
    if (done.has(key)) continue;
    done.add(key);
    if (!(done.size % 4)) yield;
    if (goals.has(key)) {
      end = key;
      break;
    }
    const [i, j] = cellOf(key),
      soFar = cost.get(key)!;
    for (const [di, dj] of NEXT) {
      const next = keyOf(i + di, j + dj);
      if (done.has(next)) continue;
      const room = roomAt(next);
      // Not through a corner.
      if (
        !room ||
        (di && dj && (!roomAt(keyOf(i + di, j)) || !roomAt(keyOf(i, j + dj))))
      )
        continue;
      const g =
        soFar + GRID_M * (di && dj ? Math.SQRT2 : 1) * (room > 1 ? 1 : TIGHT);
      if (g >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, g);
      came.set(next, key);
      open.push(next, g + apart(next, to));
    }
  }
  if (end === undefined) return undefined;
  if (within) return [point(end)];
  const cells = [end];
  for (let at = came.get(end); at !== undefined; at = came.get(at))
    cells.unshift(at);
  const all: { at: StationPoint; easy: boolean }[] = [
    { at: from, easy: false },
    ...cells.map((key) => ({ at: point(key), easy: roomAt(key) > 1 })),
    { at: to, easy: false },
  ];
  // Straight lines instead of steps on the grid.
  const way = [from];
  for (let i = 0; i < all.length - 1;) {
    let next = i + 1,
      easy = all[i]!.easy;
    for (let k = i + 2; k < all.length; k++) {
      easy &&= all[k - 1]!.easy && all[k]!.easy;
      if (!(yield* clear(all[i]!.at, all[k]!.at, easy ? EASY_M : SEARCH_M)))
        break;
      next = k;
    }
    way.push(all[next]!.at);
    i = next;
  }
  return way;
}

/** So far beside a post one looks for a free place. */
const BESIDE_M = [0.75, 1.25, 2];
const floors = new WeakMap<CompiledStation, Map<number, Floor>>();
/** The way of a body over one deck, round walls and furniture, with all doors open; from the next free
 * place when somebody stands where nobody can walk. It stops every few steps: go on when there is time. */
export function* walkSteps(
  station: CompiledStation,
  deck: number,
  from: StationPoint,
  to: StationPoint,
): Generator<void, StationPoint[] | undefined> {
  let decks = floors.get(station);
  if (!decks) floors.set(station, (decks = new Map()));
  let floor = decks.get(deck);
  if (!floor) decks.set(deck, (floor = floorOf(station, deck)));
  const way = yield* searchSteps(floor, from, to);
  if (way || floor.fits(from[0], from[1], SEARCH_M)) return way;
  for (const within of BESIDE_M) {
    const start = yield* searchSteps(floor, to, from, within);
    if (start) return yield* searchSteps(floor, start[0]!, to);
  }
  return undefined;
}

/** Between all stops, from the door they come through and back to it. Without a door they go round
 * from the last stop to the first. Tells which stop nobody gets to, counted from 0. */
export function searchRoundWays(
  station: CompiledStation,
  deck: number,
  stops: readonly VisitorStop[],
  door?: StationPoint,
): { ways: StationPoint[][] } | { unreached: number } {
  const floor = floorOf(station, deck),
    ways: StationPoint[][] = [];
  let at = door;
  for (const [i, stop] of stops.entries()) {
    const to = stopStand(station, stop);
    const way = to && (at ? searchWay(floor, at, to) : [to]);
    if (!way) return { unreached: i };
    ways.push(way);
    at = to;
  }
  const first = ways[0]?.[0],
    back = at && first && searchWay(floor, at, first);
  return back ? { ways: [...ways, back] } : { unreached: stops.length - 1 };
}
/** Where somebody at a post begins to walk. Some stand where nobody can walk, close to a gate or behind
 * a belt: then it is the next free place beside them that has a way to `towards`. */
export function walkableNear(
  station: CompiledStation,
  deck: number,
  at: StationPoint,
  towards: StationPoint,
): StationPoint | undefined {
  const floor = floorOf(station, deck);
  if (floor.fits(at[0], at[1], SEARCH_M)) return at;
  for (const within of BESIDE_M) {
    const found = searchWay(floor, towards, at, within);
    if (found) return found[0];
  }
  return undefined;
}
/** Why this round cannot be walked on this layout, or undefined. */
export function roundBlocked(
  station: CompiledStation,
  { deck, stops, ways }: PostRound,
): string | undefined {
  const { clear } = floorOf(station, deck);
  if (ways.length !== stops.length + 1) return "the ways are not searched yet";
  let at = ways[0]![0]!;
  for (const [n, way] of ways.entries()) {
    const start = way[0]!,
      to = stops[n] ? stopStand(station, stops[n]) : ways[0]![0]!,
      end = way.at(-1)!,
      name = n < stops.length ? `stop ${n + 1}` : "the way back";
    if (!to) return `${name} is not there any more`;
    if (
      Math.hypot(start[0] - at[0], start[1] - at[1]) > 0.05 ||
      Math.hypot(end[0] - to[0], end[1] - to[1]) > 0.05
    )
      return `the way to ${name} ends somewhere else`;
    for (let i = 1; i < way.length; i++)
      if (!atOnce(clear(way[i - 1]!, way[i]!, BODY_M)))
        return `something stands in the way to ${name}`;
    at = to;
  }
  return undefined;
}
