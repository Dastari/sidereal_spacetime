/**
 * The colours that ship structure wears, for every faction (issue #509). The base
 * is the ship theme; large fields of colour outside need a stronger blue, red or
 * violet than small parts do, or they look washed out in the light of the game.
 * Colours are linear RGB.
 */
import type { ShipKitSlot } from "./ship-kit";
import type { ShipThemeId } from "./ship-prefab";
import { SHIP_THEMES } from "./ship-themes";

type RGB = [number, number, number];
export interface ShipStructurePaint {
  /** Outside: the sides of the hull and the roof. */
  hull: Record<ShipKitSlot, RGB>;
  /** Walls, floors and doors of the rooms. */
  rooms: Record<ShipKitSlot, RGB>;
  /** The sunk deck between the plates of a roof. */
  slate: RGB;
  /** The second colour in the shade: what lies behind and under the armour. */
  deep: RGB;
  /** The coloured fields in the floor of large rooms and long halls. */
  floor: RGB;
  /** The window as seen from a room: its colour, and what it shines by itself. */
  pane: { colour: RGB; shine: RGB; alpha: number };
  /** Parts of the structure that wear another slot than usual, and how much
   * lighter or darker, by the name of the part. */
  parts: Readonly<Record<string, readonly [slot: ShipKitSlot, shade: number]>>;
}
interface Strong {
  floor: RGB;
  hull: Partial<Record<ShipKitSlot, RGB>>;
  rooms?: Partial<Record<ShipKitSlot, RGB>>;
  pane: ShipStructurePaint["pane"];
  parts?: ShipStructurePaint["parts"];
}
const STRONG: Partial<Record<ShipThemeId, Strong>> = {
  federation: {
    floor: [0.017, 0.031, 0.145],
    hull: {
      primary: [0.64, 0.62, 0.595],
      secondary: [0.03, 0.043, 0.17],
      accent: [0.42, 0.012, 0.04],
      glass: [0.006, 0.055, 0.42],
    },
    pane: {
      colour: [0.02, 0.13, 0.62],
      shine: [0.004, 0.035, 0.17],
      alpha: 0.42,
    },
  },
  riftjack: {
    floor: [0.13, 0.012, 0.012],
    hull: {
      primary: [0.2, 0.182, 0.17],
      secondary: [0.02, 0.0175, 0.0175],
      accent: [0.55, 0.012, 0.005],
      trim: [0.8, 0.46, 0.006],
      glass: [0.5, 0.13, 0.015],
    },
    // Yellow corners and door frames.
    parts: {
      "hull.corner": ["trim", 1],
      "roof.clamp": ["trim", 1],
      "door.jamb": ["trim", 0.9],
      // Dark steel between them: in the red light of its rooms pale leaves turn pink.
      "door.leaf": ["primary", 0.42],
      "door.leaf.warning.light": ["trim", 0.9],
      // Struts and stairs like the engines and guns, not dull grey.
      "gear.cheek": ["trim", 1],
      "gear.shield": ["trim", 1],
      "gear.toe": ["trim", 1],
      "gear.beam": ["trim", 1],
    },
    pane: {
      colour: [0.6, 0.18, 0.03],
      shine: [0.13, 0.035, 0.004],
      alpha: 0.42,
    },
  },
  aurelian: {
    floor: [0.07, 0.017, 0.2],
    hull: {
      primary: [0.62, 0.55, 0.72],
      secondary: [0.085, 0.022, 0.24],
      accent: [0.75, 0.43, 0.03],
      glass: [0.26, 0.05, 0.5],
    },
    pane: {
      colour: [0.2, 0.07, 0.62],
      shine: [0.05, 0.015, 0.17],
      alpha: 0.42,
    },
  },
  industrial: {
    floor: [0.24, 0.115, 0.005],
    hull: {
      primary: [0.63, 0.37, 0.012],
      secondary: [0.05, 0.052, 0.062],
      glass: [0.05, 0.2, 0.34],
    },
    // Yellow for lines and doors, not for whole rooms.
    rooms: {
      primary: [0.4, 0.4, 0.4],
      accent: [0.63, 0.37, 0.012],
    },
    parts: {
      "door.leaf": ["accent", 1],
      // Its lamps are green.
      "door.leaf.warning.light": ["accent", 1.3],
      "wall.low": ["accent", 0.94],
      "gate.leaf": ["primary", 1],
    },
    pane: {
      colour: [0.12, 0.34, 0.5],
      shine: [0.02, 0.07, 0.11],
      alpha: 0.4,
    },
  },
  crystalline: {
    // Its lamps are as pale as its doors.
    parts: { "door.leaf.warning.light": ["accent", 1.2] },
    floor: [0.005, 0.1, 0.135],
    hull: {
      secondary: [0.008, 0.12, 0.17],
      accent: [0.005, 0.56, 0.62],
      glass: [0.01, 0.34, 0.36],
    },
    pane: {
      colour: [0.03, 0.5, 0.52],
      shine: [0.006, 0.12, 0.12],
      alpha: 0.42,
    },
  },
  security: {
    floor: [0.01, 0.036, 0.17],
    hull: {
      primary: [0.006, 0.026, 0.165],
      secondary: [0.0035, 0.0085, 0.04],
      glass: [0.02, 0.1, 0.32],
    },
    rooms: { primary: [0.01, 0.034, 0.15], secondary: [0.0035, 0.0085, 0.04] },
    // A dark floor would swallow the crew.
    parts: { "floor.plate": ["metal", 1.5] },
    pane: {
      colour: [0.06, 0.18, 0.42],
      shine: [0.01, 0.04, 0.1],
      alpha: 0.42,
    },
  },
  covert: {
    floor: [0.035, 0.042, 0.06],
    hull: {},
    parts: { "floor.plate": ["metal", 1] },
    pane: {
      colour: [0.01, 0.012, 0.016],
      shine: [0, 0, 0],
      alpha: 0.6,
    },
  },
};
/** Ships that wear the structure built from layers in the game. A ship is named here
 * only after the owner has said yes to it. */
