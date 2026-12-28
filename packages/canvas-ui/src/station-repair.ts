/** The station mends the ship at its berth for credits (#1442): what, how long and for how much, before
 * anything is paid. */
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawText, nameText } from "./kit/display/text";
import { iconPainter } from "./kit/display/icon";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { createWindowManager } from "./window-manager";

export interface StationRepair {
  readonly stationId: string;
  readonly stationName: string;
  /** Damaged places of the ship. */
  readonly repairs: number;
  /** So many of them the station has the material for, and their price. */
  readonly possible: number;
  readonly possibleCredits: number;
  /** So many the player can pay now, and their price. */
  readonly affordable: number;
  readonly credits: number;
  readonly seconds: number;
  /** What comes off the shelves for those. */
  readonly goods: readonly { name: string; quantity: number }[];
  /** Names of what the shops are short of. */
  readonly short: readonly string[];
}
export const creditsText = (n: number) => `${n.toLocaleString("en-US")} cr`;
/** "All 9 repairs", "4 of 9 repairs", "1 repair". */
export const repairsText = (n: number, all: number) =>
  all === 1
    ? "1 repair"
    : n === all
      ? `All ${all} repairs`
      : `${n} of ${all} repairs`;
const timeText = (seconds: number) =>
  seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
const LINE = 18;

function notes(s: StationRepair): string[] {
  const { goods, short, affordable, possible, repairs } = s;
  return [
    ...(goods.length
      ? [
          `From the shops: ${goods.map((g) => `${g.quantity} ${g.name}`).join(", ")}.`,
        ]
      : []),
    ...(affordable < possible
      ? [
          `${repairsText(possible, repairs)} would cost ${creditsText(s.possibleCredits)}.`,
        ]
      : []),
    ...(short.length
      ? [
          `The shops do not have enough${affordable ? " for the rest" : ""}: ${short.join(", ")}.`,
        ]
      : []),
    // Without money or material there is still a way.
    ...(affordable
      ? []
      : [
          "Hands can patch a broken part for nothing: stand next to it in the ship.",
        ]),
    "Your own material on the cargo grid and at the station is used first. Stop the work, and what is left of the material is yours.",
  ];
}

/** Returns the height it took. */
export function drawStationRepair(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  s: StationRepair,
  pay?: () => void,
  options?: { readonly disabled?: boolean; readonly pending?: boolean },
): number {
  const narrow = r.w < 550,
    h = narrow ? 94 : 56,
    buttonW = narrow ? r.w - 16 : 200,
    textW = (narrow ? r.w : r.w - buttonW - 16) - 20;
  drawPlate(ui, { ...r, h });
  drawText(
    ui,
    `${nameText(s.stationName)} · ${repairsText(s.affordable, s.repairs)}`,
    r.x + 10,
    r.y + 8,
    { size: 15, width: textW },
  );
  drawText(
    ui,
    s.affordable
      ? `The drones need about ${timeText(s.seconds)}`
      : s.possible
        ? "You do not have enough credits"
        : "The shops do not have the material now",
    r.x + 10,
    r.y + 29,
    {
      size: 13,
      color: s.affordable ? palette.muted : palette.gold,
      width: textW,
    },
  );
  drawButton(
    ui,
    "station-repair",
    s.credits ? `Repair · ${creditsText(s.credits)}` : "Repair",
    {
      x: narrow ? r.x + 8 : r.x + r.w - 8 - buttonW,
      y: r.y + (narrow ? 50 : 10),
      w: buttonW,
      h: 36,
    },
    () => pay?.(),
    {
      icon: "wrench",
      variant: "primary",
      pending: options?.pending,
      disabled: !pay || !s.affordable || options?.disabled || options?.pending,
      description: `${repairsText(s.affordable, s.repairs)} for ${s.credits.toLocaleString("en-US")} credits`,
    },
  );
  let y = r.y + h + 8;
  for (const line of notes(s).flatMap((note) =>
    ui.wrap(note, r.w - 20, 13, "body"),
  )) {
    drawText(ui, line, r.x + 10, y, { size: 13, color: palette.muted });
    y += LINE;
  }
  return y - r.y;
}

/** The repair desk on foot, at the workbench of the own hangar (#2528). */
export interface RepairDeskView {
  /** The ship on the pad outside. */
  readonly ship: string;
  readonly offer?: StationRepair;
  /** The drones have begun. */
  readonly working?: boolean;
  readonly connected: boolean;
  readonly pending: boolean;
  readonly notice?: { text: string; tone?: "success" | "danger" };
}
export function createRepairWindow(
  read: () => RepairDeskView,
  actions: { pay(credits: number): void; close(): void },
) {
  let owner: CanvasUI | undefined,
    manager: ReturnType<typeof createWindowManager> | undefined,
    height = 200;
  const close = () => {
    if (!read().pending) actions.close();
    return true;
  };
  /** Returns the height it took. */
  function paint(ui: CanvasUI, r: Rect) {
    const { offer, working, pending, connected, notice } = read();
    let y = r.y;
    if (offer)
      y +=
        drawStationRepair(
          ui,
          { ...r, y },
          offer,
          () => actions.pay(offer.credits),
          { pending, disabled: !connected },
        ) + 6;
    const line =
      notice ??
      (offer
        ? undefined
        : {
            text: working
              ? "The drones are at work on it. You can go for a walk."
              : "The ship is whole. There is nothing to repair.",
            tone: working ? undefined : ("success" as const),
          });
    if (line)
      for (const text of ui.wrap(line.text, r.w - 20, 15, "body")) {
        drawText(ui, text, r.x + 10, y, {
          size: 15,
          color:
            line.tone === "success"
              ? palette.green
              : line.tone === "danger"
                ? palette.red
                : palette.text,
        });
        y += 21;
      }
    return y - r.y;
  }
  return {
    close,
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    dispose: () => {},
    /** The contents without a window around them, for the gallery. */
    paint,
    draw(ui: CanvasUI) {
      if (owner !== ui) {
        owner = ui;
        manager = createWindowManager(ui);
      }
      const w = Math.min(600, ui.width - 16),
        h = Math.min(height + 76, ui.height - 76),
        rect = { x: (ui.width - w) / 2, y: 64, w, h };
      if (!manager!.isOpen("repair")) manager!.open("repair", rect);
      manager!.draw(
        [
          {
            id: "repair",
            look: "place",
            title: `Repair ${nameText(read().ship)}`,
            icon: iconPainter("wrench"),
            rect,
            minimumWidth: 300,
            minimumHeight: 200,
            minimizable: false,
            maximizable: false,
            closeDisabled: read().pending,
            onClose: close,
            draw: ({ viewport }) => (height = paint(ui, viewport)),
          },
        ],
        { touch: ui.pointerType === "touch" || ui.width < 540 },
      );
    },
  };
}
