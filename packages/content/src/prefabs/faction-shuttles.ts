/**
 * Shuttles of the other factions (#1036, wiki `Ships/Ship Layouts` sheet N, approved by the owner on
 * 2026-12-25). Each keeps the idea of the Curlew: one seat, a lock with a sealed door to either side,
 * and a small machine room with the small reactor. Hull and cockpit follow the ships of the faction.
 * Only an operator issues them: no price and no shop yet.
 */
import type { Pt } from "../construction-grammar";
import type {
  PrefabMount,
  PrefabRoom,
  ShipPrefabDocumentV1,
} from "../ship-prefab";
import {
  arcTile,
  armed,
  door,
  edge,
  face,
  fixture,
  frontLights,
  roofFrontLights,
  furnished,
  lockControls,
  module,
  opening,
  polygonTiles,
  prefab,
  rectTiles,
  room,
  spotLight,
  top,
  volume,
} from "./builders";

type Prefab = Parameters<typeof prefab>[0];
type Lock = Parameters<typeof lockControls>[1];
const shuttle = ({
  lock,
  rooms,
  ...rest
}: Omit<Prefab, "sizeClass" | "role" | "logic"> & {
  lock: Omit<Lock, "inner" | "outer" | "normal">;
}): ShipPrefabDocumentV1 =>
  prefab({
    ...rest,
    sizeClass: "S",
    role: "Shuttle",
    rooms: furnished(rooms, {}),
    logic: lockControls("personnel", {
      inner: ["personnel-inner", "d-engine"],
      outer: "personnel-outer",
      normal: "starboard",
      ...lock,
    }),
  });
const plate = (id: string, outline: Pt[]) =>
  volume(id, "plate", "wing", polygonTiles(outline));
/** The two sealed doors of the lock, which lies between x 3 and 5. */
const lockDoors = (
  engine: readonly [number, number],
  bridge: readonly [number, number],
) => [
  door("d-engine", [3, engine[0]], [3, engine[1]], "door.airlock"),
  door("personnel-inner", [5, bridge[0]], [5, bridge[1]], "door.airlock"),
];
/** A lock with a place for one crate, away from the hatch: the gun loads from it. */
const loadingLock = (
  label: string,
  rect: PrefabRoom["rect"],
  cargoGrid: PrefabRoom["rect"],
): PrefabRoom => ({ ...room("lock", label, "cargo", rect), cargoGrid });
const hatch = (y: number) =>
  opening("personnel-outer", "airlock.exterior.md", "starboard", [4, y]);
/** Four small thrusters: x, starboard and port, at the stern and at the bow. */
const thrusters = (
  [x, s, p]: readonly [number, number, number],
  [u, t, q]: readonly [number, number, number],
): PrefabMount[] => [
  face("rcs-stern-s", "rcs.sm", "starboard", [x, s]),
  face("rcs-stern-p", "rcs.sm", "port", [x, p]),
  face("rcs-bow-s", "rcs.sm", "starboard", [u, t]),
  face("rcs-bow-p", "rcs.sm", "port", [u, q]),
];
const suits = (y: number) =>
  fixture("suits", "shipyard.equipment.wall-locker", [4.05, y], "starboard");
const chair = (y: number) =>
  fixture("chair", "shipyard.equipment.pilot-seat", [6, y], "fore");

