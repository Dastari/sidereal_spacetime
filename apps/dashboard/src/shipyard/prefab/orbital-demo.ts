import { withBow } from "@sidereal/content/bow-profiles";
import {
  door,
  edge,
  face,
  module as equipment,
  opening,
  polygonTiles,
  prefab,
  room,
  top,
  volume,
} from "@sidereal/content/prefabs/builders";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";

/** An editable local study. The live Wayfarer has a separate authored gameplay profile. */
export function orbitalDemo(): ShipPrefabDocumentV1 {
  // The shoulder transitions to one-metre chamfers before the three sloped roof
  // bands. Adjacent sloped tiles therefore share identical socket heights.
  const keel = polygonTiles([
    [0, 1],
    [1, 0],
    [25, 0],
    [27, 1],
    [28, 1],
    [31, 4],
    [31, 6],
    [28, 9],
    [27, 9],
    [25, 10],
    [1, 10],
    [0, 9],
  ]).map((t) => (t.x >= 28 ? withBow(t, (t.x - 27) as 1 | 2 | 3) : t));
  // The bridge ends at the first pitched keel tile. Its two-to-one swept
  // sides and short corner returns leave a continuous rake into the prow.
  const upper = polygonTiles([
    [3, 3],
    [4, 2],
    [6, 1],
    [23, 1],
    [27, 3],
    [28, 4],
    [28, 6],
    [27, 7],
    [23, 9],
    [6, 9],
    [4, 8],
    [3, 7],
  ]);
  // Both passages open into the same clear landing, leaving room for vertical access.
  const passage = (prefix: string, aft: number, fore: number) => [
    room(prefix + "-aft", "AFT", "corridor", [aft, 4, 13, 6]),
    room(prefix + "-landing", "LIFT", "corridor", [13, 3, 17, 7]),
    room(prefix + "-fore", "FORE", "corridor", [17, 4, fore, 6]),
  ];
  const access = (prefix: string, aft: number, fore: number) => [
    door(prefix + "-aft-door", [aft, 4], [aft, 6], "door.sliding"),
    edge(prefix + "-aft-passage", [13, 4], [13, 6], "open"),
    edge(prefix + "-fore-passage", [17, 4], [17, 6], "open"),
    door(prefix + "-fore-door", [fore, 4], [fore, 6], "door.sliding"),
    door(prefix + "-south-door", [14, 3], [16, 3]),
    door(prefix + "-north-door", [14, 7], [16, 7]),
  ];
  const habitat = prefab({
    id: "local.l.wayfarer-study",
    name: "Wayfarer",
    description:
      "Two-deck concept with a glazed pilot house, crew habitat and inset operations deck.",
    faction: "Federation",
    role: "Explorer",
    theme: "federation",
    sizeClass: "L",
    volumes: [
      volume("keel", "hull", "deck", keel, { spine: false, logo: true }),
    ],
    rooms: [
      ...passage("habitat", 5, 25),
      room("drive", "DRIVE", "engineering", [0, 0, 5, 10]),
      room("hold", "HOLD", "cargo", [5, 0, 9, 4]),
      room("utility", "UTILITY", "workshop", [9, 0, 13, 4]),
      room("stores", "STORES", "cargo", [13, 0, 17, 3]),
      room("garden", "GARDEN", "hydro", [17, 0, 21, 4]),
      room("lock", "AIRLOCK", "airlock", [21, 0, 25, 4]),
      room("cabin-a", "CABIN A", "quarters", [5, 6, 9, 10]),
      room("cabin-b", "CABIN B", "quarters", [9, 6, 13, 10]),
      room("galley", "GALLEY", "galley", [13, 7, 17, 10]),
      room("lounge", "LOUNGE", "lounge", [17, 6, 25, 10]),
      room("helm", "HELM", "bridge", [25, 0, 31, 10]),
    ],
    edges: [
      ...access("habitat", 5, 25),
      door("hold-door", [6, 4], [8, 4]),
      door("utility-door", [10, 4], [12, 4]),
      door("garden-door", [18, 4], [20, 4]),
      door("lock-door", [22, 4], [24, 4], "door.airlock"),
      door("a-door", [6, 6], [8, 6]),
      door("b-door", [10, 6], [12, 6]),
      door("lounge-door", [20, 6], [22, 6], "door.sliding"),
      edge("lounge-glass-a", [18, 6], [20, 6], "wall.glazed"),
      edge("lounge-glass-b", [22, 6], [24, 6], "wall.glazed"),
      edge("helm-glass-s", [25, 1], [25, 3], "window"),
      edge("helm-glass-p", [25, 7], [25, 9], "window"),
    ],
    mounts: [
      face("drive-s", "ion-drive.lg", "aft", [0, 2.5]),
      face("drive-p", "ion-drive.lg", "aft", [0, 7.5]),
      face("rcs-s", "rcs.sm", "aft", [0, 4.5]),
      face("rcs-p", "rcs.sm", "aft", [0, 5.5]),
      ...[1, 3, 5, 7].map((y) => top(`radiator-${y}`, "radiator.md", [0.5, y])),
      equipment("cooling", "coolant-pump.md", [4, 1], "fore"),
      equipment("pump", "coolant-pump.sm", [4, 2], "fore"),
      opening("suit-hatch", "airlock.exterior.md", "starboard", [23, 0]),
      opening("cargo-hatch", "cargo-door.2m", "starboard", [7, 0]),
      equipment("pilot", "console.navigation.sm", [27, 4.5], "fore"),
      equipment("nav", "console.command.sm", [26, 2], "fore"),
      equipment("science", "console.sensor.sm", [26, 7], "fore"),
      equipment("reactor", "reactor.lg", [1, 3], "fore"),
      equipment("life", "life-support.md", [2, 1], "fore"),
      equipment("fuel", "fuel-tank.md", [1, 7], "fore"),
    ],
    armed: [],
    markings: { name: "WAYFARER", number: "WF-01", emblem: "planet" },
  });
  const operations = [
    ...passage("ops", 6, 20),
    room("freight", "FREIGHT", "cargo", [3, 1, 6, 9]),
    room("fabrication", "FAB", "workshop", [6, 1, 10, 4]),
    room("comms", "COMMS", "engineering", [10, 1, 13, 4]),
    room("infirmary", "MEDBAY", "medbay", [13, 1, 17, 3]),
    room("sensors", "SENSORS", "workshop", [17, 1, 20, 4]),
    room("power", "POWER", "engineering", [6, 6, 13, 9]),
    room("research", "LAB", "hydro", [13, 7, 17, 9]),
    room("analysis", "ANALYSIS", "workshop", [17, 6, 20, 9]),
    room("control", "COMMAND", "bridge", [20, 1, 28, 9]),
  ];
  const edges = [
    ...access("ops", 6, 20),
    door("fab-door", [7, 4], [9, 4]),
    door("comms-door", [10, 4], [12, 4]),
    door("sensor-door", [17, 4], [19, 4]),
    door("power-door", [9, 6], [11, 6], "door.sliding"),
    door("analysis-door", [17, 6], [19, 6]),
    edge("power-glass", [7, 6], [9, 6], "wall.glazed"),
    edge("control-glass-s", [20, 2], [20, 4], "window"),
    edge("control-glass-p", [20, 6], [20, 8], "window"),
    edge("observation", [23, 1], [23, 9], "canopy"),
  ];
  return {
    ...habitat,
    decks: [
      { index: 0, name: "Habitat" },
      { index: 1, name: "Operations" },
    ],
    volumes: [
      ...habitat.volumes,
      {
        ...volume("operations", "hull", "deck", upper, {
          spine: true,
          logo: false,
        }),
        deck: 1,
      },
    ],
    rooms: [...habitat.rooms, ...operations.map((r) => ({ ...r, deck: 1 }))],
    edges: [...habitat.edges, ...edges.map((e) => ({ ...e, deck: 1 }))],
  };
}
