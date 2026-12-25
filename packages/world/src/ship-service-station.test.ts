import { describe, expect, test, vi } from "vitest";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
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

  test("a ship made fast at a station with a fuel point is served there", () => {
    const at = (planId: string, phase: string) => {
      const { db } = makeViewDb({ x: 20_000, y: 20_000 });
      db.stationBerthClaim = {
        shipId: { find: () => ({ shipId: "ship-1", stationId: "s", phase }) },
      };
      db.stationPlanHost = {
        stationId: { find: () => ({ stationId: "s", planId, name: "Tumbe" }) },
      };
      return serviceStation(db, "ship-1")?.stationName;
    };
    expect(at("tumbe", "docked")).toBe("Tumbe");
    expect(at("tumbe", "assigned")).toBeUndefined();
    expect(at("keystone", "docked")).toBeUndefined();
  });
});