export const LIGONG_PLAN = shuttle({
  id: "au.s.shuttle-plan",
  revision: 2,
  name: "Ligong",
  description:
    "A dome of glass with one seat and a bed of plants, a lock and a small machine room.",
  faction: "Aurelian Synod",
  theme: "aurelian",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      [
        ...rectTiles(0, 0, 7, 4),
        arcTile(7, 2, 2, "ne"),
        arcTile(7, 0, 2, "se"),
      ],
      { spine: false, logo: true },
    ),
    volume("fin-p", "plate", "wing", [
      ...rectTiles(0, 4, 1, 5),
      arcTile(1, 4, 1, "ne"),
    ]),
    volume("fin-s", "plate", "wing", [
      ...rectTiles(0, -1, 1, 0),
      arcTile(1, -1, 1, "se"),
    ]),
  ],
  rooms: [
    room("eng", "RESONATOR", "engineering", [0, 0, 3, 4]),
    room("lock", "AIRLOCK", "airlock", [3, 0, 5, 4]),
    room("bridge", "CROWN", "cockpit", [5, 0, 9, 4]),
  ],
  edges: [
    ...lockDoors([1, 3], [1, 2]),
    edge("canopy-bow", [7, 0], [7, 4], "canopy"),
  ],
  mounts: [
    hatch(0),
    face("main", "resonance-drive.aurelian.sm", "aft", [0, 2]),
    ...thrusters([0.5, -1, 5], [5.5, 0, 4]),
    top("rad-a", "radiator.sm", [1, 0]),
    top("rad-b", "radiator.sm", [1, 3]),
    top("rad-c", "radiator.sm", [1, 1.5]),
    module("reactor", "reactor.sm", [0, 0], "port"),
    module("fuel", "fuel-tank.sm", [0, 3], "starboard"),
    module("coolant", "coolant-pump.sm", [1, 3], "starboard"),
    module("battery", "battery.sm", [2, 3], "starboard"),
    module("life", "life-support.sm", [5, 0], "port"),
    module("core", "computer-core.sm", [6, 0], "port"),
    module("garden", "hydroponics.sm", [5, 3], "starboard"),
    module("helm", "console.navigation.sm", [7, 1.5]),
    ...frontLights("sm", [6.5, 4], [6.5, 0]),
    spotLight("sm", [6, 1]),
  ],
  armed: [armed("gun", "fixed", "SM", [4, 1.5], "fore", "laser-cannon.sm")],
  fixtures: [suits(3.05), chair(1.5)],
  lock: {
    hullButton: [2.5, 0],
    lockButton: [5, 2.5, "aft"],
    hallButton: [5, 2.5],
    hallNormal: "fore",
    secondHallButton: [3, 0.5, "aft"],
  },
  markings: { name: "LIGONG", number: "AS-31", emblem: "sun" },
});

export const CLOY_PLAN = shuttle({
  id: "rj.s.shuttle-plan",
  revision: 3,
  name: "Cloy",
  description:
    "Two engines that do not match, a lock that sticks out for loading, and one seat off to the side.",
  faction: "Riftjack",
  theme: "riftjack",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      polygonTiles([
        [0, 0],
        [1, 0],
        [2, -1],
        [5, -1],
        [6, 0],
        [7, 0],
        [8, 1],
        [8, 2],
        [7, 3],
        [0, 3],
      ]),
      { spine: false, logo: true },
    ),
    plate("armour-p", [
      [1, 3],
      [6, 3],
      [5, 4],
      [1, 4],
    ]),
  ],
  rooms: [
    room("eng", "ENGINE", "engineering", [0, -1, 3, 3]),
    loadingLock("LOADING LOCK", [3, -1, 5, 3], [3, 2, 4, 3]),
    room("bridge", "CAB", "cockpit", [5, -1, 8, 3]),
  ],
  edges: [
    ...lockDoors([1, 2], [1, 2]),
    edge("canopy-bow", [7, 0], [7, 3], "canopy"),
  ],
  mounts: [
    hatch(-1),
    face("main-s", "ion-drive.salvaged.sm", "aft", [0, 0.5]),
    face("main-p", "thrust-block.sm", "aft", [0, 2.5]),
    ...thrusters([0.5, 0, 3], [6.5, 0, 3]),
    top("rad-a", "radiator.sm", [0, 0]),
    top("rad-b", "radiator.sm", [0, 2]),
    top("rad-c", "radiator.sm", [2, 2]),
    module("reactor", "reactor.sm", [0, 0], "fore"),
    module("fuel", "fuel-tank.sm", [2, -1], "port"),
    module("battery", "battery.md", [0, 2], "fore"),
    module("life", "life-support.sm", [5, 0], "port"),
    module("coolant", "coolant-pump.sm", [5, 2], "starboard"),
    module("core", "computer-core.sm", [6, 2], "starboard"),
    module("helm", "console.navigation.sm", [7, 1]),
    ...roofFrontLights("sm", [5, 1.5], [5, 0]),
    spotLight("sm", [6, 0]),
  ],
  armed: [armed("gun", "fixed", "SM", [4, 0], "fore", "flak-cannon.sm")],
  fixtures: [suits(2.05), chair(1)],
  lock: {
    hullButton: [2.5, -1],
    lockButton: [3, 0.5, "fore"],
    hallButton: [6.5, 0],
    hallNormal: "port",
    secondHallButton: [3, 2.5, "aft"],
  },
  markings: { name: "CLOY", number: "RJ-31", emblem: "skull" },
});

