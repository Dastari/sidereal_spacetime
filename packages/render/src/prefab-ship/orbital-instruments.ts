import type { RoomTypeId } from "@sidereal/content/construction-grammar";
import type { Transfer } from "./orbital-print";
import type { AuthoredInstanceInput } from "./wayfarer-authored-study";

// Decorative motifs only. No readings, interaction targets or simulated state.
export type Instrument =
  | "chart"
  | "adapter"
  | "course"
  | "scanner"
  | "capacitor"
  | "patient"
  | "pulse"
  | "manifest"
  | "security"
  | "grille"
  | "garden"
  | "comms";

const displays: Record<RoomTypeId, readonly [Instrument, Instrument] | null> = {
  cockpit: ["course", "scanner"],
  bridge: ["scanner", "course"],
  cargo: ["manifest", "grille"],
  engineering: ["capacitor", "grille"],
  workshop: ["capacitor", "manifest"],
  armory: ["security", "grille"],
  medbay: ["pulse", "scanner"],
  airlock: ["security", "grille"],
  quarters: ["chart", "comms"],
  corridor: ["course", "grille"],
  hydro: ["garden", "pulse"],
  galley: ["garden", "grille"],
  lounge: null,
};

const byComponent: Readonly<Record<string, Instrument>> = {
  "console.command.sm": "course",
  "console.sensor.sm": "scanner",
  "console.engineering.sm": "capacitor",
  "console.fire-control.sm": "security",
};

export function panelInstrument(room: RoomTypeId, second: boolean) {
  return displays[room]?.[second ? 1 : 0];
}

// Socket centres in the fitted Z-up meshes from orbital_furniture.py, in
// metres. Y is the frontmost trace plane. Slope is retreat per metre up.
// Leave the bevels, keyboard and animated wing displays uncovered.
const sockets: Record<
  string,
  readonly [
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    slope: number,
  ]
> = {
  "prop.props_workrooms.utility_console": [
    0, -0.117, 0.734, 0.365, 0.237, 0.267,
  ],
  "prop.props_bridge.wall_console": [
    0.4575, -0.254, 1.05, 0.714, 0.437, 0.1865,
  ],
  "prop.props_bridge.wall_console_low": [
    0.4375, -0.1995, 0.925, 0.675, 0.23, 0.1784,
  ],
  "prop.props_quarters.desk_set": [-0.206, -0.2219, 1.16, 0.699, 0.35, 0],
  "medical.infusion": [0, 0.174, 0.253, 0.372, 0.284, 0],
  // Cover the trace bank but leave the top activity lamps exposed.
  "prop.props_lounge.wall_screen_tall": [0, 0.145, 0.462, 0.512, 0.65, 0],
  "prop.props_walls.walls_qa_terminal": [0, 0.0365, 1.007, 0.241, 0.279, 0],
};
export type InstrumentObject = Pick<AuthoredInstanceInput, "object"> &
  Partial<Pick<AuthoredInstanceInput, "piece" | "matrix">> & {
    region?: string;
  };

export function consoleInstruments(
  row: InstrumentObject,
  room: string,
  type: RoomTypeId,
  component?: string,
): Transfer[] {
  const socket = row.piece && sockets[row.piece];
  const pair = displays[type];
  if (!socket || !pair || !row.matrix) return [];
  const [a, b, c] = row.matrix;
  const [x, y, z, w, h, slope] = socket;
  const scale = c[2];
  if (!(scale > 0)) return [];
  const nx = a[1] / scale,
    ny = b[1] / scale;
  const panel = (art: Instrument, left: number): Transfer => ({
    art,
    room,
    text: "",
    x: a[3] + a[0] * left + a[1] * (y + 0.003),
    y: b[3] + b[0] * left + b[1] * (y + 0.003),
    z: c[3] + scale * z,
    nx,
    ny,
    width: w * scale,
    height: h * scale,
    slope,
  });

  if (row.piece === "medical.infusion") return [panel("patient", x)];
  if (row.piece?.startsWith("prop.props_bridge.wall_console")) {
    const low = row.piece.endsWith("_low");
    return [
      panel(low ? "comms" : "course", -x),
      panel(low ? "capacitor" : "scanner", x),
    ];
  }
  if (
    type === "workshop" &&
    row.piece === "prop.props_workrooms.utility_console" &&
    !component
  )
    return [panel("scanner", x)];
  const art = component ? (byComponent[component] ?? pair[0]) : pair[0];
  return [panel(art, x)];
}
