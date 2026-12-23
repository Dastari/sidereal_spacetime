import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { alpha, chamfer, drawText, fitText, textWidth } from "./text";

export interface LoadBarProps {
  /** Share of the whole wait that is over, 0 to 1. */
  readonly fraction: number;
  /** One plain line: what happens now. */
  readonly label: string;
  /** Amounts, speed or what it waits for. Leave it out rather than guess. */
  readonly detail?: string;
  /** Nothing moves any more: the bar stands still in the colour of a fault. */
  readonly stopped?: boolean;
  /** One line above the bar and one below, for low windows. */
  readonly compact?: boolean;
}

const { colors, motion, surface } = uiTheme;
const DETAIL = 16;
const BAR_PX = { full: 18, compact: 12 };
/** The height `drawLoadBar` uses, to leave room for it. */
export const loadBarHeight = (compact = false) => (compact ? 64 : 132);

/** 0 to 100, never 100 before the wait is over. */
export const loadPercent = (fraction: number) =>
  fraction >= 1
    ? 100
    : Math.min(99, Math.max(0, Math.floor((fraction || 0) * 100)));

/** One long wait with a known share: the number, the bar and what happens now. */
export function drawLoadBar(ui: CanvasUI, r: Rect, props: LoadBarProps) {
  const c = ui.ctx;
  const { stopped = false, compact = false } = props;
  const color = stopped ? palette.red : palette.blue;
  const ink = stopped ? palette.red : palette.text;
  const fraction = Math.max(0, Math.min(1, props.fraction || 0));
  const percent = `${loadPercent(fraction)}%`;
  const middle = r.x + r.w / 2;
  let y = r.y;
  if (compact) {
    const wide = textWidth(ui, "100%", 24, "title") + 14;
    drawText(ui, props.label, r.x, y + 5, {
      size: 17,
      least: 13,
      color: ink,
      width: r.w - wide,
    });
    drawText(ui, percent, r.x + r.w, y - 2, {
      size: 24,
      face: "title",
      color,
      align: "right",
    });
    y += 29;
  } else {
    drawText(ui, percent, middle, y, {
      size: 44,
      face: "title",
      color: ink,
      align: "center",
    });
    y += 50;
  }

  const bar = { x: r.x, y, w: r.w, h: compact ? BAR_PX.compact : BAR_PX.full };
  const cut = bar.h / 2;
  c.save();
  chamfer(ui, bar, cut);
  c.fillStyle = alpha(surface.inset, 0.92);
  c.fill();
  c.strokeStyle = alpha(color, 0.75);
  c.lineWidth = 1;
  c.stroke();
  const inner = {
    x: bar.x + 3,
    y: bar.y + 3,
    w: bar.w - 6,
    h: bar.h - 6,
  };
  const filled = inner.w * fraction;
  if (filled > 1) {
    chamfer(ui, { ...inner, w: filled }, inner.h / 2, 0);
    const fill = c.createLinearGradient(inner.x, 0, inner.x + filled, 0);
    fill.addColorStop(0, stopped ? alpha(palette.red, 0.55) : colors.glow);
    fill.addColorStop(1, color);
    c.shadowColor = color;
    c.shadowBlur = stopped ? 0 : uiTheme.glow.active;
    c.fillStyle = fill;
    c.fill();
    c.shadowBlur = 0;
    if (!stopped && !ui.still()) {
      // A light runs along the full part, so a long step still looks alive.
      c.clip();
      const span = Math.max(60, inner.w * 0.16);
      const at =
        inner.x -
        span +
        ((performance.now() / motion.pulse) % 1) * (filled + span * 2);
      const light = c.createLinearGradient(at, 0, at + span, 0);
      light.addColorStop(0, alpha(colors.text, 0));
      light.addColorStop(0.5, alpha(colors.text, 0.75));
      light.addColorStop(1, alpha(colors.text, 0));
      c.fillStyle = light;
      c.fillRect(at, inner.y, span, inner.h);
    }
  }
  c.restore();
  if (!stopped) ui.wake(ui.still() ? 250 : 33);
  y += bar.h + (compact ? 5 : 9);

  if (!compact) {
    drawText(ui, props.label, middle, y, {
      size: 21,
      least: 14,
      color: ink,
      align: "center",
      width: r.w,
    });
    y += 28;
  }
  if (props.detail)
    drawText(
      ui,
      fitText(ui, props.detail, r.w, DETAIL),
      compact ? r.x : middle,
      y,
      {
        size: DETAIL,
        least: 12,
        color: colors.textSecondary,
        align: compact ? "left" : "center",
        width: r.w,
      },
    );
}