export const PROVOST_PLAN = shuttle({
  id: "cw.s.shuttle-plan",
  revision: 3,
  name: "Provost",
  description:
    "Two engines, two guns, one officer, and room in the lock for whoever is picked up.",
  faction: "Common Watch",
  theme: "security",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      polygonTiles([
        [0, 0],
        [6, 0],
        [8, 1],
        [8, 3],
        [6, 4],
        [0, 4],
      ]),
      { spine: true, logo: true },
    ),
    plate("wing-s", [
      [0, -1],
      [1, -1],
      [2, 0],
      [0, 0],
    ]),
    plate("wing-p", [
      [0, 4],
      [2, 4],
      [1, 5],
      [0, 5],
    ]),
  ],
  rooms: [
    room("eng", "MACHINE ROOM", "engineering", [0, 0, 3, 4]),
    loadingLock("AIRLOCK", [3, 0, 5, 4], [3, 3, 4, 4]),
    room("bridge", "COCKPIT", "cockpit", [5, 0, 8, 4]),
  ],
  edges: [
    ...lockDoors([1, 3], [1, 2]),
    edge("canopy-bow", [6, 0], [6, 4], "canopy"),
  ],
  mounts: [
    hatch(0),
    face("main-s", "thrust-block.sm", "aft", [0, 1]),
    face("main-p", "thrust-block.sm", "aft", [0, 3]),
    ...thrusters([0.5, -1, 5], [5.5, 0, 4]),
    top("rad-a", "radiator.sm", [1, 0]),
    top("rad-b", "radiator.sm", [1, 3]),
    top("rad-c", "radiator.sm", [1, 1.5]),
    module("reactor", "reactor.sm", [0, 0], "fore"),
    module("fuel", "fuel-tank.sm", [2, 0], "port"),
    module("coolant", "coolant-pump.sm", [0, 2], "fore"),
    module("battery", "battery.md", [0, 3], "fore"),
    module("life", "life-support.sm", [5, 0], "port"),
    module("core", "computer-core.sm", [5, 3], "starboard"),
    module("helm", "console.navigation.sm", [7, 1.5]),
    ...roofFrontLights("sm", [5, 3], [5, 0]),
    spotLight("sm", [5, 1]),
  ],
  armed: [armed("guns", "fixed", "MD", [3, 1], "fore", "autocannon.sm", 2)],
  fixtures: [suits(3.05), chair(1.5)],
  lock: {
    hullButton: [2.5, 0],
    lockButton: [5, 2.5, "aft"],
    hallButton: [5, 2.5],
    hallNormal: "fore",
    secondHallButton: [3, 3.5, "aft"],
  },
  markings: { name: "PROVOST", number: "CW-31", emblem: "lamp" },
});

