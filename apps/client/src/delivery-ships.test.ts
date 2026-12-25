import { expect, test, vi } from "vitest";
import { keepStationTime, serverSeconds } from "./delivery-ships";

test("on a station with a wrong computer clock the shuttles keep the station's time", () => {
  vi.useFakeTimers({ now: 1_000_000_000 });
  const db = { visibleDeliveryShips: { iter: () => [] } } as never,
    now = () => serverSeconds(db, performance.now());
  expect(now()).toBeCloseTo(1_000_000);
  // The computer is two minutes fast.
  keepStationTime(BigInt((Date.now() - 120_000) * 1000));
  expect(now()).toBeCloseTo(1_000_000 - 120);
  vi.useRealTimers();
});
