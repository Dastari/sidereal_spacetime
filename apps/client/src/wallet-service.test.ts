import type { DbConnection } from "@sidereal/net";
import { expect, it } from "vitest";
import { jobObjective, jobsOf } from "./station-jobs";
import { agoText, hasWallet, reasonText, walletView } from "./wallet-service";

const NOW = 1_800_000_000_000;
const micros = (minutes: number) => BigInt(NOW + minutes * 60_000) * 1000n;
const rows = (list: unknown[] = []) => ({
  iter: () => list[Symbol.iterator](),
});
const connection = (patch: Record<string, unknown[]> = {}) =>
  ({
    isActive: true,
    db: {
      ownActiveCharacter: rows([{ characterId: "me" }]),
      ownCharacters: rows([{ id: "me", connected: true }]),
      ownCharacterWallet: rows([{ characterId: "me", credits: 900n }]),
      ownCurrencies: rows(),
      ownCurrencyChanges: rows(),
      ownFactions: rows(),
      ownJobs: rows(),
      visibleStationPurse: rows(),
      visibleStationDeliveries: rows(),
      ...Object.fromEntries(
        Object.entries(patch).map(([k, v]) => [k, rows(v)]),
      ),
    },
  }) as unknown as DbConnection;

it("shows money, war and the changes in plain words", () => {
  const change = (id: string, over: object) => ({
    id,
    currency: "credits",
    delta: 600n,
    reason: "patrol",
    createdMicros: micros(-5),
    ...over,
  });
  const view = walletView(
    connection({
      ownCurrencies: [
        { currency: "chits:federation", balance: 20n, earned: 40n },
      ],
      ownFactions: [{ id: "federation", hostile: true }],
      ownCurrencyChanges: [
        change("old", {}),
        change("new", {
          delta: -45n,
          reason: "from-a-newer-server",
          createdMicros: micros(-1),
        }),
        // A kind of money this client does not know, and pay the limit cut to nothing.
        change("odd", { currency: "chits:somebody" }),
        change("none", { delta: 0n }),
      ],
    }),
    NOW,
  );
  expect(view).toMatchObject({
    credits: 900,
    chits: [{ faction: "federation", balance: 20, earned: 40, atWar: true }],
    lodestars: undefined,
    changes: [
      { id: "new", delta: -45, text: "Payment", when: "1 min ago" },
      { id: "old", delta: 600, text: "Patrol flown", when: "5 min ago" },
    ],
  });
});
it("offers the wallet once there is something in it to see", () => {
  expect(hasWallet(connection())).toBe(false);
  expect(
    hasWallet(connection({ ownCurrencies: [{ currency: "lodestars" }] })),
  ).toBe(true);
  expect(agoText(20_000)).toBe("just now");
  expect(agoText(3 * 3_600_000)).toBe("3 h ago");
  expect(reasonText("anything", 1)).toBe("Income");
});
it("leads to the next point, then to the counter, in the right system only", () => {
  const job = (over: object) =>
    connection({
      ownJobs: [
        {
          jobId: "patrol-federation",
          systemId: "sol",
          state: "active",
          pointsDone: 1,
          points: 4,
          x: 5,
          y: 6,
          readyMicros: micros(9),
          ...over,
        },
      ],
    });
  expect(jobObjective(job({}), "sol")).toEqual({
    x: 5,
    y: 6,
    name: "Patrol point",
    lines: ["Patrol point 2 of 4", "Slow below 50 m/s"],
  });
  expect(jobObjective(job({}), "elsewhere")).toBeUndefined();
  expect(jobObjective(job({ state: "done" }), "sol")?.lines).toEqual([
    "Patrol done",
    "Dock and get paid",
  ]);
  expect(jobObjective(job({ state: "paid" }), "sol")).toBeUndefined();
  const at = (over: object) => jobsOf(job(over), "orion-quartermaster", NOW)[0];
  expect(at({})).toMatchObject({ state: "active", pointsDone: 1 });
  expect(at({ state: "paid" })).toMatchObject({ state: "waiting", waitMin: 9 });
  expect(at({ state: "paid", readyMicros: micros(-1) })).toMatchObject({
    state: "free",
  });
});
