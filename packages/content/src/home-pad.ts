/** A station wing with its mouth at (0, 0). +X points aft towards the
 * fixed bow of the core. The upper and lower landings meet at that end. */
import {
  STATION_NAME,
  type StationPlan,
  type StationRoom,
} from "./station-plan";
import { LANDING_PAD, landingPadSize } from "./landing-pads";
import { G } from "./construction-grammar";

const {
  bayM: [bay, width],
  hangarM: [hangar, span],
} = landingPadSize("S")!;
const length = G.blueprintSizeClasses.XL.maxCells[0];
export const HOME_PAD = {
  length,
  stern: length - hangar,
  coreEnd: 14,
  halfWidth: span / 2,
  lobbyHalf: 4,
  deck: 2,
  passage: length - 14,
} as const;
const end = HOME_PAD.passage,
  wing = "pad",
  district = "hangars",
  deck = HOME_PAD.deck,
  below = deck - LANDING_PAD.hangarStoreys;
function room(
  id: string,
  name: string,
  code: string,
  level: number,
  rect: StationRoom["rect"],
  kind: StationRoom["kind"] = "room",
  storeys = 1,
  access: StationRoom["access"] = "staff",
): StationRoom {
  return {
    id,
    name,
    code,
    wing,
    district,
    deck: level,
    rect,
    kind,
    storeys,
    access,
  };
}
const top: StationRoom["rect"] = [0, -width / 2, bay, width / 2],
  bottom: StationRoom["rect"] = [0, -span / 2, hangar, span / 2];
export const HOME_PAD_PLAN: StationPlan = {
  schema: "sidereal.station-plan.v1",
  id: "home-pad",
  name: "Station hangar",
  home: true,
  revision: 1,
  status: "proposed",
  districts: [{ id: district, letter: "H", name: "Hangars", color: "#ffb02e" }],
  deckPitchM: 5,
  clearHeightM: 4,
  wings: [
    {
      id: wing,
      shape: "rect",
      origin: [0, 0],
      angleDeg: 0,
      bounds: [0, -span / 2, end + 1, span / 2],
      decks: [below, 0, 1, deck, deck + 1],
    },
  ],
  joints: [],
  rooms: [
    room(
      "pad-bay-P1",
      "Landing pad P1",
      "2-P1",
      deck,
      top,
      "bay",
      LANDING_PAD.bayStoreys,
    ),
    room(
      "own-hangar-P1",
      "Your hangar",
      "B-P1",
      below,
      bottom,
      "room",
      LANDING_PAD.hangarStoreys,
    ),
    room(
      "hangar-lobby",
      "Workshop entrance",
      "2-H1",
      deck,
      [bay, -4, end, 4],
      "room",
      1,
      "public",
    ),
    room(
      "hangar-way",
      "Hangar passage",
      "B-H1",
      below,
      [hangar, -4, end, 4],
      "room",
      LANDING_PAD.hangarStoreys,
      "public",
    ),
    // One metre inside the hull of the core: the threshold of the workshop.
    {
      ...room("core-door", "Build Control", "2-C1", deck, [end, 1, end + 1, 3]),
      access: "public",
      within: true,
    },
    room("v-P1-3", "Open to the landing pad", "3-V1", deck + 1, top, "void"),
    ...[0, 1].map((i) =>
      room("v-P1-" + i, "Open to the hangar", i + "-V1", i, bottom, "void"),
    ),
    // The lift goes up in a closed shaft, never through open space.
    ...[0, 1].map((i) =>
      room(
        "v-H1-" + i,
        "Open to the passage",
        i + "-V2",
        i,
        [hangar, -4, end, 4],
        "void",
        1,
        "public",
      ),
    ),
  ],
  doors: [
    {
      wing,
      id: "own-hangar-P1--way",
      deck: below,
      a: "own-hangar-P1",
      b: "hangar-way",
      axis: "y",
      at: [hangar, 1],
      width: 4,
      kind: "airlock",
      chamber: 3,
    },
    {
      wing,
      id: "hangar-lobby--core",
      deck,
      a: "hangar-lobby",
      b: "core-door",
      axis: "y",
      at: [end, 2],
      width: 2,
      kind: "sliding",
    },
    {
      wing,
      id: "pad-bay-P1--lobby",
      deck,
      a: "pad-bay-P1",
      b: "hangar-lobby",
      axis: "y",
      at: [bay, 0],
      width: 4,
      kind: "window",
    },
  ],
  links: [
    {
      id: "hangar-lift-1",
      name: "Hangars",
      wing,
      kind: "lift",
      rect: [end - 5, -4, end - 1, 0],
      stops: [
        { deck: below, room: "hangar-way", side: "n" },
        { deck, room: "hangar-lobby", side: "n" },
      ],
    },
  ],
  berths: [
    {
      id: "P1",
      wing,
      room: "pad-bay-P1",
      kind: "pad",
      at: [0, 0],
      normal: [-1, 0],
      maxClass: "S",
      lane: "bow",
      approachLights: true,
      hangar: "own-hangar-P1",
    },
  ],
  lanes: [
    {
      id: "bow",
      district,
      width,
      oneWay: false,
      points: [
        [-3 * bay, 0],
        [0, 0],
      ],
    },
  ],
  routes: [
    {
      id: "to-workshop",
      district,
      wing,
      deck,
      points: [
        [end - 3, 2],
        [end, 2],
      ],
    },
    {
      id: "to-pad",
      district,
      wing,
      deck: below,
      points: [
        [end - 3, 2],
        [hangar + 2, 2],
        [hangar + 2, 1],
        [hangar, 1],
      ],
    },
  ],
  fixtures: [
    // The name that the owner gave the station, written in light.
    {
      ...{ id: "name-hangar", wing, deck: below, room: "hangar-way" },
      ...{ kind: "neon", at: [hangar, 1], rotationDeg: 90 },
      ...{ text: STATION_NAME, color: "#ffb02e" },
    },
    {
      ...{ id: "name-lobby", wing, deck, room: "core-door" },
      ...{ kind: "neon", at: [end, 2], rotationDeg: 90 },
      ...{ text: STATION_NAME, icon: "wrench", color: "#ffb02e" },
    },
  ],
};
export const homePadId = (core: string) => "pad-" + core;
export const coreOfPad = (id: string) =>
  id.startsWith("pad-") ? id.slice(4) : "";
