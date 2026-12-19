import { drawTargetBrackets } from "./targeting";
import { canvasFont } from "./typography";
import { uiTheme } from "@sidereal/ui/theme";
import {
  controlAction,
  resolveGlassInteractionState,
  type CanvasControlState,
} from "./component-state";
import {
  createGlassFocusRing,
  drawGlassFocusRing,
  type GlassFocusItem,
} from "./glass-focus";
import {
  drawGlassMedia,
  drawGlassMediaFrame,
  type GlassMediaSource,
  type GlassMediaStatus,
} from "./glass-media";
import { drawHudIcon, type HudIconKind } from "./hud-icons";
import type { Rect } from "./layout";
import type { CanvasUI, GridNavigation } from "./toolkit";

export { drawGlassMedia, drawGlassMediaFrame };

const colors = uiTheme.colors;

/** Short controlled lists, anchored to the visible part of their trigger. */
export function choiceLayout(
  trigger: Rect,
  count: number,
  width: number,
  height: number,
) {
  const gap = 6;
  const w = Math.max(0, Math.min(width - gap * 2, Math.max(trigger.w, 154)));
  const row = Math.max(
    1,
    Math.min(34, Math.floor((height - 4 * gap) / Math.max(1, count))),
  );
  const h = count * row + 2 * gap;
  const below = trigger.y + trigger.h + gap;
  const y = below + h <= height - gap ? below : trigger.y - h - gap;
  return {
    x: Math.max(gap, Math.min(trigger.x, width - w - gap)),
    y: Math.max(gap, Math.min(y, height - h - gap)),
    w,
    h,
    row,
  };
}

export function choiceIndex(key: string, index: number, count: number) {
  if (!count) return -1;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowUp":
      return (index + count - 1) % count;
    case "ArrowDown":
      return (index + 1) % count;
    default:
      return index;
  }
}

/** Discrete phases, never a simulated percentage. Unknown phases have no filled segments. */
export function drawStages(
  ui: CanvasUI,
  r: Rect,
  stages: readonly string[],
  current: string,
  failed = false,
) {
  const c = ui.ctx;
  const index = stages.indexOf(current);
  const gap = 4;
  const width = (r.w + gap) / stages.length - gap;
  if (!(width > 0) || !stages.length) return;
  c.save();
  stages.forEach((_, i) => {
    const active = i === index;
    c.fillStyle = active
      ? failed
        ? colors.danger
        : colors.primary
      : i < index
        ? colors.glow
        : colors.raised;
    c.fillRect(r.x + i * (width + gap), r.y, width, r.h);
    if (active) {
      c.fillStyle = colors.text;
      c.fillRect(r.x + i * (width + gap), r.y, width, 1);
    }
  });
  c.restore();
}

/** Shared, right-aligned readout for the roster and the ship telemetry stack. */
export function drawReadout(
  ui: CanvasUI,
  r: Rect,
  label: string,
  value: string,
  tone: string = colors.text,
) {
  const size = r.h >= 26 ? 15 : r.h >= 21 ? 14 : 12;
  const c = ui.ctx;
  c.save();
  c.font = canvasFont(size);
  const left = Math.min(r.w * 0.44, c.measureText(label).width + 1);
  ui.text(label, r.x, r.y + (r.h - size) / 2, size, colors.textSecondary, left);
  c.textAlign = "right";
  const numeric = /^[-+<>~]?[0-9]/.test(value);
  const valueSize = numeric ? Math.max(11, size - 2) : size;
  ui.text(
    value,
    r.x + r.w,
    r.y + (r.h - valueSize) / 2,
    valueSize,
    tone,
    r.w - left - 8,
    false,
    numeric ? "number" : "label",
  );
  c.restore();
}

