/**
 * Compact targeting-computer attack queue HUD panel (#3182).
 *
 * Uses the Sidereal Canvas UI kit exclusively (`drawPlate`, `drawButton`, `drawBadge`,
 * `drawText`, `drawSeparator`) so visuals, focus, hit handling, and theme stay unified.
 */
import { drawBadge } from "./kit/display/badge";
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import {
  drawSeparator,
  drawText,
  nameText,
  type KitTone,
} from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export interface AttackQueueTargetView {
  readonly id: string;
  readonly name: string;
  readonly distance?: string;
}

export interface AttackQueueHudState {
  readonly active?: AttackQueueTargetView;
  readonly next?: AttackQueueTargetView;
  readonly remainingCount: number;
  readonly total: number;
  readonly status: string;
  readonly assignedCount: number;
  readonly note?: string;
}

export interface AttackQueueActions {
  readonly skip?: () => void;
  readonly clear?: () => void;
  readonly select?: (targetId: string) => void;
}

function statusTone(status: string): KitTone {
  if (/engaging/i.test(status)) return "danger";
  if (/tracking|standby|outside|blocked|cold|locked|manual/i.test(status))
    return "warning";
  if (/offline|no weapons/i.test(status)) return "danger";
  return "neutral";
}

export function attackQueueRevision(
  state: AttackQueueHudState | undefined,
): string {
  if (!state) return "";
  return [
    state.active?.id ?? "",
    state.active?.name ?? "",
    state.active?.distance ?? "",
    state.next?.id ?? "",
    state.next?.name ?? "",
    state.remainingCount,
    state.total,
    state.status,
    state.assignedCount,
    state.note ?? "",
  ].join("|");
}

export function attackQueueHeight(state: AttackQueueHudState): number {
  let h = 10 + 22 + 8; // top pad + header + divider gap
  if (state.active) h += 30;
  h += 18; // next/remaining line
  if (state.note) h += 18;
  h += 8 + 28 + 10; // actions row + bottom pad
  return h;
}

export function attackQueueRect(
  viewportWidth: number,
  topY: number,
  state: AttackQueueHudState,
): Rect {
  const w = Math.max(210, Math.min(268, viewportWidth - 28));
  const h = attackQueueHeight(state);
  return {
    x: Math.max(14, viewportWidth - w - 14),
    y: Math.max(14, topY),
    w,
    h,
  };
}

/**
 * Draw the targeting-computer attack queue panel when targets are queued (or a brief
 * recent computer note is shown). Returns the drawn rect for HUD collision avoidance.
 */
export function drawAttackQueuePanel(
  ui: CanvasUI,
  rect: Rect,
  state: AttackQueueHudState | undefined,
  actions: AttackQueueActions = {},
): Rect | undefined {
  if (!state || (state.total <= 0 && !state.note)) return undefined;

  drawPlate(ui, rect);
  const pad = 10;
  const x = rect.x + pad;
  const w = rect.w - pad * 2;
  let y = rect.y + pad;

  const title = state.total > 0 ? `Targeting · ${state.total}` : "Targeting";
  const badgeW = drawBadge(ui, x + w, y, state.status, {
    align: "right",
    tone: statusTone(state.status),
    width: Math.floor(w * 0.54),
  });
  drawText(ui, title, x, y + 3, {
    size: 14,
    color: palette.text,
    width: Math.max(60, w - badgeW - 8),
  });
  y += 24;
  drawSeparator(ui, { x, y, w, h: 1 });
  y += 6;

  if (state.active) {
    const active = state.active;
    const gunText =
      state.assignedCount > 0
        ? state.assignedCount === 1
          ? "1 gun"
          : `${state.assignedCount} guns`
        : "";
    const meta = [active.distance, gunText].filter(Boolean).join(" · ");
    const rowRect: Rect = { x, y, w, h: 26 };
    if (actions.select) {
      drawButton(
        ui,
        "attack-queue-active",
        nameText(active.name) + (meta ? ` · ${meta}` : ""),
        rowRect,
        () => actions.select?.(active.id),
        {
          align: "start",
          size: "compact",
          fontSize: 13,
          description: `Focus active target ${active.name}`,
        },
      );
    } else {
      drawText(ui, nameText(active.name), x, y + 4, {
        size: 14,
        color: palette.text,
        width: meta ? w * 0.58 : w,
      });
      if (meta) {
        drawText(ui, meta, x + w, y + 5, {
          size: 12,
          color: palette.muted,
          align: "right",
          width: w * 0.42,
        });
      }
    }
    y += 30;
  }

  const queueLine =
    state.remainingCount > 0
      ? `Next: ${nameText(state.next?.name ?? "Contact")}${
          state.remainingCount > 1 ? ` (+${state.remainingCount - 1})` : ""
        }`
      : state.total === 1
        ? "Last queued target"
        : "No active targets";
  drawText(ui, queueLine, x, y, {
    size: 12,
    color: palette.muted,
    width: w,
  });
  y += 18;

  if (state.note) {
    drawText(ui, state.note, x, y, {
      size: 12,
      color: palette.gold,
      width: w,
    });
    y += 18;
  }

  y += 6;
  const gap = 8;
  const btnW = (w - gap) / 2;
  const btnH = 28;
  const hasTargets = state.total > 0;
  drawButton(
    ui,
    "attack-queue-skip",
    "Skip",
    { x, y, w: btnW, h: btnH },
    () => actions.skip?.(),
    {
      size: "compact",
      fontSize: 13,
      disabled: !hasTargets || !actions.skip,
      description: "Skip active attack target and advance to next",
    },
  );
  drawButton(
    ui,
    "attack-queue-clear",
    "Clear",
    { x: x + btnW + gap, y, w: btnW, h: btnH },
    () => actions.clear?.(),
    {
      size: "compact",
      fontSize: 13,
      variant: "danger",
      disabled: !actions.clear,
      description: "Clear attack queue and stop targeting computer",
    },
  );

  return rect;
}