export const TELFER_PLAN = shuttle({
  id: "ind.s.shuttle-plan",
  revision: 3,
  name: "Telfer",
  description:
    "A square body with a narrow cab beside the lock, so the pilot sees who works outside.",
  faction: "Frontier Guilds",
  theme: "industrial",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      polygonTiles([
        [0, 0],
        [5, 0],
        [5, 1],
        [7, 1],
        [8, 2],
        [8, 3],
        [7, 4],
        [0, 4],
      ]),
      { spine: true, logo: true },
    ),
  ],
  rooms: [
    room("eng", "ENGINE", "engineering", [0, 0, 3, 4]),
    loadingLock("WORK LOCK", [3, 0, 5, 4], [3, 3, 4, 4]),
    room("bridge", "CAB", "cockpit", [5, 1, 8, 4]),
  ],
  edges: [
    ...lockDoors([1, 3], [2, 3]),
    edge("canopy-bow", [7, 1], [7, 4], "canopy"),
  ],
  mounts: [
    hatch(0),
    face("main", "thrust-block.sm", "aft", [0, 2]),
    ...thrusters([0.5, 0, 4], [5.5, 1, 4]),
    top("rad-a", "radiator.sm", [1, 0]),
    top("rad-b", "radiator.sm", [1, 3]),
    module("reactor", "reactor.sm", [0, 0], "port"),
    module("fuel", "fuel-tank.sm", [0, 3], "starboard"),
    module("coolant", "coolant-pump.sm", [1, 3], "starboard"),
    module("battery", "battery.sm", [2, 3], "starboard"),
    module("life", "life-support.sm", [5, 1], "port"),
    module("core", "computer-core.sm", [5, 3], "starboard"),
    module("helm", "console.navigation.sm", [7, 2]),
    ...frontLights("sm", [6.5, 4], [6.5, 1]),
    spotLight("sm", [6, 1]),
  ],
  armed: [armed("gun", "fixed", "SM", [4, 2.5], "fore", "autocannon.sm")],
  fixtures: [suits(3.05), chair(2)],
  lock: {
    hullButton: [2.5, 0],
    lockButton: [5, 1.5, "aft"],
    hallButton: [6.5, 1],
    hallNormal: "port",
    secondHallButton: [3, 0.5, "aft"],
  },
  markings: { name: "TELFER", number: "FG-31", emblem: "gear" },
});

export const QUINT_PLAN = shuttle({
  id: "cry.s.shuttle-plan",
  revision: 2,
  name: "Quint",
  description:
    "One long crystal: the pilot sits behind its tip, and the lock is where it is widest.",
  faction: "Vitreous Choir",
  theme: "crystalline",
  volumes: [
    volume(
      "hull",
      "hull",
      "deck",
      polygonTiles([
        [0, 0],
        [6, 0],
        [10, 2],
        [6, 4],
        [0, 4],
      ]),
      { spine: true, logo: true },
    ),
    plate("spike-s", [
      [1, -2],
      [2, 0],
      [1, 0],
    ]),
    plate("spike-p", [
      [1, 4],
      [2, 4],
      [1, 6],
    ]),
  ],
  rooms: [
    room("eng", "RESONANCE", "engineering", [0, 0, 3, 4]),
    room("lock", "AIRLOCK", "airlock", [3, 0, 5, 4]),
    room("bridge", "APEX", "cockpit", [5, 0, 10, 4]),
  ],
  edges: [
    ...lockDoors([1, 2], [1, 2]),
    edge("canopy-bow", [6, 0], [6, 4], "canopy"),
  ],
  mounts: [
    hatch(0),
    face("main", "resonance-drive.aurelian.sm", "aft", [0, 2]),
    ...thrusters([0.5, 0, 4], [5.5, 0, 4]),
    top("rad-a", "radiator.sm", [1, 0.5]),
    top("rad-b", "radiator.sm", [1, 2.5]),
    top("rad-c", "radiator.sm", [2, 1.5]),
    module("reactor", "reactor.sm", [0, 1], "fore"),
    module("fuel", "fuel-tank.sm", [0, 3], "fore"),
    module("battery", "battery.sm", [0, 0], "fore"),
    module("coolant", "coolant-pump.sm", [3, 3], "starboard"),
    module("life", "life-support.sm", [5, 0], "port"),
    module("core", "computer-core.sm", [5, 3], "starboard"),
    module("helm", "console.navigation.sm", [7, 1.5]),
    ...roofFrontLights("sm", [5, 3], [5, 0]),
    spotLight("sm", [5, 1]),
  ],
  armed: [armed("gun", "fixed", "SM", [4, 1.5], "fore", "laser-cannon.sm")],
  fixtures: [suits(3.05), chair(1.5)],
  lock: {
    hullButton: [2.5, 0],
    lockButton: [5, 2.5, "aft"],
    hallButton: [5, 2.5],
    hallNormal: "fore",
    secondHallButton: [3, 2.5, "aft"],
  },
  markings: { name: "QUINT", number: "VC-31", emblem: "crystal" },
});

/** In the order of the sheet. */
export const FACTION_SHUTTLES: readonly ShipPrefabDocumentV1[] = [
  LIGONG_PLAN,
  CLOY_PLAN,
  PROVOST_PLAN,
  TELFER_PLAN,
  QUINT_PLAN,
];
