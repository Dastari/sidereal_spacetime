import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { expect, it } from "vitest";
import type { ActionTipRow } from "@sidereal/canvas-ui/kit";
import type { DbConnection } from "@sidereal/net";
import { radioReply, radioAction, radioNotice } from "./flight-calls";

it("a repair quotes a price and range, and cannot accept a later offer under an old button", () => {
  const rows: ActionTipRow[] = [];
  const offer = {
    shipId: "one",
    kind: "repair",
    since: 5n,
    credits: 24n,
    seconds: 0,
    reachM: 100,
  };
  const db = {
    ownFlightCalls: { shipId: { find: () => offer } },
  } as unknown as DbConnection["db"];
  const note = radioAction(offer, rows, 101);
  expect(note).toMatch(/kit costs .* cr.*cargo grid.*100 m/);
  const next = withEconomyFactors({ "patch-kit": { price: 2 } }, () =>
    radioAction(offer, [], 101),
  );
  expect(next).not.toBe(note);
  expect(rows[0]?.allowed).toBe(false);
  radioAction(offer, rows, 95);
  const row = rows[0]!;
  expect(row.allowed).toBe(true);
  expect(row.label).toContain("24 cr");
  expect(radioReply(db, "space:ship:one", row.id)?.credits).toBe(24n);
  offer.since++;
  expect(radioReply(db, "space:ship:one", row.id)).toBeUndefined();
});
it("a distant call points to the map without identifying the source", () => {
  const db = {
    ownFlightCalls: { iter: () => [{ shipId: "echo:a", kind: "raid" }] },
  } as unknown as DbConnection["db"];
  expect(radioNotice(db)?.title).toBe("Distant call · Robbery in progress");
});
