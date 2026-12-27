import { expect, test } from "vitest";
import { SenderError } from "spacetimedb/server";
import { admitCall, shortRefusal } from "./call-guard";
import { DEFAULT_SHIP_OPERATOR } from "./ship-operator";

const caller = (who: string, seconds: number) =>
  ({
    sender: { toHexString: () => who },
    timestamp: { microsSinceUnixEpoch: BigInt(seconds * 1e6) },
  }) as Parameters<typeof admitCall>[0];
const ask = (who: string, seconds: number, times: number) => {
  let served = 0,
    worded = 0;
  for (let i = 0; i < times; i++)
    try {
      if (admitCall(caller(who, seconds), {})) served++;
    } catch {
      worded++;
    }
  return { served, worded };
};

test("a flood from one player is held back, and nobody else notices", () => {
  expect(ask("flood", 10, 1_000)).toEqual({ served: 400, worded: 50 });
  expect(ask("other", 10, 100)).toEqual({ served: 100, worded: 0 });
  // The flood goes on: only what one player may ask is served.
  expect(ask("flood", 11, 1_000)).toEqual({ served: 100, worded: 0 });
  // A calm player is served and answered again.
  expect(ask("flood", 60, 401)).toEqual({ served: 400, worded: 1 });
  expect(ask(DEFAULT_SHIP_OPERATOR, 60, 5_000).served).toBe(5_000);
});

test("neither a request nor a refusal is a book", () => {
  expect(() =>
    admitCall(caller("long", 1), { name: "x".repeat(2_000_000) }),
  ).toThrow("too long");
  const refusal = new SenderError(`Unknown plan: ${"x".repeat(5_000)}`);
  expect((shortRefusal(refusal) as Error).message.length).toBeLessThan(2_010);
});