const WEARS: ReadonlySet<string> = new Set([
  "au.s.lumen",
  "au.s.lumen-plan",
  "fed.s.wren-plan",
  "fed.s.shuttle-plan",
  "fed.m.wayfarer-plan",
  "fed.s.petrel-plan",
  "fed.m.crest-plan",
  "fed.l.kestrel-plan",
  "fed.l.bastion-plan",
  "ind.m.mule-plan",
  "cry.m.shard-plan",
  "au.m.crescent-plan",
  "au.l.cathedral-plan",
  "cw.s.patrol-plan",
  "cw.m.cutter-plan",
  "fed.m.heron-plan",
  "fed.l.albatross-plan",
  "rj.s.jackal-plan",
  "rj.m.marauder-plan",
  "rj.l.maw-plan",
  "au.s.shuttle-plan",
  "rj.s.shuttle-plan",
  "cw.s.shuttle-plan",
  "ind.s.shuttle-plan",
  "cry.s.shuttle-plan",
  "fed.xs.fighter-plan",
  "rj.xs.fighter-plan",
  "au.xs.fighter-plan",
  "cw.xs.fighter-plan",
  "ind.xs.fighter-plan",
  "cry.xs.fighter-plan",
  "fed.s.sentinel",
  "fed.l.own-station",
  "ind.s.station-core",
]);
export const shipWearsStructure = (id: string) => WEARS.has(id);
/** The renderer lifts strong colours and leaves greys alone, so a large field of
 * blue or red starts a little darker. */
const LIFT = 0.3;
const settle = (slots: Record<ShipKitSlot, RGB>) =>
  Object.fromEntries(
    Object.entries(slots).map(([slot, colour]) => {
      const high = Math.max(...colour),
        strength = high ? 1 - Math.min(...colour) / high : 0,
        lamp = slot.startsWith("emit");
      return [
        slot,
        lamp ? colour : colour.map((part) => part * (1 - LIFT * strength)),
      ];
    }),
  ) as Record<ShipKitSlot, RGB>;
/** What the structure of a ship with this theme looks like. */
export function shipStructurePaint(theme: ShipThemeId): ShipStructurePaint {
  const base = Object.fromEntries(
      Object.entries(SHIP_THEMES[theme].slots).map(([slot, { colour }]) => [
        slot,
        colour,
      ]),
    ) as Record<ShipKitSlot, RGB>,
    {
      hull,
      rooms,
      floor,
      pane,
      parts = {},
    }: Strong = STRONG[theme] ?? {
      // A theme without strong colours of its own wears those of its slots.
      hull: {},
      floor: base.secondary,
      pane: {
        colour: base.glass,
        shine: base.glass.map((v) => v * 0.27) as RGB,
        alpha: 0.42,
      },
    },
    outside = settle({ ...base, ...hull });
  return {
    hull: outside,
    rooms: settle({ ...base, glass: hull.glass ?? base.glass, ...rooms }),
    // The second colour, darker and greyer.
    slate: (hull.secondary ?? base.secondary).map(
      (v, i) => 0.16 * v + [0.02, 0.0215, 0.027][i]!,
    ) as RGB,
    deep: outside.secondary.map((v) => v * 0.42 + 0.0015) as RGB,
    floor,
    pane,
    parts,
  };
}
