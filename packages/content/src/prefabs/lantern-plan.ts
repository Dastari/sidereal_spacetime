/**
 * The Lantern: a small home for two officers and one cell that opens on the lock
 * (wiki `Ships/Ship Layouts`, chosen by the owner on 2026-12-24).
 * The Watch parks it at stations (`WATCH_SHIPS`); nobody can buy or fly it.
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

export const LANTERN_PLAN: ShipPrefabDocumentV1 = prefab({
  id: "cw.s.patrol-plan",
  revision: 3,
  name: "Lantern",
  description:
    "Patrol boat of the Common Watch: a small home for two officers and one cell that opens on the lock.",
  faction: "Common Watch",
  theme: "security",
  sizeClass: "S",
  role: "Patrol",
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
      room("eng", "MACHINE ROOM", "engineering", [0, -1, 4, 4]),
      room("tank", "MACHINE ROOM", "engineering", [0, -4, 2, -1]),
      // Between the cell and the machines: what was seized, and crates for the guns.
      {
        ...room("evidence", "EVIDENCE", "cargo", [2, -4, 4, -1]),
        cargoGrid: [2, -4, 4, -2] as [number, number, number, number],
      },
      room("cabin", "CABIN", "quarters", [4, -1, 8, 4]),
      room("hall", "ENTRY", "corridor", [8, -1, 10, 2]),
      room("wash", "WASHROOM", "corridor", [8, 2, 10, 4]),
      room("cell", "CELL", "armory", [4, -4, 7, -1]),
      room("lock", "AIRLOCK", "airlock", [7, -4, 10, -1]),
      room("bridge", "BRIDGE", "bridge", [10, -4, 14, 4]),
    ],
    {
      wash: { use: "washroom" },
      cell: { lamp: "cool" },
      evidence: { lamp: "cool" },
    },
  ),
  edges: [
    door("d-engine", [4, -1], [4, 1], "door.sliding"),
    // The core turns behind this glass, seen from the bed and the table.
    edge("w-engine", [4, 1], [4, 3], "window"),
    // Who is brought in goes from the lock into the cell, never through the cabin.
    edge("o-tank", [0, -1], [2, -1], "open"),
    door("d-evidence", [2, -1], [3, -1], "door.blast"),
    door("d-evidence-cell", [4, -2], [4, -1], "door.blast"),
    door("d-cell", [7, -4], [7, -2], "door.airlock"),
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
    module("coolant", "coolant-pump.md", [0, -2], "fore"),
    module("battery", "battery.sm", [0, 0], "fore"),
    module("life", "life-support.sm", [0, -1], "fore"),
    module("bunk", "crew-bunk.sm", [4, 3], "starboard"),
    module("helm", "console.navigation.sm", [12, -0.5]),
    module("core", "computer-core.sm", [10, -3]),
    ...frontLights("sm", [6.5, 4], [6.5, -4]),
    spotLight("sm", [10, -1]),
  ],
  armed: [
    armed("turret", "turret", "MD", [5, -1], "fore", "autocannon.sm"),
    armed("guns", "fixed", "MD", [8, -1], "fore", "autocannon.sm", 2),
    armed("sensor", "fixed", "SM", [3, 0], "fore", "sensor-dish.sm"),
  ],
  fixtures: [
    fixture("locker-a", locker, [6.3, 3.3], "starboard"),
    fixture("locker-b", locker, [7.05, 3.3], "starboard"),
    fixture("galley", "cabin.galley", [4.9, -0.8], "port"),
    fixture("worktop", "cabin.worktop", [5.9, -0.8], "port"),
    fixture("cold-store", "cabin.cold-store", [6.4, -0.8], "port"),
    fixture("table", "cabin.table", [6, 1.3], "fore"),
    fixture("chair-a", "cabin.chair", [5.4, 1.55], "fore"),
    fixture("chair-b", "cabin.chair", [7.1, 1.55], "aft"),
    fixture("shower", "cabin.shower", [8.2, 2.95], "starboard"),
    fixture("toilet", "cabin.toilet", [9.1, 3.15], "aft"),
    fixture("basin", "cabin.basin", [9.3, 2.25], "aft"),
    fixture("cell-bed", "cabin.cell.bed", [4.9, -3.2], "starboard"),
    fixture("cell-toilet", "cabin.cell.toilet", [6.1, -1.95], "starboard"),
    fixture("suits", "cabin.locker.suit", [9.3, -3], "aft"),
    fixture("arms", "cabin.locker.gun", [10.2, 1.3], "fore"),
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
  markings: { name: "LANTERN", number: "CW-07", emblem: "lamp" },
});
