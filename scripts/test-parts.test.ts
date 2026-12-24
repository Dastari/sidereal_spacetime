import { expect, it } from "vitest";
import { splitByTime } from "./test-parts";

const files = Array.from({ length: 200 }, (_, index) => `file-${index}`);
const seconds = { "file-7": 80, "file-8": 60, "file-9": 50, gone: 900 };

it("puts every test file in exactly one part, the same on every machine", () => {
  const parts = splitByTime(files, seconds, 3);
  expect(parts.flat().sort()).toEqual([...files].sort());
  expect(splitByTime([...files].reverse(), seconds, 3)).toEqual(parts);
});

it("makes parts that take about the same time", () => {
  const times = splitByTime(files, seconds, 3).map((part) =>
    part.reduce(
      (sum, file) => sum + (seconds[file as keyof typeof seconds] ?? 0.4),
      0,
    ),
  );
  expect(Math.max(...times) - Math.min(...times)).toBeLessThan(5);
});
