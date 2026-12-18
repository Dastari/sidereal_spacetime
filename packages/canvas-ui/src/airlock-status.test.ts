import { expect, test } from "vitest";
import { airlockCountdown } from "./airlock-status";

test("waiting for seals, expired or implausible deadlines never count down to a predicted open door", () => {
  const cycle = { endsMicros: 4000000n, cycleMicros: 3000000 };
  expect(airlockCountdown(undefined, 0)).toBe("");
  expect(airlockCountdown({ endsMicros: 0n }, 0)).toContain("Clear doorway");
  expect(airlockCountdown(cycle, 0)).toBe("Wait");
  expect(airlockCountdown(cycle, 1000000)).toBe("3.0 s");
  expect(airlockCountdown(cycle, 3999999)).toBe("0.1 s");
  expect(airlockCountdown(cycle, 4000000)).toBe("Wait");
  expect(airlockCountdown(cycle, 5000000)).toBe("Wait");
});
