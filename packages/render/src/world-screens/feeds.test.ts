import { expect, test } from "vitest";
import { FEED_EVERY_MS, FEED_GAP_MS, nextFeed } from "./feeds";

test("the large picture runs smoothly and no small one is forgotten", () => {
  const turns = Array.from({ length: 7 }, (_, i) => ({
      id: `cam-${i}`,
      everyMs: i ? FEED_EVERY_MS.small : FEED_EVERY_MS.main,
      drawnAt: -Infinity,
      count: 0,
      longest: 0,
    })),
    seconds = 10;
  // Sixty frames a second, and never two pictures in one of them.
  let last = -Infinity;
  for (let now = 0; now < seconds * 1000; now += 1000 / 60) {
    if (now - last < FEED_GAP_MS) continue;
    const turn = nextFeed(turns, now);
    if (!turn) continue;
    if (turn.count) turn.longest = Math.max(turn.longest, now - turn.drawnAt);
    turn.drawnAt = last = now;
    turn.count++;
  }
  expect(turns[0]!.count / seconds).toBeGreaterThanOrEqual(4.5);
  for (const { count, longest } of turns.slice(1)) {
    expect(count / seconds).toBeGreaterThan(0.8);
    expect(longest).toBeLessThan(1300);
  }
  expect(
    turns.reduce((sum, { count }) => sum + count, 0) / seconds,
  ).toBeLessThanOrEqual(14.5);
});
