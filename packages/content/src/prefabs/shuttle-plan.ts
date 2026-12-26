/**
 * The smallest ship that still takes you outside: a cockpit with one seat, a lock and a machine
 * room in a row (#948, wiki `Ships/Ship Layouts`, chosen by the owner on 2026-12-24). The lock has a
 * sealed door to either side. Only an operator issues it: it has no price and no shop yet.
 */
import type { Pt } from "../construction-grammar";
import type { ShipPrefabDocumentV1 } from "../ship-prefab";
import {
  armed,
  door,
  edge,
  face,
  fixture,
  frontLights,
  furnished,
  lockControls,
  module,
  opening,
  polygonTiles,
  prefab,
  room,
  spotLight,
  top,
  volume,
} from "./builders";

const OUTLINE: Pt[] = [
  [0, 0],
  [7, 0],
  [8, 1],
  [8, 2],
  [7, 3],
  [0, 3],
];
const sideArmour = (id: string, y: number) =>
  volume(
    id,
    "plate",
    "wing",
    polygonTiles([
      [0, y],
      [2, y],
      [2, y + 1],
      [0, y + 1],
    ]),
  );

export const SHUTTLE_PLAN: ShipPrefabDocumentV1 = prefab({
  id: "fed.s.shuttle-plan",
  revision: 3,
  name: "Curlew",
  description:
    "One seat, one lock and two small engines: the smallest ship that still takes you outside.",
  faction: "Federation",
  theme: "federation",
  sizeClass: "S",
  role: "Shuttle",
  volumes: [
    volume("hull", "hull", "deck", polygonTiles(OUTLINE), {
      spine: true,
      logo: true,
    }),
    sideArmour("wing-s", -1),
    sideArmour("wing-p", 3),
  ],
  rooms: furnished(
    [
      room("eng", "MACHINE ROOM", "engineering", [0, 0, 3, 3]),
      // One crate goes along.
      {
        ...room("lock", "AIRLOCK", "cargo", [3, 0, 5, 3]),
        cargoGrid: [3, 2, 4, 3] as [number, number, number, number],
      },
      room("bridge", "COCKPIT", "cockpit", [5, 0, 8, 3]),
    ],
    {},
  ),
  edges: [
    door("d-engine", [3, 1], [3, 2], "door.airlock"),
    door("personnel-inner", [5, 1], [5, 2], "door.airlock"),
    edge("canopy-bow", [7, 0], [7, 3], "canopy"),
  ],
  mounts: [
    opening("personnel-outer", "airlock.exterior.md", "starboard", [4, 0]),
    face("main-s", "thrust-block.sm", "aft", [0, 0.5]),
    face("main-p", "thrust-block.sm", "aft", [0, 2.5]),
    face("rcs-stern-s", "rcs.sm", "starboard", [0.5, -1]),
    face("rcs-stern-p", "rcs.sm", "port", [0.5, 4]),
    face("rcs-bow-s", "rcs.sm", "starboard", [5.5, 0]),
    face("rcs-bow-p", "rcs.sm", "port", [5.5, 3]),
    top("rad-a", "radiator.sm", [1, 0]),
    top("rad-b", "radiator.sm", [1, 2]),
    top("rad-c", "radiator.sm", [1, 1]),
    module("reactor", "reactor.sm", [0, 0], "fore"),
    module("fuel", "fuel-tank.sm", [2, 0], "port"),
    module("battery", "battery.md", [0, 2], "fore"),
    module("life", "life-support.sm", [5, 0], "port"),
    module("coolant", "coolant-pump.sm", [5, 2], "starboard"),
    module("core", "computer-core.sm", [6, 2], "starboard"),
    module("helm", "console.navigation.sm", [7, 1]),
    ...frontLights("sm", [6.5, 3], [6.5, 0]),
    spotLight("sm", [6, 1]),
  ],
  armed: [armed("gun", "fixed", "SM", [4, 1], "fore", "autocannon.sm")],
  fixtures: [
    fixture(
      "suits",
      "shipyard.equipment.wall-locker",
      [4.05, 2.05],
      "starboard",
    ),
    fixture("chair", "shipyard.equipment.pilot-seat", [6, 1], "fore"),
  ],
  logic: lockControls("personnel", {
    inner: ["personnel-inner", "d-engine"],
    outer: "personnel-outer",
    normal: "starboard",
    hullButton: [2.5, 0],
    // Where one can see them: not behind the fuel tank or the life support.
    lockButton: [3, 0.5, "fore"],
    hallButton: [6.5, 0],
    hallNormal: "port",
    secondHallButton: [3, 2.5, "aft"],
  }),
  markings: { name: "CURLEW", number: "OC-31", emblem: "planet" },
});
