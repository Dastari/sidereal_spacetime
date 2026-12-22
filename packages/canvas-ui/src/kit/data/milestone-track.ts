import { drawGlassFocusRing } from "../../glass-focus";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { clamp, isPressed, pushControl, targetSize } from "./interaction";
import {
  alpha,
  boxText,
  colors,
  drawDataIcon,
  drawGlyph,
  drawItemSurface,
  drawLevel,
  drawLines,
  framePath,
  textWidth,
  toneColor,
  wrapLines,
  type DataGlyph,
  type DataIcon,
  type DataTone,
} from "./paint";

export interface Milestone {
  readonly id: string;
  readonly label: string;
  /** Value at which it is reached. */
  readonly at: number;
  readonly icon?: DataIcon;
}
export interface MilestonesProps {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly milestones: readonly Milestone[];
  /** Others on the same scale, such as rival crews. */
  readonly markers?: readonly {
    readonly id: string;
    readonly label: string;
    readonly at: number;
    readonly tone?: DataTone;
  }[];
  readonly tone?: DataTone;
  readonly format?: (value: number) => string;
  readonly onPress?: (milestone: Milestone) => void;
}

/** Progress along a scale with named thresholds. Returns the height used. */
export function drawMilestones(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: MilestonesProps,
) {
  const c = ui.ctx,
    max = Math.max(p.max, 1e-9),
    tone = toneColor(p.tone ?? "primary");
  const format = p.format ?? ((v: number) => v.toLocaleString("en-AU"));
  const value = clamp(Number.isFinite(p.value) ? p.value : 0, 0, max);
  const next = p.milestones
    .filter((m) => m.at > value)
    .reduce<Milestone | undefined>(
      (best, m) => (!best || m.at < best.at ? m : best),
      undefined,
    );
  const reading = `${format(value)} / ${format(p.max)}`;
  const rw = textWidth(ui, reading, 15) + 2;
  boxText(
    ui,
    p.label,
    { x: r.x, y: r.y, w: r.w - rw - 10, h: 20 },
    15,
    colors.textSecondary,
  );
  boxText(
    ui,
    reading,
    { x: r.x, y: r.y, w: r.w, h: 20 },
    15,
    colors.text,
    "end",
  );
  let y = r.y + 28;
  const inset = 9,
    x0 = r.x + inset,
    w = Math.max(1, r.w - inset * 2);
  const xAt = (v: number) => x0 + (clamp(v, 0, max) / max) * w;
  if (p.markers?.length) {
    // Labels that would touch share the row in order of place.
    let end = -Infinity;
    for (const m of [...p.markers].sort((a, b) => a.at - b.at)) {
      const mx = xAt(m.at),
        mw = Math.min(110, textWidth(ui, m.label, 12) + 4);
      const lx = clamp(mx - mw / 2, r.x, r.x + r.w - mw);
      const color = toneColor(m.tone);
      if (lx > end + 4) {
        boxText(ui, m.label, { x: lx, y, w: mw, h: 14 }, 12, color, "center");
        end = lx + mw;
      }
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(mx - 4, y + 16);
      c.lineTo(mx + 4, y + 16);
      c.lineTo(mx, y + 22);
      c.fill();
    }
    y += 24;
  }
  const barY = y + 5;
  c.fillStyle = alpha(colors.border, 0.35);
  c.fillRect(x0, barY, w, 6);
  c.save();
  c.fillStyle = tone;
  c.shadowColor = tone;
  c.shadowBlur = 5;
  c.fillRect(x0, barY, xAt(value) - x0, 6);
  c.restore();
  ui.hits.push({
    id: `${id}-track`,
    label: p.label,
    rect: { x: r.x, y: barY - 4, w: r.w, h: 14 },
    skipTab: true,
    action: () => {},
    a11y: {
      role: "region",
      label: p.label,
      valueText: reading,
      description: next ? `Next: ${next.label}` : "All reached",
    },
  });
  const list = [...p.milestones].sort((a, b) => a.at - b.at);
  const mark = (m: Milestone, mx: number, my: number) => {
    const done = m.at <= value,
      s = 8;
    c.save();
    c.beginPath();
    c.moveTo(mx, my - s);
    c.lineTo(mx + s, my);
    c.lineTo(mx, my + s);
    c.lineTo(mx - s, my);
    c.closePath();
    c.fillStyle = done ? tone : colors.input;
    c.fill();
    c.lineWidth = 1.5;
    c.strokeStyle = done || m === next ? tone : colors.border;
    if (m === next) {
      c.shadowColor = tone;
      c.shadowBlur = 5;
    }
    c.stroke();
    c.restore();
    if (done)
      drawGlyph(
        ui,
        { x: mx - 5, y: my - 5, w: 10, h: 10 },
        "check",
        colors.input,
      );
  };
  const press = (m: Milestone, box: Rect) => {
    if (!p.onPress) return;
    const mid = `${id}-${m.id}`;
    if (ui.hover === mid) {
      c.fillStyle = alpha(colors.primary, 0.12);
      c.fillRect(box.x, box.y, box.w, box.h);
    }
    if (ui.focus === mid && ui.keyboard) drawGlassFocusRing(ui, box);
    pushControl(ui, {
      id: mid,
      label: m.label,
      rect: box,
      a11y: {
        role: "button",
        label: m.label,
        valueText: `${format(m.at)}, ${m.at <= value ? "reached" : "not reached"}`,
      },
      action: () => p.onPress!(m),
    });
  };
  for (const m of list) mark(m, xAt(m.at), barY + 3);
  y = barY + 20;
  const widths = list.map((m) =>
    Math.min(
      130,
      Math.max(textWidth(ui, m.label, 14), textWidth(ui, format(m.at), 12)) +
        12,
    ),
  );
  // Labels alternate between two rows, and become a list when neither fits.
  const ends = [-Infinity, -Infinity];
  const placed = list.map((m, i) => {
    const lx = clamp(xAt(m.at) - widths[i] / 2, r.x, r.x + r.w - widths[i]);
    const row = ends.findIndex((end) => lx >= end + 4);
    if (row >= 0) ends[row] = lx + widths[i];
    return { lx, row };
  });
  const textOf = (m: Milestone) =>
    m.at <= value || m === next ? colors.text : colors.textMuted;
  if (placed.every(({ row }) => row >= 0)) {
    const rowsUsed = Math.max(0, ...placed.map((l) => l.row)) + 1;
    list.forEach((m, i) => {
      const { lx, row } = placed[i];
      const box = { x: lx, y: y + row * 40, w: widths[i], h: 36 };
      if (row) {
        c.fillStyle = alpha(colors.border, 0.5);
        c.fillRect(Math.round(xAt(m.at)), barY + 14, 1, row * 40 - 2);
      }
      press(m, box);
      boxText(
        ui,
        m.label,
        { ...box, y: box.y + 1, h: 17 },
        14,
        textOf(m),
        "center",
      );
      boxText(
        ui,
        format(m.at),
        { ...box, y: box.y + 19, h: 14 },
        12,
        colors.textMuted,
        "center",
      );
    });
    return y + rowsUsed * 40 - r.y;
  }
  const h = targetSize(ui, 28);
  for (const m of list) {
    const box = { x: r.x, y, w: r.w, h };
    press(m, box);
    drawGlyph(
      ui,
      { x: r.x + 2, y, w: 13, h },
      m.at <= value ? "check" : m === next ? "right" : "lock",
      m.at <= value || m === next ? tone : colors.textMuted,
    );
    const at = format(m.at),
      aw = textWidth(ui, at, 13) + 4;
    boxText(
      ui,
      m.label,
      { x: r.x + 24, y, w: r.w - aw - 32, h },
      14,
      textOf(m),
    );
    boxText(ui, at, { ...box, w: r.w - 2 }, 13, colors.textMuted, "end");
    y += h;
  }
  return y - r.y;
}

