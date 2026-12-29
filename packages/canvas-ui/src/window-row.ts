/** The windows of the player in one quiet row at the top right: the same row on foot, at the helm
 * and outside, each with its key (#3039). In a small window they fold into one sign with a list. */
import type { ActionId } from "./input/actions";
import { drawPlate, onPicture } from "./kit/display/hud";
import { iconPainter, type KitIcon } from "./kit/display/icon";
import {
  drawStripCells,
  drawStripRule,
  stripWidths,
  type StripCell,
} from "./kit/display/strip";
import { drawMenu, toggleMenu } from "./kit/overlays/menu";
import { flightButtons, topHudLayout } from "./system-menu-layout";
import type { CanvasUI, GridNavigation } from "./toolkit";
import type { Rect } from "./layout";

/** What each entry opens. Without a way to open it, an entry is not there. */
export interface WindowRowActions {
  quests?: () => void;
  map?: () => void;
  inventory?: () => void;
  character?: () => void;
  skills?: () => void;
  ship?: () => void;
  factions?: () => void;
}
export interface WindowRowNews {
  /** Quests that can be handed in. */
  readonly ready?: number;
  /** Points that wait to be spent. */
  readonly points?: number;
  readonly level?: number;
}
type Entry = keyof WindowRowActions;
/** In the order of use. */
const ENTRIES: readonly (readonly [
  Entry,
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
  [
    "character",
    "character",
    "Character",
    "user",
    "Gear, suit, wallet and looks.",
  ],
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
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export function windowCells(
  actions: WindowRowActions,
  { ready = 0, points = 0, level }: WindowRowNews = {},
): (StripCell & { action: () => void })[] {
  return ENTRIES.flatMap(([id, action, label, icon, note]) => {
    const run = actions[id];
    if (!run) return [];
    return [
      {
        ...{ id: "window-" + id, label, icon, large: true, hint: { action } },
        note:
          id === "quests" && ready
            ? `${plural(ready, "quest")} can be handed in.`
            : id === "skills" && level !== undefined
              ? `Level ${level}.` +
                (points ? ` ${plural(points, "point")} to spend.` : "")
              : note,
        text:
          id === "quests" && ready
            ? `${ready} ready`
            : id === "skills" && points
              ? `+${points}`
              : undefined,
        action: run,
      },
    ];
  });
}
const settingsCell = (open: () => void, leave = false) =>
  ({
    ...(leave
      ? { id: "menu", label: "Leave practice", icon: "sign-out", large: true }
      : {
          ...{ id: "menu", label: "Settings", icon: "settings", large: true },
          note: "Picture, sound, keys and account.",
        }),
    ...{ hint: { action: "menu" }, action: open },
  }) as const satisfies StripCell;

/** One sign is never smaller than this. */
const LEAST = 46,
  RULE = 9;
/** `signs`: without their keys. `folded`: one sign that opens the list, and the settings. */
export type RowForm = "keys" | "signs" | "folded";
const bare = (cells: readonly StripCell[]) =>
  cells.map((cell) => ({ ...cell, hint: undefined }));
const sum = (widths: readonly number[]) =>
  widths.reduce((a, w) => a + w + 2, -2);
export function rowWidth(
  ui: CanvasUI,
  cells: readonly StripCell[],
  form: RowForm,
) {
  if (form === "folded") return LEAST;
  const shown = form === "keys" ? cells : bare(cells);
  return sum(stripWidths(ui, shown, LEAST)) + RULE;
}
/** Room for the settings beside the row. */
const settingsWidth = (ui: CanvasUI, form: RowForm) =>
  form === "keys"
    ? stripWidths(ui, [settingsCell(() => {})], LEAST)[0]!
    : LEAST;
const HEIGHT = 44,
  /** The name of the place on the left and the messages beside it want this much. */
  PLACE = 254,
  MESSAGES = 240;
/** Where the row and the name of the place stand, or the row beside the strip of the helm. The
 * richest form that covers nothing. */
export function placeWindowRow(
  ui: CanvasUI,
  cells: readonly StripCell[],
  helm?: Rect,
) {
  const { width } = ui,
    room =
      width -
      12 -
      (helm
        ? helm.x + helm.w + 8
        : PLACE + (ui.pointerType === "touch" ? MESSAGES : 0));
  const form: RowForm =
    (["keys", "signs"] as const).find(
      (form) => rowWidth(ui, cells, form) + settingsWidth(ui, form) + 4 <= room,
    ) ?? "folded";
  const top = topHudLayout(
    width,
    [rowWidth(ui, cells, form), settingsWidth(ui, form)],
    HEIGHT,
  );
  return helm
    ? {
        form,
        buttons: flightButtons(top, width, helm),
        vessel: helm,
        bottom: helm.y + helm.h,
      }
    : { form, ...top };
}

const LIST = "window-list";
export function createWindowRow(ui: CanvasUI) {
  /** A controller has the row, until it opens something or goes back. */
  let reaching = false,
    opened = false,
    shown: readonly (StripCell & { action: () => void })[] = [],
    form: RowForm = "keys",
    settings = () => {};
  const leave = () => {
    if (!reaching) return false;
    reaching = false;
    ui.focus = "";
    ui.keyboard = false;
    ui.invalidate();
    return true;
  };
  const then = (run: () => void) => () => {
    leave();
    run();
  };
  const ids = () => [...shown.map(({ id }) => id), "menu"];
  const grid: GridNavigation = {
    hint: "Left and Right choose. Enter opens. Escape returns to the game",
    enter(backward) {
      ui.focus = (backward ? ids().at(-1) : ids()[0])!;
    },
    key(code) {
      const all = ids(),
        at = all.indexOf(ui.focus);
      const step = { ArrowLeft: -1, ArrowRight: 1 }[code];
      // Up and down lead nowhere, and never into the rest of the picture.
      if (at < 0 || !step) return code === "ArrowUp" || code === "ArrowDown";
      ui.focus = all[(at + step + all.length) % all.length]!;
      ui.invalidate();
      return true;
    },
  };
  return {
    get reaching() {
      return reaching;
    },
    leave,
    /** The controller goes into the row. False where no row is painted. */
    reach() {
      if (!shown.length) return false;
      if (form === "folded") {
        toggleMenu(ui, LIST, LIST);
        return true;
      }
      reaching = true;
      opened = true;
      ui.keyboard = true;
      ui.focus = shown[0]!.id;
      ui.invalidate();
      return true;
    },
    /** Nothing of it is on the picture now. */
    hide() {
      shown = [];
      reaching = false;
    },
    draw(
      cells: typeof shown,
      as: RowForm,
      row: Rect,
      menu: Rect,
      open: () => void,
      /** `onPlate`: in a small window, not straight on the picture. */
      { onPlate, leave: leaves }: { onPlate: boolean; leave?: boolean },
    ) {
      shown = cells;
      form = as;
      settings = then(open);
      // A press elsewhere takes the controller out of it.
      if (reaching && !opened && !ids().includes(ui.focus)) reaching = false;
      opened = false;
      const first = ui.hits.length,
        apart = menu.y !== row.y,
        all = apart
          ? { ...menu, h: row.y + row.h - menu.y }
          : { ...row, w: menu.x + menu.w - row.x },
        paint = () => {
          const last = settingsCell(settings, leaves);
          if (form === "folded")
            drawStripCells(
              ui,
              row,
              [
                {
                  ...{ id: LIST, label: "Windows", icon: "grid", large: true },
                  note: "Quests, map, inventory and the others.",
                  action: () => toggleMenu(ui, LIST, LIST),
                },
              ],
              0,
              [row.w],
            );
          else {
            const signs = (form === "keys" ? cells : bare(cells)).map(
              (cell, i) => ({ ...cell, action: then(cells[i]!.action) }),
            );
            const widths = stripWidths(ui, signs, LEAST);
            drawStripCells(ui, row, signs, 2, widths);
            drawStripRule(
              ui,
              row.x + sum(widths) + RULE / 2,
              row.y + row.h / 2 - 10,
              20,
            );
          }
          drawStripCells(ui, menu, form === "keys" ? [last] : bare([last]), 0, [
            menu.w,
          ]);
        };
      if (onPlate) {
        for (const r of apart ? [row, menu] : [all]) drawPlate(ui, r);
        paint();
      } else onPicture(ui, all, paint, 0.5);
      if (reaching)
        for (const hit of ui.hits.slice(first))
          if (ids().includes(hit.id)) hit.grid = grid;
      if (form === "folded")
        drawMenu(
          ui,
          LIST,
          [
            ...cells.map(({ id, label, icon, text, action }) => ({
              ...{ id, label, action, detail: text },
              icon: iconPainter(icon!),
            })),
            { kind: "separator" as const, id: "rule" },
            {
              ...{ id: "settings", label: "Settings", action: open },
              icon: iconPainter("settings"),
            },
          ],
          { title: "Windows", align: "end" },
        );
    },
  };
}
export type WindowRow = ReturnType<typeof createWindowRow>;
