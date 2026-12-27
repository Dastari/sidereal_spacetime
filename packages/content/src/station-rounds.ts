/**
 * How the visitors of a station spend their time (#879). They come from the liner gate or out of the
 * quarters, go from place to place, and leave the way they came; after a while they are back. All of it
 * follows the clock that every player shares, so nobody has to send it (`@sidereal/sim/station-visitors`).
 *
 * The ways were searched once on the plan, around walls and furniture, and are kept as corners. A test
 * walks all of them again: whoever moves a table learns here which way to search again.
 */
import nelcynda from "./station-nelcynda-people.v1.json";
import type { StationPoint } from "./station-plan";

export type VisitorStop = {
  /** So long they stay. */
  minutes: number;
} & (
  | { seat: string }
  /** Standing, to look at something. 0 looks to +Y, counter-clockwise. */
  | { at: StationPoint; faceDeg: number }
);
/** The day of somebody who does not stay at one place. */
export interface PostRound {
  /** Who travels together has one timetable. */
  party: string;
  /** This much behind the first of the party, seconds. */
  behindS: number;
  deck: number;
  stops: readonly VisitorStop[];
  /** To each stop, and out again. The first and the last point are at the gate, or behind a door. */
  ways: readonly (readonly StationPoint[])[];
  /** From one visit to the next. What the ways and the stops leave of it, they are away. 0: they go
   * round without a break. */
  everyMinutes: number;
}
export interface VisitorRound extends PostRound {
  /** Of `STATION_POSTS`. */
  postId: string;
  planId: string;
}

