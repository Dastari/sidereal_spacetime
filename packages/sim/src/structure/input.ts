/** Plain rooms, edges and doors: what the structure rules are fed with. A station
 * plan can feed them as well as a ship.
 */
import { type CockpitKind, type House, type Nose } from "./cockpit";
import { type Pt2, type StructureLamp, type StructureLayer } from "./layers";

export interface StructureRoom {
  id: string;
  /** Plain metal and warm work lamps, or a room to live in. */
  works: boolean;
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
}
export interface StructureInput {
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
  /** Letters of its name: it stands on the lower hull beside the bow, when `marks`
   * has no place for it. */
  name?: number;
  /** Glass on its bow or on its roof, see `cockpit.ts`. */
  cockpit?: CockpitKind;
  /** Worked out from `cockpit`: what stands on the roof. */
  house?: House;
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
  /** How far the doors stand open, 0 to 1; they are drawn half open without it. */
  doorsOpen?: number;
  /** A faction with a checker band: the edge of one square, texels. */
  checks?: number;
  /** Name plates on the sides: the middle on the hull line, and the length. */
  marks?: { at: Pt2; metres: number }[];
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
  /** Dark plates on the sides for the name: middle, the way they look, size, metres. */
  names: { at: Pt2; z: number; turn: number; w: number; h: number }[];
}
export type WallKind = "screen" | "clock" | "gauge" | "switches" | "red";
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
