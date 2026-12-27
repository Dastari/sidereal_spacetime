import { expect, test } from "vitest";
import { movementGaps, serverProcess } from "./crowd-motion";

test("a border gap belongs to one pilot and includes both directions across zero", () => {
  const gaps = movementGaps(),
    pilot = gaps.player(),
    walker = gaps.player();
  const at = (x: number) => ({ x, y: 20 });
  pilot.flight(0, at(10), at(5));
  walker.walk(20);
  gaps.player().flight(30, at(199), at(201));
  pilot.flight(50, at(5), at(-1));
  walker.walk(70);
  pilot.flight(150, at(-1), at(1));
  pilot.flight(350, at(1), at(2));
  expect(gaps.summary()).toMatchObject({
    walkGapP95Ms: 50,
    flightGapP95Ms: 200,
    borderSamples: 2,
    borderGapMaxMs: 100,
  });
});

test("server time excludes child CPU and reads the kernel's tick rate", () => {
  expect(
    serverProcess(
      "7 (db ) worker) S 1 2 3 4 5 6 7 8 9 10 25 5 500 50",
      "VmRSS: 2048 kB",
      250,
    ),
  ).toEqual({ cpuMs: 120, rssMiB: 2 });
});
