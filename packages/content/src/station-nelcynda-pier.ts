/** The ore pier was extended past the north edge of the rock. Keep the old
 * quay and pad frames fixed so a ship tied up there can stay through the work. */
import type {
  StationDoor,
  StationPlan,
  StationRect,
  StationRoom,
} from "./station-plan";
import type { StationFurnish, StationFurnishRow } from "./station-furnish";

export function extendOrePier(base: StationPlan): StationPlan {
  const quay = base.rooms.find((r) => r.id === "quay")!;
  const room = (
    id: string,
    name: string,
    code: string,
    rect: StationRect,
  ): StationRoom => ({ ...quay, id, name, code, rect });
  const door = (a: string, b: string, x: number, y: number): StationDoor => ({
    id: a + "--" + b,
    wing: "core",
    deck: 2,
    a,
    b,
    axis: "x",
    at: [x, y],
    width: 2,
    kind: "sliding",
  });
  return {
    ...base,
    revision: 3,
    wings: base.wings.map((w) =>
      w.id === "core" ? { ...w, bounds: [10, -7, 56, 91] } : w,
    ),
    rooms: [
      ...base.rooms,
      room("pier-turn", "Ore chute", "2-F8", [27, 32, 42, 35]),
      room("pier-way", "Pier passage", "2-F9", [38, 35, 42, 73]),
      room("pier", "Outer pier", "2-F10", [37, 73, 55, 91]),
    ],
    doors: [
      ...base.doors,
      door("quay", "pier-turn", 30, 32),
      door("pier-turn", "pier-way", 40, 35),
      door("pier-way", "pier", 40, 73),
    ],
    berths: [
      ...base.berths,
      {
        id: "T2",
        wing: "core",
        room: "pier",
        kind: "collar",
        at: [55, 82],
        normal: [1, 0],
        maxClass: "XL",
        lane: "liners",
        approachLights: true,
      },
      {
        id: "EVA",
        wing: "core",
        room: "pier",
        kind: "eva",
        at: [46, 91],
        normal: [0, 1],
        maxClass: "S",
        lane: "liners",
      },
    ],
    // A side hatch on the Albatross puts one end 38.5 m from the centre line.
    lanes: [
      ...base.lanes,
      {
        id: "liners",
        district: "freight",
        width: 80,
        oneWay: false,
        points: [
          [310, 82],
          [135, 82],
        ],
      },
    ],
    outside: [
      ...(base.outside ?? []),
      { id: "hold-liners", kind: "hold", at: [290, 142], lane: "liners" },
    ],
    fixtures: base.fixtures.map((f) =>
      f.id === "berth-board-1" ? { ...f, group: "north,east,west,liners" } : f,
    ),
  };
}

export function furnishOrePier(base: StationFurnish): StationFurnish {
  // Clear the north wall next to the kiosk. Move the hydraulic plant and packs
  // together to the blind end of the pier, away from both lock approaches.
  const quay = base.rooms.quay!;
  const plant = new Set([
    "den.tank.2",
    "pipe.pump",
    "den.pipe.down",
    "heap.packs",
  ]);
  const clear = new Set([
    ...plant,
    "den.net.2",
    "den.tube.dead",
    "den.notice.2",
  ]);
  const keep = quay.flatMap(([piece], i) => (clear.has(piece) ? [] : [i]));
  const passage: StationFurnishRow[] = [];
  const west: number[] = [],
    east: number[] = [];
  for (let i = 0; i < 6; i++) {
    const y = 38 + i * 6;
    west.push(passage.length);
    passage.push([
      i % 2 ? "den.cagelamp.red" : "den.tube.cold",
      i % 2 ? 38.272 : 38.252,
      y,
      0,
      90,
    ]);
    east.push(passage.length);
    passage.push([
      i % 2 ? "den.tube.cold" : "den.cagelamp.green",
      i % 2 ? 41.748 : 41.728,
      y + 2,
      0,
      270,
    ]);
    passage.push([i % 2 ? "junk.tracks" : "scatter.a", 40, y, 0, 90]);
  }
  return {
    ...base,
    revision: 3,
    rooms: {
      ...base.rooms,
      quay: keep.map((i) => quay[i]!),
      "pier-turn": [
        ["den.tube.cold", 30, 34.748, 0, 0],
        ["den.old.dock", 35, 34.785, 0, 0],
        ["den.cagelamp.red", 41.728, 33.5, 0, 270],
        ["junk.tracks", 35.5, 33.5, 0, 0],
      ],
      "pier-way": passage,
      pier: [
        ["den.cagelamp.green", 44, 90.728, 0, 0],
        ["den.cagelamp.green", 48, 90.728, 0, 0],
        ["den.tube.cold", 54.748, 85, 0, 270],
        ["den.cagelamp.red", 54.728, 79, 0, 270],
        ["den.old.dock", 37.215, 83, 0, 90],
        ["den.notice.2", 40, 90.785, 0, 0],
        ["den.tube.cold", 45, 73.252, 0, 180],
        ["den.cagelamp.red", 37.272, 76, 0, 90],
        ["hero.mid.2", 40, 86, 0, 0, "fit:dark"],
        ["top.monitor", 40, 86, 0.9, 180, "fit:dark"],
        ["chair.desk", 40, 87.1, 0, 0, "fit:dark"],
        ["bench.2", 37.57, 80, 0, 90, "fit:dark"],
        ["bench.2", 37.57, 77.8, 0, 90, "fit:dark"],
        ["junk.tracks", 50, 82, 0, 0],
        ["junk.tracks", 46, 86, 0, 90],
        ["junk.oil", 49, 76, 0, 0],
        ["scatter.a", 39, 84, 0, 0],
        ...quay
          .filter(([piece]) => plant.has(piece))
          .map(([piece, x, y, ...rest]): StationFurnishRow => [
            piece,
            x + 20,
            y + 45,
            ...rest,
          ]),
      ],
    },
    blockers: {
      ...base.blockers,
      quay: base.blockers.quay!.filter(([x]) => x < 28 || x > 33),
      "pier-turn": [],
      "pier-way": [],
      pier: [
        [40, 86, 2, 0.8, 0.9],
        [40, 87.1, 0.7, 0.7, 0.82],
        [37.57, 80, 2, 0.8, 0.3, 90],
        [37.57, 77.8, 2, 0.8, 0.3, 90],
        ...base.blockers
          .quay!.filter(([x]) => x >= 28 && x <= 33)
          .map(
            ([x, y, ...rest]): StationFurnish["blockers"][string][number] => [
              x + 20,
              y + 45,
              ...rest,
            ],
          ),
      ],
    },
    hung: {
      ...base.hung,
      quay: Object.fromEntries(
        Object.entries(base.hung.quay!).map(([side, indices]) => [
          side,
          indices.map((i) => keep.indexOf(i)).filter((i) => i >= 0),
        ]),
      ),
      "pier-turn": { n: [0, 1], e: [2] },
      "pier-way": { w: west, e: east },
      pier: { n: [0, 1, 5], e: [2, 3], w: [4, 7], s: [6] },
    },
    high: {
      ...base.high,
      quay: base.high.quay!.filter(([x]) => x < 25 || x > 32),
      "pier-turn": [[33.6, 34.7, 36.4, 34.8, 3.6]],
      "pier-way": [],
      pier: [
        [48.1, 74.5, 50, 76.4, 3.2],
        [37.2, 81.6, 37.3, 84.4, 3.6],
        [39, 90.7, 41, 90.8, 2.4],
      ],
    },
  };
}
