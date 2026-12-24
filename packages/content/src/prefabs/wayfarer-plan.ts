/**
 * The one Wayfarer that takes the place of the two today: people live on the port side and work on
 * the starboard side of one straight way (wiki `Ships/Ship Layouts`). The owner chose this plan on
 * 2026-12-24. Until its outside is built it resolves by id only: no list of ships to build, buy or
 * start with has it.
 */
import type { ShipPrefabDocumentV1 } from "../ship-prefab";
import type { Pt } from "../construction-grammar";
import {
  armed,
  door,
  edge,
  face,
  fixture,
  lockLogic,
  module,
  opening,
  polygonTiles,
  prefab,
  room,
  top,
  volume,
  furnished,
} from "./builders";

/** Starboard half of the outline from the stern forward; port mirrors it. */
const SIDE: Pt[] = [
  [0, -8],
  [4, -8],
  [6, -6],
  [13, -6],
  [15, -8],
  [19, -8],
  [21, -6],
  [23, -5],
  [26, -5],
  [29, -2],
];
const OUTLINE: Pt[] = [...SIDE, ...SIDE.map(([x, y]): Pt => [x, -y]).reverse()];

const bed = "crew-bunk.sm",
  locker = "shipyard.equipment.wall-locker",
  sofa = "shipyard.equipment.lounge-sofa",
  table = "pale-studless.table.standard";

