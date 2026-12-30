import { expect, test } from "vitest";
import { createStageLayout } from "./character-stage-layout";

test("every step of a camera glide is a new revision, and a resting stage has none", () => {
  const layout = createStageLayout();
  const size = { w: 1280, h: 720 };
  const whole = { scale: 0.4, x: 100, y: 200 };
  const close = { scale: 1.1, x: 440, y: 220 };
  layout.step(1000);
  layout.aim(size, whole, "snap");
  layout.step(2000);
  layout.aim(size, close);

  // The stage sets its camera only when the revision changes.
  let seen = -1,
    camera = layout.view;
  for (let now = 2016; now < 2800; now += 16) {
    layout.step(now);
    if (seen !== layout.revision) camera = layout.view;
    seen = layout.revision;
  }
  expect(camera).toEqual(close);

  layout.step(3000);
  expect(layout.revision).toBe(seen);
});
