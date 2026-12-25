import { KEYSTONE_PLAN, STATION_PLANS } from "@sidereal/content/station-plan";
import { STATION_POSTS } from "@sidereal/content/station-posts";
import { insidePolygon } from "@sidereal/content/construction-grammar";
import { expect, it } from "vitest";
import { canOccupyDeck } from "./construction-collision";
import { stationPostPlace, stationPosts } from "./station-posts";
import {
  stationSeat,
  stationSeatsInReach,
  stationSeatTaken,
} from "./station-seats";
import { CLOSED_PASSAGES, stationStructure } from "./station-structure";
import { stationBeamModel, stationDeckFrame } from "./station-walk";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
  posts = stationPosts(station.plan);

it("finds a place for everybody, on free floor or on a seat of the plan", () => {
  const all = STATION_PLANS.flatMap((plan) => {
    const station = stationStructure(plan.id, plan.revision)!;
    return stationPosts(station.plan).map((post) => ({ station, post }));
  });
  expect(all).toHaveLength(STATION_POSTS.length);
  for (const { station, post } of all) {
    const place = stationPostPlace(station, post)!;
    expect(place, post.id).toBeDefined();
    if (place.seated) continue;
    for (const blocker of station.decks.get(place.deck)!.blockers)
      if (blocker.id !== `post:${post.id}`)
        for (let a = 0; a < 8; a++)
          expect(
            insidePolygon(
              blocker.polygon,
              place.x + Math.cos((a * Math.PI) / 4) * 0.35,
              place.y + Math.sin((a * Math.PI) / 4) * 0.35,
            ),
            `${post.id} in ${blocker.id}`,
          ).toBe(false);
  }
});

it("lets mates stand near enough to talk, and look at each other", () => {
  for (const post of posts) {
    if (!post.mate) continue;
    const at = stationPostPlace(station, post)!,
      mate = stationPostPlace(
        station,
        posts.find(({ id }) => id === post.mate)!,
      )!,
      d = [mate.x - at.x, mate.y - at.y] as const;
    expect(mate.deck).toBe(at.deck);
    expect(Math.hypot(...d), post.id).toBeGreaterThan(1.2);
    expect(Math.hypot(...d), post.id).toBeLessThan(2.8);
    // Not behind their back.
    expect(
      -Math.sin(at.facing) * d[0] + Math.cos(at.facing) * d[1],
      post.id,
    ).toBeGreaterThan(-0.05);
  }
});

it("keeps walkers out of who stands, and out of nobody's sight or fire", () => {
  for (const post of posts) {
    const place = stationPostPlace(station, post)!;
    if (place.seated) continue;
    const frame = stationDeckFrame(
      station,
      "s",
      place.deck,
      CLOSED_PASSAGES,
      place,
    )!;
    expect(
      canOccupyDeck(
        frame,
        { shipId: "s", deckId: frame.deckId, position: [place.x, place.y] },
        0.3,
      ),
      post.id,
    ).toBe(false);
    expect(
      stationBeamModel(station, place.deck, CLOSED_PASSAGES)!.objects.some(
        ({ id }) => id === `post:${post.id}`,
      ),
    ).toBe(false);
  }
});

it("offers nobody the seat of a visitor, and still the one beside it", () => {
  const nobody = () => false;
  for (const { place } of posts) {
    if (!("seat" in place)) continue;
    const seat = stationSeat(station, place.seat)!;
    expect(seat.resident).toBe(true);
    expect(stationSeatTaken(station, seat, nobody)).toBe(true);
    expect(
      stationSeatsInReach(station, seat, nobody).map(({ id }) => id),
    ).not.toContain(seat.id);
  }
  const beside = stationSeat(station, "arrivals/seat.row.3-1/1")!;
  expect(stationSeatTaken(station, beside, nobody)).toBe(false);
});
