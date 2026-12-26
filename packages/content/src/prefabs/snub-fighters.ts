/**
 * Snub fighters (#434): one seat under a glass hood that opens, two wings with a gun each, no lock and no
 * shield. They are put together from modules that all fit the same keel: a nose, a pair of wings and a
 * drive. Every faction has its own set, and any other set flies as well.
 *
 * The cockpit is its own lock: its side hatch opens with the hood, and a sealed door shuts it off from
 * the machines behind the seat. The yard of a station sells some of them (`yard-ships.ts`).
 */
import type { Pt, ShapeTilePlacement } from "../construction-grammar";
import type { PrefabMount, ShipPrefabDocumentV1 } from "../ship-prefab";
import {
  arcTile,
  armed,
  door,
  face,
  fixture,
  furnished,
  lockControls,
  mirrorTilesY,
  module,
  opening,
  polygonTiles,
  prefab,
  rectTiles,
  room,
  roofFrontLights,
  spotLight,
  top,
  volume,
  type ArmedTile,
} from "./builders";

/** The keel is two metres wide and lies between y 0 and 2: the tail with the machines up to x 3,
 * the seat ahead of it. The noses begin here. */
export const NOSE_X = 8;
/** `lance` is a long point, `crown` is round, `hammer` is blunt. */
export const SNUB_NOSES = {
  lance: () =>
    polygonTiles([
      [NOSE_X, 0],
      [NOSE_X + 2, 1],
      [NOSE_X, 2],
    ]),
  crown: () => [arcTile(NOSE_X, 1, 1, "ne"), arcTile(NOSE_X, 0, 1, "se")],
  hammer: () => rectTiles(NOSE_X, 0, NOSE_X + 1, 2),
} satisfies Record<string, () => ShapeTilePlacement[]>;

interface Wings {
  /** The port wing; the other one is its mirror image. */
  outline: Pt[];
  /** Tile of the gun, and where the thruster sits on the tip. */
  gun: Pt;
  tip: number;
}
export const SNUB_WINGS = {
  /** Straight at the back, cut off at an angle ahead. */
  delta: {
    outline: [
      [1, 2],
      [4, 2],
      [2, 4],
      [1, 4],
    ],
    gun: [1, 3],
    tip: 1.5,
  },
  /** Bent and swept far back. */
  dart: {
    outline: [
      [0, 2],
      [4, 2],
      [3, 3],
      [1, 4],
      [0, 4],
    ],
    gun: [0, 3],
    tip: 0.5,
  },
  /** Reaches forward, with the guns ahead of everything else. */
  kite: {
    outline: [
      [1, 2],
      [4, 2],
      [4, 4],
      [3, 4],
      [1, 3],
    ],
    gun: [3, 3],
    tip: 3.5,
  },
} satisfies Record<string, Wings>;

/** A drive, and what stands behind the seat for it. A cold reactor needs a first push of power: engines
 * that burn fuel leave room for a battery, those that need much power bring a second small generator and
 * get the push from solar panels on the back. */
export const SNUB_DRIVES = {
  twin: {
    beside: "battery.sm",
    solar: [],
    mounts: [
      face("main-s", "thrust-block.sm", "aft", [0, 0.5]),
      face("main-p", "thrust-block.sm", "aft", [0, 1.5]),
    ],
  },
  ion: {
    beside: "aux-generator.sm",
    solar: [0, 1],
    mounts: [face("main", "ion-drive.sm", "aft", [0, 1])],
  },
  /** Two that do not match. */
  odd: {
    beside: "aux-generator.sm",
    solar: [1],
    mounts: [
      face("main-s", "ion-drive.salvaged.sm", "aft", [0, 0.5]),
      face("main-p", "thrust-block.sm", "aft", [0, 1.5]),
    ],
  },
  choir: {
    beside: "aux-generator.sm",
    solar: [0, 1],
    mounts: [face("main", "resonance-drive.aurelian.sm", "aft", [0, 1])],
  },
} satisfies Record<
  string,
  { beside: string; solar: number[]; mounts: PrefabMount[] }
>;

/** Everything a drive brings along, each piece at its place. */
export function snubDrive(drive: keyof typeof SNUB_DRIVES) {
  const { beside, solar, mounts }: (typeof SNUB_DRIVES)[typeof drive] =
    SNUB_DRIVES[drive];
  return {
    engines: mounts as PrefabMount[],
    solar: solar.map((y) =>
      top(`solar-${y ? "p" : "s"}`, "solar-array.sm", [3, y]),
    ),
    spare: module("spare", beside, [3, 1], "starboard"),
  };
}
/** The port and the starboard wing. */
export function snubWings(wings: keyof typeof SNUB_WINGS) {
  const port = polygonTiles(SNUB_WINGS[wings].outline as Pt[]);
  return { port, starboard: mirrorTilesY(port, 1) };
}

type Doc = Parameters<typeof prefab>[0];
export interface SnubFighter extends Pick<
  Doc,
  "id" | "name" | "description" | "faction" | "theme" | "markings"
