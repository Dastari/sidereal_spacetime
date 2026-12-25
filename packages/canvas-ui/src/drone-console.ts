/**
 * The arena's drone console and damage board (#490). It shows what the server
 * says and sends requests; it decides nothing.
 */
import {
  DRONE_BEHAVIOURS,
  DRONE_FIRE,
  DRONE_RETURNS,
  DRONE_TYPES,
  DRONES,
  MAX_DRONE_LEVEL,
  MAX_DRONES,
  type DroneBehaviour,
  type DroneFire,
  type DroneReturns,
  type DroneType,
} from "@sidereal/sim/drones";
import { createSelect, type ChoiceOption } from "./kit/choices";
import { drawSlider } from "./kit/choices/sliders";
import { drawSegmented } from "./kit/choices/toggles";
import { createDataTable, type TableColumn } from "./kit/data";
import { touching } from "./kit/data/interaction";
import { createScrollArea, GUTTER } from "./kit/data/scroll-area";
import { drawButton, drawToggleButton } from "./kit/display/button";
import { drawText, nameText } from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { palette, type CanvasUI } from "./toolkit";
import { createWindowManager } from "./window-manager";

export interface DroneOrder {
  droneType: DroneType;
  count: number;
  /** 0 matches the player's own level. */
  level: number;
  behaviour: DroneBehaviour;
  armourId: string;
  fire: DroneFire;
  returns: DroneReturns;
}
export const FIRST_ORDER: DroneOrder = {
  droneType: "trooper",
  count: 3,
  level: 0,
  behaviour: "cover",
  armourId: "none",
  fire: "training",
  returns: "never",
};
export interface DroneScoreRow {
  id: string;
  own: boolean;
  name: string;
  damage: number;
  taken: number;
  shots: number;
  hits: number;
  kills: number;
  falls: number;
  farthestM: number;
  dps: number;
  bestDps: number;
}
export interface DroneFallRow {
  id: string;
  name: string;
  drone: string;
  /** Tells two drones of a type apart. */
  number: number;
  level: number;
  weapon: string;
  how: string;
  distanceM: number;
  seconds: number;
  atMs: number;
}
export interface DroneBoard {
  scores: readonly DroneScoreRow[];
  /** Newest first. */
  falls: readonly DroneFallRow[];
}
export interface DroneConsoleState extends DroneBoard {
  standing: number;
  room: number;
  wave: number;
  endlessAmmo: boolean;
  /** The player's own level. */
  level?: number;
  /** Every armour set of the game, from the item catalogue. */
  armour: readonly ChoiceOption[];
  pending?: boolean;
  error?: string;
  /** Why nothing can be asked for here, for example "Step up to the console". */
  blocked?: string;
}
export interface DroneConsoleActions {
  spawn: (order: DroneOrder) => void;
  clear: () => void;
  ammo: (endless: boolean) => void;
  close: () => void;
}

const choices = <T extends string>(
  values: readonly T[],
  labels: Record<T, string>,
) => values.map((value) => ({ value, label: labels[value] }));
const TYPE_CHOICES = DRONE_TYPES.map((value) => ({
  value,
  label: DRONES[value].name,
}));
const BEHAVIOUR_CHOICES = choices(DRONE_BEHAVIOURS, {
  still: "Stand still",
  strafe: "Strafe",
  cover: "Take cover",
  hunt: "Hunt",
});
const FIRE_CHOICES = choices(DRONE_FIRE, {
  off: "Off",
  training: "Training",
  full: "Full",
});
const RETURN_CHOICES = choices(DRONE_RETURNS, {
  never: "Never",
  after5: "After 5 s",
  waves: "Endless waves",
});
/** What each drone is good at, for who meets it the first time. */
const ABOUT: Record<DroneType, string> = {
  scout: "Fast and weak. Short bursts from a small gun.",
  trooper: "Rifle bursts from the middle distance.",
  shield: "Stops shots from the front. Go round it, or wait until it fires.",
  sniper: "Shows a long aim line, then one hard shot.",
  brute: "Slow and heavy. Two cannons, long bursts.",
};