/** A painted orbital insignia scales with the same logical coordinates as the title. */
export function drawMasthead(
  ui: CanvasUI,
  x: number,
  y: number,
  size: number,
  width: number,
) {
  const c = ui.ctx;
  const points = (line: number[][], tone: string) => {
    c.fillStyle = tone;
    c.beginPath();
    line.forEach(([a, b], i) => {
      const px = x + a * size,
        py = y + b * size;
      if (i) c.lineTo(px, py);
      else c.moveTo(px, py);
    });
    c.closePath();
    c.fill();
  };
  c.save();
  points(
    [
      [0.02, 0.89],
      [0.44, 0.12],
      [0.58, 0.12],
      [0.42, 0.45],
      [0.21, 0.89],
    ],
    colors.primary,
  );
  points(
    [
      [0.67, 0.28],
      [0.99, 0.89],
      [0.77, 0.89],
      [0.57, 0.48],
    ],
    colors.text,
  );
  points(
    [
      [0.36, 0.89],
      [0.5, 0.61],
      [0.63, 0.89],
    ],
    colors.glow,
  );
  c.letterSpacing = Math.max(1, size * 0.065) + "px";
  // Fit the entire wordmark even during the initial fallback-font frame.
  // Unlike a content label, the brand must never be ellipsized.
  c.font = canvasFont(size, "title");
  c.textBaseline = "top";
  c.fillStyle = colors.text;
  c.fillText("SIDEREAL", x + size * 1.2, y - size * 0.035, width - size * 1.2);
  c.restore();
}

/** Only show a percentage for known quantities. Unknown totals draw an empty arc. */
export function drawGauge(
  ui: CanvasUI,
  r: Rect,
  value: number | undefined,
  total: number | undefined,
  tone: string = colors.primary,
) {
  const c = ui.ctx;
  const hasValue =
    value !== undefined &&
    Number.isFinite(value) &&
    total !== undefined &&
    total > 0 &&
    Number.isFinite(total);
  const fraction = hasValue ? Math.max(0, Math.min(value / total, 1)) : 0;
  const radius = Math.min(r.w, r.h) / 2 - 5;
  if (radius < 4) return;
  const start = Math.PI * 0.74,
    end = Math.PI * 2.26,
    x = r.x + r.w / 2,
    y = r.y + r.h / 2;
  c.save();
  const ring = (color: string, amount: number, width: number) => {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.arc(x, y, radius, start, start + amount * (end - start));
    c.stroke();
  };
  ring(colors.border, 1, 6);
  ring(colors.background, 1, 4);
  if (fraction > 0) ring(tone, fraction, 4);
  if (radius >= 25) {
    c.lineWidth = 1;
    c.strokeStyle = colors.border;
    c.beginPath();
    for (let i = 0; i <= 20; i++) {
      const angle = start + ((end - start) * i) / 20;
      const dx = Math.cos(angle),
        dy = Math.sin(angle);
      const inner = radius - (i % 5 === 0 ? 8 : 6);
      c.moveTo(x + dx * (radius - 4), y + dy * (radius - 4));
      c.lineTo(x + dx * inner, y + dy * inner);
    }
    c.stroke();
  }
  c.textAlign = "center";
  ui.text(
    hasValue ? Math.round(fraction * 100) + "%" : "—",
    x,
    y - 8,
    15,
    colors.text,
    r.w - 12,
  );
  c.restore();
}

