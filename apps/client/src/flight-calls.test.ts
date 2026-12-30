import { expect, it } from "vitest";
import type { ActionTipRow } from "@sidereal/canvas-ui/kit";
import type { DbConnection } from "@sidereal/net";
import {
  radioReply,
  radioAction,
  radioNotice,
  radioResponse,
} from "./flight-calls";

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
    visibleShipDescriptions: {
      shipId: { find: () => ({ displayName: "Mistral" }) },
    },
  } as unknown as DbConnection["db"];
  radioAction(offer, rows, 101);
  expect(rows[0]?.allowed).toBe(false);
  radioAction(offer, rows, 95);
  const row = rows[0]!;
  expect(row.allowed).toBe(true);
  expect(row.label).toBe("Send 1");
  expect(row.object).toBe("Patch kit");
  expect(row.detail).toContain("24 cr");
  expect(radioReply(db, "space:ship:one", row.id)?.credits).toBe(24n);
  expect(radioResponse(db, radioReply(db, "space:ship:one", row.id)!)).toBe(
    "MISTRAL, sending a patch kit.",
  );
  offer.since++;
  expect(radioReply(db, "space:ship:one", row.id)).toBeUndefined();
});
it("a distant call points to the map without identifying the source", () => {
  const db = {
    ownFlightCalls: { iter: () => [{ shipId: "echo:a", kind: "raid" }] },
  } as unknown as DbConnection["db"];
  expect(radioNotice(db)?.title).toBe("Distant call · Robbery in progress");
});
