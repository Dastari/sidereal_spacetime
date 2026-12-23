import { expect, it } from "vitest";
import { createEffectClock, type ActiveEffectRow } from "./item-effects";

const row = (over: Partial<ActiveEffectRow> = {}): ActiveEffectRow => ({
  id: "bob|burning",
  targetId: "bob",
  effect: "burning",
  startedMicros: 50_000_000n,
  untilMicros: 53_000_000n,
  shieldLeft: 0,
  ...over,
});

it("times a live start from its arrival, whatever the device clock says", () => {
  let at = 1000;
  const read = createEffectClock(
    () => at,
    () => 999_000_000_000n,
  );
  expect(read([])).toEqual([]);
  expect(read([row()])).toMatchObject([{ startedAt: 1000, endsAt: 4000 }]);
  at = 3999;
  expect(read([row()])).toHaveLength(1);
  // The row stays for the pause.
  at = 4000;
  expect(read([row()])).toEqual([]);
  // The next start is another one.
  expect(
    read([row({ startedMicros: 60_000_000n, untilMicros: 63_000_000n })]),
  ).toMatchObject([{ startedAt: 4000, endsAt: 7000 }]);
});

it("ends a shield early and leaves out what it does not know", () => {
  let at = 0;
  const read = createEffectClock(() => at);
  read([]);
  const shield = row({ effect: "shield", untilMicros: 55_000_000n });
  expect(read([shield, row({ effect: "other" })])).toMatchObject([
    { endsAt: 5000 },
  ]);
  at = 1200;
  expect(read([{ ...shield, untilMicros: 51_000_000n }])).toEqual([]);
});

it("trusts the device clock only for what was there on arrival", () => {
  const read = createEffectClock(
    () => 1000,
    () => 51_000_000n,
  );
  expect(read([row()])).toMatchObject([{ startedAt: 0, endsAt: 3000 }]);
  expect(read(undefined)).toEqual([]);
});