/** Use a hollow track for a missing reading. A known zero still prints 0 / max. */
export function drawResourceMeter(
  ui: CanvasUI,
  r: Rect,
  reading: {
    label: string;
    color: string;
    icon: HudIconKind;
    unit?: string;
    current?: number;
    max?: number;
  },
  layout?: { inlineLabelWidth: number },
) {
  const { label, icon, color, current, max } = reading;
  const known =
    current !== undefined &&
    max !== undefined &&
    Number.isFinite(current) &&
    Number.isFinite(max) &&
    max > 0;
  const value = !known
    ? "—"
    : reading.unit
      ? (current > 0 && current < 0.1 ? "<0.1" : current.toFixed(1)) +
        " " +
        reading.unit
      : current + " / " + max;
  const inline = !!layout && r.w >= 180;
  const compact = r.h < 32;
  const size = inline ? Math.min(24, r.h - 2) : compact ? 19 : 23;
  const c = ui.ctx;
  c.save();
  drawHudIcon(
    ui,
    { x: r.x, y: inline ? r.y + (r.h - size) / 2 : r.y, w: size, h: size },
    icon,
    {
      color: known ? color : colors.textMuted,
      glow: known,
    },
  );
  const x = r.x + size + (inline ? 5 : 8),
    w = r.x + r.w - x;
  const font = inline ? (r.w >= 235 ? 15 : 14) : compact ? 11 : 13;
  const y = inline ? r.y + (r.h - font) / 2 : r.y;
  const labelWidth = inline
    ? Math.min(layout.inlineLabelWidth, font === 15 ? 80 : 72)
    : w * 0.55;
  const valueWidth = inline ? (font === 15 ? 66 : 61) : w * 0.45;
  ui.text(label, x, y, font, colors.textSecondary, labelWidth);
  c.textAlign = "right";
  ui.text(
    value,
    r.x + r.w,
    y,
    font,
    known ? colors.text : colors.textMuted,
    valueWidth,
  );
  c.restore();
  ui.bar(
    inline
      ? {
          x: x + labelWidth + 3,
          y: r.y + (r.h - 13) / 2,
          w: w - labelWidth - valueWidth - 10,
          h: 13,
        }
      : { x, y: r.y + (compact ? 14 : 19), w, h: compact ? 7 : 10 },
    known ? current / max : 0,
    color,
  );
}

/** Keep transient edits visible. A step from empty input starts at the lower
 * bound. A step from an excessive quantity returns to the permitted maximum. */
export function stepValue(
  value: number,
  dir: number,
  min: number,
  max: number,
) {
  if (!Number.isSafeInteger(value) || value < min) return min;
  if (value > max) return max;
  return Math.max(min, Math.min(max, value + dir));
}
/** Bounded, single-step integer controls support counts and paged collections. */
export function drawStepper(
  ui: CanvasUI,
  id: string,
  r: Rect,
  value: number,
  min: number,
  max: number,
  choose: (next: number) => void,
  options: {
    label: string;
    pages?: boolean;
    disabled?: boolean;
    input?: {
      value: string;
      change: (value: string) => void;
      maxLength: number;
    };
  },
) {
  const segment = Math.min(44, r.w * 0.28);
  const caption =
    options.input?.value ??
    (options.pages ? value + " / " + max : String(value));
  for (const dir of [-1, 1]) {
    const previous = dir < 0;
    const target = stepValue(value, dir, min, max);
    const invalid = !Number.isSafeInteger(value);
    const disabled =
      !!options.disabled ||
      min > max ||
      (previous ? invalid || value <= min : !invalid && value >= max);
    const verb = options.pages
      ? previous
        ? "Previous"
        : "Next"
      : previous
        ? "Decrease"
        : "Increase";
    ui.button(
      id + (previous ? "-prev" : "-next"),
      options.pages ? (previous ? "‹" : "›") : previous ? "−" : "+",
      { x: previous ? r.x : r.x + r.w - segment, y: r.y, w: segment, h: r.h },
      () => {
        if (!disabled) choose(target);
      },
      { disabled, description: verb + " " + options.label + ", " + caption },
    );
    if (previous && options.input) {
      ui.input(
        id,
        options.label,
        caption,
        { ...r, x: r.x + segment + 6, w: r.w - 2 * segment - 12 },
        options.input.change,
        options.input.maxLength,
        { disabled: options.disabled, step: { min, max } },
      );
    }
  }
  if (!options.input) {
    ui.ctx.save();
    ui.ctx.textAlign = "center";
    ui.text(
      caption,
      r.x + r.w / 2,
      r.y + (r.h - 15) / 2,
      15,
      colors.text,
      r.w - 2 * segment - 6,
    );
    ui.ctx.restore();
  }
}

