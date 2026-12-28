import {
  berthOpensToSpace,
  KEYSTONE_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import { expect, it, vi } from "vitest";
import * as wayfinding from "@sidereal/content/station-wayfinding";
import {
  stationDoorSigns,
  stationSigns,
} from "@sidereal/content/station-wayfinding";
import { STATION_PIECES } from "@sidereal/content/station-furnish-pieces";
import { stationStructure } from "./station-structure";
import { printCovered, printCovers, printEyes } from "./station-print-cover";
import { finishSteps } from "./steps";
import {
  printRows,
  stationWallPrints,
  wallPrintsOf,
  wallPrintSteps,
} from "./station-wall-signs";

it("lays out only the open cargo room on approach without caching a partial station", () => {
  const { plan, furnish } = stationStructure("keystone", 3)!;
  const cold = { ...furnish! };
  const signs = vi.spyOn(wayfinding, "stationSigns");
  try {
    const steps = wallPrintSteps(plan, cold, "cargo");
    expect(steps.next().done).toBe(false);
    const cargo = steps.next();
    expect(cargo.done).toBe(true);
    expect(signs).not.toHaveBeenCalled();
    const all = wallPrintsOf(plan, cold);
    expect(signs).toHaveBeenCalledTimes(1);
    expect(all).toEqual(stationWallPrints(plan, furnish));
    expect(cargo.value).toEqual(all.filter((p) => p.room === "cargo"));
    expect(finishSteps(wallPrintSteps(plan, cold, "cargo"))).toEqual(
      cargo.value,
    );
  } finally {
    signs.mockRestore();
  }
});

it("prints nothing behind a large wall screen", () => {
  const { plan, furnish } = stationStructure("keystone", 3)!;
  const behind = wallPrintsOf(plan, furnish).flatMap((p) => {
    const along = p.facing % 2 ? 1 : 0;
    return (furnish!.rooms[p.room] ?? [])
      .filter(
        ([piece, ...at]) =>
          /^(chart\.orbit|screen\.wall\.[24])$/.test(piece) &&
          Math.abs((at[1 - along] as number) - p.at[1 - along]!) < 1 &&
          Math.abs((at[along] as number) - p.at[along]!) < p.width / 2 + 2,
      )
      .map(() => p.id);
  });
  expect(behind).toEqual([]);
});

it("prints nothing behind a gantry", () => {
  const { plan, furnish } = stationStructure("keystone", 3)!;
  const behind = wallPrintsOf(plan, furnish).filter((p) =>
    plan.gantries!.some(
      (g) =>
        g.room === p.room &&
        g.floors.some(
          ([x0, y0, x1, y1]) =>
            p.at[0] > x0 - 1 &&
            p.at[0] < x1 + 1 &&
            p.at[1] > y0 - 1 &&
            p.at[1] < y1 + 1,
        ),
    ),
  );
  expect(behind.map((p) => p.id)).toEqual([]);
});

it("no furniture covers what is printed on a wall", () => {
  const covered = [KEYSTONE_PLAN, TUMBE_PLAN].flatMap(({ id, revision }) => {
    const { plan, furnish } = stationStructure(id, revision)!;
    const all = wallPrintsOf(plan, furnish);
    return all.flatMap((p) => {
      const [x0, y0, x1, y1] = plan.rooms.find((r) => r.id === p.room)!.rect,
        along = p.facing % 2 ? 1 : 0,
        // A code alone does not stand right on a shelf, if the room has another.
        lone = !all.some((q) => q.room === p.room && q !== p),
        foot = p.bare ? (lone ? 2.6 : 2.5) : p.high ? 2.05 : 1.6;
      return (furnish!.rooms[p.room] ?? [])
        .filter(([piece, x, y, z, turn]) => {
          const [ax, ay, , bx, by, top] = STATION_PIECES.get(piece)!.bounds,
            [c, s] = [Math.cos, Math.sin].map((f) => f((turn * Math.PI) / 180)),
            corners = [ax, bx].flatMap((a) =>
              [ay, by].map((b) => [x + a * c! - b * s!, y + a * s! + b * c!]),
            ),
            [us, vs] = [0, 1].map((k) => corners.map((q) => q[k]!)),
            side = [us!, vs!][along]!,
            // Seen from above, a thing hides less the further it is from the wall's face.
            off = Math.max(
              0,
              [
                y1 - Math.max(...vs!),
                x1 - Math.max(...us!),
                Math.min(...vs!) - y0,
                Math.min(...us!) - x0,
              ][p.facing]! - 0.2,
            );
          return (
            Math.min(Math.max(...side), p.at[along]! + p.width / 2) -
              Math.max(Math.min(...side), p.at[along]! - p.width / 2) >
              0.1 && z + top - off * Math.SQRT1_2 > foot + 0.05
          );
        })
        .map(([piece]) => `${id} ${p.id} ${piece}`);
    });
  });
  expect(covered).toEqual([]);
});

it("nothing in a room stands before what one reads on its walls", () => {
  const covered = [KEYSTONE_PLAN, TUMBE_PLAN].flatMap(({ id, revision }) => {
    const { plan, furnish } = stationStructure(id, revision)!,
      signs = stationSigns(plan);
    return plan.rooms.flatMap((room) => {
      const covers = [
        ...printCovers(plan, signs, room),
        // The true size of each piece, not the short list the game reads.
        ...(furnish!.rooms[room.id] ?? []).map(([piece, x, y, z, turn]) => {
          const [ax, ay, az, bx, by, bz] = STATION_PIECES.get(piece)!.bounds,
            a = (turn * Math.PI) / 180,
            [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
          return [
            x + mx * Math.cos(a) - my * Math.sin(a),
            y + mx * Math.sin(a) + my * Math.cos(a),
            a,
            (bx - ax) / 2,
            (by - ay) / 2,
            z + az,
            z + bz,
          ] as const;
        }),
      ];
      return wallPrintsOf(plan, furnish)
        .filter((p) => p.room === room.id)
        .map((p) => ({
          id: `${id} ${p.id}`,
          part: printCovered(p, printRows(p), covers, printEyes(plan, room)),
        }))
        .filter(({ part }) => part > 0.12);
    });
  });
  expect(covered).toEqual([]);
});

it("prints no room name across the way to a ship or to the next wing", () => {
  const across = [KEYSTONE_PLAN, TUMBE_PLAN].flatMap(({ id, revision }) => {
    const { plan, furnish } = stationStructure(id, revision)!;
    const ways = [
      ...plan.berths.filter((b) => !berthOpensToSpace(b.kind)),
      ...plan.joints.flatMap((j) => [j.a, j.b]),
    ];
    return wallPrintsOf(plan, furnish).flatMap((p) =>
      ways
        .filter(
          ({ room, at }) =>
            room === p.room &&
            Math.hypot(at[0] - p.at[0], at[1] - p.at[1]) < p.width / 2 + 1.5,
        )
        .map(() => p.id),
    );
  });
  expect(across).toEqual([]);
});

it("no code on a force curtain, and no wall screen over the way to a ship", () => {
  const wrong = [KEYSTONE_PLAN, TUMBE_PLAN].flatMap(({ id, revision }) => {
    const { plan, furnish } = stationStructure(id, revision)!;
    return plan.berths.flatMap(({ id: berth, kind, room, at, normal }) =>
      berthOpensToSpace(kind)
        ? wallPrintsOf(plan, furnish)
            .filter(
              (p) =>
                p.room === room &&
                Math.abs(p.at[0] - at[0]) * Math.abs(normal[0]) < 0.1 &&
                Math.abs(p.at[1] - at[1]) * Math.abs(normal[1]) < 0.1,
            )
            .map((p) => `${berth} ${p.id}`)
        : (furnish!.rooms[room] ?? [])
            .filter(
              ([piece, x, y]) =>
                /^(chart\.orbit|screen\.wall)/.test(piece) &&
                Math.hypot(x - at[0], y - at[1]) <
                  1.6 + STATION_PIECES.get(piece)!.bounds[3],
            )
            .map(([piece]) => `${berth} ${piece}`),
    );
  });
  expect(wrong).toEqual([]);
});

it("no hanging sign covers the name over a door when north is up", () => {
  const { plan } = stationStructure("keystone", 3)!;
  const names = stationDoorSigns(plan).filter((door) => door.facing === 0);
  const over = stationSigns(plan)
    .filter((sign) => sign.across[0] === 0)
    .flatMap((sign) =>
      names
        .filter(
          (door) =>
            door.from === sign.room &&
            Math.abs(door.at[0] - sign.at[0]) <
              (sign.columns * sign.cellWidth) / 2 &&
            door.at[1] > sign.at[1] &&
            door.at[1] - sign.at[1] < 5,
        )
        .map((door) => `${sign.id} before ${door.name}`),
    );
  expect(over).toEqual([]);
});
