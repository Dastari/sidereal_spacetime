import { describe, expect, it } from "vitest";
import {
  STATION_HOSTING_LIMITS,
  canAccessStationRoom,
  evaluateStationContainerTransfer,
  selectBoundedStationRoots,
} from "./station-hosting";

describe("station-hosting pure validation and policy rules", () => {
  it("evaluates public, staff, lessee, and respawn room policies", () => {
    // public
    expect(
      canAccessStationRoom("public", "visitor", undefined, "c1").allowed,
    ).toBe(true);
    expect(
      canAccessStationRoom("public", "lessee", undefined, "c1").allowed,
    ).toBe(true);
    expect(
      canAccessStationRoom("public", "staff", undefined, "c1").allowed,
    ).toBe(true);

    // staff
    expect(
      canAccessStationRoom("staff", "visitor", undefined, "c1").allowed,
    ).toBe(false);
    expect(canAccessStationRoom("staff", "lessee", "c1", "c1").allowed).toBe(
      false,
    );
    expect(
      canAccessStationRoom("staff", "staff", undefined, "c1").allowed,
    ).toBe(true);

    // lessee
    expect(canAccessStationRoom("lessee", "visitor", "c2", "c1").allowed).toBe(
      false,
    );
    expect(
      canAccessStationRoom("lessee", "visitor", undefined, "c1").allowed,
    ).toBe(false);
    expect(canAccessStationRoom("lessee", "lessee", "c1", "c1").allowed).toBe(
      true,
    );
    expect(canAccessStationRoom("lessee", "visitor", "c1", "c1").allowed).toBe(
      true,
    );
    expect(canAccessStationRoom("lessee", "staff", "c2", "c1").allowed).toBe(
      true,
    );

    // respawn (one-way respawn room: respawned characters or staff)
    expect(
      canAccessStationRoom("respawn", "visitor", undefined, "c1", "dock")
        .allowed,
    ).toBe(false);
    expect(
      canAccessStationRoom("respawn", "visitor", undefined, "c1", "eva")
        .allowed,
    ).toBe(false);
    expect(
      canAccessStationRoom("respawn", "visitor", undefined, "c1", "respawn")
        .allowed,
    ).toBe(true);
    expect(
      canAccessStationRoom("respawn", "staff", undefined, "c1", "dock").allowed,
    ).toBe(true);
  });

  it("enforces read_only, purchase, lessee_only, staff_only, and free container policies", () => {
    // read_only: denies visitor free take/place; allows staff restock/remove
    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "read_only",
        roomAccessPolicy: "public",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "take",
        unitPriceCredits: 0n,
      }),
    ).toMatchObject({ ok: false, code: "read-only" });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "read_only",
        roomAccessPolicy: "public",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "place",
        unitPriceCredits: 0n,
      }),
    ).toMatchObject({ ok: false, code: "read-only" });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "read_only",
        roomAccessPolicy: "public",
        actorCharacterId: "s1",
        actorRole: "staff",
        intent: "restock",
        unitPriceCredits: 0n,
      }),
    ).toEqual({ ok: true, totalPriceCredits: 0n });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "read_only",
        roomAccessPolicy: "public",
        actorCharacterId: "s1",
        actorRole: "staff",
        intent: "staff_remove",
        unitPriceCredits: 0n,
      }),
    ).toEqual({ ok: true, totalPriceCredits: 0n });

    // purchase: denies free take; validates price/qty/balance on purchase; allows staff restock
    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "purchase",
        roomAccessPolicy: "public",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "take",
        unitPriceCredits: 250n,
      }),
    ).toMatchObject({ ok: false, code: "purchase-required" });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "purchase",
        roomAccessPolicy: "public",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "purchase",
        unitPriceCredits: 250n,
        quantity: 2,
        actorBalanceCredits: 400n,
      }),
    ).toMatchObject({ ok: false, code: "insufficient-credits" });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "purchase",
        roomAccessPolicy: "public",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "purchase",
        unitPriceCredits: 250n,
        quantity: 2,
        actorBalanceCredits: 600n,
      }),
    ).toEqual({
      ok: true,
      totalPriceCredits: 500n,
      remainingBalanceCredits: 100n,
    });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "purchase",
        roomAccessPolicy: "public",
        actorCharacterId: "s1",
        actorRole: "staff",
        intent: "restock",
        unitPriceCredits: 250n,
      }),
    ).toEqual({ ok: true, totalPriceCredits: 0n });

    // lessee_only: only assigned lessee or staff
    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "lessee_only",
        roomAccessPolicy: "public",
        containerLesseeCharacterId: "l1",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "take",
        unitPriceCredits: 0n,
      }),
    ).toMatchObject({ ok: false, code: "lessee-only" });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "lessee_only",
        roomAccessPolicy: "public",
        containerLesseeCharacterId: "l1",
        actorCharacterId: "l1",
        actorRole: "lessee",
        intent: "take",
        unitPriceCredits: 0n,
      }),
    ).toEqual({ ok: true, totalPriceCredits: 0n });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "lessee_only",
        roomAccessPolicy: "public",
        containerLesseeCharacterId: "l1",
        actorCharacterId: "s1",
        actorRole: "staff",
        intent: "take",
        unitPriceCredits: 0n,
      }),
    ).toEqual({ ok: true, totalPriceCredits: 0n });

    // staff_only: staff only
    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "staff_only",
        roomAccessPolicy: "public",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "take",
        unitPriceCredits: 0n,
      }),
    ).toMatchObject({ ok: false, code: "staff-only" });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "staff_only",
        roomAccessPolicy: "staff",
        actorCharacterId: "s1",
        actorRole: "staff",
        intent: "take",
        unitPriceCredits: 0n,
      }),
    ).toEqual({ ok: true, totalPriceCredits: 0n });

    // free: allowed in public room, denied in staff room for visitor
    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "free",
        roomAccessPolicy: "public",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "take",
        unitPriceCredits: 0n,
      }),
    ).toEqual({ ok: true, totalPriceCredits: 0n });

    expect(
      evaluateStationContainerTransfer({
        transferPolicy: "free",
        roomAccessPolicy: "staff",
        actorCharacterId: "v1",
        actorRole: "visitor",
        intent: "take",
        unitPriceCredits: 0n,
      }),
    ).toMatchObject({ ok: false, code: "room-access-denied" });
  });

  it("spatially bounds >96 multi-shop station container roots to nearest subset", () => {
    const roots = Array.from({ length: 140 }, (_, i) => ({
      containerId: `shop-root-${String(i).padStart(3, "0")}`,
      // Spread across a 64m concourse: 40 roots near x=10, 100 roots near x=50
      accessX: i < 40 ? 10 + (i % 5) * 0.5 : 50 + (i % 10) * 0.5,
      accessY: 10 + Math.floor(i / 10) * 0.5,
      accessZ: 0,
    }));

    const selected = selectBoundedStationRoots(roots, {
      actorX: 10.1,
      actorY: 10.1,
      maxRadiusM: 12,
      maxRoots: 24,
    });

    expect(selected.length).toBe(24);
    // Every selected root must come from the nearby shop cluster, not the distant x=50 cluster
    expect(selected.every((r) => r.accessX < 20)).toBe(true);
    // Nearest root (10, 10) must be first
    expect(selected[0]!.containerId).toBe("shop-root-000");

    // Hard ceiling never exceeds maxAllowedRootsPerQuery (96)
    const capped = selectBoundedStationRoots(roots, {
      actorX: 30,
      actorY: 12,
      maxRadiusM: 100,
      maxRoots: 500,
    });
    expect(capped.length).toBe(STATION_HOSTING_LIMITS.maxAllowedRootsPerQuery);
  });
});
