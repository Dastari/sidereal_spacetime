import { ITEM_RARITY_PALETTES, type ItemRarity } from "@sidereal/ui/item-frame";
import { resolveControlStyle, uiTheme } from "@sidereal/ui/theme";
import { drawGlassMedia, type GlassMediaSource } from "../../glass-media";
import { framed } from "../../later-builds";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawBadge } from "./badge";
import { drawButton, drawIconButton } from "./button";
import { drawIcon, type KitIcon } from "./icon";
import { drawInputHint, hintWidth, type InputHint } from "./input-hint";
import {
  alpha,
  chamfer,
  clampLines,
  drawSectionHeading,
  drawSeparator,
  drawText,
  textWidth,
  toneColor,
  type KitTone,
} from "./text";

const { colors, surface } = uiTheme;
const ROW_AT_REST = { variant: "secondary", part: "row" } as const;

/** Fill and edge without brackets, for content that sits inside a panel. */
export function drawSurface(
  ui: CanvasUI,
  r: Rect,
  options: {
    readonly tone?: KitTone;
    /** `inset` is a well, `raised` a card, `dashed` an empty place to fill. */
    readonly kind?: "inset" | "raised" | "dashed";
    readonly active?: boolean;
    readonly opacity?: number;
    readonly cut?: number;
  } = {},
) {
  const c = ui.ctx;
  const cut = options.cut ?? (r.h >= 60 ? 10 : 6);
  const kind = options.kind ?? "raised";
  const color =
    options.tone && options.tone !== "neutral"
      ? toneColor(options.tone)
      : palette.line;
  c.save();
  if (!framed() && uiTheme.frame.corner === "slant") {
    // A bar at its side needs an upright side.
    c.beginPath();
    c.rect(r.x, r.y, r.w, r.h);
  } else chamfer(ui, r, cut);
  c.fillStyle = alpha(
    options.active
      ? surface.raised
      : kind === "raised"
        ? framed()
          ? surface.panel
          : uiTheme.colors.input
        : surface.inset,
    options.opacity ?? (kind === "dashed" ? 0.45 : 0.85),
  );
  c.fill();
  c.strokeStyle = options.active
    ? palette.blue
    : alpha(color, kind === "inset" ? 0.55 : 0.85);
  c.lineWidth = options.active ? 2 : 1;
  if (options.active) {
    c.shadowColor = palette.blue;
    c.shadowBlur = uiTheme.glow.active;
  }
  if (kind === "dashed") {
    c.strokeStyle = alpha(palette.muted, 0.55);
    c.setLineDash([3, 4]);
  }
  if (framed() || kind === "dashed") c.stroke();
  else if (options.active || color !== palette.line) {
    // Without borders a bar at its side says it.
    c.shadowBlur = 0;
    c.clip();
    c.fillStyle = c.strokeStyle;
    c.fillRect(r.x, r.y, 4, r.h);
  }
  c.restore();
}

export interface CardFrame {
  /** Content area between the heading and the actions. */
  readonly body: Rect;
}
/** Titled panel with a body and an action row. */
export function drawCard(
  ui: CanvasUI,
  r: Rect,
  options: {
    readonly title?: string;
    readonly caption?: string;
    readonly trailing?: string;
    readonly icon?: KitIcon;
    readonly actions?: readonly {
      readonly id: string;
      readonly label: string;
      readonly icon?: KitIcon;
      readonly primary?: boolean;
      readonly disabled?: boolean;
      readonly action: () => void;
    }[];
    readonly draw?: (frame: CardFrame) => void;
  },
): CardFrame {
  ui.panel(r);
  const pad = r.w < 260 ? 12 : 16;
  let top = r.y + pad;
  if (options.title)
    top +=
      drawSectionHeading(
        ui,
        { x: r.x + pad, y: top, w: r.w - pad * 2, h: 20 },
        options.title,
        options,
      ) + 12;
  let bottom = r.y + r.h - pad;
  const actions = options.actions ?? [];
  if (actions.length) {
    const h = ui.pointerType === "touch" ? 44 : 36;
    const w = Math.min(
      150,
      (r.w - pad * 2 - 8 * (actions.length - 1)) / actions.length,
    );
    bottom -= h;
    actions.forEach((item, i) =>
      drawButton(
        ui,
        item.id,
        item.label,
        {
          x: r.x + r.w - pad - (actions.length - i) * (w + 8) + 8,
          y: bottom,
          w,
          h,
        },
        item.action,
        {
          variant: item.primary ? "primary" : "secondary",
          icon: item.icon,
          disabled: item.disabled,
        },
      ),
    );
    bottom -= 12;
  }
  const frame = {
    body: {
      x: r.x + pad,
      y: top,
      w: r.w - pad * 2,
      h: Math.max(0, bottom - top),
    },
  };
  options.draw?.(frame);
  return frame;
}

