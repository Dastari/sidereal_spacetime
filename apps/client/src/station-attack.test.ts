import { expect, it } from "vitest";
import { stationAttackNotice } from "./station-attack";

const SECOND = 1_000_000n;
const db = (...rows: object[]) =>
  ({
    ownStationWarnings: { iter: () => rows },
    visibleStations: {
      iter: () => [
        { stationId: "keystone", planId: "keystone", planRevision: 1 },
      ],
    },
  }) as unknown as Parameters<typeof stationAttackNotice>[0];
const row = (mark: bigint, since = mark) => ({
  stationId: "keystone",
  shipId: "wren",
  markMicros: mark,
  hostileMicros: since + 5n * SECOND,
  untilMicros: mark + 120n * SECOND,
  armed: true,
});

it("counts on the server's clock, however wrong the player's own is", () => {
  expect(stationAttackNotice(db())).toBeUndefined();
  // Fifty years off: only the newest time that the server sent counts.
  const now = performance.now(),
    first = stationAttackNotice(db(row(1000n * SECOND)), now);
  if (first?.kind !== "attacker") throw Error("No warning");
  expect(first.station).toBe("Keystone");
  expect(first.hostileAtMs - now).toBeGreaterThan(4900);
  expect(first.hostileAtMs - now).toBeLessThanOrEqual(5001);
  expect(first.untilMs - now).toBeGreaterThan(119_900);
  // Still shooting eight seconds later: no second warning.
  const later = performance.now(),
    next = stationAttackNotice(db(row(1008n * SECOND, 1000n * SECOND)), later);
  if (next?.kind !== "attacker") throw Error("No warning");
  expect(next.hostileAtMs).toBeLessThan(later);
});
