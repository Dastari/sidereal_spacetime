/** One keymap for the prefab editor; the `?` overlay renders this table. */
import type {
  EdgeTypeId,
  FaceNormal,
  MountSizeId,
  MountTileKind,
  QuarterTurn,
  RoomTypeId,
  ShapeTileId,
} from "@sidereal/content/construction-grammar";
import type { PrefabFixtureDesign } from "@sidereal/content/ship-prefab";
import type { MountMode } from "./snapping";

export type ToolId =
  | "select"
  | "hull"
  | "erase"
  | "room"
  | "edge"
  | "mount"
  | "tile"
  | "skylight"
  | "storage"
  | "button";

export const TOOLS: { id: ToolId; label: string; key: string; hint: string }[] =
  [
    {
      id: "select",
      label: "Select",
      key: "V",
      hint: "Click to select. Drag rooms, mounts and skylights to move. Drag empty space to pan.",
    },
    {
      id: "hull",
      label: "Hull paint",
      key: "B",
      hint: "Drag to paint shape tiles into the active volume. R rotates, F mirrors, [ ] cycles shapes.",
    },
    {
      id: "erase",
      label: "Erase tiles",
      key: "E",
      hint: "Drag over tiles to remove them from the active volume.",
    },
    {
      id: "room",
      label: "Room",
      key: "M",
      hint: "Drag a rectangle of cells to add a room of the chosen type.",
    },
    {
      id: "edge",
      label: "Edge",
      key: "D",
      hint: "Click a cell edge between rooms. Doors take two cells. Clicking the same edge again removes it.",
    },
    {
      id: "mount",
      label: "Mount",
      key: "P",
      hint: "Pick a component, then click a green anchor. R turns interior modules.",
    },
    {
      id: "tile",
      label: "Mount tile",
      key: "T",
      hint: "Weapons and sensors mount on roof tiles. Pick fixed or turret and a size, click the roof; R turns the boresight. Select a tile to mount items on it.",
    },
    {
      id: "skylight",
      label: "Skylight",
      key: "K",
      hint: "Click the roof to add a skylight. R swaps 2x3 and 3x2.",
    },
    {
      id: "storage",
      label: "Storage",
      key: "O",
      hint: "Place furniture or storage on the floor. R rotates the whole layout. Keep doors, buttons and modules clear.",
    },
    {
      id: "button",
      label: "Button",
      key: "L",
      hint: "Click beside a wall to place a wall button facing the side you clicked. Wire it in the Inspector.",
    },
  ];

export const TOOL_BY_KEY: Record<string, ToolId> = Object.fromEntries(
  TOOLS.map((t) => [t.key.toLowerCase(), t.id]),
);

export const SHORTCUTS: { keys: string; action: string }[] = [
  ...TOOLS.map((t) => ({ keys: t.key, action: `${t.label} tool` })),
  { keys: "S", action: "Toggle port/starboard symmetry" },
  {
    keys: "R",
    action:
      "Rotate tile, interior module facing, mount tile boresight, skylight or storage fixture; flip a wall button",
  },
  { keys: "F", action: "Mirror the hull tile" },
  {
    keys: "[ ]",
    action: "Previous / next tile shape, edge type or skylight size",
  },
  {
    keys: "Arrows",
    action:
      "Nudge the selection 1 m (mounts 0.5 m, wall buttons 0.25 m along their wall, storage fixtures 0.05 m); Shift for 5 m (buttons 1 m, fixtures 0.25 m)",
  },
  { keys: "Delete", action: "Remove the selection" },
  { keys: "Esc", action: "Deselect, cancel the drag" },
  { keys: "Ctrl+Z / Ctrl+Shift+Z", action: "Undo / redo" },
  { keys: "Ctrl+S", action: "Save the draft now" },
  { keys: "Home", action: "Fit the ship in view" },
  { keys: "Wheel, middle or right drag", action: "Zoom, pan" },
  { keys: "?", action: "Show or hide this list" },
];

export interface ToolState {
  tool: ToolId;
  volume: string;
  shape: ShapeTileId;
  rot: QuarterTurn;
  reflected: boolean;
  bowStep?: 0 | 1 | 2 | 3;
  bowAxis?: QuarterTurn;
  roomType: RoomTypeId;
  roomLabel: string;
  edgeType: EdgeTypeId;
  component: string | null;
  mountMode: MountMode;
  facing: FaceNormal;
  /** Mount-tile tool: fixed directional plinth or turret ring, and its size. */
  tileKind?: MountTileKind;
  tileSize?: MountSizeId;
  skylight: [number, number];
  /** Storage tool: the deck-object design to place (default: wall locker). */
  fixtureLayout?: import("./scu-layout").FixtureLayout;
  fixtureDesign?: PrefabFixtureDesign;
  symmetry: boolean;
  centreline: number;
}

export const SKYLIGHT_SIZES: [number, number][] = [
  [2, 2],
  [2, 3],
  [3, 2],
  [3, 3],
];
