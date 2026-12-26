import { describe, expect, test, vi } from "vitest";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { placedShips } from "./ship-place";
import { serviceStation } from "./ship-service-station";

describe("serviceStation coarse cell gating (#361)", () => {
  function makeViewDb(shipPos: {
    x: number;
    y: number;
    vx?: number;
    vy?: number;
  }) {
    const cellX = BigInt(Math.floor(shipPos.x / 400));
    const cellY = BigInt(Math.floor(shipPos.y / 400));
    const motionFind = vi.fn(() => ({
      shipId: "ship-1",
      systemId: HOME_SYSTEM,
      x: shipPos.x,
      y: shipPos.y,
      vx: shipPos.vx ?? 0,
      vy: shipPos.vy ?? 0,
      heading: 0,
      omega: 0,
      cellX,
      cellY,
      serverTick: 1n,
    }));
    const base = {
      shipPlace: {
        shipId: {
          find: (id: string) =>
            id === "ship-1" ? { shipId: id, systemId: HOME_SYSTEM } : undefined,
        },
      },
      shipCell: {
        shipId: {
          find: (id: string) =>
            id === "ship-1" ? { shipId: id, cellX, cellY } : undefined,
        },
      },
      shipWorldMotion: {
        shipId: { find: motionFind },
        by_system: { filter: () => [] },
        by_cell: { filter: () => [] },
        iter: () => [],
        count: () => 1n,
      },
      stationInstance: {
        by_system: {
          filter: () => [
            {
              stationId: "st-1",
              name: "Alpha Station",
              lifecycle: "active",
              x: 5000,
              y: 5000,
              dockingRadiusM: 300,
            },
          ],
        },
      },
    };
    const db = Object.create(base, placedShips(base as never));
    return { db, motionFind };
  }

  test("in open space far from stations and depots, view skips shipWorldMotion completely", () => {
    const { db, motionFind } = makeViewDb({
      x: 20_000,
      y: 20_000,
      vx: 30,
      vy: 0,
    });
    expect(serviceStation(db, "ship-1")).toBeUndefined();
    expect(motionFind).not.toHaveBeenCalled();
  });

  test("a depot goes along with the gate it stands at", () => {
    const { depot, id: systemId } = ACUBENS,
      { db } = makeViewDb({ x: 0, y: 0 }),
      at = { x: depot.x + 5_000, y: depot.y },
      here = { ...{ ...at, systemId }, ...{ vx: 0, vy: 0 } },
      gates: object[] = [];
    db.transitGateStructure = { gateId: { find: () => gates[0] } };
    expect(serviceStation(db, "ship-1", here)).toBeUndefined();
    gates.push({ systemId, ...at });
    expect(serviceStation(db, "ship-1", here)?.stationId).toBe(depot.id);
  });

  test("a ship at a berth of a station with a plan is served there, and not before it is docked", () => {
    const { db } = makeViewDb({ x: 50_000, y: 50_000 });
    const claim = { stationId: "keystone-test", phase: "docked" };
    Object.assign(db, {
      stationBerthClaim: { shipId: { find: () => claim } },
      stationPlanHost: {
        stationId: {
          find: (stationId: string) => ({ stationId, name: "Keystone" }),
        },
      },
    });
    expect(serviceStation(db, "ship-1")).toEqual({
      ...{ shipId: "ship-1", stationId: "keystone-test" },
      stationName: "Keystone",
    });
    claim.phase = "arriving";
    expect(serviceStation(db, "ship-1")).toBeUndefined();
  });

  test("near a station or depot, view reads exact motion and returns the matching service station", () => {
    const nearStation = makeViewDb({ x: 5100, y: 5000, vx: 0, vy: 0 });
    expect(serviceStation(nearStation.db, "ship-1")).toEqual({
      shipId: "ship-1",
      stationId: "st-1",
      stationName: "Alpha Station",
    });
    expect(nearStation.motionFind).toHaveBeenCalledTimes(1);

    const nearDepot = makeViewDb({ x: 50, y: 0, vx: 0, vy: 0 });
    expect(serviceStation(nearDepot.db, "ship-1")).toEqual({
      shipId: "ship-1",
      stationId: "service:shared-berths",
      stationName: "Berth depot",
    });
    expect(nearDepot.motionFind).toHaveBeenCalledTimes(1);
  });
});
