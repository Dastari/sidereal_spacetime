import {
  commandPost,
  door,
  edge,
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

/** One unfolding module. The aft collar and its interlock stay together as the owner extends the deck. */
export const STATION_CORE_PLAN = prefab({
  id: "ind.s.station-core",
  name: "Station core",
  faction: "Industrial",
  theme: "industrial",
  sizeClass: "S",
  role: "Station",
  station: true,
  description:
    "A sealed workshop with its own air, solar power and docking collar.",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      polygonTiles([
        [0, -3],
        [4, -3],
        [5, -4],
        [13, -4],
        [14, -3],
        [14, 3],
        [13, 4],
        [5, 4],
        [4, 3],
        [0, 3],
      ]),
    ),
  ],
  rooms: furnished(
    [
      room("dock", "LOCK", "airlock", [0, -3, 4, 3]),
      {
        ...room("workshop", "WORKSHOP", "cargo", [4, -3, 8, 3]),
        cargoGrid: [5, -3, 8, -1],
      },
      room("control", "BUILD CONTROL", "bridge", [8, -3, 14, 3]),
    ],
    { workshop: { lamp: "warm" } },
  ),
  edges: [
    edge("o-control", [8, -3], [8, 3], "open"),
    door("d-dock", [4, -1], [4, 1], "door.airlock"),
  ],
  mounts: [
    opening("dock-outer", "airlock.exterior.md", "aft", [0, 0]),
    top("solar-a", "solar-array.md", [5, -3]),
    top("solar-b", "solar-array.md", [5, 1]),
    top("solar-c", "solar-array.md", [8, -3]),
    top("solar-d", "solar-array.md", [8, 1]),
    top("rad", "radiator.md", [1, 1]),
    module("battery", "battery.md", [4, 1], "starboard"),
    module("life", "life-support.md", [6, 2], "starboard"),
    module("oxygen", "oxygen-tank.md", [8, 2], "starboard"),
    // Without a pump its radiator cools nothing, and no machine could be set up.
    module("pump", "coolant-pump.sm", [10, 2], "starboard"),
    module("core", "computer-core.md", [8, -3], "port"),
    module("helm", "console.navigation.sm", [12, -0.5]),
  ],
  armed: [],
  fixtures: [
    ...commandPost([12, -0.5]),
    fixture("chair", "shipyard.equipment.pilot-seat", [11, -0.5], "fore"),
  ],
  logic: lockLogic({
    dock: {
      inner: "d-dock",
      outer: "dock-outer",
      normal: "aft",
      hullButton: [0, 1.5],
      hallButton: [4, 1.5],
      hallNormal: "fore",
    },
  }),
  markings: { name: "STATION CORE", number: "01", emblem: "planet" },
});