/** Persistent until dismissed, so a server rejection cannot expire while the
 * player is reading it. This painter has no timers and owns no operation state. */
export function drawNotice(
  ui: CanvasUI,
  id: string,
  r: Rect,
  title: string,
  detail: string,
  tone: "danger" | "warning" | "success" | "primary",
  dismiss: () => void,
) {
  ui.panel(r, true, colors[tone]);
  const c = ui.ctx;
  c.save();
  c.fillStyle = colors[tone];
  c.fillRect(r.x + 6, r.y + 10, 3, r.h - 20);
  ui.text(title, r.x + 17, r.y + 9, 16, colors[tone], r.w - 64);
  const text = { x: r.x + 17, y: r.y + 31, w: r.w - 60, h: r.h - 36 };
  ui.scrollRegion(text, () =>
    ui.paragraph(detail, text, 13, colors.textSecondary),
  );
  ui.button(id, "×", { x: r.x + r.w - 37, y: r.y + 9, w: 28, h: 28 }, dismiss, {
    variant: "ghost",
  });
  ui.hits.at(-1)!.label = "Dismiss " + title + ". " + detail;
  c.restore();
}

/** Bearing to the selected navigation destination, relative to the ship's bow.
 * Positive simulation turns are left, canvas Y grows downward. */
export function drawBearing(ui: CanvasUI, r: Rect, turn: number) {
  const c = ui.ctx;
  const radius = Math.min(r.w, r.h) / 2 - 5;
  if (radius < 5 || !Number.isFinite(turn)) return;
  const rad = (turn * Math.PI) / 180,
    aligned = Math.abs(turn) < 3;
  c.save();
  c.translate(r.x + r.w / 2, r.y + r.h / 2);
  c.strokeStyle = colors.border;
  c.lineWidth = 1;
  for (const size of [radius, radius * 0.56]) {
    c.beginPath();
    c.arc(0, 0, size, 0, Math.PI * 2);
    c.stroke();
  }
  c.beginPath();
  c.moveTo(-radius, 0);
  c.lineTo(radius, 0);
  c.moveTo(0, -radius);
  c.lineTo(0, radius);
  c.stroke();
  const x = -radius * Math.sin(rad),
    y = -radius * Math.cos(rad);
  c.strokeStyle = aligned ? colors.success : colors.warning;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(x, y);
  c.stroke();
  c.fillStyle = c.strokeStyle;
  c.beginPath();
  c.moveTo(x, y - 4);
  c.lineTo(x + 4, y);
  c.lineTo(x, y + 4);
  c.lineTo(x - 4, y);
  c.fill();
  c.fillStyle = colors.primary;
  c.beginPath();
  c.moveTo(0, -6);
  c.lineTo(4, 4);
  c.lineTo(0, 2);
  c.lineTo(-4, 4);
  c.fill();
  c.restore();
}

/** Bracketed impact result with no actionable or pointer-blocking region.
 * The caller supplies an accepted result, never an inferred target. */
export function drawImpact(
  ui: CanvasUI,
  r: Rect,
  text: string,
  result: "hit" | "absorbed" | "lost",
) {
  const tone =
    result === "lost"
      ? colors.danger
      : result === "absorbed"
        ? colors.primary
        : colors.warning;
  const c = ui.ctx;
  c.save();
  c.fillStyle = colors.input;
  c.fillRect(r.x, r.y, r.w, r.h);
  drawTargetBrackets(ui, r, tone);
  c.strokeStyle = tone;
  c.lineWidth = 2;
  c.shadowBlur = 4;
  c.shadowColor = tone;
  if (result === "absorbed") {
    drawHudIcon(
      ui,
      { x: r.x + 9, y: r.y + r.h / 2 - 11, w: 22, h: 22 },
      "shield",
      { color: tone, glow: true },
    );
  } else {
    const x = r.x + 20,
      y = r.y + r.h / 2;
    c.beginPath();
    for (const dx of [-1, 1])
      for (const dy of [-1, 1]) {
        c.moveTo(x + dx * 8, y + dy * 8);
        c.lineTo(
          x + dx * (result === "lost" ? 0 : 3),
          y + dy * (result === "lost" ? 0 : 3),
        );
      }
    c.stroke();
  }
  c.shadowBlur = 0;
  ui.text(text, r.x + 38, r.y + (r.h - 15) / 2, 15, tone, r.w - 50);
  c.restore();
}

