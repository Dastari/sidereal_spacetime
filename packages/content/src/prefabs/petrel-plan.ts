/**
 * The Petrel: hatch, lab and a round glass head where the crew works, eats and looks out
 * (wiki `Ships/Ship Layouts`, chosen by the owner on 2026-12-24).
 * In `SHIP_PLANS` until its outside is built.
 */
import type { ShipPrefabDocumentV1 } from "../ship-prefab";
import {
  arcTile,
  armed,
  door,
  edge,
  face,
  fixture,
  furnished,
  lockLogic,
  module,
  opening,
  prefab,
  rectTiles,
  room,
  top,
  volume,
} from "./builders";

const locker = "shipyard.equipment.wall-locker";
const kitchen = "pale-studless.kitchen.standard";
const table = "pale-studless.table.standard";
const bench = "pale-studless.console.standard";

export const PETREL_PLAN: ShipPrefabDocumentV1 = prefab({
  id: "fed.s.petrel-plan",
  name: "Petrel",
  description:
    "Survey cutter: hatch, lab and a round glass head where the crew works, eats and looks out.",
  faction: "Federation",
  role: "Survey cutter",
  theme: "federation",
  sizeClass: "S",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      [
        ...rectTiles(0, -4, 6, 4),
        ...rectTiles(6, -6, 15, 6),
        ...rectTiles(15, -3, 18, 3),
        arcTile(4, -6, 2, "sw", true),
        arcTile(4, 4, 2, "nw", true),
        arcTile(15, -6, 3, "se"),
        arcTile(15, 3, 3, "ne"),
      ],
      { spine: true },
    ),
  ],
  rooms: furnished(
    [
      room("eng", "ENGINEERING", "engineering", [0, -4, 4, 4]),
      room("way", "SURVEY SPINE", "corridor", [4, -1, 12, 1]),
      room("lab", "SAMPLE LAB", "workshop", [4, -6, 9, -1]),
      room("lock", "AIRLOCK", "airlock", [9, -6, 12, -1]),
      room("cells", "CABIN", "quarters", [4, 1, 8, 6]),
      room("wash", "WASHROOM", "corridor", [8, 1, 10, 6]),
      room("galley", "GALLEY", "galley", [10, 1, 12, 6]),
      room("obs", "OBSERVATORY", "bridge", [12, -6, 18, 6]),
    ],
    { wash: { use: "washroom" }, lab: { lamp: "cool" } },
  ),
  edges: [
    door("d-eng", [4, -1], [4, 1], "door.blast"),
    door("d-eng-lab", [4, -3], [4, -2], "door.blast"),
    door("d-eng-cells", [4, 2], [4, 3], "door.blast"),
    door("d-obs", [12, -1], [12, 1], "door.sliding"),
    door("d-lab", [6, -1], [8, -1], "door.sliding"),
    door("d-lab-lock", [9, -4], [9, -2], "door.airlock"),
    door("d-lock", [10, -1], [12, -1], "door.airlock"),
    door("d-lock-obs", [12, -3], [12, -2], "door.airlock"),
    door("d-cells", [6, 1], [7, 1]),
    door("d-cells-wash", [8, 4], [8, 5]),
    door("d-wash", [8, 1], [9, 1]),
    door("d-wash-galley", [10, 3], [10, 4]),
    door("d-galley", [10, 1], [11, 1]),
    door("d-galley-obs", [12, 2], [12, 4], "door.sliding"),
    edge("canopy-bow", [15, -6], [15, 6], "canopy"),
  ],
  mounts: [
    opening("lock-outer", "airlock.exterior.md", "starboard", [11, -6]),
    ...[-3, -1, 1, 3].map((y, i) =>
      face(`main-${i}`, "thrust-block.md", "aft", [0, y]),
    ),
    face("rcs-a", "rcs.md", "starboard", [7, -6]),
    face("rcs-b", "rcs.md", "port", [7, 6]),
    face("rcs-c", "rcs.md", "starboard", [13.5, -6]),
    face("rcs-d", "rcs.md", "port", [13.5, 6]),
    top("rad-a", "radiator.md", [0.5, -3]),
    top("rad-b", "radiator.md", [0.5, 1]),
    top("rad-c", "radiator.md", [5, 1]),
    module("reactor", "reactor.md", [0, -1], "port"),
    module("fuel", "fuel-tank.md", [0, -4], "port"),
    module("coolant", "coolant-pump.md", [2, 3], "starboard"),
    module("life", "life-support.md", [0, 3], "starboard"),
    module("battery", "battery.md", [2, -4], "port"),
    module("bunk-a", "crew-bunk.sm", [6, 5], "starboard"),
    module("bunk-b", "crew-bunk.sm", [6, 3], "starboard"),
    module("helm", "console.navigation.sm", [15.5, -0.5]),
    module("sensors", "console.sensor.sm", [14.5, -3.5]),
    module("core", "computer-core.md", [12, -6], "port"),
  ],
  armed: [armed("dish", "fixed", "MD", [6, -5], "fore", "sensor-dish.md")],
  fixtures: [
    fixture("bench-1", bench, [6.65, -5.8], "starboard"),
    fixture("rack-1", locker, [4.25, -1.7], "starboard"),
    fixture("rack-2", locker, [5, -1.7], "starboard"),
    fixture("suits-1", locker, [9.2, -5.05], "fore"),
    fixture("locker-1", locker, [4.2, 1.2], "port"),
    fixture("locker-2", locker, [4.95, 1.2], "port"),
    fixture("kitchen-1", kitchen, [10.25, 5.05], "starboard"),
    fixture("kitchen-2", kitchen, [11, 5.05], "starboard"),
    fixture("round-table-1", table, [14.05, 2.8], "port"),
    fixture("chair", "shipyard.equipment.pilot-seat", [14.5, -0.5], "fore"),
  ],
  wakeBeside: "bunk-b",
  logic: lockLogic({
    lock: {
      inner: ["d-lock", "d-lab-lock", "d-lock-obs"],
      outer: "lock-outer",
      normal: "starboard",
      hullButton: [9.5, -6],
      // On the front wall: the suit locker stands beside the hull wall.
      lockButton: [12, -4.5, "aft"],
      hallButton: [9.5, -1],
      hallNormal: "port",
    },
  }),
  markings: { name: "PETREL", number: "OC-22", emblem: "planet" },
});