export type QuestState = "done" | "active" | "waiting" | "failed";
export interface QuestStep {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly state: QuestState;
  readonly optional?: boolean;
  /** Such as 3 of 5 crates. */
  readonly count?: { readonly value: number; readonly of: number };
  readonly icon?: DataIcon;
}
const stepGlyph: Record<QuestState, DataGlyph> = {
  done: "check",
  active: "right",
  waiting: "lock",
  failed: "close",
};
const stepTone: Record<QuestState, DataTone> = {
  done: "success",
  active: "primary",
  waiting: "muted",
  failed: "danger",
};

/** Ordered objectives of a mission. Returns the height used. */
export function drawQuestSteps(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly steps: readonly QuestStep[];
    readonly selected?: string;
    readonly onPress?: (step: QuestStep) => void;
  },
) {
  const c = ui.ctx;
  let y = r.y;
  p.steps.forEach((step, i) => {
    const tone = toneColor(stepTone[step.state]),
      x = r.x + 40,
      stepId = `${id}-${step.id}`;
    const badge = step.count ? `${step.count.value} / ${step.count.of}` : "";
    const bw = badge ? textWidth(ui, badge, 14) + 6 : 0;
    const title = wrapLines(
      ui,
      step.title + (step.optional ? " (optional)" : ""),
      r.w - 50 - bw,
      15,
    );
    const detail = step.detail
      ? wrapLines(ui, step.detail, r.w - 50, 13, "body")
      : [];
    const bar = !!step.count && step.state === "active";
    const h = Math.max(
      p.onPress ? targetSize(ui, 40) : 40,
      18 + title.length * 19 + detail.length * 18 + (bar ? 12 : 0),
    );
    const box = { x: r.x, y, w: r.w, h: h - 4 };
    drawItemSurface(ui, box, {
      selected: p.selected === step.id,
      hovered: !!p.onPress && ui.hover === stepId,
      pressed: isPressed(ui, stepId),
      focused: ui.focus === stepId && ui.keyboard,
    });
    const tile = { x: r.x + 8, y: y + 8, w: 22, h: 22 };
    if (i < p.steps.length - 1) {
      // The way ahead is only drawn solid once this step is done.
      c.save();
      c.strokeStyle = alpha(tone, 0.6);
      if (step.state !== "done") c.setLineDash([3, 4]);
      c.beginPath();
      c.moveTo(tile.x + 11, tile.y + 25);
      c.lineTo(tile.x + 11, y + h + 5);
      c.stroke();
      c.restore();
    }
    c.save();
    framePath(ui, tile, 0.5, 5);
    c.fillStyle = alpha(tone, step.state === "waiting" ? 0.08 : 0.2);
    c.fill();
    c.strokeStyle = tone;
    if (step.state === "active") {
      c.shadowColor = tone;
      c.shadowBlur = 5;
    }
    c.stroke();
    c.restore();
    const inner = { x: tile.x + 5, y: tile.y + 5, w: 12, h: 12 };
    if (step.icon && step.state === "active")
      drawDataIcon(ui, inner, step.icon, tone);
    else drawGlyph(ui, inner, stepGlyph[step.state], tone);
    drawLines(
      ui,
      title,
      x,
      y + 11,
      r.w - 50 - bw,
      15,
      step.state === "waiting"
        ? colors.textMuted
        : step.state === "done"
          ? colors.textSecondary
          : colors.text,
      "label",
      19,
    );
    if (badge)
      boxText(
        ui,
        badge,
        { x: r.x, y: y + 8, w: r.w - 8, h: 20 },
        14,
        tone,
        "end",
      );
    drawLines(
      ui,
      detail,
      x,
      y + 12 + title.length * 19,
      r.w - 50,
      13,
      step.state === "failed" ? colors.danger : colors.textMuted,
      "body",
    );
    if (bar)
      drawLevel(
        ui,
        { x, y: y + h - 14, w: r.w - 50, h: 4 },
        step.count!.of ? step.count!.value / step.count!.of : 0,
      );
    if (p.onPress)
      pushControl(ui, {
        id: stepId,
        label: step.title,
        rect: box,
        a11y: {
          role: "option",
          label: step.title,
          valueText: step.state,
          description: [badge, step.optional ? "Optional" : "", step.detail]
            .filter(Boolean)
            .join(". "),
          selected: p.selected === step.id,
          position: { index: i, total: p.steps.length },
        },
        action: () => p.onPress!(step),
      });
    y += h;
  });
  return y - r.y;
}
