/**
 * The Jackal: a salvage cutter for two, with one room to live in and one hold to fill
 * (wiki `Ships/Ship Layouts`, chosen by the owner on 2026-12-24).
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
  frontLights,
  furnished,
  lockLogic,
  module,
  opening,
  polygonTiles,
  prefab,
  room,
  spotLight,
  top,
  volume,
} from "./builders";

const locker = "shipyard.equipment.wall-locker";

const plate = (
  id: string,
  pts: Pt[],
  heightClass: "plate" | "wing" = "plate",
) => volume(id, "plate", heightClass, polygonTiles(pts));
const OUTLINE: Pt[] = [
  [0, -5],
  [5, -5],
  [7, -3],
  [10, -3],
  [13, 0],
  [13, 2],
  [11, 4],
  [0, 4],
];
export const JACKAL_PLAN: ShipPrefabDocumentV1 = prefab({
  id: "rj.s.jackal-plan",
  revision: 4,
  name: "Jackal",
  description: "Salvage cutter for two: one room to live in, one hold to fill.",
  faction: "Riftjack",
  theme: "riftjack",
  sizeClass: "S",
  role: "Cutter",
  volumes: [
    volume("hull", "hull", "deck", polygonTiles(OUTLINE), { logo: true }),
    plate("armour-p", [
      [1, 4],
      [6, 4],
      [6, 5],
      [1, 5],
    ]),
  ],
  rooms: furnished(
    [
      room("eng", "ENGINE", "engineering", [0, -5, 3, 4]),
      {
        ...room("hold", "LOOT HOLD", "cargo", [3, -5, 8, -1]),
        cargoGrid: [5, -3, 8, -2] as [number, number, number, number],
      },
      room("den", "DEN", "lounge", [3, -1, 8, 2]),
      room("nook", "BUNK", "quarters", [3, 2, 6, 4]),
      room("wash", "WASHROOM", "corridor", [6, 2, 8, 4]),
      room("bridge", "BRIDGE", "bridge", [8, -3, 13, 4]),
    ],
    { wash: { use: "washroom" }, nook: { tone: "secondary" } },
  ),
  edges: [
    door("d-engine", [3, -1], [3, 1], "door.blast"),
    door("d-eng-hold", [3, -4], [3, -2], "door.blast"),
    door("d-hold", [4, -1], [6, -1], "door.airlock"),
    // Along the window, past the crates.
    door("d-hold-bridge", [8, -2], [8, -1], "door.airlock"),
    edge("o-nook", [3, 2], [6, 2], "open"),
    door("d-wash", [6, 2], [7, 2]),
    door("d-bridge", [8, -1], [8, 1], "door.sliding"),
    edge("w-eng", [3, 1], [3, 2], "window"),
    edge("w-hold", [6, -1], [8, -1], "window"),
    edge("canopy-bow", [10, -3], [13, 2], "canopy"),
  ],
  mounts: [
    opening("lock-outer", "airlock.exterior.md", "starboard", [4, -5]),
    face("block", "thrust-block.md", "aft", [0, 2.5]),
    face("block-b", "thrust-block.md", "aft", [0, 0]),
    face("small", "thrust-block.sm", "aft", [0, -3]),
    face("rcs-a", "rcs.md", "starboard", [0.5, -5]),
    face("rcs-b", "rcs.md", "port", [0.5, 4]),
    face("rcs-c", "rcs.md", "starboard", [7.5, -3]),
    face("rcs-d", "rcs.md", "port", [9.5, 4]),
    top("rad-a", "radiator.md", [0, 1]),
    top("rad-b", "radiator.md", [0, -2]),
    module("reactor", "reactor.md", [0, 1], "starboard"),
    module("fuel", "fuel-tank.sm", [0, -5], "port"),
    module("coolant", "coolant-pump.md", [1, -5], "port"),
    module("battery", "battery.sm", [2, -5], "port"),
    module("life", "life-support.sm", [0, -3], "fore"),
    module("bunk", "crew-bunk.sm", [3, 3], "starboard"),
    module("helm", "console.navigation.sm", [11, 0.5]),
    module("core", "computer-core.sm", [8, 3], "starboard"),
    ...frontLights("sm", [10.5, 4], [9.5, -3]),
    spotLight("sm", [12, 0]),
  ],
  armed: [
    armed("guns", "fixed", "MD", [4, -4], "fore", "autocannon.md"),
    armed("flak", "turret", "MD", [5, 1], "fore", "flak-cannon.sm"),
    armed("sensor", "fixed", "SM", [3, 2], "fore", "sensor-dish.sm"),
  ],
  fixtures: [
    fixture("locker", locker, [5.3, 2.2], "aft"),
    fixture("suits", locker, [3.2, -1.7], "starboard"),
    fixture("galley", "cabin.galley", [6.05, -0.8], "port"),
    fixture("table", "cabin.table", [4.85, 0.75], "fore"),
    fixture("chair-a", "cabin.chair", [4.25, 1], "fore"),
    fixture("chair-b", "cabin.chair", [5.95, 0.7], "aft"),
    fixture("shower", "cabin.shower", [6.2, 2.95], "starboard"),
    fixture("toilet", "cabin.toilet", [7.1, 3.15], "aft"),
    fixture("basin", "cabin.basin", [7.3, 2.25], "aft"),
    fixture("arms", "cabin.locker.gun", [8.2, 1.4], "fore"),
    fixture("chair", "shipyard.equipment.pilot-seat", [10, 0.5], "fore"),
    fixture("power", "cabin.cabinet.power", [0.2, -1.4], "fore"),
  ],
  wakeBeside: "bunk",
  logic: lockLogic({
    hold: {
      inner: ["d-hold", "d-eng-hold", "d-hold-bridge"],
      outer: "lock-outer",
      normal: "starboard",
      hullButton: [2.5, -5],
      // The hull wall beside the hatch belongs to the engine room, behind the battery.
      lockButton: [3, -4.5, "fore"],
      hallButton: [3.5, -1],
      hallNormal: "port",
    },
  }),
  markings: { name: "JACKAL", number: "RJ-13", emblem: "skull" },
});
