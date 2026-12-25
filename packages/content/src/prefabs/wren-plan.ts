/**
 * The Wren every new captain starts in: one open cabin with a bunk, a table and a kitchen, a hold,
 * and a real airlock (wiki `Ships/Ship Layouts`, chosen by the owner on 2026-12-24). A new captain
 * wakes beside the bunk, with the reactor turning behind the glass at the foot of the bed.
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
  [0, -4],
  [11, -4],
  [14, -1],
  [14, 1],
  [11, 4],
  [0, 4],
];
const wing = (id: string, side: 1 | -1) =>
  volume(
    id,
    "plate",
    "wing",
    polygonTiles(
      (
        [
          [0, 4],
          [5, 4],
          [3, 6],
          [0, 6],
        ] as Pt[]
      ).map(([x, y]): Pt => [x, y * side]),
    ),
  );
const locker = "shipyard.equipment.wall-locker";

export const WREN_PLAN: ShipPrefabDocumentV1 = prefab({
  id: "fed.s.wren-plan",
  revision: 3,
  name: "Wren",
  description:
    "The first ship of every captain: one cabin, one hold and one big window.",
  faction: "Federation",
  theme: "federation",
  sizeClass: "S",
  role: "Courier",
  volumes: [
    volume("hull", "hull", "deck", polygonTiles(OUTLINE), {
      spine: true,
      logo: true,
    }),
    wing("wing-s", -1),
    wing("wing-p", 1),
  ],
  rooms: furnished(
    [
      room("eng", "MACHINE ROOM", "engineering", [0, -4, 4, 4]),
      room("cabin", "CABIN", "quarters", [4, -1, 8, 4]),
      room("hall", "ENTRY", "corridor", [8, -1, 10, 2]),
      room("wash", "WASHROOM", "corridor", [8, 2, 10, 4]),
      {
        ...room("hold", "HOLD", "cargo", [4, -4, 7, -1]),
        cargoGrid: [4, -4, 6, -2] as [number, number, number, number],
      },
      room("lock", "AIRLOCK", "airlock", [7, -4, 10, -1]),
      room("bridge", "BRIDGE", "bridge", [10, -4, 14, 4]),
    ],
    { wash: { use: "washroom" } },
  ),
  edges: [
    door("d-engine", [4, -1], [4, 1], "door.sliding"),
    // The core turns behind this glass, seen from the bed and the table.
    edge("w-engine", [4, 1], [4, 3], "window"),
    // Freight goes from the airlock through the hold, never through the cabin.
    // Beside the crates, which stand along the hull.
    door("d-eng-hold", [4, -2], [4, -1], "door.blast"),
    door("d-hold", [7, -4], [7, -2], "door.airlock"),
    door("personnel-inner", [8, -1], [10, -1], "door.airlock"),
    edge("o-hall", [8, -1], [8, 2], "open"),
    door("d-wash", [8, 2], [9, 2]),
    door("d-bridge", [10, -1], [10, 1], "door.sliding"),
    edge("w-bridge", [10, 1], [10, 2], "wall.glazed"),
    edge("canopy-bow", [11, -4], [11, 4], "canopy"),
  ],
  mounts: [
    opening("personnel-outer", "airlock.exterior.md", "starboard", [9, -4]),
    face("main-s", "thrust-block.md", "aft", [0, -2]),
    face("main-p", "thrust-block.md", "aft", [0, 2]),
    face("boost", "thrust-block.sm", "aft", [0, 0]),
    face("rcs-stern-s", "rcs.md", "starboard", [0.5, -6]),
    face("rcs-stern-p", "rcs.md", "port", [0.5, 6]),
    face("rcs-bow-s", "rcs.md", "starboard", [10.5, -4]),
    face("rcs-bow-p", "rcs.md", "port", [10.5, 4]),
    top("rad-a", "radiator.md", [0.5, 1]),
    top("rad-b", "radiator.md", [0.5, -3]),
    module("reactor", "reactor.md", [0, 1], "starboard"),
    module("fuel", "fuel-tank.md", [0, -4], "port"),
    module("coolant", "coolant-pump.md", [2, -4], "port"),
    module("battery", "battery.sm", [0, 0], "fore"),
    module("life", "life-support.sm", [0, -1], "fore"),
    module("bunk", "crew-bunk.sm", [4, 3], "starboard"),
    module("helm", "console.navigation.sm", [12, -0.5]),
    module("core", "computer-core.sm", [10, -3]),
    ...frontLights("sm", [7.5, 4], [7.5, -4]),
    spotLight("sm", [10, -1]),
  ],
  armed: [
    armed("turret", "turret", "MD", [5, -1], "fore", "autocannon.sm"),
    armed("guns", "fixed", "MD", [8, -1], "fore", "autocannon.sm", 2),
    armed("sensor", "fixed", "SM", [3, 0], "fore", "sensor-dish.sm"),
  ],
  fixtures: [
    fixture("galley", "cabin.galley", [4.9, -0.8], "port"),
    fixture("worktop", "cabin.worktop", [5.9, -0.8], "port"),
    fixture("cold-store", "cabin.cold-store", [6.4, -0.8], "port"),
    fixture("table", "cabin.table", [6, 1.3], "fore"),
    fixture("chair-a", "cabin.chair", [5.4, 1.55], "fore"),
    fixture("chair-b", "cabin.chair", [7.1, 1.55], "aft"),
    fixture("locker-a", locker, [6.3, 3.3], "starboard"),
    fixture("locker-b", locker, [7.05, 3.3], "starboard"),
    fixture("shower", "cabin.shower", [8.2, 2.95], "starboard"),
    fixture("toilet", "cabin.toilet", [9.1, 3.15], "aft"),
    fixture("basin", "cabin.basin", [9.3, 2.25], "aft"),
    fixture("suits", "cabin.locker.suit", [9.3, -3], "aft"),
    fixture("guests", "cabin.bench.1", [10.2, 1.3], "fore"),
    fixture("chair", "shipyard.equipment.pilot-seat", [11, -0.5], "fore"),
  ],
  wakeBeside: "bunk",
  logic: lockControls("personnel", {
    inner: "personnel-inner",
    outer: "personnel-outer",
    normal: "starboard",
    hullButton: [7.5, -4],
    hallButton: [7.5, -1],
    hallNormal: "port",
  }),
  markings: { name: "WREN", number: "OC-11", emblem: "planet" },
});
