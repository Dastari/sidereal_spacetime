import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationExits, stationRoutes } from "@sidereal/sim/station-escape";
import { stationPostPlace, stationPosts } from "@sidereal/sim/station-posts";
import { stationStructure } from "@sidereal/sim/station-structure";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createLeaving, type Leaver } from "./leaving";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
  staff = stationPosts(station.plan).flatMap((post): Leaver[] => {
    const place = post.round ? undefined : stationPostPlace(station, post);
    return place
      ? [{ ...place, id: post.id, at: [place.x, place.y], free: false }]
      : [];
  }),
  everywhere = new Set(station.plan.rooms.map(({ id }) => id)),
  FRAME_S = 0.1;

// The search for ways has so many milliseconds in a frame. A busy machine must not decide this test: each
// look at the clock is one step of the search, which takes 0.02 ms when nothing is warm yet.
beforeEach(() => {
  let ms = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (ms += 0.02));
});
afterEach(() => vi.restoreAllMocks());

it("walks everybody out through rooms and doors, and back to their post", () => {
  const leaving = createLeaving(station),
    routes = stationRoutes(station.plan),
    exits = stationExits(station.plan);
  const wrong: string[] = [];
  const pose = new Map<string, ReturnType<typeof leaving.step>>();
  const frame = (out: boolean) => {
    leaving.begin(out ? routes : undefined, FRAME_S);
    for (const one of staff) {
      const last = pose.get(one.id),
        now = leaving.step(one, everywhere, FRAME_S, true),
        from = last ? [last.x, last.y] : one.at,
        to = now ? [now.x, now.y] : one.at,
        far = Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!);
      // Up from a chair or from behind a counter it is a step further.
      if (far > 2 || (last && now && far > FRAME_S * 2))
        wrong.push(`${one.id} jumps ${far} m in ${now?.room}`);
      pose.set(one.id, now);
    }
  };
  for (let s = 0; s < 150; s += FRAME_S) frame(true);
  for (const { id } of staff) {
    const at = pose.get(id);
    if (!at || at.walks) wrong.push(`${id} is still on the way`);
    else if (
      !at.gone &&
      !exits.some(
        (e) =>
          Math.hypot(e.at[0] - at.x, e.at[1] - at.y) < 8 && e.room === at.room,
      )
    )
      wrong.push(`${id} waits in ${at.room}`);
  }
  expect(staff.length).toBeGreaterThan(5);
  for (let s = 0; s < 150; s += FRAME_S) frame(false);
  for (const { id } of staff)
    if (leaving.away(id)) wrong.push(`${id} is not back`);
  expect(wrong).toEqual([]);
});

it("takes who is out of sight away at once, and brings them back so", () => {
  const leaving = createLeaving(station),
    routes = stationRoutes(station.plan),
    nowhere = new Set<string>(),
    one = staff[0]!;
  leaving.begin(routes, FRAME_S);
  expect(leaving.step(one, nowhere, FRAME_S, false)?.gone).toBe(true);
  leaving.begin(undefined, FRAME_S);
  for (let s = 0; s < 6; s += FRAME_S)
    leaving.step(one, nowhere, FRAME_S, false);
  expect(leaving.away(one.id)).toBe(false);
});