export interface StatProps {
  readonly label: string;
  readonly value: string;
  readonly unit?: string;
  readonly icon?: KitIcon;
  /** Change since the last reading. */
  readonly trend?: {
    readonly text: string;
    readonly direction: "up" | "down" | "flat";
    readonly good?: boolean;
  };
  readonly tone?: KitTone;
}
/** A value with its label, unit and trend. Returns the height used. */
export function drawStat(ui: CanvasUI, r: Rect, props: StatProps) {
  let x = r.x;
  if (props.icon) {
    drawIcon(ui, { x, y: r.y + 4, w: 28, h: 28 }, props.icon, {
      color: props.tone ? toneColor(props.tone) : palette.blue,
    });
    x += 40;
  }
  const w = r.x + r.w - x;
  drawText(ui, props.label, x, r.y, {
    size: 13,
    color: palette.muted,
    width: w,
  });
  const size = 24;
  const unit = props.unit ? textWidth(ui, props.unit, 14) + 6 : 0;
  const width = drawText(ui, props.value, x, r.y + 17, {
    size,
    color:
      props.tone && props.tone !== "neutral"
        ? toneColor(props.tone)
        : palette.text,
    width: w - unit,
  });
  if (props.unit)
    drawText(ui, props.unit, x + width + 6, r.y + 26, {
      size: 14,
      color: palette.muted,
    });
  if (!props.trend) return 42;
  const { text, direction, good } = props.trend;
  const color =
    good === undefined || direction === "flat"
      ? palette.muted
      : good
        ? colors.success
        : colors.danger;
  if (direction !== "flat")
    drawIcon(
      ui,
      { x, y: r.y + 46, w: 13, h: 13 },
      direction === "up" ? "arrow-up" : "arrow-down",
      { color },
    );
  drawText(ui, text, x + (direction === "flat" ? 0 : 17), r.y + 46, {
    size: 13,
    color,
    width: w - 17,
  });
  return 60;
}

/** Several stats in one panel, divided by hairlines. Returns the height used. */
export function drawStatSummary(
  ui: CanvasUI,
  r: Rect,
  options: {
    readonly title?: string;
    readonly stats: readonly StatProps[];
    readonly minimum?: number;
  },
) {
  const pad = 16;
  const columns = Math.max(
    1,
    Math.min(
      options.stats.length,
      Math.floor((r.w - pad * 2 + 20) / ((options.minimum ?? 130) + 20)),
    ),
  );
  const cell = (r.w - pad * 2 - 20 * (columns - 1)) / columns;
  const step = options.stats.some((s) => s.trend) ? 72 : 54;
  const head = options.title ? 34 : 0;
  const rows = Math.ceil(options.stats.length / columns);
  const h = pad * 2 + head + rows * step - 12;
  ui.panel({ ...r, h });
  if (options.title)
    drawSectionHeading(
      ui,
      { x: r.x + pad, y: r.y + pad, w: r.w - pad * 2, h: 20 },
      options.title,
    );
  options.stats.forEach((stat, i) => {
    const column = i % columns;
    const box = {
      x: r.x + pad + column * (cell + 20),
      y: r.y + pad + head + Math.floor(i / columns) * step,
      w: cell,
      h: step,
    };
    if (column)
      drawSeparator(
        ui,
        { x: box.x - 11, y: box.y, w: 2, h: step - 14 },
        { vertical: true },
      );
    drawStat(ui, box, stat);
  });
  return h;
}

