/**
 * What is wrong with the ship, worst first (#422): what failed, where it is, and a button for what
 * can be mended from here. While somebody works, the bar of that work stands on top. The client
 * puts the list together from accepted rows (`apps/client/src/ship-trouble.ts`).
 */
import { drawMeterBar } from "./kit/charts/meters";
import { drawButton, buttonWidth } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { clampLines, drawText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export interface ShipTrouble {
  readonly id: string;
  readonly icon: KitIcon;
  readonly title: string;
  readonly detail: string;
  /** Danger: people or the ship are lost if nobody acts. */
  readonly danger: boolean;
  /** Air rushes out of a room right now. */
  readonly losingAir?: boolean;
  /** What to pass on to start the patch. Only while the damage is in reach. */
  readonly patch?: string;
}
export interface ShipRepairWork {
  readonly label: string;
  /** In `performance.now()` milliseconds. */
  readonly startedAt: number;
  readonly finishAt: number;
}
/** Repair drones: what they do now, and the one thing the player can tell them. */
export interface DroneRepair {
  readonly title: string;
  readonly detail: string;
  /** They wait for something. */
  readonly waiting?: boolean;
  readonly order?: "send" | "resume" | "stop" | "pay";
  /** On the button of `pay`: the sum. */
  readonly price?: string;
}
export interface ShipTroubleState {
  readonly drones?: DroneRepair;
  readonly items: readonly ShipTrouble[];
  readonly work?: ShipRepairWork;
  /** How the last work ended, shown for a moment. */
  readonly ended?: { at: number; text: string; good: boolean };
}

export const SHIP_TROUBLE_W = 330;
const HEAD = 32,
  ROW = 44,
  WORK = 52,
  MORE = 36,
  LINE = 17,
  ENDED_MS = 2600;
const ORDERS = {
  send: "Send",
  resume: "Go on",
  stop: "Stop",
  pay: "Repair",
} as const;
/** Rows that fit into a height; the worst always stay. */
const rowsIn = (count: number, room: number) =>
  count * ROW <= room ? count : Math.max(1, Math.floor((room - MORE) / ROW));

const droneButton = (ui: CanvasUI, { order, price }: DroneRepair) => {
  const label = price ?? (order ? ORDERS[order] : "");
  return { label, width: buttonWidth(ui, label) };
};
/** What the drones do. What they wait for has to be read to its end, so it may take three lines. */
const droneLines = (ui: CanvasUI, drones: DroneRepair, w: number) =>
  drones.waiting
    ? clampLines(
        ui,
        drones.detail,
        w - 56 - (drones.order ? droneButton(ui, drones).width : 0),
        3,
        13,
      ).lines
    : [drones.detail];

/** Returns the space it took, or nothing when all is well. */
export function drawShipTrouble(
  ui: CanvasUI,
  area: Rect,
  state: ShipTroubleState | undefined,
  actions: {
    patch?: (id: string) => void;
    cancel?: () => void;
    drones?: (order: NonNullable<DroneRepair["order"]>) => void;
    /** The full list, in the ship systems window. */
    open?: () => void;
  },
  now = performance.now(),
): Rect | undefined {
  if (!state) return;
  const ended =
    !state.work && state.ended && now - state.ended.at < ENDED_MS
      ? state.ended
      : undefined;
  const top = state.work || ended;
  if (!top && !state.items.length) return;
  const w = Math.min(SHIP_TROUBLE_W, area.w),
    head = state.items.length ? HEAD : 8,
    drones = state.items.length ? state.drones : undefined,
    said = drones ? droneLines(ui, drones, w) : [],
    droneRow = ROW + Math.max(0, said.length - 1) * LINE,
    fixed = head + (top ? WORK : 0) + (drones ? droneRow : 0) + 6,
    most = Math.min(3, state.items.length),
    shown =
      most &&
      rowsIn(most, area.h - fixed - (state.items.length > most ? MORE : 0)),
    more = state.items.length - shown,
    r = {
      x: area.x,
      y: area.y,
      w,
      h: fixed + shown * ROW + (more ? MORE : 0),
    };
  const danger = state.items.some((item) => item.danger);
  drawPlate(ui, r, {
    accent: danger
      ? palette.red
      : state.items.length
        ? palette.gold
        : palette.blue,
  });
  let y = r.y + 8;
  if (state.items.length) {
    const color = danger ? palette.red : palette.gold;
    drawIcon(
      ui,
      { x: r.x + 11, y, w: 18, h: 18 },
      danger ? "siren" : "warning",
      {
        color,
      },
    );
    drawText(ui, "Ship damage", r.x + 36, y, { size: 16, color, width: w / 2 });
    if (state.items.length > 1)
      drawText(
        ui,
        "Worst first",
        r.x + w - 12 - textWidth(ui, "Worst first", 13),
        y + 3,
        {
          size: 13,
          color: palette.muted,
        },
      );
    y += HEAD - 8;
  }
  if (state.work) {
    const { label, startedAt, finishAt } = state.work,
      left = Math.max(0, finishAt - now),
      stop = actions.cancel ? buttonWidth(ui, "Cancel") : 0,
      bar = w - 36 - stop;
    drawText(ui, `${label} · ${Math.ceil(left / 1000)} s`, r.x + 12, y + 6, {
      size: 15,
      width: bar,
    });
    drawMeterBar(
      ui,
      { x: r.x + 12, y: y + 30, w: bar, h: 7 },
      1 - left / Math.max(1, finishAt - startedAt),
      palette.blue,
    );
    if (actions.cancel)
      drawButton(
        ui,
        "repair-cancel",
        "Cancel",
        { x: r.x + w - 12 - stop, y: y + 5, w: stop, h: 36 },
        actions.cancel,
      );
    ui.wake(33);
    y += WORK;
  } else if (ended) {
    drawText(ui, ended.text, r.x + 12, y + 14, {
      size: 15,
      color: ended.good ? palette.green : palette.gold,
      width: w - 24,
    });
    ui.wake(Math.max(50, ended.at + ENDED_MS - now));
    y += WORK;
  }
  for (const item of state.items.slice(0, shown)) {
    const color = item.danger ? palette.red : palette.gold,
      patch = !state.work && item.patch && actions.patch,
      button = patch ? buttonWidth(ui, "Patch") : 0,
      width = w - 48 - (button && button + 8);
    drawIcon(ui, { x: r.x + 12, y: y + 9, w: 18, h: 18 }, item.icon, { color });
    drawText(ui, item.title, r.x + 38, y + 2, { size: 15, width });
    drawText(ui, item.detail, r.x + 38, y + 22, {
      size: 13,
      color: palette.muted,
      width,
    });
    if (patch)
      drawButton(
        ui,
        "patch-" + item.id,
        "Patch",
        { x: r.x + w - 12 - button, y: y + 3, w: button, h: 36 },
        () => patch(item.patch!),
        { variant: "primary", description: `Patch: ${item.title}` },
      );
    y += ROW;
  }
  if (drones) {
    const { order } = drones,
      send = order && actions.drones,
      { label, width: wide } = droneButton(ui, drones),
      button = send ? wide : 0,
      width = w - 48 - (button && button + 8);
    drawIcon(ui, { x: r.x + 12, y: y + 9, w: 18, h: 18 }, "drone", {
      color: drones.waiting ? palette.gold : palette.blue,
    });
    drawText(ui, drones.title, r.x + 38, y + 2, { size: 15, width });
    said.forEach((line, i) =>
      drawText(ui, line, r.x + 38, y + 22 + i * LINE, {
        size: 13,
        color: drones.waiting ? palette.gold : palette.muted,
        width,
      }),
    );
    if (send)
      drawButton(
        ui,
        "repair-drones",
        label,
        { x: r.x + w - 12 - button, y: y + 3, w: button, h: 36 },
        () => send(order),
        {
          description: `${ORDERS[order]}: ${drones.title}${drones.price ? `, ${drones.price}` : ""}`,
        },
      );
    y += droneRow;
  }
  if (more)
    drawButton(
      ui,
      "ship-trouble-more",
      `${more} more`,
      { x: r.x + 10, y, w: w - 20, h: 30 },
      () => actions.open?.(),
      { variant: "ghost", icon: "gauge", disabled: !actions.open },
    );
  return r;
}