const KEYSTONE: readonly Omit<VisitorRound, "planId">[] = [
  {
    postId: "visitor-lounge-1",
    party: "lounge",
    behindS: 0,
    deck: 2,
    everyMinutes: 26,
    stops: [
      { seat: "lounge/chair.cafe-1/1", minutes: 5 },
      { seat: "food/booth.seat-1/1", minutes: 7 },
      { seat: "lounge/chair.cafe-5/1", minutes: 4 },
    ],
    ways: [
      [
        [219.2, 122],
        [213.75, 119.75],
        [197, 119.75],
        [194.25, 121.25],
        [189.75, 121.25],
        [182.5, 120.25],
        [177.5, 121],
        [176, 120.76],
      ],
      [
        [176, 120.76],
        [171.75, 122],
        [166.25, 121.25],
        [138.25, 106],
        [137, 105.75],
        [122.5, 89.75],
        [110, 76.25],
        [108, 64.5],
        [107.75, 63],
        [105, 63],
        [105.04, 72.58],
      ],
      [
        [105.04, 72.58],
        [105, 63],
        [107.75, 63],
        [108, 65.25],
        [110.25, 73.5],
        [112.25, 78.5],
        [137.25, 106],
        [167, 121],
        [169.25, 121.75],
        [172.25, 122],
        [178.2, 120.76],
      ],
      [
        [178.2, 120.76],
        [191.25, 120.25],
        [192.5, 121.25],
        [195.5, 121.25],
        [197.5, 119.75],
        [216.25, 119.75],
        [219.2, 122],
      ],
    ],
  },
  {
    postId: "visitor-lounge-2",
    party: "lounge",
    behindS: 3,
    deck: 2,
    everyMinutes: 26,
    stops: [
      { seat: "lounge/chair.cafe-3/1", minutes: 5 },
      { seat: "food/booth.seat-2/2", minutes: 7 },
      { seat: "lounge/chair.cafe-7/1", minutes: 4 },
    ],
    ways: [
      [
        [219.2, 120.9],
        [213.75, 119.75],
        [194, 117.5],
        [176, 118.04],
      ],
      [
        [176, 118.04],
        [158.75, 113.75],
        [155, 110.25],
        [137.5, 106],
        [109.5, 76],
        [107.75, 63],
        [105, 63],
        [105.04, 71.42],
      ],
      [
        [105.04, 71.42],
        [105, 63],
        [107.75, 63],
        [108, 65.25],
        [110.25, 73.5],
        [112.25, 78.5],
        [137.25, 106],
        [143.5, 107.5],
        [156.75, 110.75],
        [160, 113.75],
        [178.2, 118.04],
      ],
      [
        [178.2, 118.04],
        [199.5, 117.5],
        [212, 119.75],
        [217, 119.75],
        [219.2, 120.9],
      ],
    ],
  },
  {
    postId: "visitor-atrium",
    party: "atrium",
    behindS: 0,
    deck: 2,
    everyMinutes: 28,
    stops: [
      { seat: "atrium/bench.2-3/1", minutes: 6 },
      { at: [92, 87], faceDeg: 0, minutes: 1.5 },
      { seat: "food/stool.bar-3/1", minutes: 7 },
      { seat: "promw/bench.2-2/1", minutes: 4 },
    ],
    ways: [
      [
        [219.2, 112],
        [213.25, 114.75],
        [165.75, 115.5],
        [158.25, 113.25],
        [155, 110.25],
        [143.5, 107.5],
        [137.25, 106],
        [129.25, 89.5],
        [127.81, 88.48],
      ],
      [
        [127.81, 88.48],
        [127.5, 86.25],
        [94.5, 86.5],
        [92, 87],
      ],
      [
        [92, 87],
        [104.5, 79],
        [110.45, 70.9],
      ],
      [
        [110.45, 70.9],
        [106.25, 76.75],
        [102.5, 77.6],
      ],
      [
        [102.5, 77.6],
        [110.75, 78],
        [136.5, 103.75],
        [137.25, 106],
        [143.5, 107.5],
        [156, 110],
        [160, 113.75],
        [170, 115.5],
        [215.5, 115.25],
        [219.2, 112],
      ],
    ],
  },
  {
    postId: "visitor-arrivals",
    party: "arrivals",
    behindS: 0,
    deck: 2,
    everyMinutes: 31,
    stops: [
      { seat: "arrivals/seat.row.3-1/2", minutes: 6 },
      { at: [89, 77], faceDeg: 180, minutes: 1.5 },
      { seat: "food/stool.bar-5/1", minutes: 6 },
      { seat: "row/bench.2-1/1", minutes: 5 },
    ],
    ways: [
      [
        [219.2, 113.1],
        [213.25, 114.75],
        [146.7, 117.7],
      ],
      [
        [146.7, 117.7],
        [143.75, 116],
        [138, 107.25],
        [127, 94.5],
        [120.25, 89.5],
        [115.75, 87.25],
        [89, 77],
      ],
      [
        [89, 77],
        [94, 77.5],
        [104.25, 77],
        [106.5, 76.5],
        [110.45, 68.8],
      ],
      [
        [110.45, 68.8],
        [110.5, 76.75],
        [112.25, 78],
        [131.25, 85],
        [132.75, 85.25],
        [163.5, 86.1],
      ],
      [
        [163.5, 86.1],
        [146.5, 85.75],
        [142.5, 89.75],
        [136.75, 102],
        [136.75, 104.75],
        [137.25, 106],
        [143.5, 107.5],
        [156, 110],
        [160, 113.75],
        [170, 115.5],
        [215.5, 115.5],
        [219.2, 113.1],
      ],
    ],
  },
  {
    postId: "visitor-terrace-1",
    party: "terrace",
    behindS: 0,
    deck: 3,
    everyMinutes: 26,
    stops: [
      { seat: "canteen/chair.cafe-17/1", minutes: 7 },
      { seat: "view/seat.row.3-7/1", minutes: 6 },
      { seat: "westgal/chair.cafe-1/1", minutes: 6 },
    ],
    ways: [
      [
        [97, 90.5],
        [96.75, 69.75],
        [94.5, 67],
        [94.5, 65.75],
        [96, 64.36],
      ],
      [
        [96, 64.36],
        [94.5, 66.5],
        [94.5, 67.25],
        [100.75, 76.75],
        [105, 77.5],
        [109.25, 78.25],
        [110.25, 78.75],
        [114.75, 68.75],
        [115.5, 60],
        [115.75, 59.5],
        [128.5, 55.5],
        [130.75, 54.25],
        [131.4, 50.25],
      ],
      [
        [131.4, 50.25],
        [130.25, 54.75],
        [116, 59.5],
        [115.5, 59.75],
        [110.75, 77.25],
        [110.5, 78.5],
        [106.25, 80.75],
        [103.2, 80.56],
      ],
      [
        [103.2, 80.56],
        [97.25, 88.25],
        [97, 90.5],
      ],
    ],
  },
  {
    postId: "visitor-terrace-2",
    party: "terrace",
    behindS: 3,
    deck: 3,
    everyMinutes: 26,
    stops: [
      { seat: "canteen/chair.cafe-19/1", minutes: 7 },
      { seat: "view/seat.row.3-7/3", minutes: 6 },
      { seat: "westgal/chair.cafe-3/1", minutes: 6 },
    ],
    ways: [
      [
        [98, 90.5],
        [97, 90],
        [96.25, 69],
        [94.5, 67],
        [94.5, 62.25],
        [95.75, 61.5],
        [96, 61.64],
      ],
      [
        [96, 61.64],
        [95, 61.75],
        [94.5, 62.75],
        [94.5, 68.25],
        [100.5, 76.5],
        [104.75, 77.5],
        [109.25, 78.25],
        [110.25, 78.75],
        [112.25, 74.25],
        [115.5, 60.25],
        [115.5, 59.5],
        [128.5, 55.5],
        [130.75, 54.25],
        [129.4, 50.25],
      ],
      [
        [129.4, 50.25],
        [130.75, 54.25],
        [119.25, 59.5],
        [115.5, 59.5],
        [110.75, 77.25],
        [110.5, 78.5],
        [107.75, 78.75],
        [106.5, 77.75],
        [103.2, 77.84],
      ],
      [
        [103.2, 77.84],
        [102.5, 77.75],
        [101.75, 78.75],
        [97.25, 88.25],
        [97, 90],
        [98, 90.5],
      ],
    ],
  },
];
/** Life on the outpost: two who wait for a ship, and the loader. Nobody leaves: there is one gate, and
 * few fly through it. */
