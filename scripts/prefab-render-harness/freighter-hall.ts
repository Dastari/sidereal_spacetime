/** A mock-up for the review page (#1823): the machine room and the port hold of the Albatross at the height of a
 * station hall, with a gantry and a crane. The rooms are those of its plan (`albatross-plan.ts`), moved by 10 m.
 * No ship has such a hall; see "Design/Features/Proposed/Multi-deck Ships" on the wiki. */
import type { StationFurnish } from "@sidereal/content/station-furnish";
import {
  KEYSTONE_PLAN,
  type StationDoor,
  type StationPlan,
  type StationRect,
  type StationRoom,
} from "@sidereal/content/station-plan";

const DECK = 2,
  WING = "ship",
  at = { wing: WING, deck: DECK };
const room = (id: string, name: string, rect: StationRect): StationRoom => ({
  ...{ id, ...at, rect, name, kind: "room", district: "works" },
  ...{ code: "", access: "public", storeys: 1 },
});
const door = (
  a: string,
  b: string,
  axis: "x" | "y",
  x: number,
  y: number,
): StationDoor => ({
  ...{ id: `${a}--${b}`, ...at, a, b, axis, at: [x, y], width: 2 },
  kind: "sliding",
});
export const freighterHall = (): StationPlan => ({
  schema: "sidereal.station-plan.v1",
  ...{ id: "mock-freighter", revision: 1, name: "Mock-up", status: "sample" },
  districts: KEYSTONE_PLAN.districts,
  deckPitchM: KEYSTONE_PLAN.deckPitchM,
  clearHeightM: KEYSTONE_PLAN.clearHeightM,
  wings: [
    {
      ...{ id: WING, shape: "rect", origin: [0, 0], angleDeg: 0 },
      ...{ bounds: [0, 0, 34, 20], decks: [DECK] },
    },
  ],
  joints: [],
  rooms: [
    room("eng", "Machine room", [1, 3, 7, 17]),
    room("hs", "Starboard hold", [7, 0, 27, 9]),
    room("way", "Loaders' way", [7, 9, 27, 11]),
    room("hp", "Port hold", [7, 11, 27, 20]),
    room("mess", "Mess", [27, 11, 33, 17]),
    room("office", "Load office", [27, 3, 31, 9]),
  ],
  doors: [
    door("eng", "way", "y", 7, 10),
    door("eng", "hp", "y", 7, 14),
    door("way", "hp", "x", 17, 11),
    door("hs", "way", "x", 17, 9),
  ],
  gantries: [
    {
      ...{ id: "hold", ...at, room: "hp", heightM: 3 },
      floors: [[9, 11, 27, 12]],
      stairs: [{ kind: "steep", rect: [7, 11, 9, 12], up: "e" }],
      legs: [
        [9.2, 11.8],
        [14.6, 11.8],
        [19.4, 11.8],
        [26.8, 11.8],
      ],
    },
    {
      ...{ id: "reactor", ...at, room: "eng", heightM: 3 },
      floors: [
        [1, 6, 7, 8],
        [1, 8, 2, 14],
        [1, 14, 7, 15],
      ],
      stairs: [{ kind: "steep", rect: [6, 4, 7, 6], up: "n" }],
      legs: [
        [1.2, 6.2],
        [5.7, 6.2],
        [6.8, 7.8],
        [6.8, 14.2],
        [1.2, 14.8],
      ],
    },
  ],
  cranes: [
    {
      ...{ id: "hold-crane", ...at, room: "hp", kind: "bridge", along: "x" },
      field: [8, 13, 26, 19],
      pillars: [
        [8, 13],
        [8, 19],
        [19.6, 13],
        [17, 19],
        [26, 13],
        [26, 19],
      ],
    },
  ],
  ...{ links: [], berths: [], lanes: [], routes: [], fixtures: [] },
});
export const FREIGHTER_FURNISH: StationFurnish = {
  schema: "sidereal.station-furnish/1",
  ...{ plan: "mock-freighter", revision: 1 },
  rooms: {
    eng: [
      ["machine.reactor", 4.2, 11, 0, 0],
      ["cabinet.power", 1.5, 3.5, 0, 180],
      ["cabinet.power", 2.6, 3.5, 0, 180],
      ["tank.2", 5.7, 15.9, 0, 0],
    ],
    hp: [
      ["crate.stack.a", 11, 17, 0, 0],
      ["crate.stack.b", 14, 17, 0, 0],
      ["crate.stack.c", 11, 14.6, 0, 0],
      ["crate.l", 22, 17.4, 0, 0],
      ["crate.l", 22, 16.2, 0, 0],
      ["crate.stack.a", 24.4, 16.8, 0, 90],
      ["barrel.4", 25.2, 13.6, 0, 0],
    ],
    hs: [
      ["crate.stack.b", 10, 2.2, 0, 0],
      ["crate.stack.a", 13, 2.2, 0, 0],
      ["rack.pallet.3", 22, 1, 0, 180],
      ["lifter", 24, 5, 0, 60],
    ],
  },
  ...{ blockers: {}, hung: {}, high: {}, goods: {} },
};