/** One service affordance for a full menu entry or compact window action. */
export function drawServiceAction(
  ui: CanvasUI,
  id: string,
  label: string,
  r: Rect,
  open: () => void,
  options: { compactLabel?: string; disabled?: boolean } = {},
) {
  ui.button(id, (options.compactLabel ?? label) + "  ›", r, open, {
    variant: "secondary",
    disabled: options.disabled,
  });
  ui.hits.at(-1)!.label = label;
}

export interface GlassCardOptions extends CanvasControlState {
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly media?: GlassMediaSource;
  readonly description?: string;
  readonly grid?: GridNavigation;
  readonly reducedMotion?: boolean;
  readonly phase?: number;
  readonly onActivate: () => void;
}

/**
 * Reusable interactive glass card/tile with opt-in icon or preview drawing hook,
 * full keyboard/gamepad/pointer focus handling, disabled/pending guards, and
 * automatic narrow-layout compaction.
 */
export function drawGlassCard(
  ui: CanvasUI,
  id: string,
  r: Rect,
  options: GlassCardOptions,
): GlassMediaStatus | null {
  if (r.w <= 0 || r.h <= 0) return null;
  const state = resolveGlassInteractionState({
    ...options,
    focused: options.focused || ui.focus === id,
    hovered: options.hovered || ui.hover === id,
    modality: ui.inputModality,
  });
  const compact = r.w < 180 || r.h < 68;
  const pad = compact ? 8 : 10;

  ui.panel(r, state.selected || state.hovered);
  const c = ui.ctx;
  c.save();
  if (state.selected && r.w > 18) {
    c.fillStyle = state.disabled ? colors.textMuted : colors.primary;
    c.fillRect(r.x + 8, r.y + r.h - 3, r.w - 16, 2);
  }
  c.restore();

  const hasMedia = !!options.media && r.w >= 44 && r.h >= 34;
  const stacked = hasMedia && r.w < 148 && r.h >= 88;
  let mediaStatus: GlassMediaStatus | null = null;
  let textX = r.x + pad;
  let textY = r.y + pad;
  let textW = Math.max(0, r.w - pad * 2);

  if (hasMedia) {
    if (stacked) {
      const mediaH = Math.max(28, Math.min(r.h - 40, Math.floor(r.h * 0.52)));
      mediaStatus = drawGlassMedia(
        ui,
        { x: r.x + pad, y: r.y + pad, w: r.w - pad * 2, h: mediaH },
        options.media,
        {
          disabled: state.disabled || state.pending,
          reducedMotion: options.reducedMotion,
          phase: options.phase,
          padding: 2,
        },
      );
      textY = r.y + pad + mediaH + 6;
    } else {
      const mediaSize = Math.max(
        24,
        Math.min(r.h - pad * 2, Math.floor(r.w * (compact ? 0.28 : 0.3))),
      );
      mediaStatus = drawGlassMedia(
        ui,
        {
          x: r.x + pad,
          y: r.y + (r.h - mediaSize) / 2,
          w: mediaSize,
          h: mediaSize,
        },
        options.media,
        {
          disabled: state.disabled || state.pending,
          reducedMotion: options.reducedMotion,
          phase: options.phase,
          padding: 2,
        },
      );
      textX = r.x + pad + mediaSize + (compact ? 7 : 10);
      textW = Math.max(0, r.x + r.w - pad - textX);
    }
  }

  const badgeW =
    options.badge && textW >= 112 && !stacked
      ? Math.min(64, Math.floor(textW * 0.36))
      : 0;
  const titleSize = compact ? 13 : 15;
  const titleText =
    (state.pending && !options.title.endsWith("…") ? "… " : "") + options.title;
  if (textW > 8) {
    ui.text(
      titleText,
      textX,
      textY,
      titleSize,
      state.disabled ? colors.textMuted : colors.text,
      Math.max(0, textW - (badgeW ? badgeW + 6 : 0)),
    );
    if (badgeW > 0) {
      c.save();
      c.textAlign = "right";
      ui.text(
        options.badge!,
        r.x + r.w - pad,
        textY + 1,
        11,
        state.disabled ? colors.textMuted : colors.primary,
        badgeW,
      );
      c.restore();
    }
    const subtitleY = textY + titleSize + 5;
    if (options.subtitle && subtitleY + 12 <= r.y + r.h - pad) {
      ui.text(
        options.subtitle,
        textX,
        subtitleY,
        12,
        state.disabled ? colors.textMuted : colors.textSecondary,
        textW,
      );
    }
  }

  if (state.focused) {
    drawGlassFocusRing(ui, r, {
      modality: state.modality,
      tone:
        state.style.focus !== "transparent"
          ? state.style.focus
          : colors.primary,
    });
  }

  ui.hits.push({
    id,
    rect: r,
    grid: options.grid,
    label: options.description ?? options.title,
    a11y: {
      role: "card",
      label: options.title,
      description: options.description ?? options.subtitle,
      selected: state.selected,
      disabled: state.disabled,
      pending: state.pending,
      valueText:
        mediaStatus && mediaStatus !== "ready"
          ? `media ${mediaStatus}`
          : undefined,
    },
    disabled: !state.interactive,
    action: controlAction(options.onActivate, () => options),
  });

  return mediaStatus;
}

