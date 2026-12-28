import { expect, it } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { jobsOf } from "./station-jobs";

it("shows only affordable work while the cause lasts, keeping the accepted price", () => {
  const now = 10 * 86_400_000;
  const sinceMicros = BigInt(now) * 1000n;
  const purse = { credits: 599n, sinceMicros };
  const delivery = {
    route: "supply",
    lastRaid: sinceMicros,
    previousRaid: sinceMicros - 1000n,
    arrivesMicros: sinceMicros + 600_000_000n,
    funded: false,
    loaded: true,
  };
  const own: object[] = [];
  const db = {
    ownJobs: { iter: () => own },
    visibleStationPurse: { iter: () => [purse] },
    visibleStationDeliveries: { iter: () => [delivery] },
  } as unknown as DbConnection["db"];
  const offers = (at = now) => jobsOf({ db }, "outpost-trader", at);
  expect(offers()).toEqual([]);
  expect(jobsOf({ db }, "orion-quartermaster", now)[0]?.text).toContain(
    "After a raid",
  );
  purse.credits = 600n;
  expect(offers().map((j) => j.kind)).toEqual(["patrol"]);
  purse.credits = 900n;
  const escort = offers().find((j) => j.kind === "escort")!;
  expect(escort.rule).toBe("Two supply ships robbed in 72 h.");
  expect(offers(now + 3 * 86_400_000)).toEqual([]);
  delivery.funded = true;
  expect(offers()).toEqual([]);
  own.push({
    jobId: escort.id,
    state: "active",
    reserved: 750n,
    reason: escort.rule,
    readyMicros: sinceMicros,
  });
  expect(offers()).toMatchObject([{ credits: 750, rule: escort.rule }]);
});
