/**
 * Everybody out, and back again: the staff and the visitors of a station walk to the nearest way out by
 * the same routes that the panels show. Presentation only. Nobody comes or goes before the eyes of the
 * player: whoever is out of sight is gone, or back, at once.
 */
import type { StationPoint } from "@sidereal/content/station-plan";
import type { StationRoutes } from "@sidereal/sim/station-escape";
import { walkSteps } from "@sidereal/sim/station-round-ways";
import {
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { VISITOR_WALK_M_S } from "@sidereal/sim/station-visitors";

/** They leave one after another, seconds. */
const RISE_S = 5,
  /** Side by side at the way out, and so far from each other, metres. */
  ABREAST = 4,
  APART_M = 0.85,
  /** More than any way has. */
  LEGS_MOST = 40,
  /** They know their way so far ahead, metres. */
  AHEAD_M = 12,
  /** Milliseconds in each second to look for ways, and the most in one frame: with few frames in a
   * second nobody waits longer. */
  SEARCH_MS = 90,
  SEARCH_MOST_MS = 4;

export interface Leaver {
  id: string;
  deck: number;
  room: string;
  at: StationPoint;
  /** Somebody of the visitors, who has no post to come back to. */
  free: boolean;
  /** On their feet already. */
  walks?: boolean;
}
export interface LeaverPose {
  deck: number;
  room: string;
  x: number;
  y: number;
  /** 0 is +Y, counter-clockwise, radians. */
  facing: number;
  walks: boolean;
  /** Not here at all: on a ship, or on another deck. */
  gone: boolean;
}
interface Walk {
  deck: number;
  /** Corners, each with the metres walked until there. */
  way: { at: StationPoint; m: number; room: string }[];
  /** Where the way goes on: doors, and then the place at the gate. */
  ahead: StationPoint[];
  /** Looking for the way to the first of them. */
  search?: ReturnType<typeof walkSteps>;
  /** On foot on this deck: a stair or a lift takes them from sight. */
  leaves: boolean;
  m: number;
  waitS: number;
  back: boolean;
  pose: LeaverPose;
}

const seedOf = (id: string) =>
  [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7);

export function createLeaving(station: CompiledStation) {
  const walks = new Map<string, Walk>(),
    atExit = new Map<string, number>();
  let routes: StationRoutes | undefined,
    leftMs = 0;

  function plan({ deck, room, at }: Leaver, by: StationRoutes) {
    const { rooms, wings, berths } = station.plan,
      // The plan of a wing has a frame of its own; people walk in that of the station.
      wingOf = (id: string) => {
        const name = rooms.find((r) => r.id === id)?.wing;
        return wings.find((w) => w.id === name);
      };
    const start = wingOf(room);
    if (!start) return undefined;
    const nodes = by.pathOut({
      ...{ wing: start.id, deck, room },
      at: stationToWing(start, at),
    });
    if (!nodes) return undefined;
    const ahead: StationPoint[] = [];
    let here = room,
      last = at;
    for (const node of nodes.slice(0, LEGS_MOST)) {
      const wing = wings.find(({ id }) => id === node.wing) ?? start;
      ahead.push((last = wingToStation(wing, node.at)));
      if (node.link || node.deck !== deck) return { ahead, leaves: true };
      here = node.rooms.find((id) => id !== here) ?? here;
    }
    const wing = wingOf(here) ?? start,
      end = by.out({
        ...{ wing: wing.id, deck, room: here },
        at: stationToWing(wing, last),
      });
    if (!end || end.node) return { ahead, leaves: true };
    // Behind each other and side by side, not all in one place.
    const n = atExit.get(end.goal) ?? 0,
      berth = berths.find(({ id }) => id === end.goal)!,
      [nx, ny] = berth.normal,
      side = ((n % ABREAST) - (ABREAST - 1) / 2) * APART_M,
      behind = (0.6 + Math.floor(n / ABREAST)) * APART_M;
    atExit.set(end.goal, n + 1);
    ahead.push(
      wingToStation(wing, [
        end.aim[0] - nx * behind - ny * side,
        end.aim[1] - ny * behind + nx * side,
      ]),
    );
    return { ahead, leaves: false };
  }
  const roomOf = (deck: number, [x, y]: StationPoint, before: string) =>
    station.roomAt(deck, x, y)?.id ?? before;
  /** Looks on for the next stretch of the way, as long as this frame has time. */
  function onward(walk: Walk, byMs = performance.now() + leftMs) {
    const to = walk.ahead[0];
    if (!to || leftMs <= 0) return;
    const start = performance.now(),
      from = walk.way.at(-1)!.at,
      search = (walk.search ??= walkSteps(station, walk.deck, from, to));
    let found = search.next();
    while (!found.done && performance.now() < byMs) found = search.next();
    leftMs -= performance.now() - start;
    if (!found.done) return;
    walk.search = undefined;
    walk.ahead.shift();
    // The place in the row is taken by a plant or a crate: they wait where they are.
    if (!found.value && !walk.ahead.length && !walk.leaves) return;
    for (const at of found.value ?? [to]) {
      const { at: a, m, room } = walk.way.at(-1)!,
        step = Math.hypot(at[0] - a[0], at[1] - a[1]);
      if (step < 0.01) continue;
      walk.way.push({ at, m: m + step, room: roomOf(walk.deck, at, room) });
    }
  }
  function place(walk: Walk, m: number): Omit<LeaverPose, "gone" | "walks"> {
    const { way, deck } = walk,
      i = Math.max(
        1,
        way.findIndex((c) => m < c.m),
      ),
      from = way[Math.min(i, way.length) - 1]!,
      to = m >= way.at(-1)!.m ? undefined : way[i];
    if (!to) {
      const before = way.at(-2) ?? from,
        end = way.at(-1)!;
      return {
        deck,
        room: end.room,
        x: end.at[0],
        y: end.at[1],
        facing: Math.atan2(before.at[0] - end.at[0], end.at[1] - before.at[1]),
      };
    }
    const part = (m - from.m) / (to.m - from.m),
      x = from.at[0] + (to.at[0] - from.at[0]) * part,
      y = from.at[1] + (to.at[1] - from.at[1]) * part;
    return {
      deck,
      room: roomOf(deck, [x, y], from.room),
      x,
      y,
      facing: Math.atan2(from.at[0] - to.at[0], to.at[1] - from.at[1]),
    };
  }
  const stands = (one: Leaver): Walk => ({
    deck: one.deck,
    way: [{ at: one.at, m: 0, room: one.room }],
    ahead: [],
    leaves: true,
    m: 0,
    waitS: 0,
    back: false,
    pose: {
      deck: one.deck,
      room: one.room,
      x: one.at[0],
      y: one.at[1],
      facing: 0,
      walks: false,
      gone: false,
    },
  });

  /** Not up yet: whoever draws them knows best how they sit or stand. */
  const seenAt = ({ m, pose }: Walk) =>
    m || pose.gone || pose.walks ? pose : undefined;

  return {
    /** Once a frame, before everybody. `next`: the ways while everybody has to leave. */
    begin(next: StationRoutes | undefined, dt: number) {
      leftMs = Math.min(SEARCH_MOST_MS, dt * SEARCH_MS);
      if (next === routes) return;
      routes = next;
      atExit.clear();
      if (!next) return;
      // The way changed: from where they are they take the new one.
      for (const [id, walk] of walks) {
        if (walk.pose.gone) continue;
        const { deck, room, x, y } = walk.pose,
          one = { id, deck, room, at: [x, y] as StationPoint, free: false };
        while (walk.way.length > 1 && walk.way.at(-1)!.m > walk.m)
          walk.way.pop();
        const last = walk.way.at(-1)!,
          step = Math.hypot(x - last.at[0], y - last.at[1]);
        if (step > 0.01) walk.way.push({ at: [x, y], m: last.m + step, room });
        walk.m = walk.way.at(-1)!.m;
        walk.back = false;
        walk.search = undefined;
        const found = plan(one, next);
        walk.ahead = found?.ahead ?? [];
        walk.leaves = found?.leaves ?? false;
      }
    },
    /** Where somebody is while this lasts. Undefined: at their post, or on their round. */
    step(
      one: Leaver,
      visible: ReadonlySet<string>,
      dt: number,
      /** They have a body to walk with. */
      moves: boolean,
    ): LeaverPose | undefined {
      let walk = walks.get(one.id);
      if (!walk) {
        if (!routes) return undefined;
        walks.set(one.id, (walk = stands(one)));
        const found = plan(one, routes);
        if (!visible.has(one.room)) walk.pose.gone = true;
        walk.waitS = one.walks ? 0 : 0.5 + (seedOf(one.id) / 9973) * RISE_S;
        walk.ahead = found?.ahead ?? [];
        // Without a way out they stay where they are.
        walk.leaves = found?.leaves ?? false;
        return seenAt(walk);
      }
      const { pose } = walk;
      if (routes && !walk.back) {
        if (pose.gone) return seenAt(walk);
        walk.waitS -= dt;
        if (walk.waitS > 0) {
          if (moves) onward(walk);
          return seenAt(walk);
        }
        if (!moves) {
          // Nobody sees them go.
          if (!visible.has(pose.room)) pose.gone = true;
          return seenAt(walk);
        }
        const m = walk.m + dt * VISITOR_WALK_M_S;
        // A little ahead of their feet, so that nobody waits at a door for it.
        if (walk.way.at(-1)!.m - walk.m < AHEAD_M) onward(walk);
        const last = walk.way.at(-1)!.m;
        if (last > 0) {
          walk.m = Math.min(m, last);
          Object.assign(pose, place(walk, walk.m));
        }
        pose.walks = last > 0 && (walk.m < last || walk.ahead.length > 0);
        if (!pose.walks && walk.leaves && last > 0) pose.gone = true;
        return seenAt(walk);
      }
      // It is over.
      if (one.free) {
        // The clock has them somewhere else by now: they wait until nobody looks.
        pose.walks = false;
        if (pose.gone || !visible.has(pose.room)) {
          walks.delete(one.id);
          return undefined;
        }
        return seenAt(walk);
      }
      if (!walk.back) {
        walk.waitS = 0.5 + (seedOf(one.id) / 9973) * RISE_S;
        // Those who went unseen come from the first corner that is out of sight.
        if (pose.gone || !visible.has(pose.room)) {
          // Until it is found they are not back yet.
          if (walk.ahead.length && visible.has(walk.way.at(-1)!.room)) {
            onward(walk);
            return seenAt(walk);
          }
          const hidden = walk.way.find(({ room }) => !visible.has(room));
          walk.m = (hidden ?? walk.way.at(-1)!).m;
        }
        walk.back = true;
      }
      if ((walk.waitS -= dt) > 0) return pose;
      // Whoever is not drawn is there sooner.
      if (!visible.has(one.room) && (pose.gone || !visible.has(pose.room)))
        walk.m = 0;
      else walk.m = Math.max(0, walk.m - dt * VISITOR_WALK_M_S);
      if (!walk.m) {
        walks.delete(one.id);
        return undefined;
      }
      const at = place(walk, walk.m);
      Object.assign(pose, at, {
        facing: at.facing + Math.PI,
        walks: true,
        gone: false,
      });
      return pose;
    },
    /** Everybody has to leave. */
    out: () => !!routes,
    /** Leaving, away, or on the way back. */
    away: (id: string) => walks.has(id),
    forget: (id: string) => walks.delete(id),
  };
}
export type Leaving = ReturnType<typeof createLeaving>;
