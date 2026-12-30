/** The station mends the ship at its berth for credits (#1442): what, how long and for how much, before
 * anything is paid. */
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawText, nameText } from "./kit/display/text";
import { iconPainter } from "./kit/display/icon";
import type { ScreenSheet } from "./screens/sheet";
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
  /** Difference from the owner's wallet for the work in stock. */
  readonly creditGap?: number;
  /** So many the player can pay now, and their price. */
  readonly affordable: number;
  readonly credits: number;
  readonly seconds: number;
  /** What comes off the shelves for those. */
  readonly goods: readonly { name: string; quantity: number }[];
  /** Names of what the shops are short of. */
  readonly short: readonly string[];
  readonly excluded?: readonly {
    name: string;
    count: number;
    missing: readonly string[];
  }[];
}
export interface RepairResult {
  readonly status: string;
  readonly endedMicros: bigint;
  readonly text: string;
}
export const lastJob = (report: RepairResult) =>
  `Last job · ${report.status}. ${report.text}.`;
export const creditsText = (n: number) => `${n.toLocaleString("en-US")} cr`;
/** "All 9 repairs", "4 of 9 repairs", "1 repair". */
export const repairsText = (n: number, all: number) =>
  all === 1 && n === 1
    ? "1 repair"
    : n === all
      ? `All ${all} repairs`
      : `${n} of ${all} repairs`;
const timeText = (seconds: number) =>
  seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
const LINE = 18;

/** Only the station knows which individual jobs the count covers. */
export function repairLimits(s: StationRepair, compact = false): string {
  const left = s.repairs - s.affordable;
  if (!left) return "";
  const excluded = s.excluded ?? [];
  const details = excluded
    .slice(0, compact ? 1 : undefined)
    .map(({ name, count, missing }) => {
      const system = count > 1 ? `${count} × ${name}` : name;
      return `${system} ${count > 1 ? "need" : "needs"} ${missing.length ? missing.join(", ") : "credits"}.`;
    });
  if (compact && excluded.length > 1)
    details.push(`+${left - excluded[0]!.count} more.`);
  const material =
    compact && s.short.length > 1
      ? s.short[0] + " +" + (s.short.length - 1)
      : s.short.join(", ");
  return [
    s.affordable ? `${left} left out.` : `${left} still damaged.`,
    details.length
      ? details.join(" ")
      : material
        ? `Short of ${material}.`
        : "",
    s.affordable < s.possible
      ? s.creditGap
        ? `Need ${creditsText(s.creditGap)} more.`
        : `${creditsText(s.possibleCredits)} for ${s.possible}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export const NO_REPAIR_OFFER = "No repair quote";

/** The same terms on the engineering console and at the service desk. */
export function repairQuote(
  s: StationRepair,
  report?: RepairResult,
): Pick<ScreenSheet, "figure" | "text"> {
  return {
    figure: {
      art: "repair",
      value: s.affordable ? creditsText(s.credits) : "Unavailable",
      tone: "warning",
      label: repairsText(s.affordable, s.repairs),
    },
    text:
      [repairLimits(s, true), report && lastJob(report)]
        .filter(Boolean)
        .join(" ") || undefined,
  };
}

function notes(s: StationRepair): string[] {
  return [
    ...(s.goods.length
      ? [
          `From the shops: ${s.goods.map((g) => `${g.quantity} ${g.name}`).join(", ")}.`,
        ]
      : []),
    ...(s.affordable ? [] : ["Stand by a broken part to patch it for free."]),
    "Your materials here and aboard go first. Stop work to keep unused material.",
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
    limits = repairLimits(s),
    lines = limits ? ui.wrap(limits, r.w - 20, 14, "body") : [],
    extra = lines.length * LINE,
    h = (narrow ? 94 : 56) + extra,
    buttonW = narrow ? r.w - 16 : 200,
    textW = (narrow ? r.w : r.w - buttonW - 16) - 20,
    count = repairsText(s.affordable, s.repairs);
  drawPlate(ui, { ...r, h });
  drawText(ui, count, r.x + 10, r.y + 8, { size: 15, width: textW });
  drawText(
    ui,
    [s.affordable ? timeText(s.seconds) : "", nameText(s.stationName)]
      .filter(Boolean)
      .join(" · "),
    r.x + 10,
    r.y + 29,
    { size: 13, color: palette.muted, width: textW },
  );
  lines.forEach((line, i) =>
    drawText(ui, line, r.x + 10, r.y + 49 + i * LINE, {
      size: 14,
      color: palette.gold,
    }),
  );
  drawButton(
    ui,
    "station-repair",
    s.affordable ? `Repair · ${creditsText(s.credits)}` : "Unavailable",
    {
      x: narrow ? r.x + 8 : r.x + r.w - 8 - buttonW,
      y: r.y + (narrow ? 50 + extra : 10),
      w: buttonW,
      h: 36,
    },
    () => pay?.(),
    {
      icon: "wrench",
      variant: "primary",
      pending: options?.pending,
      disabled: !pay || !s.affordable || options?.disabled || options?.pending,
      description: `${count} for ${creditsText(s.credits)}. ${limits}`.trim(),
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
  readonly progress?: string;
  readonly report?: RepairResult;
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
    const { offer, progress, report, pending, connected, notice } = read();
    let y = r.y;
    if (report && !progress)
      for (const text of ui.wrap(lastJob(report), r.w - 20, 14, "body")) {
        drawText(ui, text, r.x + 10, y, { size: 14, color: palette.text });
        y += 21;
      }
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
      (offer || (report && !progress)
        ? undefined
        : {
            text: progress ?? NO_REPAIR_OFFER,
            tone: undefined,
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
