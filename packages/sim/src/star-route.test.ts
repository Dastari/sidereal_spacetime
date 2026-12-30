import { expect, test } from "vitest";
import { starRoute } from "./star-route";

const lane = (from: string, to: string, seconds: number) => ({
  ...{ id: `${from}-${to}`, from, to },
  seconds,
});
test("the quickest way over known lanes, in either direction, and none where no lane leads", () => {
  const lanes = [
    lane("a", "b", 20),
    lane("b", "c", 20),
    lane("c", "a", 55),
    lane("d", "e", 5),
  ];
  expect(starRoute(lanes, "a", "c")).toMatchObject({
    systems: ["a", "b", "c"],
    seconds: 40,
  });
  expect(starRoute(lanes, "c", "a")?.systems).toEqual(["c", "b", "a"]);
  expect(starRoute(lanes, "a", "a")).toMatchObject({ lanes: [], seconds: 0 });
  expect(starRoute(lanes, "a", "e")).toBeUndefined();
});
