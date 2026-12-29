/** The windows of the player in one quiet row at the top right: the same row on foot, at the helm
 * and outside, each with its key (#3039). */
import type { ActionId } from "./input/actions";
import { onPicture } from "./kit/display/hud";
import type { KitIcon } from "./kit/display/icon";
import {
  drawStripCells,
  drawStripRule,
  stripWidths,
  type StripCell,
} from "./kit/display/strip";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

/** What each entry opens. Without a way to open it, an entry is not there. */
export interface WindowRowActions {
  quests?: () => void;
  map?: () => void;
  inventory?: () => void;
  character?: () => void;
  skills?: () => void;
  ship?: () => void;
  factions?: () => void;
  settings: () => void;
}
export interface WindowRowNews {
  /** Quests that can be handed in. */
  readonly ready?: number;
  /** Points that wait to be spent. */
  readonly points?: number;
}
/** In the order of use. */
const ENTRIES: readonly (readonly [
  keyof WindowRowActions,
  ActionId,
  label: string,
  KitIcon,
  note: string,
])[] = [
  [
    "quests",
    "quests",
    "Quests",
    "task-list",
    "What you took on, and what is next.",
  ],
  ["map", "map", "Map", "star-map", "Where you are, and where things are."],
  ["inventory", "inventory", "Inventory", "backpack", "What you carry."],
  ["character", "character", "Character", "user", "Gear, suit and looks."],
  ["skills", "skills", "Skills", "star", "What you have learned."],
  ["ship", "systems", "Ship", "ship", "Power, parts, cargo and crew."],
  [
    "factions",
    "factions",
    "Factions",
    "flag",
    "Who is friend and who is at war.",
  ],
];
export function windowCells(
  actions: WindowRowActions,
  { ready = 0, points = 0 }: WindowRowNews = {},
): StripCell[] {
  return ENTRIES.flatMap(([id, action, label, icon, note]) =>
    actions[id]
      ? [
          {
            ...{ id: "window-" + id, label, icon, note, hint: { action } },
            text:
              id === "quests" && ready
                ? `${ready} ready`
                : id === "skills" && points
                  ? `+${points}`
                  : undefined,
            action: actions[id],
          },
        ]
      : [],
  );
}
const LEAST = 40;
export const windowRowWidth = (ui: CanvasUI, cells: readonly StripCell[]) =>
  stripWidths(ui, cells, LEAST).reduce((a, w) => a + w + 2, 0);
export function drawWindowRow(
  ui: CanvasUI,
  r: Rect,
  cells: readonly StripCell[],
  menu: Rect,
  settings: () => void,
) {
  onPicture(
    ui,
    { ...r, w: menu.x + menu.w - r.x },
    () => {
      drawStripCells(
        ui,
        { ...r, w: LEAST },
        cells,
        2,
        stripWidths(ui, cells, LEAST),
      );
      drawStripRule(ui, menu.x - 5, r.y + r.h / 2 - 9, 18);
      drawStripCells(
        ui,
        menu,
        [
          {
            ...{ id: "menu", label: "Settings", icon: "settings" },
            ...{ hint: { action: "menu" }, quiet: true, action: settings },
          },
        ],
        0,
        [menu.w],
      );
    },
    0.5,
  );
}