const whole = (n: number) => Math.round(n).toLocaleString("en");
const metres = (n: number) => `${n.toFixed(n < 10 ? 1 : 0)} m`;
export const hitRate = (s: Pick<DroneScoreRow, "shots" | "hits">) =>
  s.shots ? s.hits / s.shots : 0;
/** "Level 3 · Rifle · 12 m · 2.4 s", beside the drone's name and number. */
export const fallText = (f: DroneFallRow) =>
  `Level ${f.level} · ${f.weapon}${f.how === "shot" ? "" : `, ${f.how}`} · ${metres(f.distanceM)} · ${f.seconds.toFixed(1)} s`;

const COLUMNS: readonly TableColumn<DroneScoreRow>[] = [
  { id: "name", title: "Player", value: (s) => nameText(s.name), minWidth: 90 },
  {
    id: "dps",
    title: "Damage/s",
    value: (s) => s.bestDps,
    format: (v) => whole(Number(v)),
    width: 106,
    align: "end",
  },
  {
    id: "damage",
    title: "Damage",
    value: (s) => s.damage,
    format: (v) => whole(Number(v)),
    width: 78,
    align: "end",
  },
  {
    id: "hits",
    title: "Hits",
    value: hitRate,
    format: (_v, s) =>
      s ? `${s.hits}/${s.shots} · ${Math.round(hitRate(s) * 100)}%` : "",
    width: 112,
    align: "end",
  },
  {
    id: "range",
    title: "Range",
    value: (s) => s.farthestM,
    format: (v) => metres(Number(v)),
    width: 66,
    align: "end",
  },
  {
    id: "kills",
    title: "Drones",
    value: (s) => s.kills,
    width: 66,
    align: "end",
  },
  {
    id: "falls",
    title: "Falls",
    value: (s) => s.falls,
    width: 56,
    align: "end",
  },
];

/** The board: who did what, and how each drone went down. Fills `r`. */
export function createDroneBoard(ui: CanvasUI, id: string) {
  const table = createDataTable<DroneScoreRow>(ui, id + "-scores", {
    label: "Damage board",
    columns: COLUMNS,
    keyOf: (s) => s.id,
    state: { sort: [{ column: "dps", descending: true }], density: "compact" },
    cardsBelow: 0,
  });
  return {
    draw(r: Rect, board: DroneBoard) {
      if (!board.scores.length && !board.falls.length) {
        drawText(ui, "No numbers yet. Spawn drones and shoot.", r.x, r.y + 8, {
          size: 16,
          color: palette.muted,
          width: r.w,
        });
        return;
      }
      // The column titles, a row for each player and room for a scroll bar.
      const rows = Math.max(2, board.scores.length) * (touching(ui) ? 44 : 30),
        head = Math.min(34 + rows + GUTTER, r.h * 0.5);
      table.draw({ ...r, h: head }, { rows: board.scores, toolbar: false });
      let y = r.y + head + 14;
      drawText(ui, "How they fell", r.x, y, { size: 16, width: r.w });
      y += 26;
      for (const f of board.falls) {
        if (y + 20 > r.y + r.h) break;
        const left = Math.min(230, r.w * 0.45);
        drawText(ui, `${f.drone} ${f.number}`, r.x, y, {
          size: 14,
          width: 84,
        });
        drawText(ui, f.name, r.x + 88, y, {
          name: true,
          size: 14,
          color: palette.muted,
          width: left - 92,
        });
        drawText(ui, fallText(f), r.x + left, y, {
          size: 14,
          width: r.w - left,
        });
        y += 22;
      }
    },
  };
}

