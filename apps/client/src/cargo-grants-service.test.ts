import { expect, test } from "vitest";
import type { DbConnection } from "@sidereal/net";
import {
  grantShipCargoAccess,
  readShipCargoGrants,
  revokeShipCargoAccess,
} from "./cargo-grants-service";

function makeDb(tables: Record<string, unknown[]>) {
  return new Proxy(
    {},
    {
      get: (_, key: string) => ({
        iter: () => (tables[key] ?? [])[Symbol.iterator](),
      }),
    },
  ) as DbConnection["db"];
}

test("grantShipCargoAccess and revokeShipCargoAccess preserve CAS revisions across re-grants", async () => {
  const calls: Record<string, unknown>[] = [];
  const grants: {
    id: string;
    shipId: string;
    granteeId: string;
    capability: string;
    expiresMicros: bigint;
    revoked: boolean;
    revision: bigint;
    issuedByYou: boolean;
  }[] = [];

  const db = makeDb({ ownShipInventoryGrants: grants });
  const reducers = {
    async setShipInventoryGrant(args: Record<string, unknown>) {
      calls.push(args);
      const existing = grants.find(
        (g) => g.shipId === args.shipId && g.granteeId === args.granteeId,
      );
      const current = existing?.revision ?? 0n;
      if (args.expectedRevision !== current) throw Error("revision conflict");
      const next = current + 1n;
      if (existing) {
        existing.revoked = !args.allow;
        existing.revision = next;
      } else {
        grants.push({
          id: `${args.shipId}:${args.granteeId}:inventory.transfer`,
          shipId: String(args.shipId),
          granteeId: String(args.granteeId),
          capability: "inventory.transfer",
          expiresMicros: BigInt(Date.now() + 900_000) * 1000n,
          revoked: false,
          revision: next,
          issuedByYou: true,
        });
      }
    },
  };
  const c = { db, reducers, isActive: true } as unknown as DbConnection;

  await grantShipCargoAccess(c, {
    shipId: "ship-1",
    granteeId: "guest-1",
    durationSeconds: 900,
  });
  await revokeShipCargoAccess(c, { shipId: "ship-1", granteeId: "guest-1" });
  // Re-granting after revoke must pass revision 2n (not 0n).
  await grantShipCargoAccess(c, {
    shipId: "ship-1",
    granteeId: "guest-1",
    durationSeconds: 1800,
  });

  expect(
    calls.map((a) => [a.allow, a.durationSeconds, a.expectedRevision]),
  ).toEqual([
    [true, 900, 0n],
    [false, 0, 1n],
    [true, 1800, 2n],
  ]);
});

test("readShipCargoGrants reports owner candidates/active grants and recipient countdown", () => {
  const nowMs = 1_700_000_000_000;
  const db = makeDb({
    ownShips: [],
    visibleShipDescriptions: [{ shipId: "ship-1", displayName: "Wren One" }],
    ownShipInventoryGrants: [
      {
        id: "ship-1:guest-1:inventory.transfer",
        shipId: "ship-1",
        granteeId: "guest-1",
        capability: "inventory.transfer",
        expiresMicros: BigInt(nowMs + 600_000) * 1000n,
        revoked: false,
        revision: 1n,
        issuedByYou: false,
      },
    ],
  });

  const guestView = readShipCargoGrants(
    db,
    "ship-1",
    "guest-1",
    new Map(),
    nowMs,
  );
  expect(guestView.ownedShip).toBeUndefined();
  expect(guestView.received).toHaveLength(1);
  expect(guestView.received[0]).toMatchObject({
    shipName: "Wren One",
    remainingSec: 600,
  });
});