> {
  nose: keyof typeof SNUB_NOSES;
  wings: keyof typeof SNUB_WINGS;
  drive: keyof typeof SNUB_DRIVES;
}
export function snubFighter({
  nose,
  wings,
  drive,
  ...rest
}: SnubFighter): ShipPrefabDocumentV1 {
  const { gun, tip }: Wings = SNUB_WINGS[wings],
    { port, starboard } = snubWings(wings),
    { engines, solar, spare } = snubDrive(drive),
    guns: ArmedTile[] = [
      armed(
        "gun-s",
        "fixed",
        "SM",
        [gun[0], 1 - gun[1]],
        "fore",
        "laser-cannon.sm",
      ),
      armed(
        "gun-p",
        "fixed",
        "SM",
        [gun[0], gun[1]],
        "fore",
        "laser-cannon.sm",
      ),
    ];
  return prefab({
    ...rest,
    revision: 2,
    sizeClass: "XS",
    role: "Fighter",
    volumes: [
      volume(
        "hull",
        "hull",
        "deck",
        [...rectTiles(0, 0, NOSE_X, 2), ...SNUB_NOSES[nose]()],
        { spine: false, logo: false },
      ),
      volume("wing-p", "plate", "wing", port),
      volume("wing-s", "plate", "wing", starboard),
    ],
    rooms: furnished(
      [
        // The hatch shuts only when nobody stands within a pace of it: the button in the cockpit is
        // farther away than that.
        room("eng", "MACHINES", "engineering", [0, 0, 3, 2]),
        room("bridge", "COCKPIT", "cockpit", [3, 0, 10, 2]),
      ],
      {},
    ),
    edges: [door("d-engine", [3, 0], [3, 1], "door.airlock")],
    mounts: [
      opening("canopy", "airlock.exterior.md", "starboard", [6, 0]),
      ...engines,
      face("rcs-stern-s", "rcs.sm", "starboard", [tip, -2]),
      face("rcs-stern-p", "rcs.sm", "port", [tip, 4]),
      // Low, on the side of the tub: above it is only the hood.
      face("rcs-bow-s", "rcs.sm", "starboard", [4.5, 0], 5),
      face("rcs-bow-p", "rcs.sm", "port", [7.5, 2], 5),
      top("rad-a", "radiator.sm", [0, 0]),
      top("rad-b", "radiator.sm", [0, 1]),
      top("rad-c", "radiator.sm", [2, 0]),
      top("rad-d", "radiator.sm", [2, 1]),
      module("reactor", "reactor.sm", [0, 0], "fore"),
      ...solar,
      // A way along the starboard side leads to all of them. The seat stands to port of it, so that
      // the pump finds room beside the helm.
      spare,
      module("fuel", "fuel-tank.sm", [2, 1], "starboard"),
      module("life", "life-support.sm", [4, 1], "starboard"),
      module("core", "computer-core.sm", [5, 1], "starboard"),
      module("coolant", "coolant-pump.md", [7, 0], "aft"),
      module("helm", "console.navigation.sm", [7, 1]),
      // At the roots of the wings: this place is there on every kind of wing.
      ...roofFrontLights("sm", [2, 2], [2, -1]),
      spotLight("sm", [1, 0]),
    ],
    armed: guns,
    fixtures: [
      fixture("chair", "shipyard.equipment.pilot-seat", [6, 1], "fore"),
    ],
    logic: lockControls("personnel", {
      inner: "d-engine",
      outer: "canopy",
      normal: "starboard",
      hullButton: [7.5, 0],
      lockButton: [4.5, 0, "port"],
      hallButton: [2.5, 0],
      hallNormal: "port",
    }),
  });
}

export const VIREO_PLAN = snubFighter({
  id: "fed.xs.fighter-plan",
  name: "Vireo",
  description:
    "One seat under a glass hood, a long nose, and a gun on each wing.",
  faction: "Federation",
  theme: "federation",
  nose: "lance",
  wings: "delta",
  drive: "twin",
  markings: { name: "VIREO", number: "OC-51", emblem: "planet" },
});

/** One for every other faction, from the same modules (#434). */
export const SNUB_FIGHTERS: readonly ShipPrefabDocumentV1[] = [
  VIREO_PLAN,
  snubFighter({
    id: "rj.xs.fighter-plan",
    name: "Galloper",
    description:
      "A blunt nose, bent wings, and two engines that never belonged together.",
    faction: "Riftjack",
    theme: "riftjack",
    nose: "hammer",
    wings: "dart",
    drive: "odd",
    markings: { name: "GALLOPER", number: "RJ-51", emblem: "skull" },
  }),
  snubFighter({
    id: "au.xs.fighter-plan",
    name: "Elnath",
    description: "A round bow of glass and gold, with its guns reaching ahead.",
    faction: "Aurelian Synod",
    theme: "aurelian",
    nose: "crown",
    wings: "kite",
    drive: "choir",
    markings: { name: "ELNATH", number: "AS-51", emblem: "sun" },
  }),
  snubFighter({
    id: "cw.xs.fighter-plan",
    name: "Fifer",
    description:
      "Short, round and quick off the mark: the first one at an alarm.",
    faction: "Common Watch",
    theme: "security",
    nose: "crown",
    wings: "delta",
    drive: "twin",
    markings: { name: "FIFER", number: "CW-51", emblem: "lamp" },
  }),
  snubFighter({
    id: "ind.xs.fighter-plan",
    name: "Geevor",
    description:
      "A square nose and wide shoulders, made to be mended anywhere.",
    faction: "Frontier Guilds",
    theme: "industrial",
    nose: "hammer",
    wings: "kite",
    drive: "twin",
    markings: { name: "GEEVOR", number: "FG-51", emblem: "gear" },
  }),
  snubFighter({
    id: "cry.xs.fighter-plan",
    name: "Gemshorn",
    description: "A long splinter with bent wings and one quiet engine.",
    faction: "Vitreous Choir",
    theme: "crystalline",
    nose: "lance",
    wings: "dart",
    drive: "choir",
    markings: { name: "GEMSHORN", number: "VC-51", emblem: "crystal" },
  }),
];