/** One fact about why nothing is here, and what to do next. */
export function drawEmptyState(
  ui: CanvasUI,
  id: string,
  r: Rect,
  options: {
    readonly icon?: KitIcon;
    readonly title: string;
    readonly detail?: string;
    readonly action?: {
      readonly label: string;
      readonly icon?: KitIcon;
      readonly run: () => void;
      readonly disabled?: boolean;
    };
  },
) {
  const compact = r.h < 150;
  const icon = compact ? 0 : 38;
  const width = Math.min(340, r.w - 24);
  const lines = options.detail
    ? clampLines(ui, options.detail, width, compact ? 1 : 3, 14).lines
    : [];
  const button = options.action ? (ui.pointerType === "touch" ? 44 : 36) : 0;
  const total =
    (icon ? icon + 12 : 0) +
    20 +
    lines.length * 20 +
    (lines.length ? 4 : 0) +
    (button ? button + 14 : 0);
  let y = r.y + Math.max(8, (r.h - total) / 2);
  const cx = r.x + r.w / 2;
  drawSurface(ui, r, { kind: "dashed" });
  if (icon) {
    drawIcon(
      ui,
      { x: cx - icon / 2, y, w: icon, h: icon },
      options.icon ?? "folder",
      { color: colors.textMuted },
    );
    y += icon + 12;
  }
  drawText(ui, options.title, cx, y, {
    size: 17,
    align: "center",
    width: r.w - 24,
  });
  y += 24;
  for (const line of lines) {
    drawText(ui, line, cx, y, {
      size: 14,
      face: "body",
      color: palette.muted,
      align: "center",
    });
    y += 20;
  }
  if (options.action) {
    const w = Math.min(
      r.w - 24,
      textWidth(ui, options.action.label, 16) + (options.action.icon ? 60 : 36),
    );
    drawButton(
      ui,
      id + "-action",
      options.action.label,
      { x: cx - w / 2, y: y + 10, w, h: button },
      options.action.run,
      { icon: options.action.icon, disabled: options.action.disabled },
    );
  }
}

const calloutIcons: Readonly<Record<KitTone, KitIcon>> = {
  neutral: "info",
  primary: "info",
  success: "success",
  warning: "warning",
  danger: "error",
  accent: "star",
};
export interface CalloutProps {
  readonly tone?: KitTone;
  /** Wraps onto more lines when it is long. */
  readonly title: string;
  readonly detail?: string;
  readonly icon?: KitIcon;
  readonly action?: { readonly label: string; readonly run: () => void };
  readonly dismiss?: () => void;
}
function layoutCallout(ui: CanvasUI, width: number, options: CalloutProps) {
  const w = width - 46 - (options.dismiss ? 44 : 14);
  const title = clampLines(ui, options.title, w, 3, 16, "label").lines;
  const lines = options.detail
    ? clampLines(ui, options.detail, w, 6, 14).lines
    : [];
  const button = options.action ? (ui.pointerType === "touch" ? 44 : 30) : 0;
  const head = title.length * 20 - 20;
  const h = Math.max(
    44,
    30 +
      head +
      lines.length * 20 +
      (lines.length ? 14 : 8) +
      (button ? button + 10 : 0),
  );
  return { w, title, lines, button, head, h };
}
/** The height `drawCallout` will use at this width. */
export const calloutHeight = (
  ui: CanvasUI,
  width: number,
  options: CalloutProps,
) => layoutCallout(ui, width, options).h;
/** Message that stays in the page, with its own icon per tone.
 * Returns the height used. */
