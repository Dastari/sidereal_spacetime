import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  KEYSTONE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { stationCameras } from "@sidereal/content/station-cameras";
import { stationServicesOf } from "@sidereal/content/station-services";
import { STATION_BLUEPRINT_SCHEMA } from "@sidereal/sim/station-draft";
import { hasStationPlan, hostedStation } from "@sidereal/sim/station-structure";
import {
  ensurePublishedStationPlan,
  resetStationPlanLoaderForTest,
  stationKept,
  stationReader,
  stationPlanLoaderStats,
  syncVisibleStationPlans,
  type StationPlanFetcher,
} from "./station-plan-loader";

function canonicalPublished(revision: number, wharfName: string): string {
  const plan: StationPlan = {
    ...KEYSTONE_PLAN,
    revision,
    baseRevision: 1,
    rooms: KEYSTONE_PLAN.rooms.map((room) =>
      room.id === "wharf" ? { ...room, name: wharfName } : room,
    ),
  };
  return JSON.stringify({
    schema: STATION_BLUEPRINT_SCHEMA,
    baseRevision: 1,
    plan,
  });
}

describe("station-plan-loader", () => {
  beforeEach(() => {
    resetStationPlanLoaderForTest();
  });

  test("fetches each immutable published plan once, registers fallbacks, and never refetches", async () => {
    const rev = 1_000_701;
    const rpc = vi.fn(async () => canonicalPublished(rev, "The Tested Wharf"));
    const conn: StationPlanFetcher = {
      isActive: true,
      procedures: { publishedStationPlan: rpc },
    };

    expect(hasStationPlan("keystone", rev)).toBe(false);
    expect(
      hostedStation({
        stationId: "st-1",
        planId: "keystone",
        planRevision: rev,
      }),
    ).toBeUndefined();

    // Shipped rev 1 makes zero RPC calls.
    const shippedPending = syncVisibleStationPlans(
      conn,
      [{ planId: "keystone", planRevision: 3 }],
      () => {},
    );
    expect(shippedPending).toBeUndefined();
    expect(rpc).not.toHaveBeenCalled();

    // Concurrent calls for the same revision coalesce to one RPC.
    let notified = 0;
    const p1 = ensurePublishedStationPlan(conn, "keystone", rev, () => {
      notified += 1;
    });
    const p2 = syncVisibleStationPlans(
      conn,
      [
        { planId: "keystone", planRevision: rev },
        { planId: "keystone", planRevision: rev },
      ],
      () => {
        notified += 1;
      },
    );
    expect(await p1).toBe(true);
    expect(await p2).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(notified).toBe(2);
    expect(stationPlanLoaderStats().fetches).toBe(1);

    // Plan, furnishing, services, and cameras all resolve on the published revision.
    expect(hasStationPlan("keystone", rev)).toBe(true);
    const compiled = hostedStation({
      stationId: "st-1",
      planId: "keystone",
      planRevision: rev,
    });
    expect(compiled?.plan.rooms.find((r) => r.id === "wharf")?.name).toBe(
      "The Tested Wharf",
    );
    expect(compiled?.furnish).toBeDefined();
    expect(stationServicesOf("keystone", rev)).toBeDefined();
    expect(stationCameras("keystone", rev).length).toBeGreaterThan(0);

    // Subsequent syncs make ZERO RPCs because published revisions are immutable.
    const again = syncVisibleStationPlans(
      conn,
      [{ planId: "keystone", planRevision: rev }],
      () => {
        notified += 1;
      },
    );
    expect(again).toBeUndefined();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  test("keeps the floor under somebody until the new revision is here", async () => {
    const rev = 1_000_703,
      before = { stationId: "st-1", planId: "keystone", planRevision: 3 },
      now = { ...before, planRevision: rev };
    expect(stationKept(now, before)).toEqual(before);
    expect(stationKept(now, { ...before, stationId: "st-2" })).toBe(now);
    expect(stationKept(undefined, before)).toBeUndefined();
    await ensurePublishedStationPlan(
      {
        procedures: {
          publishedStationPlan: async () => canonicalPublished(rev, "Wharf"),
        },
      },
      ...(["keystone", rev] as const),
    );
    expect(stationKept(now, before)).toBe(now);
  });

  test("backs off quietly on transient empty/error responses and recovers on retry", async () => {
    const rev = 1_000_702;
    let clock = 10_000;
    let attempt = 0;
    const rpc = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) return "";
      if (attempt === 2) throw new Error("network blip");
      return canonicalPublished(rev, "Recovered Wharf");
    });
    const conn: StationPlanFetcher = {
      isActive: true,
      procedures: { publishedStationPlan: rpc },
    };

    // Attempt 1: empty string -> returns false without throwing.
    expect(
      await ensurePublishedStationPlan(
        conn,
        "keystone",
        rev,
        undefined,
        () => clock,
      ),
    ).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);

    // Within backoff window -> does not hammer server.
    clock += 500;
    expect(
      await ensurePublishedStationPlan(
        conn,
        "keystone",
        rev,
        undefined,
        () => clock,
      ),
    ).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);

    // After backoff -> Attempt 2 throws -> caught cleanly.
    clock += 1_500;
    expect(
      await ensurePublishedStationPlan(
        conn,
        "keystone",
        rev,
        undefined,
        () => clock,
      ),
    ).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(2);

    // After backoff -> Attempt 3 succeeds and registers plan.
    clock += 1_500;
    expect(
      await ensurePublishedStationPlan(
        conn,
        "keystone",
        rev,
        undefined,
        () => clock,
      ),
    ).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(hasStationPlan("keystone", rev)).toBe(true);
    expect(
      hostedStation({
        stationId: "st-2",
        planId: "keystone",
        planRevision: rev,
      })?.plan.rooms.find((r) => r.id === "wharf")?.name,
    ).toBe("Recovered Wharf");
  });
});

