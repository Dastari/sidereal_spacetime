/**
 * The Shard: no corridor, only the choir round its crystal with every room as a facet, and a bow
 * that is one crystal (wiki `Ships/Ship Layouts`, chosen by the owner on 2026-12-24).
 * In `SHIP_PLANS` until its outside is built.
 */
import type { Pt } from "../construction-grammar";
import type { ShipPrefabDocumentV1 } from "../ship-prefab";
import {
  armed,
  door,
  edge,
  face,
  fixture,
  furnished,
  lockLogic,
  module,
  opening,
  polygonTiles,
  prefab,
  room,
  top,
  volume,
} from "./builders";

const locker = "shipyard.equipment.wall-locker";
const kitchen = "pale-studless.kitchen.standard";
const table = "pale-studless.table.standard";
const bed = "shipyard.equipment.medical-bed";

const OUTLINE: Pt[] = [
  [0, -3],
  [3, -6],
  [15, -6],
  [27, 0],
  [15, 6],
  [3, 6],
  [0, 3],
];
export const SHARD_PLAN: ShipPrefabDocumentV1 = prefab({
  id: "cry.m.shard-plan",
  name: "Shard",
  description:
    "Envoy of the Vitreous Choir: no corridor, only the choir with every room as a facet round it, and a bow that is one crystal.",
  faction: "Vitreous Choir",
  role: "Envoy",
  theme: "crystalline",
  sizeClass: "M",
  volumes: [
    volume("hull", "hull", "deck", polygonTiles(OUTLINE), { spine: true }),
    volume(
      "spike-p",
      "plate",
      "wing",
      polygonTiles([
        [4, 6],
        [12, 6],
        [6, 9],
        [4, 9],
      ]),
    ),
    volume(
      "spike-s",
      "plate",
      "wing",
      polygonTiles([
        [4, -9],
        [6, -9],
        [12, -6],
        [4, -6],
      ]),
    ),
  ],
  rooms: furnished(
    [
      room("eng", "RESONANCE", "engineering", [0, -6, 5, 6]),
      room("choir", "CHOIR", "lounge", [5, -2, 15, 2]),
      room("garden", "LATTICE", "hydro", [5, -6, 8, -2]),
      room("med", "MENDING", "medbay", [8, -6, 12, -2]),
      room("lock", "AIRLOCK", "airlock", [12, -6, 15, -2]),
      room("cells", "FACETS", "quarters", [5, 2, 9, 6]),
      room("wash", "WASHROOM", "corridor", [9, 2, 11, 6]),
      room("table", "GALLEY", "galley", [11, 2, 15, 6]),
      room("apex", "APEX", "bridge", [15, -6, 27, 6]),
    ],
    {
      wash: { use: "washroom" },
      choir: { floor: "tile", tone: "accent", lamp: "cool" },
    },
  ),
  edges: [
    door("d-eng", [5, -1], [5, 1], "door.forcefield"),
    door("d-apex", [15, -1], [15, 1], "door.forcefield"),
    edge("g-apex-s", [15, -2], [15, -1], "wall.glazed"),
    edge("g-apex-p", [15, 1], [15, 2], "wall.glazed"),
    door("d-eng-garden", [5, -4], [5, -3], "door.blast"),
    door("d-eng-cells", [5, 3], [5, 4], "door.blast"),
    door("d-garden", [6, -2], [7, -2]),
    door("d-garden-med", [8, -4], [8, -3]),
    door("d-med", [9, -2], [11, -2], "door.forcefield"),
    door("d-med-lock", [12, -4], [12, -3], "door.airlock"),
    door("d-lock", [13, -2], [15, -2], "door.airlock"),
    door("d-lock-apex", [15, -4], [15, -3], "door.airlock"),
    door("d-cells", [7, 2], [8, 2]),
    door("d-cells-wash", [9, 3], [9, 4]),
    door("d-wash", [10, 2], [11, 2]),
    door("d-wash-table", [11, 3], [11, 4]),
    door("d-table", [12, 2], [14, 2], "door.sliding"),
    door("d-table-apex", [15, 2], [15, 3], "door.blast"),
    edge("canopy-bow", [15, -6], [15, 6], "canopy"),
  ],
  mounts: [
    opening("lock-outer", "airlock.exterior.md", "starboard", [14, -6]),
    face("drive-s", "resonance-drive.aurelian.lg", "aft", [0, -1.5]),
    face("drive-p", "resonance-drive.aurelian.lg", "aft", [0, 1.5]),
    face("spike-drive-p", "resonance-drive.aurelian.sm", "aft", [4, 7.5]),
    face("spike-drive-s", "resonance-drive.aurelian.sm", "aft", [4, -7.5]),
    face("rcs-a", "rcs.sm", "starboard", [3.5, -6]),
    face("rcs-b", "rcs.sm", "port", [3.5, 6]),
    face("rcs-c", "rcs.sm", "starboard", [12.5, -6]),
    face("rcs-d", "rcs.sm", "port", [13.5, 6]),
    top("rad-a", "radiator.lg", [5, 2]),
    top("rad-b", "radiator.lg", [5, -5]),
    top("rad-c", "radiator.md", [3, 0]),
    top("ward", "shield-emitter.md", [10, 3]),
    top("drill", "mining-laser.sm", [6, 7]),
    module("reactor", "reactor.lg", [0, -2], "port"),
    module("fuel", "fuel-tank.md", [2, -5], "port"),
    module("coolant", "coolant-pump.md", [1, -3], "port"),
    module("coolant-b", "coolant-pump.md", [2, -3], "port"),
    module("life", "life-support.md", [3, 5], "starboard"),
    module("battery", "battery.md", [2, 3], "starboard"),
    module("capacitor", "capacitor.md", [1, 3], "starboard"),
    module("bunk-1", "crew-bunk.sm", [5, 5], "starboard"),
    module("bunk-2", "crew-bunk.sm", [7, 5], "starboard"),
    module("garden-1", "hydroponics.sm", [5, -6], "port"),
    module("helm", "console.navigation.sm", [22, -0.5]),
    module("core", "computer-core.md", [15, 4], "fore"),
  ],
  armed: [
    armed("lance", "fixed", "MD", [9, -5], "fore", "laser-cannon.md"),
    armed("plasma", "turret", "LG", [8, -1.5], "fore", "plasma-turret.md"),
    armed("beacon", "fixed", "SM", [4, -1], "fore", "relay-beacon.sm"),
  ],
  fixtures: [
    fixture("sickbed-1", bed, [8.2, -5.8], "port"),
    fixture("cabinet-1", locker, [11.3, -5.8], "aft"),
    fixture("cabinet-2", locker, [11.3, -5.05], "aft"),
    fixture("suits-1", locker, [12.8, -5.3], "fore"),
    fixture("suits-2", locker, [12.2, -5], "fore"),
    fixture("locker-1", locker, [5.2, 2.2], "port"),
    fixture("locker-2", locker, [5.95, 2.2], "port"),
    fixture("kitchen-1", kitchen, [11.45, 5.05], "starboard"),
    fixture("kitchen-2", kitchen, [12.2, 5.05], "starboard"),
    fixture("kitchen-3", kitchen, [12.95, 5.05], "starboard"),
    fixture("kitchen-4", kitchen, [13.7, 5.05], "starboard"),
    fixture("table-1", table, [12.55, 3.35], "port"),
    fixture("chair", "shipyard.equipment.pilot-seat", [21, -0.5], "fore"),
  ],
  wakeBeside: "bunk-1",
  logic: lockLogic({
    lock: {
      inner: ["d-lock", "d-med-lock", "d-lock-apex"],
      outer: "lock-outer",
      normal: "starboard",
      hullButton: [12.5, -6],
      hallButton: [12.5, -2],
      hallNormal: "port",
    },
  }),
  markings: { name: "SHARD", number: "VC-12", emblem: "crystal" },
});