export function drawCallout(
  ui: CanvasUI,
  id: string,
  r: Rect,
  options: CalloutProps,
) {
  const tone = options.tone ?? "primary";
  const color = toneColor(tone);
  const x = r.x + 46;
  const { w, title, lines, button, head, h } = layoutCallout(ui, r.w, options);
  const box = { ...r, h };
  const c = ui.ctx;
  const edged = framed();
  if (edged) drawSurface(ui, box, { tone });
  c.save();
  if (edged) chamfer(ui, box, h >= 60 ? 10 : 6);
  else {
    c.beginPath();
    c.rect(box.x, box.y, box.w, box.h);
  }
  // A light main colour would wash out the ground: a plain word has the colour of a row.
  const row =
    !edged && tone === "primary" && resolveControlStyle(ROW_AT_REST).fill;
  c.fillStyle = row || alpha(color, edged ? 0.09 : 0.14);
  c.fill();
  c.fillStyle = color;
  c.fillRect(r.x + 1, r.y + 12, 3, h - 24);
  c.restore();
  drawIcon(
    ui,
    { x: r.x + 15, y: r.y + 12, w: 20, h: 20 },
    options.icon ?? calloutIcons[tone],
    { color },
  );
  title.forEach((line, i) =>
    drawText(ui, line, x, r.y + 14 + i * 20, { size: 16, width: w }),
  );
  lines.forEach((line, i) =>
    drawText(ui, line, x, r.y + 37 + head + i * 20, {
      size: 14,
      face: "body",
      color: palette.muted,
    }),
  );
  if (options.action)
    drawButton(
      ui,
      id + "-action",
      options.action.label,
      {
        x,
        y: r.y + h - button - 12,
        w: Math.min(w, textWidth(ui, options.action.label, 14) + 28),
        h: button,
      },
      options.action.run,
    );
  if (options.dismiss)
    drawIconButton(
      ui,
      id + "-dismiss",
      "close",
      "Dismiss " + options.title,
      { x: r.x + r.w - 36, y: r.y + 8, w: 28, h: 28 },
      options.dismiss,
      { quiet: true },
    );
  return h;
}

/** Quoted words, with an optional source. Returns the height used. */
export function drawQuote(
  ui: CanvasUI,
  r: Rect,
  text: string,
  options: {
    readonly source?: string;
    readonly align?: "left" | "center";
    readonly size?: number;
    readonly bar?: boolean;
    readonly lines?: number;
  } = {},
) {
  const size = options.size ?? 15;
  const lead = options.bar ? 14 : 0;
  const center = options.align === "center";
  const lines = clampLines(
    ui,
    `“${text}”`,
    r.w - lead,
    options.lines ?? 6,
    size,
    "label",
  ).lines;
  const step = size + 7;
  const h = lines.length * step + (options.source ? 20 : 0);
  if (options.bar) {
    ui.ctx.fillStyle = palette.blue;
    ui.ctx.fillRect(r.x, r.y, 2, h - 4);
  }
  lines.forEach((line, i) =>
    drawText(ui, line, center ? r.x + r.w / 2 : r.x + lead, r.y + i * step, {
      size,
      color: colors.textSecondary,
      align: center ? "center" : "left",
    }),
  );
  if (options.source)
    drawText(
      ui,
      options.source,
      center ? r.x + r.w / 2 : r.x + lead,
      r.y + lines.length * step + 1,
      {
        size: 13,
        color: colors.textMuted,
        align: center ? "center" : "left",
        width: r.w - lead,
      },
    );
  return h;
}

