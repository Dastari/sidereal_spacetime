import { expect, it } from "vitest";
import { itemPreviewDistance } from "./item-preview";

it("goes as near as the longest side allows, however the thing is turned", () => {
  const rifle = [0.5, 0.1, 0.03],
    level = Math.PI / 2,
    side = itemPreviewDistance(rifle, -Math.PI / 2, level, 2),
    end = itemPreviewDistance(rifle, 0, level, 2);
  // From the side it is five times as wide as high: the width decides.
  expect(side).toBeCloseTo(0.03 + 0.5 / (2 * Math.tan(0.25) * 0.88), 6);
  // From its end it is small, but the camera stays in front of it.
  expect(end).toBeGreaterThan(0.5);
  expect(end).toBeLessThan(side + 0.5);
  // A higher picture of the same width does not help something wide.
  expect(itemPreviewDistance(rifle, -Math.PI / 2, level, 1)).toBeGreaterThan(
    side,
  );
});
