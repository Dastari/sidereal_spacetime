/**
 * The Lumen: a round bow of glass, a garden you walk through on the way to the helm, and one line of
 * sight from the turning reactor to the stars (wiki `Ships/Ship Layouts`, chosen by the owner on
 * 2026-12-24). In `SHIP_PLANS` until its outside is built.
 */
import type { ShipPrefabDocumentV1 } from "../ship-prefab";
import {
  arcTile,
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
  prefab,
  rectTiles,
  room,
  spotLight,
  top,
  volume,
} from "./builders";

const locker = "shipyard.equipment.wall-locker";

export const LUMEN_PLAN: ShipPrefabDocumentV1 = prefab({
  id: "au.s.lumen-plan",
  revision: 3,
  name: "Lumen",
  description:
    "Seedling scout: a round bow of glass and a garden you walk through on the way to the helm.",
  faction: "Aurelian Synod",
  theme: "aurelian",
  sizeClass: "S",
  role: "Scout",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      [
        ...rectTiles(0, -4, 11, 4),
        arcTile(11, 0, 4, "ne"),
        arcTile(11, -4, 4, "se"),
      ],
      { logo: true },
    ),
    volume("fin-p", "plate", "wing", [
      ...rectTiles(0, 4, 3, 6),
      arcTile(3, 4, 2, "ne"),
    ]),
    volume("fin-s", "plate", "wing", [
      ...rectTiles(0, -6, 3, -4),
      arcTile(3, -6, 2, "se"),
    ]),
  ],
  rooms: furnished(
    [
      room("eng", "RESONATOR", "engineering", [0, -4, 4, 4]),
      {
        ...room("store", "STORE", "cargo", [4, -4, 6, -1]),
        cargoGrid: [4, -2, 6, -1] as [number, number, number, number],
      },
      room("lock", "AIRLOCK", "airlock", [6, -4, 9, -1]),
      room("wash", "WASHROOM", "corridor", [4, 2, 6, 4]),
      room("entry", "ENTRY", "corridor", [4, -1, 6, 2]),
      room("sanctum", "SANCTUM", "quarters", [6, -1, 9, 4]),
      room("garden", "GARDEN", "hydro", [9, -4, 11, 4]),
      room("crown", "CROWN", "bridge", [11, -4, 15, 4]),
    ],
    { wash: { use: "washroom" }, store: { lamp: "warm" } },
  ),
  edges: [
    // A field, not a leaf: from the bed you see the core turn, from the helm the garden behind you.
    door("d-eng", [4, -1], [4, 1], "door.forcefield"),
    door("d-crown", [11, -1], [11, 1], "door.forcefield"),
    // The lock opens into the cabin, the store and the garden, so nothing aboard is a dead end.
    door("d-store", [4, -3], [4, -2], "door.blast"),
    door("d-store-lock", [6, -3], [6, -2], "door.airlock"),
    door("d-lock", [7, -1], [9, -1], "door.airlock"),
    door("d-lock-garden", [9, -4], [9, -3], "door.airlock"),
    edge("o-sanctum", [6, -1], [6, 2], "open"),
    door("d-wash", [4, 2], [5, 2]),
    door("d-garden", [9, -1], [9, 1], "door.sliding"),
    edge("w-crown-s", [11, -4], [11, -1], "wall.glazed"),
    edge("w-crown-p", [11, 1], [11, 4], "wall.glazed"),
    edge("canopy-bow", [11, -4], [11, 4], "canopy"),
  ],
  mounts: [
    opening("lock-outer", "airlock.exterior.md", "starboard", [8, -4]),
    ...[-2.5, 0, 2.5].map((y, i) =>
      face(`drive-${i}`, "resonance-drive.aurelian.md", "aft", [0, y]),
    ),
    face("rcs-stern-s", "rcs.md", "starboard", [0.5, -6]),
    face("rcs-stern-p", "rcs.md", "port", [0.5, 6]),
    face("rcs-bow-s", "rcs.md", "starboard", [9.5, -4]),
    face("rcs-bow-p", "rcs.md", "port", [9.5, 4]),
    top("rad-a", "radiator.md", [1, 2]),
    top("rad-b", "radiator.md", [1, -4]),
    top("rad-c", "radiator.sm", [1, -0.5]),
    module("reactor", "reactor.md", [0, -1.5], "port"),
    module("coolant", "coolant-pump.md", [0, -4], "port"),
    module("life", "life-support.sm", [0, 3], "starboard"),
    module("capacitor", "capacitor.sm", [1, 3], "starboard"),
    module("fuel", "fuel-tank.sm", [4, -4], "port"),
    module("battery", "battery.sm", [5, -4], "port"),
    module("core", "computer-core.sm", [2, 3], "starboard"),
    module("bunk", "crew-bunk.sm", [7, 3], "starboard"),
    module("garden-p", "hydroponics.sm", [9, 1], "fore"),
    module("garden-s", "hydroponics.sm", [9, -3], "fore"),
    module("helm", "console.navigation.sm", [13, -0.5]),
    ...frontLights("sm", [10.5, 4], [10.5, -4]),
    spotLight("sm", [10, -1]),
  ],
  armed: [
    armed("plasma", "fixed", "MD", [4, -1], "fore", "plasma-turret.md"),
    armed("sensor", "turret", "MD", [6, 2], "fore", "sensor-dish.sm"),
  ],
  fixtures: [
    fixture("locker-b", locker, [5.05, 1.3], "starboard"),
    // The suits hang where one goes out.
    fixture("suits", "cabin.locker.suit", [8.3, -2.8], "aft"),
    fixture("shower", "cabin.shower", [4.2, 2.95], "starboard"),
    fixture("toilet", "cabin.toilet", [5.15, 3.1], "starboard"),
    fixture("basin", "cabin.basin", [5.3, 2.2], "aft"),
    // One eats on the floor here. The place beside the bunk stays free: people wake there.
    fixture("table", "cabin.low-table.1", [6.25, 1.95], "aft"),
    fixture("cushion-a", "cabin.cushion", [6.2, 1.35], "port"),
    fixture("cushion-b", "cabin.cushion", [6.8, 1.35], "port"),
    fixture("galley", "cabin.galley", [8.15, 1], "aft"),
    fixture("locker", locker, [9.2, 3.05], "fore"),
    // To look at the stars from.
    fixture("bench-p", "cabin.bench.2", [11.2, 1], "fore"),
    fixture("bench-s", "cabin.bench.2", [11.2, -3], "fore"),
    fixture("telescope", "cabin.telescope", [12.3, -2.9], "fore"),
    fixture("chair", "shipyard.equipment.pilot-seat", [12, -0.5], "fore"),
  ],
  wakeBeside: "bunk",
  logic: lockLogic({
    lock: {
      inner: ["d-lock", "d-store-lock", "d-lock-garden"],
      outer: "lock-outer",
      normal: "starboard",
      hullButton: [6.5, -4],
      lockButton: [6, -3.5, "fore"],
      hallButton: [6.5, -1],
      hallNormal: "port",
    },
  }),
  markings: { name: "LUMEN", number: "AS-03", emblem: "sun" },
});
