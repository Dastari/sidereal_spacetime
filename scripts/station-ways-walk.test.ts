import { expect, it } from "vitest";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import {
  callLift,
  milestoneWalk,
  STAIR_START,
  WALK_START,
  WATCH_FROM,
  watchWalk,
} from "./station-ways-review/walk";

it("walks the whole milestone route, from deck 2 up to 3 and down to 1", () => {
  const world = new StationWaysDouble();
  world.add("walker", ...WALK_START);
  world.add("watcher", ...WATCH_FROM);
  const walk = milestoneWalk(world, "walker", {
    choose: (id, deck) => callLift(world, "walker", id, deck),
  });
  const watching = watchWalk(world, "watcher", "walker");
  const decks = [WALK_START[0]];
  let seconds = 0;
  while (walk.route().step < walk.route().of && seconds < 60) {
    const move = walk.next(),
      after = watching();
    world.step({
      ...(move && { walker: move }),
      ...(after && { watcher: after }),
    });
    seconds += 0.05;
    const { deck } = world.people.get("walker")!;
    if (deck !== decks.at(-1)) decks.push(deck);
  }
  expect(walk.route()).toEqual({ step: 20, of: 20 });
  expect(decks).toEqual([2, 3, 1]);
  // The capture script films 45 seconds.
  expect(seconds).toBeLessThan(44);
  expect(world.people.get("watcher")).toMatchObject({
    deck: 2,
    x: expect.closeTo(122.6, 1),
    y: expect.closeTo(87.6, 1),
  });
});

it("walks up and down the stair and rides up in the lift", () => {
  const world = new StationWaysDouble();
  world.add("walker", ...STAIR_START);
  const walk = milestoneWalk(
    world,
    "walker",
    { choose: (id, deck) => callLift(world, "walker", id, deck) },
    "stair",
  );
  const decks = [STAIR_START[0]];
  let seconds = 0;
  while (walk.route().step < walk.route().of && seconds < 60) {
    const move = walk.next();
    world.step(move ? { walker: move } : {});
    seconds += 0.05;
    const { deck } = world.people.get("walker")!;
    if (deck !== decks.at(-1)) decks.push(deck);
  }
  expect(walk.route().step).toBe(walk.route().of);
  expect(decks).toEqual([2, 3, 2, 3]);
  expect(seconds).toBeLessThan(32);
});