/** Item or ship with a rarity edge, label and optional price. */
export function drawItemCard(
  ui: CanvasUI,
  id: string,
  r: Rect,
  options: {
    readonly name: string;
    readonly rarity?: ItemRarity;
    readonly media?: GlassMediaSource;
    readonly icon?: KitIcon;
    readonly detail?: string;
    readonly trailing?: string;
    readonly quantity?: number;
    readonly badge?: string;
    readonly selected?: boolean;
    readonly disabled?: boolean;
    /** Why it cannot be used, such as a missing licence. */
    readonly locked?: string;
    readonly action: () => void;
  },
) {
  const rarity = ITEM_RARITY_PALETTES[options.rarity ?? "common"];
  const c = ui.ctx;
  const off = !!(options.disabled || options.locked);
  const active = !off && (ui.hover === id || ui.focus === id);
  const lit = options.selected || active;
  const footer = 62;
  c.save();
  chamfer(ui, r, 10);
  c.fillStyle = alpha(surface.panel, 0.95);
  c.fill();
  c.save();
  c.clip();
  // Rarity light rises from under the picture, as on inventory slots.
  const stage = c.createLinearGradient(0, r.y, 0, r.y + r.h - footer);
  stage.addColorStop(0, alpha(rarity.shade, 0.1));
  stage.addColorStop(1, alpha(rarity.shade, off ? 0.3 : 0.85));
  c.fillStyle = stage;
  c.fillRect(r.x, r.y, r.w, r.h - footer);
  c.fillStyle = alpha(rarity.edge, off ? 0.4 : 0.9);
  c.fillRect(r.x, r.y + r.h - footer, r.w, 2);
  c.restore();
  chamfer(ui, r, 10, lit ? 1 : 0.5);
  if (options.selected) {
    c.shadowColor = rarity.edge;
    c.shadowBlur = uiTheme.glow.active;
  }
  c.strokeStyle = alpha(rarity.edge, off ? 0.35 : lit ? 1 : 0.6);
  c.lineWidth = lit ? 2 : 1;
  c.stroke();
  c.restore();
  const picture = {
    x: r.x + 12,
    y: r.y + 12,
    w: r.w - 24,
    h: Math.max(0, r.h - footer - 22),
  };
  if (options.media)
    drawGlassMedia(ui, picture, options.media, { disabled: off });
  else {
    const s = Math.min(56, picture.w, picture.h);
    drawIcon(
      ui,
      {
        x: picture.x + (picture.w - s) / 2,
        y: picture.y + (picture.h - s) / 2,
        w: s,
        h: s,
      },
      options.icon ?? "cargo",
      { color: off ? colors.textMuted : rarity.bright },
    );
  }
  if (options.badge) drawBadge(ui, r.x + 9, r.y + 9, options.badge);
  if (options.quantity !== undefined)
    drawText(ui, "×" + options.quantity, r.x + r.w - 10, r.y + 10, {
      size: 14,
      align: "right",
    });
  if (options.locked)
    drawIcon(
      ui,
      { x: r.x + r.w - 28, y: r.y + r.h - footer - 24, w: 16, h: 16 },
      "lock",
      { color: colors.warning },
    );
  const y = r.y + r.h - footer + 11;
  drawText(ui, options.name, r.x + 12, y, {
    name: true,
    size: 16,
    width: r.w - 24,
    color: off ? colors.textMuted : palette.text,
  });
  const trailing = options.trailing
    ? drawText(ui, options.trailing, r.x + r.w - 12, y + 23, {
        size: 13,
        align: "right",
        color: off ? colors.textMuted : palette.text,
        width: r.w * 0.45,
      }) + 8
    : 0;
  drawText(
    ui,
    options.locked ?? options.detail ?? rarity.label,
    r.x + 12,
    y + 23,
    {
      size: 13,
      color: options.locked
        ? colors.warning
        : off
          ? colors.textMuted
          : rarity.edge,
      width: r.w - 24 - trailing,
    },
  );
  if (ui.focus === id && ui.inputModality !== "pointer") {
    c.save();
    chamfer(ui, r, 10, 4);
    c.strokeStyle = palette.text;
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
  }
  ui.hits.push({
    id,
    rect: r,
    label: [
      options.name,
      rarity.label,
      options.locked ?? options.detail,
      options.trailing,
    ]
      .filter(Boolean)
      .join(", "),
    a11y: {
      role: "card",
      label: `${options.name}, ${rarity.label}`,
      description: options.locked ?? options.detail,
      selected: options.selected,
      disabled: off,
    },
    disabled: off,
    action: options.action,
  });
}

/** Label and value pairs in a column. Returns the height used. */
export function drawFacts(
  ui: CanvasUI,
  r: Rect,
  facts: readonly {
    readonly label: string;
    readonly value: string;
    readonly tone?: KitTone;
    readonly hint?: InputHint;
  }[],
) {
  const step = 26;
  facts.forEach((fact, i) => {
    const y = r.y + i * step;
    const label = drawText(ui, fact.label, r.x, y + 5, {
      size: 14,
      color: palette.muted,
      width: r.w * 0.5,
    });
    if (fact.hint)
      drawInputHint(
        ui,
        r.x + r.w - hintWidth(ui, fact.hint, 20),
        y + 2,
        fact.hint,
        { size: 20 },
      );
    else
      drawText(ui, fact.value, r.x + r.w, y + 5, {
        size: 14,
        align: "right",
        color: fact.tone ? toneColor(fact.tone) : palette.text,
        width: r.w - label - 12,
      });
  });
  return facts.length * step;
}
