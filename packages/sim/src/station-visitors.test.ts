import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { VISITOR_ROUNDS as ALL_ROUNDS } from "@sidereal/content/station-rounds";
import { expect, it } from "vitest";
import { canOccupyDeck } from "./construction-collision";
import { stationPostPlace, stationPosts } from "./station-posts";
import { stationSeat, stationSeatExits } from "./station-seats";
import { stationStructure } from "./station-structure";
import { visitorGate, visitorNow, visitorStop } from "./station-visitors";
import { stationDeckFrame } from "./station-walk";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
  // Those of the outpost: `station-outpost.test.ts`.
  VISITOR_ROUNDS = ALL_ROUNDS.filter(({ planId }) => planId === "keystone"),
  SECOND = 1000;

it("takes visitors around walls and furniture, from one place to the next", () => {
  const doors = new Set(
    [...station.decks.values()].flatMap(({ openings }) =>
      openings.filter((o) => o.kind !== "berth").map(({ id }) => id),
    ),
  );
  for (const { postId, deck, ways, stops } of VISITOR_ROUNDS) {
    expect(ways).toHaveLength(stops.length + 1);
    ways.forEach((way, n) => {
      for (const [i, b] of way.slice(1).entries()) {
        const a = way[i]!,
          steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.2);
        for (let k = 0; k <= steps; k++) {
          const x = a[0] + ((b[0] - a[0]) * k) / steps,
            y = a[1] + ((b[1] - a[1]) * k) / steps,
            frame = stationDeckFrame(station, "s", deck, { doors }, { x, y })!;
          expect(
            canOccupyDeck(
              frame,
              { shipId: "s", deckId: frame.deckId, position: [x, y] },
              0.28,
            ),
            `${postId}, way ${n}, at ${x.toFixed(1)} ${y.toFixed(1)}`,
          ).toBe(true);
        }
      }
      const stop = stops[n];
      if (!stop) return;
      const end = way.at(-1)!;
      if ("at" in stop) return expect(end).toEqual(stop.at);
      const exit = stationSeatExits(
        station,
        stationSeat(station, stop.seat)!,
      )[0]!;
      expect(Math.hypot(end[0] - exit.x, end[1] - exit.y)).toBeLessThan(0.02);
    });
  }
});

it("gives everybody a seat of their own, and keeps mates together", () => {
  const seats = VISITOR_ROUNDS.flatMap(({ stops }) =>
    stops.flatMap((stop) => ("seat" in stop ? [stop.seat] : [])),
  );
  expect(new Set(seats).size).toBe(seats.length);
  for (const id of seats) expect(stationSeat(station, id)!.resident).toBe(true);
  // Also where they wait to leave.
  const gates = VISITOR_ROUNDS.map(visitorGate);
  for (const [i, a] of gates.entries())
    for (const b of gates.slice(i + 1))
      if (a.deck === b.deck)
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.9);
  for (const post of stationPosts(station.plan)) {
    const round = VISITOR_ROUNDS.find(({ postId }) => postId === post.id);
    expect(!!round).toBe(post.trade === "visitor");
    if (!round) continue;
    expect(visitorStop(station, round, 0)).toEqual(
      stationPostPlace(station, post),
    );
    const mate = VISITOR_ROUNDS.find(({ postId }) => postId === post.mate);
    if (!mate) continue;
    let apart = 0;
    for (let t = 0; t < round.everyMinutes * 60; t += 5) {
      const [a, b] = [round, mate].map((r) =>
        visitorNow(station, r, t * SECOND),
      );
      if (a!.doing !== b!.doing) apart += 5;
      else if (a!.doing === "stays" && b!.doing === "stays") {
        const d = Math.hypot(a!.place.x - b!.place.x, a!.place.y - b!.place.y);
        expect(d).toBeGreaterThan(0.9);
        expect(d).toBeLessThan(2.8);
      }
    }
    // One goes ahead, at each of the ways.
    expect(apart).toBeLessThan(75);
  }
});

it("moves nobody faster than they walk, and lets everybody leave for a while", () => {
  for (const round of VISITOR_ROUNDS) {
    let away = 0,
      last: readonly [number, number] | undefined;
    for (let t = 0; t < round.everyMinutes * 60; t++) {
      const now = visitorNow(station, round, 1e12 + t * SECOND);
      if (now.doing === "away") {
        away++;
        last = undefined;
        continue;
      }
      const { x, y } = now.doing === "stays" ? now.place : now;
      // Onto a seat and off it is a step to the side.
      if (last) expect(Math.hypot(x - last[0], y - last[1])).toBeLessThan(2.4);
      last = [x, y];
    }
    expect(away, round.postId).toBeGreaterThan(120);
  }
});