test("a visible room joins an already compiled station exactly once and refreshes walking obstacles", async () => {
  const { addStationRooms } = await import("./station-room-loader");
  const { stationDeckFrame } = await import("@sidereal/sim/station-walk");
  const { roomAvailable } = await import("@sidereal/sim/station-blueprint");
  const ref = {
    stationId: "edited",
    planId: KEYSTONE_PLAN.id,
    planRevision: 1_000_987,
  };
  const shell = JSON.parse(canonicalPublished(ref.planRevision, ""));
  Object.assign(shell.plan, {
    fixtures: [],
    furnish: { rooms: {}, hung: {}, high: {}, blockers: {}, goods: {} },
  });
  shell.visitor = true;
  await ensurePublishedStationPlan(
    { procedures: { publishedStationPlan: async () => JSON.stringify(shell) } },
    ref.planId,
    ref.planRevision,
  );
  const station = hostedStation(ref)!;
  const frame = () =>
    stationDeckFrame(station, ref.stationId, 2, { doors: new Set() })!;
  const before = frame(),
    roomId = "wharf",
    room = station.rooms.get(roomId)!;
  const row = {
    ...ref,
    roomId,
    contentJson: JSON.stringify({
      room: { name: "Visited" },
      fixtures: [{ id: "new-sign", room: roomId }],
      furniture: [],
      goods: {},
      posts: [],
      keepers: [],
      blockers: [
        {
          id: "chair",
          kind: "furnish",
          room: roomId,
          deck: 2,
          heightM: 1,
          polygon: [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ],
        },
      ],
    }),
  };
  expect(roomAvailable(station.plan, roomId)).toBe(false);
  addStationRooms([row, row]);
  expect(hostedStation(ref)).toBe(station);
  expect(room.name).toBe("Visited");
  expect(roomAvailable(station.plan, roomId)).toBe(true);
  expect(roomAvailable(station.plan, "h1")).toBe(false);
  expect(station.plan.fixtures).toHaveLength(1);
  expect(frame().obstacles.some((b) => b.id === "chair")).toBe(true);
  expect(frame().floors).toEqual(before.floors);
  expect(frame().segments.filter((s) => !s.id.startsWith("obstacle:"))).toEqual(
    before.segments.filter((s) => !s.id.startsWith("obstacle:")),
  );
});

test("a new reader cannot inherit an edited plan or a late answer for the last character", async () => {
  const conn: StationPlanFetcher = {
    procedures: {
      publishedStationPlan: async ({ planRevision }) =>
        canonicalPublished(planRevision, "First visit"),
    },
  };
  const id = KEYSTONE_PLAN.id,
    rev = 1_001_076;
  stationReader(conn, "first");
  expect(await ensurePublishedStationPlan(conn, id, rev)).toBe(true);
  const pending = ensurePublishedStationPlan(conn, id, rev + 1);
  stationReader(conn, "second");
  expect(hasStationPlan(id, rev)).toBe(false);
  expect(await pending).toBe(false);
  expect(hasStationPlan(id, rev + 1)).toBe(false);
  expect(await ensurePublishedStationPlan(conn, id, rev)).toBe(true);
  stationReader(undefined, undefined);
});