const TUMBE: readonly Omit<VisitorRound, "planId">[] = [
  {
    postId: "loader",
    party: "loader",
    behindS: 0,
    deck: 2,
    everyMinutes: 0,
    stops: [
      { at: [5.6, 18.8], faceDeg: 180, minutes: 2 },
      { at: [49.16, 16.62], faceDeg: -10, minutes: 2 },
      { at: [6, -0.8], faceDeg: 0, minutes: 1.5 },
      { at: [13.4, 18.4], faceDeg: 180, minutes: 1 },
    ],
    ways: [
      [[5.6, 18.8]],
      [
        [5.6, 18.8],
        [6.25, 20.5],
        [45.75, 18.25],
        [49.16, 16.62],
      ],
      [
        [49.16, 16.62],
        [38.25, 18.5],
        [22.75, 19],
        [20, 17.5],
        [18.5, 16.5],
        [11, 3.5],
        [10.25, -1.25],
        [6, -0.8],
      ],
      [
        [6, -0.8],
        [10.25, -1.25],
        [11.25, 3.75],
        [15.75, 16],
        [15.75, 16.25],
        [14.5, 17.75],
        [13.4, 18.4],
      ],
      [
        [13.4, 18.4],
        [10.5, 19.25],
        [8.25, 20.5],
        [6.25, 20.5],
        [5.75, 20],
        [5.6, 18.8],
      ],
    ],
  },
  {
    postId: "visitor-hall",
    party: "visitor-hall",
    behindS: 0,
    deck: 2,
    everyMinutes: 0,
    stops: [
      { seat: "hall/chair.cafe-2/1", minutes: 5 },
      { at: [11.3, 13], faceDeg: 90, minutes: 1 },
      { seat: "hall/stool.bar-2/1", minutes: 4 },
      { seat: "bunks/bench.2-1/1", minutes: 4 },
    ],
    ways: [
      [[18, 7.07]],
      [
        [18, 7.07],
        [16.25, 7],
        [11.3, 13],
      ],
      [
        [11.3, 13],
        [21.25, 11.25],
        [22, 11.5],
      ],
      [
        [22, 11.5],
        [19.25, 3.25],
        [20.5, -1.75],
        [20.3, -2.5],
      ],
      [
        [20.3, -2.5],
        [20.5, -1],
        [19.25, 4],
        [18, 7.07],
      ],
    ],
  },
  {
    postId: "visitor-quay",
    party: "visitor-quay",
    behindS: 0,
    deck: 2,
    everyMinutes: 0,
    stops: [
      { seat: "quay/seat.row.3-1/2", minutes: 6 },
      { at: [11, 21.4], faceDeg: 0, minutes: 1 },
      { seat: "hall/booth.seat-1/1", minutes: 5 },
    ],
    ways: [
      [[2.5, 20.1]],
      [
        [2.5, 20.1],
        [6, 20.25],
        [6.25, 20.5],
        [11, 21.4],
      ],
      [
        [11, 21.4],
        [15.75, 16],
        [21.75, 7],
        [22.61, 6.94],
      ],
      [
        [22.61, 6.94],
        [21.75, 7],
        [19.5, 10.25],
        [15.5, 16.5],
        [14.5, 17.75],
        [14.25, 18],
        [13.5, 18.25],
        [12, 19.25],
        [8, 20.5],
        [5.75, 20.5],
        [5, 20.25],
        [3.5, 19.75],
        [2.5, 20.1],
      ],
    ],
  },
];
export const VISITOR_ROUNDS: readonly VisitorRound[] = [
  ...KEYSTONE.map((round) => ({ planId: "keystone", ...round })),
  ...TUMBE.map((round) => ({ planId: "tumbe", ...round })),
  ...(nelcynda.rounds as unknown as Omit<VisitorRound, "planId">[]).map(
    (round) => ({ planId: "nelcynda", ...round }),
  ),
];