/** The setup page. Returns the height used. */
export function createDroneSetup(ui: CanvasUI, id: string) {
  const armour = createSelect(ui, id + "-armour");
  return {
    draw(
      r: Rect,
      s: DroneConsoleState,
      order: DroneOrder,
      change: (next: DroneOrder) => void,
      actions: DroneConsoleActions,
      touch: boolean,
    ) {
      const narrow = r.w < 430,
        h = touch ? 44 : 34,
        label = narrow ? 0 : 104;
      let y = r.y;
      const row = (name: string, draw: (box: Rect) => void, height = h) => {
        drawText(ui, name, r.x, narrow ? y : y + (height - 18) / 2, {
          size: 15,
          color: palette.muted,
          width: narrow ? r.w : label - 8,
        });
        if (narrow) y += 20;
        draw({ x: r.x + label, y, w: r.w - label, h: height });
        y += height + 8;
      };
      const set = (part: Partial<DroneOrder>) => change({ ...order, ...part });
      const pick = <T extends string>(
        name: string,
        options: readonly { value: T; label: string }[],
        value: T,
        to: (value: T) => void,
      ) =>
        row(name, (box) =>
          drawSegmented<T>(ui, `${id}-${name}`, box, {
            label: name,
            options,
            value,
            change: to,
          }),
        );
      pick("Drone", TYPE_CHOICES, order.droneType, (droneType) =>
        set({ droneType }),
      );
      drawText(ui, ABOUT[order.droneType], r.x + label, y - 4, {
        size: 14,
        color: palette.muted,
        width: r.w - label,
      });
      y += 20;
      row("How many", (box) => {
        drawText(ui, String(order.count), box.x, box.y + (h - 18) / 2, {
          size: 17,
          width: 30,
        });
        drawSlider(
          ui,
          id + "-count",
          { ...box, x: box.x + 34, y: box.y + (h - 30) / 2, w: box.w - 34 },
          {
            label: "How many",
            bare: true,
            min: 1,
            max: MAX_DRONES,
            step: 1,
            value: order.count,
            change: (count) => set({ count }),
          },
        );
      });
      row("Level", (box) => {
        const mine = order.level === 0,
          button = 116;
        drawText(
          ui,
          mine ? (s.level ? String(s.level) : "–") : String(order.level),
          box.x,
          box.y + (h - 18) / 2,
          { size: 17, width: 30 },
        );
        drawSlider(
          ui,
          id + "-level",
          {
            ...box,
            x: box.x + 34,
            y: box.y + (h - 30) / 2,
            w: box.w - 42 - button,
          },
          {
            label: "Level",
            bare: true,
            min: 1,
            max: MAX_DRONE_LEVEL,
            step: 1,
            value: mine ? (s.level ?? 1) : order.level,
            change: (level) => set({ level }),
          },
        );
        drawToggleButton(
          ui,
          id + "-match",
          "Match mine",
          mine,
          { ...box, x: box.x + box.w - button, w: button },
          (on) => set({ level: on ? 0 : (s.level ?? 1) }),
        );
      });
      pick("Behaviour", BEHAVIOUR_CHOICES, order.behaviour, (behaviour) =>
        set({ behaviour }),
      );
      row("Armour", (box) =>
        armour.draw(box, {
          label: "Armour",
          options: s.armour,
          value: order.armourId,
          change: (armourId) => set({ armourId }),
        }),
      );
      pick("Fires back", FIRE_CHOICES, order.fire, (fire) => set({ fire }));
      pick("Comes back", RETURN_CHOICES, order.returns, (returns) =>
        set({ returns }),
      );
      pick(
        "My ammo",
        [
          { value: "normal", label: "Normal" },
          { value: "endless", label: "Never runs out" },
        ],
        s.endlessAmmo ? "endless" : "normal",
        (value) => actions.ammo(value === "endless"),
      );
      return y - r.y;
    },
    /** What stands in the arena, and the two buttons. They stay in sight while the settings scroll. */
    foot(
      r: Rect,
      s: DroneConsoleState,
      order: DroneOrder,
      actions: DroneConsoleActions,
      touch: boolean,
    ) {
      let y = r.y;
      const over = order.count > s.room;
      const line =
        s.error ??
        s.blocked ??
        (over
          ? s.room
            ? `Only ${s.room} more fit in the arena.`
            : "The arena is full. Clear it first."
          : s.standing
            ? `${s.standing} in the arena${s.wave ? `, wave ${s.wave}` : ""}. Room for ${s.room} more.`
            : "The arena is empty.");
      drawText(ui, line, r.x, y + 2, {
        size: 15,
        color: s.error
          ? palette.red
          : over || s.blocked
            ? palette.gold
            : palette.muted,
        width: r.w,
      });
      y += 28;
      const half = (r.w - 10) / 2,
        tall = touch ? 48 : 42;
      drawButton(
        ui,
        id + "-spawn",
        "Spawn",
        { x: r.x, y, w: half, h: tall },
        () => actions.spawn(order),
        {
          variant: "danger",
          uppercase: true,
          disabled: over || !!s.blocked,
          pending: s.pending,
          reason: over || s.blocked ? line : undefined,
        },
      );
      drawButton(
        ui,
        id + "-clear",
        "Clear arena",
        { x: r.x + half + 10, y, w: half, h: tall },
        actions.clear,
        {
          uppercase: true,
          disabled: !!s.blocked || (!s.standing && !s.wave),
          pending: s.pending,
        },
      );
    },
  };
}
/** The line and the two buttons under the settings. */
export const footHeight = (touch: boolean) => 28 + (touch ? 48 : 42);

