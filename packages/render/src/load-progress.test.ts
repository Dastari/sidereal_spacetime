import { expect, it, vi } from "vitest";
import { createLoadProgress } from "./load-progress";

function create() {
  let time = 1000;
  const measure = vi.fn();
  return {
    measure,
    wait: (ms: number) => void (time += ms),
    progress: createLoadProgress(() => time, measure),
  };
}

it("times the steps and tells them in the order of the way in", () => {
  const { progress, wait, measure } = create();
  progress.begin("crew");
  progress.begin("connect");
  wait(500);
  progress.end("connect");
  progress.end("connect");
  wait(500);
  expect(
    progress
      .steps()
      .map(({ step, seconds, done, part }) => [step, seconds, done, part]),
  ).toEqual([
    ["connect", 0.5, true, 1],
    ["crew", 1, false, 0],
  ]);
  expect(measure.mock.calls).toEqual([["connect", 1000, 1500]]);
});

it("knows for how long nothing got further", () => {
  const { progress, wait } = create();
  progress.begin("place", "Keystone");
  wait(3000);
  progress.advance("place", 0.4, "Atrium");
  wait(2000);
  // Neither the same share again nor a smaller one is progress.
  progress.advance("place", 0.4, "Atrium");
  progress.advance("place", 0.1, undefined, ["arena-board"]);
  progress.begin("place");
  expect(progress.quiet()).toBe(2);
  expect(progress.steps()[0]).toMatchObject({
    part: 0.4,
    subject: "Atrium",
    waiting: ["arena-board"],
  });
  progress.advance("crew", 1);
  progress.end("crew");
  expect(progress.steps()).toHaveLength(1);
});

it("starts a finished step again for the next way in", () => {
  const { progress, wait } = create();
  progress.begin("join");
  progress.end("join");
  wait(4000);
  progress.begin("join");
  expect(progress.steps()[0]).toMatchObject({ done: false, seconds: 0 });
});
