/** Plain rooms, edges and doors: what the structure rules are fed with. A station
 * plan can feed them as well as a ship.
 */
import type { DoorSlide } from "@sidereal/content/door-leaves";
import { type CockpitKind, type House, type Nose } from "./cockpit";
import { type Hood } from "./hood";
import { type StructureStairs, type StructureStrut } from "./landing";
import { type Pt2, type StructureLamp, type StructureLayer } from "./layers";

export interface RoomFinish {
  floor: "plate" | "carpet" | "tile" | "grate" | "tread";
  /** Colour of the middle of the floor. */
  tone: "primary" | "secondary" | "accent";
  lamp: "warm" | "cool";
}
export interface StructureRoom {
  id: string;
  /** Plain metal and warm work lamps, or a room to live in. */
  works: boolean;
  /** What it is for, as in the plan of a ship: it decides what hangs on its walls. */
  use?: string;
  /** How its floor and its light look. A room without it follows its size. */
  finish?: RoomFinish;
  /** Whole tiles, `[x0, y0, x1, y1)`. */
  rect: [number, number, number, number];
}
export interface StructureEdge {
  /** Along whole tile lines, metres. */
  a: Pt2;
  b: Pt2;
  kind: "full" | "glazed";
  /** Left and right of a to b. */
  rooms: [string | null, string | null];
}
export interface StructureDoor {
  id: string;
  a: Pt2;
  b: Pt2;
  rooms: [string | null, string | null];
  /** It is one tile wide and has one leaf, which goes into the wall behind `a` (-1) or
   * `b` (1), or up (0). Without it two leaves part in the middle. */
  slide?: DoorSlide;
  /** It holds air or a fight back, and says so on its single leaf. */
  seals?: "air" | "blast";
}
export interface StructureVolume {
  id: string;
  /** Counter-clockwise, metres. */
  outline: Pt2[];
  /** Bottom and top, texels. */
  z: [number, number];
  /** People walk in it: walls stand on its edge. */
  rooms: boolean;
  /** Sides of the outline that are glass from the sill up, by first corner. */
  glass: number[];
  /** The low front of a fighter: its hood is its roof. */
  tub?: true;
  /** Its bow is a cockpit: slanted glass on some of its sides. */
  nose?: Nose;
}
/** Something that is mounted on the hull or on the roof. */
export interface StructureMount {
  id: string;
  on: "side" | "roof";
  /** Side: middle on the hull line. Roof: low corner. */
  at: Pt2;
  /** Tiles along the hull, or of the roof. */
  cells: [number, number];
  /** Side only: bottom and top of its frame, texels. */
  z?: [number, number];
  /** Side only: a way in for people or goods; the door is drawn too. */
  door?: boolean;
  /** Side only: it pushes the ship. */
  engine?: true;
  /** Roof only: a window. One sees the room below. */
  glazed?: true;
}
export interface StructureInput {
  tallHold?: boolean;
  id: string;
  /** Always there, also while every ship has one deck. */
  deck: number;
  /** It has a front, at its highest x: a ship. Its roof is dark at both ends.
   * Without it nothing assumes a bow: the colours lie around the middle. */
  front?: boolean;
  /** Top of the floor and of the walls as they are drawn, texels. */
  floor: number;
  wall: number;
  /** How far the hull hangs under its deck, texels. */
  belly?: number;
  /** A hull of three or four metres: thinner armour, lower blocks on its edge. */
  small?: boolean;
  /** Letters of its name: it stands on the lower hull beside the bow, or on its armour. */
  name?: number;
  /** Glass on its bow or on its roof, see `cockpit.ts`. */
  cockpit?: CockpitKind;
  /** Worked out from `cockpit`: what stands on the roof. */
  house?: House;
  /** Worked out from `cockpit`: the glass that opens. */
  hood?: Hood;
  /** Middle of the seat, of the desk and of the machine beside it, metres: one sees them under the hood. */
  tub?: { seat: Pt2; desk: Pt2; machine?: Pt2 };
  /** Everything above this is cut off: the view while walking. */
  cut?: number;
  volumes: StructureVolume[];
  rooms: StructureRoom[];
  /** Tiles that have a floor. */
  floors: { cell: [number, number]; room: string }[];
  edges: StructureEdge[];
  doors: StructureDoor[];
  mounts: StructureMount[];
  /** Where things stand on the floor, metres: walls behind them stay plain. */
  stands?: [number, number, number, number][];
  /** Buttons of locks and holders of extinguishers on the walls of a room: nothing hangs
   * behind them. `half`: half as wide, metres. */
  buttons?: { room: string; at: Pt2; half?: number }[];
  /** Where goods are lashed down, metres. The deck there has a striped edge of its own. */
  grids?: [number, number, number, number][];
  /** What it stands on, see `landing.ts`. */
  struts?: StructureStrut[];
  stairs?: StructureStairs[];
  /** How far the doors stand open, 0 to 1; they are drawn half open without it. */
  doorsOpen?: number;
  /** The faction has words of its own for a board; without them it shows the number. */
  words?: boolean;
  /** A faction with a checker band: the edge of one square, texels. */
  checks?: number;
  /** A gun platform: it has no front and stays in its place, see `fort.ts`. */
  fort?: boolean;
  /** It never lands and has no front: closed from below, with a stepped keel in the middle. */
  station?: boolean;
  /** Crystals grow on its wings. */
  crystals?: boolean;
  /** Plates from other ships are bolted on its sides. */
  patched?: boolean;
  /** What lies between its rooms and the hull, see `hollow.ts`: mended with what was
   * at hand, clean under covers, or heavy. Without it as the Federation builds. */
  works?: "rough" | "clean" | "heavy";
  /** Original main-hull bounding box [x0, y0, x1, y1] of the base prefab, so adding or
   * removing exterior hull tiles keeps existing roof plates, red accent panels and ship name untouched. */
  baseBox?: [number, number, number, number];
  /** Original blunted main-hull outline of the base prefab, so untouched sides keep their
   * deterministic bay seeds and markings when another side is edited. */
  baseOutline?: readonly Pt2[];
  /** The edge of its roof, where slanted glass makes that shorter. */
  baseRoof?: readonly Pt2[];
}
export interface StructureBoard {
  what: "name" | "number" | "emblem" | "slogan";
  at: Pt2;
  z: number;
  /** Along the board as one reads it: it looks to the right of this. */
  turn: number;
  w: number;
  h: number;
  /** It is painted in the main colour, not in the dark one. */
  light?: boolean;
  /** It is painted in the accent colour. */
  accent?: boolean;
  /** It lies on the roof. */
  flat?: boolean;
  /** It is seen as well while one walks inside, as on a wing. */
  always?: boolean;
}
export interface BuiltStructure {
  layers: StructureLayer[];
  lamps: StructureLamp[];
  /** Room walls by the name in `layer.run`: where they stand. */
  runs: Map<string, { a: Pt2; b: Pt2 }>;
  /** Wall plates that could carry equipment, and those that do. */
  walls: WallPlate[];
  equipment: Map<string, WallKind>;
  /** Quiet plates on the roof for the sign and the number of the ship: middle,
   * height and size, metres. */
  signs: { at: Pt2; z: number; w: number; d: number }[];
  /** The glass of a fighter that opens, see `hood.ts`: its layers have `moves`. */
  hood?: Hood;
  /** Boards for the marks of a ship: middle, the way they look, size, metres. */
  names: StructureBoard[];
}
export type WallKind =
  | "screen"
  | "clock"
  | "gauge"
  | "switches"
  /** A niche with a warm lamp: plants, boxes and books, or tools. */
  | "shelf"
  | "poster"
  /** Over the basin of a washroom, with a towel beside it. */
  | "mirror"
  /** Suits and tools hang on them. */
  | "hooks"
  /** A wall of screens. */
  | "monitors"
  /** A lit cross with bottles and boxes beside it: people are healed here. */
  | "medicine"
  /** A board with spanners, a hammer and a saw. */
  | "tools"
  /** A lit sign with rounds: here are the weapons. */
  | "arms"
  /** Straps and hooks for whatever has to be tied down. */
  | "straps";
export interface WallPlate {
  key: string;
  room: string;
  /** Middle of its face, metres. */
  at: Pt2;
  /** It looks to -y: the camera of the open deck sees its face. */
  away: boolean;
  w: number;
}

export type Range = [number, number];
/** A part without rooms from this height on is an engine block or a cargo bin, as
 * strong as the hull, and not a wing. Texels. */
export const POD_HEIGHT = 28;