/** The window at the console: set up a fight, or read the board. */
export function createDroneConsole(
  read: () => DroneConsoleState,
  actions: DroneConsoleActions,
  first: "setup" | "board" = "setup",
): CanvasServiceView & { close: () => boolean } {
  let manager: ReturnType<typeof createWindowManager> | undefined,
    owner: CanvasUI | undefined,
    setup: ReturnType<typeof createDroneSetup>,
    board: ReturnType<typeof createDroneBoard>,
    settings: ReturnType<typeof createScrollArea>;
  let page: string = first,
    order = FIRST_ORDER;
  const close = () => {
    actions.close();
    return true;
  };
  return {
    close,
    allowWalking: true,
    scroll: (delta, x, y) => manager?.scroll(delta, x, y) ?? false,
    draw(ui) {
      if (!manager || owner !== ui) {
        manager?.closeContextMenu();
        owner = ui;
        manager = createWindowManager(ui);
        setup = createDroneSetup(ui, "drone-setup");
        board = createDroneBoard(ui, "drone-board");
        settings = createScrollArea(ui, "drone-settings", {
          label: "Drone settings",
        });
      }
      const touch = ui.pointerType === "touch" || ui.width < 540;
      const rect = {
        x: 12,
        y: 64,
        w: Math.min(660, ui.width - 24),
        h: Math.min(touch ? 760 : 560, ui.height - 84),
      };
      if (!manager.isOpen("drones")) manager.open("drones", rect);
      const state = read();
      manager.draw(
        [
          {
            id: "drones",
            title: "Drone console",
            rect,
            minimumWidth: 320,
            minimizable: false,
            onClose: close,
            draw: ({ viewport: content, touch }) => {
              const tabs = touch ? 44 : 34;
              drawTabs(
                ui,
                "drone-pages",
                { ...content, h: tabs },
                {
                  items: [
                    { id: "setup", label: "Set up" },
                    { id: "board", label: "Damage board" },
                  ],
                  value: page,
                  change: (next) => {
                    page = next;
                    ui.invalidate();
                  },
                },
              );
              const body = {
                ...content,
                y: content.y + tabs + 12,
                h: content.h - tabs - 12,
              };
              if (page === "board") {
                board.draw(body, state);
                return content.h;
              }
              const foot = footHeight(touch);
              settings.draw({ ...body, h: body.h - foot - 8 }, (v) => ({
                h: setup.draw(
                  { x: v.x, y: v.y, w: v.w - 4, h: 0 },
                  state,
                  order,
                  (next) => {
                    order = next;
                    ui.invalidate();
                  },
                  actions,
                  touch,
                ),
              }));
              setup.foot(
                { ...body, y: body.y + body.h - foot, h: foot },
                state,
                order,
                actions,
                touch,
              );
              return content.h;
            },
          },
        ],
        { touch },
      );
    },
  };
}
