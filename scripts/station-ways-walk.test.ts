import { expect, it } from "vitest";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import {
  callLift,
  milestoneWalk,
  WALK_START,
  WATCH_FROM,
} from "./station-ways-review/walk";

it("walks the whole milestone route, from deck 2 up to 3 and down to 1", () => {
  const world = new StationWaysDouble();
  world.add("walker", ...WALK_START);
  world.add("watcher", ...WATCH_FROM);
  const walk = milestoneWalk(world, "walker", {
    choose: (id, deck) => callLift(world, "walker", id, deck),
  });
  const decks = [WALK_START[0]];
  let seconds = 0;
  while (walk.route().step < walk.route().of && seconds < 60) {
    const move = walk.next();
    world.step(move ? { walker: move } : {});
    seconds += 0.05;
    const { deck } = world.people.get("walker")!;
    if (deck !== decks.at(-1)) decks.push(deck);
  }
  expect(walk.route()).toEqual({ step: 20, of: 20 });
  expect(decks).toEqual([2, 3, 1]);
  // The capture script films 45 seconds.
  expect(seconds).toBeLessThan(44);
  expect(world.people.get("watcher")).toMatchObject({ deck: 2 });
});