export interface GlassTabItem<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly compactLabel?: string;
  readonly icon?: GlassMediaSource;
  readonly disabled?: boolean;
}

/**
 * Accessible horizontal glass tab bar with opt-in per-tab icon/preview hooks,
 * keyboard/gamepad roving focus (`Left`/`Right`/`Home`/`End`), disabled tab skipping,
 * and automatic narrow-width compaction.
 */
export function drawGlassTabBar<T extends string>(
  ui: CanvasUI,
  idPrefix: string,
  r: Rect,
  tabs: readonly GlassTabItem<T>[],
  selectedId: T,
  onSelect: (id: T) => void,
  options: { readonly disabled?: boolean } = {},
) {
  if (!tabs.length || r.w <= 0 || r.h <= 0) return;
  const gap = r.w < 240 ? 4 : 6;
  const tabW = Math.max(0, (r.w - gap * (tabs.length - 1)) / tabs.length);
  if (tabW < 8) return;
  const compact = tabW < 86;

  const focusItems: GlassFocusItem[] = tabs.map((tab, i) => ({
    id: `${idPrefix}-${tab.id}`,
    rect: { x: r.x + i * (tabW + gap), y: r.y, w: tabW, h: r.h },
    disabled: !!options.disabled || !!tab.disabled,
    label: tab.label,
  }));

  const nav = createGlassFocusRing(
    ui,
    () => focusItems,
    () => ui.invalidate(),
    { orientation: "horizontal", wrap: true },
  );

  tabs.forEach((tab, i) => {
    const item = focusItems[i];
    const selected = tab.id === selectedId;
    const disabled = !!item.disabled;
    ui.button(
      item.id,
      compact ? (tab.compactLabel ?? tab.label) : tab.label,
      item.rect,
      () => {
        if (!disabled) onSelect(tab.id);
      },
      {
        variant: "ghost",
        selected,
        disabled,
        icon: tab.icon,
        grid: nav,
        description: tab.label,
        a11y: {
          role: "tab",
          label: tab.label,
          selected,
          disabled,
          position: { index: i, total: tabs.length },
        },
      },
    );
  });
}