export const WAYFARER_PLAN: ShipPrefabDocumentV1 = prefab({
  id: "fed.m.wayfarer-plan",
  name: "Wayfarer",
  description:
    "Explorer for long journeys: a glass nose, a lounge with a view and a workshop, for a crew of five.",
  faction: "Federation",
  theme: "federation",
  sizeClass: "M",
  role: "Explorer",
  volumes: [
    volume("hull", "hull", "deck", polygonTiles(OUTLINE), { spine: true }),
  ],
  rooms: [
    ...furnished(
      [
        room("eng", "MACHINE ROOM", "engineering", [1, -6, 6, 6]),
        room("way", "AFT WAY", "corridor", [6, -1, 15, 1]),
        room("commons", "COMMONS", "corridor", [15, -1, 21, 1]),
        room("fore", "FORE WAY", "corridor", [21, -1, 24, 1]),
        room("bridge", "BRIDGE", "bridge", [24, -5, 29, 5]),
        // Starboard, the working side.
        {
          ...room("hold", "HOLD", "cargo", [6, -6, 12, -1]),
          // Crates stand here, clear of the hatch and of the three doors.
          cargoGrid: [6.5, -5, 11.5, -3] as [number, number, number, number],
        },
        room("shop", "WORKSHOP", "workshop", [12, -5, 15, -1]),
        room("lock", "AIRLOCK", "airlock", [15, -8, 18, -5]),
        room("suit", "SUIT BAY", "corridor", [15, -5, 18, -1]),
        room("galley", "GALLEY", "galley", [18, -5, 21, -1]),
        room("sick", "SICKBAY", "medbay", [21, -4, 24, -1]),
        // Port, the living side. The washroom keeps the machines away from the beds.
        room("wash", "WASHROOM", "corridor", [6, 1, 8, 5]),
        room("bunks", "CREW CABIN", "quarters", [8, 1, 12, 5]),
        room("plants", "PLANT ROOM", "hydro", [12, 1, 15, 5]),
        room("lounge", "LOUNGE", "lounge", [15, 1, 21, 8]),
      ],
      {
        wash: { use: "washroom" },
        suit: { use: "suits" },
        bunks: { tone: "secondary" },
      },
    ),
    // The room type still gives the captain a bed and a desk.
    {
      ...room("captain", "CAPTAIN", "quarters", [21, 1, 24, 4]),
      finish: { tone: "primary" },
    },
  ],
  edges: [
    // Pressure doors make three sections of the way.
    // The reactor lies across the way: its turning core shows through the glass beside the door.
    door("d-eng", [6, -1], [6, 0], "door.blast"),
    edge("w-eng", [6, 0], [6, 1], "window"),
    door("d-way", [15, -1], [15, 1], "door.blast"),
    door("d-fore", [21, -1], [21, 1], "door.blast"),
    door("d-bridge", [24, -1], [24, 1], "door.sliding"),
    // The hold is the cargo lock: its hatch shuts all three.
    door("cargo-inner", [8, -1], [10, -1], "door.blast"),
    door("d-eng-hold", [6, -3], [6, -1], "door.blast"),
    door("d-hold-shop", [12, -3], [12, -1], "door.blast"),
    // Second way forward on the working side.
    door("d-shop", [12, -1], [14, -1]),
    door("d-shop-suit", [15, -3], [15, -1], "door.airlock"),
    door("personnel-inner", [16, -5], [18, -5], "door.airlock"),
    door("d-suit", [16, -1], [18, -1], "door.sliding"),
    door("d-sick", [21, -1], [23, -1], "door.sliding"),
    // Second way forward on the living side: cabin, plants, lounge.
    door("d-wash", [6, 1], [7, 1]),
    door("d-bunks", [8, 1], [9, 1]),
    door("d-bunks-plants", [12, 2], [12, 3]),
    door("d-plants", [15, 1], [15, 2]),
    door("d-captain", [21, 1], [22, 1]),
    edge("o-lounge", [15, 1], [21, 1], "open"),
    edge("o-galley", [18, -1], [21, -1], "open"),
    edge("w-way", [12, 1], [15, 1], "window"),
    edge("w-lounge", [15, 2], [15, 5], "window"),
    edge("canopy-nose", [26, -5], [26, 5], "canopy"),
    edge("canopy-bay", [21, 6], [15, 8], "canopy"),
  ],
  mounts: [
    opening("personnel-outer", "airlock.exterior.md", "starboard", [17, -8]),
    opening("cargo-outer", "cargo-door.4m", "starboard", [9, -6]),
    face("main-p", "ion-drive.lg", "aft", [0, 6.5]),
    face("main-s", "ion-drive.lg", "aft", [0, -6.5]),
    face("boost-p", "thrust-block.lg", "aft", [0, 2]),
    face("boost-s", "thrust-block.lg", "aft", [0, -2]),
    face("rcs-stern-s", "rcs.md", "starboard", [1.5, -8]),
    face("rcs-stern-p", "rcs.md", "port", [1.5, 8]),
    face("rcs-bow-s", "rcs.md", "starboard", [23.5, -5]),
    face("rcs-bow-p", "rcs.md", "port", [23.5, 5]),
    top("rad-a", "radiator.lg", [1, 3]),
    top("rad-b", "radiator.lg", [1, -6]),
    top("rad-c", "radiator.md", [4, 0]),
    top("rad-d", "radiator.md", [4, -2]),
    top("shield-a", "shield-emitter.sm", [11, 4]),
    top("shield-b", "shield-emitter.sm", [13, -5]),
    top("tractor", "tractor-projector.sm", [9, -5]),
    module("reactor", "reactor.lg", [1, -2], "port"),
    module("fuel", "fuel-tank.lg", [1, -6]),
    module("shield", "shield-generator.md", [1, 4], "starboard"),
    module("battery", "battery.md", [3, 4], "starboard"),
    module("coolant", "coolant-pump.lg", [4, -6], "fore"),
    module("coolant-b", "coolant-pump.md", [4, -4], "fore"),
    module("engineer", "console.engineering.sm", [4, 5], "port"),
    module("life", "life-support.md", [12, 4], "starboard"),
    module("oxygen", "oxygen-tank.sm", [12, 3], "fore"),
    module("plants-a", "hydroponics.sm", [14, 3], "aft"),
    module("plants-b", "hydroponics.sm", [20, 3], "aft"),
    module("bunk-a", bed, [8, 4], "starboard"),
    module("bunk-b", bed, [10, 4], "starboard"),
    module("ammo", "magazine.ballistic.sm", [14, -5], "port"),
    module("helm", "console.navigation.sm", [27, -0.5]),
    module("sensors", "console.sensor.sm", [26.5, 1.5]),
    module("fire", "console.fire-control.sm", [26.5, -2.5]),
    module("command", "console.command.sm", [25, 2.5]),
    module("core", "computer-core.md", [24, -4], "port"),
  ],
  armed: [
    armed("gun", "turret", "LG", [7, -1.5], "fore", "autocannon.md"),
    armed("defense", "turret", "MD", [22, -1], "fore", "point-defense.sm"),
    armed("sensor", "fixed", "MD", [19, -1], "fore", "sensor-dish.md"),
    armed("scanner", "fixed", "SM", [22, 2], "fore", "scanner-mast.sm"),
  ],
  fixtures: [
    fixture(
      "bench",
      "pale-studless.console.standard",
      [12.2, -4.8],
      "starboard",
    ),
    fixture("tools", locker, [14.3, -3.9], "aft"),
    ...[-4.2, -3.4, -2.6].map((y, i) =>
      fixture(`suits-${i}`, locker, [17.3, y], "aft"),
    ),
    ...[18.2, 18.95, 19.7].map((x, i) =>
      fixture(
        `kitchen-${i}`,
        "pale-studless.kitchen.standard",
        [x, -4.8],
        "port",
      ),
    ),
    fixture("counter", table, [19.3, -2.9], "port"),
    fixture("sofa-long", sofa, [15.2, 5.3], "fore"),
    fixture("sofa-short", sofa, [16.9, 3.6], "port"),
    fixture("table-a", table, [16.6, 1.6], "port"),
    fixture("table-b", table, [18.1, 1.6], "port"),
    fixture("locker-a", locker, [8.2, 1.9], "fore"),
    fixture("locker-b", locker, [8.2, 2.7], "fore"),
    fixture("desk", table, [9.8, 1.2], "port"),
    fixture("sickbed", "shipyard.equipment.medical-bed", [21.3, -3.8], "port"),
    fixture("arms", locker, [24.2, 3.75], "fore"),
  ],
  wakeBeside: "bunk-b",
  logic: lockLogic({
    personnel: {
      inner: "personnel-inner",
      outer: "personnel-outer",
      normal: "starboard",
      hullButton: [15.5, -8],
      hallButton: [15.5, -5],
      hallNormal: "port",
    },
    cargo: {
      inner: ["cargo-inner", "d-eng-hold", "d-hold-shop"],
      outer: "cargo-outer",
      normal: "starboard",
      hullButton: [11.5, -6],
      hallButton: [10.5, -1],
      hallNormal: "port",
    },
  }),
  markings: { name: "WAYFARER", number: "WF-01", emblem: "planet" },
});
