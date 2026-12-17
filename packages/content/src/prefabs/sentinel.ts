import {
  armed,
  face,
  module,
  polygonTiles,
  prefab,
  room,
  top,
  volume,
} from "./builders";

/**
 * Standalone range emplacement. The four cardinal rings surround an omnidirectional
 * scanner, with radiator banks between the firing positions. The sealed service
 * deck has an unoccupied maintenance helm and station-keeping jets to qualify
 * for the common flight compiler. No main drive or crew access is fitted.
 */
export const FED_SENTINEL = prefab({
  id: "fed.s.sentinel",
  name: "Sentinel",
  description:
    "Federation orbital sentry. Four twin autocannons guard a sealed, autonomous fire-control station.",
  faction: "Federation",
  role: "Gun platform",
  theme: "federation",
  sizeClass: "S",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      polygonTiles([
        [0, 3],
        [3, 0],
        [7, 0],
        [10, 3],
        [10, 7],
        [7, 10],
        [3, 10],
        [0, 7],
      ]),
      { logo: true },
    ),
  ],
  rooms: [room("control", "CONTROL", "bridge", [0, 0, 10, 10])],
  mounts: [
    face("rcs-s", "rcs.sm", "starboard", [5, 0]),
    face("rcs-p", "rcs.sm", "port", [5, 10]),
    top("rad-ne", "radiator.sm", [7, 2]),
    top("rad-nw", "radiator.sm", [7, 7]),
    top("rad-se", "radiator.sm", [2, 2]),
    top("rad-sw", "radiator.sm", [2, 7]),
    module("reactor", "reactor.sm", [0.5, 4], "fore"),
    module("fuel", "fuel-tank.md", [2, 1.5], "port"),
    module("battery", "battery.sm", [2, 6.5], "starboard"),
    module("coolant", "coolant-pump.md", [3, 7], "starboard"),
    module("ammo-s", "magazine.ballistic.md", [4, 1], "port"),
    module("ammo-p", "magazine.ballistic.md", [4, 8], "starboard"),
    module("core", "computer-core.md", [6.5, 2], "port"),
    module("life", "life-support.sm", [6.5, 7], "starboard"),
    module("helm", "console.navigation.sm", [7.5, 4.5], "fore"),
  ],
  armed: [
    armed("turret-n", "turret", "MD", [7.5, 4], "fore", "autocannon.sm"),
    armed("turret-s", "turret", "MD", [0.5, 4], "aft", "autocannon.sm"),
    armed("turret-e", "turret", "MD", [4, 0.5], "starboard", "autocannon.sm"),
    armed("turret-w", "turret", "MD", [4, 7.5], "port", "autocannon.sm"),
    armed("sensor", "fixed", "SM", [4.5, 4.5], "fore", "scanner-mast.sm"),
  ],
  markings: { name: "SENTINEL", number: "OC-04", emblem: "planet" },
});
