/**
 * How the visitors of a station spend their time (#879). They come out of a gate or a lift, go from
 * place to place, and leave the way they came; after a while the next ship brings them back. All of it
 * follows the clock that every player shares, so nobody has to send it (`@sidereal/sim/station-visitors`).
 *
 * The ways were searched once on the plan, around walls and furniture, and are kept as corners. A test
 * walks all of them again: whoever moves a table learns here which way to search again.
 */
import type { StationPoint } from "./station-plan";

export type VisitorStop = {
  /** So long they stay. */
  minutes: number;
} & (
  | { seat: string }
  /** Standing, to look at something. 0 looks to +Y, counter-clockwise. */
  | { at: StationPoint; faceDeg: number }
);
export interface VisitorRound {
  /** Of `STATION_POSTS`. */
  postId: string;
  planId: string;
  /** Who travels together has one timetable. */
  party: string;
  /** This much behind the first of the party, seconds. */
  behindS: number;
  deck: number;
  stops: readonly VisitorStop[];
  /** To each stop, and out again. The first and the last point are behind a closed gate or lift. */
  ways: readonly (readonly StationPoint[])[];
  /** From one visit to the next. What the ways and the stops leave of it, they are away. */
  everyMinutes: number;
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
        [221, 122],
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
        [221, 122],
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
        [221, 122],
        [219.2, 122],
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
        [219.2, 122],
        [221, 122],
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
        [221, 112],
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
        [221, 112],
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
        [221, 112],
        [219.2, 112],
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
        [219.2, 112],
        [221, 112],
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
        [118, 92],
        [115.4, 92],
        [109, 84],
        [102.25, 80.5],
        [94.75, 67.5],
        [94.5, 66.75],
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
        [110.75, 85.75],
        [115.4, 92],
        [118, 92],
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
        [118, 92],
        [115.4, 92],
        [109, 84],
        [102.25, 80.5],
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
        [106.75, 77.75],
        [115.4, 92],
        [118, 92],
      ],
    ],
  },
];
export const VISITOR_ROUNDS: readonly VisitorRound[] = KEYSTONE.map(
  (round) => ({ planId: "keystone", ...round }),
);
