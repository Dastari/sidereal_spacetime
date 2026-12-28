/** Shared drawing and layout pieces for this section. Not part of the public kit. */
import { uiTheme } from "@sidereal/ui/theme";
import {
  addOutline,
  controlCornerCut,
  cornerShare,
} from "../../component-state";
import type { GlassA11yMeta } from "../../glass-focus";
import { builds, framed } from "../../later-builds";
import { drawHudIcon, type HudIconKind } from "../../hud-icons";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import { canvasFont, type CanvasTypeface } from "../../typography";
import { nameText } from "../display/text";

export const colors = uiTheme.colors;
export type PopupTone = "primary" | "success" | "warning" | "danger";
export type Hit = CanvasUI["hits"][number];

export function alpha(hex: string, a: number) {
  const v = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
}
export const clamp = (v: number, low: number, high: number) =>
  Math.max(low, Math.min(high, v));
export const inset = (r: Rect, x: number, y = x): Rect => ({
  x: r.x + x,
  y: r.y + y,
  w: Math.max(0, r.w - x * 2),
  h: Math.max(0, r.h - y * 2),
});

const stores = new WeakMap<CanvasUI, Map<string, unknown>>();
/** Private view state of a control the caller draws statelessly, such as which
 * overflow menu is open. Dropped with the canvas. */
export function local<T extends object>(
  ui: CanvasUI,
  id: string,
  initial: () => T,
): T {
  let store = stores.get(ui);
  if (!store) stores.set(ui, (store = new Map()));
  let value = store.get(id) as T | undefined;
  if (!value) store.set(id, (value = initial()));
  return value;
}

/** A number that eases toward its target, so an indicator travels to the new tab. */
export function glide(ui: CanvasUI, id: string, target: number, ms = 170) {
  const s = local(ui, `${id}:glide`, () => ({
    from: target,
    to: target,
    at: -1e9,
  }));
  const now = performance.now();
  const at = (t: number) => {
    const p = clamp((t - s.at) / ms, 0, 1);
    return s.from + (s.to - s.from) * (1 - (1 - p) ** 3);
  };
  if (Math.abs(target - s.to) > 0.5) {
    s.from = at(now);
    s.to = target;
    s.at = now;
  }
  if (ui.still() || now - s.at >= ms) return target;
  ui.fluid = true;
  ui.invalidate();
  return at(now);
}

/** Interaction state for a control painted here rather than by `ui.button`. */
export function interaction(ui: CanvasUI, id: string, disabled = false) {
  return {
    hovered: !disabled && ui.hover === id,
    pressed: !disabled && ui["active"]?.hit.id === id,
    focused: !disabled && ui.focus === id && ui.keyboard,
  };
}

export type Glyph =
  | "close"
  | "check"
  | "dot"
  | "chevron-right"
  | "chevron-left"
  | "chevron-down"
  | "chevron-up"
  | "more"
  | "menu"
  | "plus"
  | "minus"
  | "minimise"
  | "maximise"
  | "restore"
  | "tile"
  | "pip"
  | "info"
  | "warning"
  | "undo"
  | "rotate"
  | "flip"
  | "lock"
  | "external"
  | "home"
  | "clock"
  | "sidebar"
  | "play"
  | "pause";
export type KitIcon =
  HudIconKind | Glyph | ((ui: CanvasUI, r: Rect, color: string) => void);

type Stroke = readonly (readonly [number, number])[];
/** Strokes on a 16 unit grid. */
const strokes: Partial<Record<string, readonly Stroke[]>> = {
  close: [
    [
      [4, 4],
      [12, 12],
    ],
    [
      [12, 4],
      [4, 12],
    ],
  ],
  check: [
    [
      [3, 8.5],
      [6.5, 12],
      [13, 4.5],
    ],
  ],
  "chevron-right": [
    [
      [6, 3.5],
      [10.5, 8],
      [6, 12.5],
    ],
  ],
  "chevron-left": [
    [
      [10, 3.5],
      [5.5, 8],
      [10, 12.5],
    ],
  ],
  "chevron-down": [
    [
      [3.5, 6],
      [8, 10.5],
      [12.5, 6],
    ],
  ],
  "chevron-up": [
    [
      [3.5, 10],
      [8, 5.5],
      [12.5, 10],
    ],
  ],
  menu: [
    [
      [3, 4.5],
      [13, 4.5],
    ],
    [
      [3, 8],
      [13, 8],
    ],
    [
      [3, 11.5],
      [13, 11.5],
    ],
  ],
  plus: [
    [
      [8, 3],
      [8, 13],
    ],
    [
      [3, 8],
      [13, 8],
    ],
  ],
  minus: [
    [
      [3, 8],
      [13, 8],
    ],
  ],
  minimise: [
    [
      [3.5, 12],
      [12.5, 12],
    ],
  ],
  maximise: [
    [
      [3.5, 3.5],
      [12.5, 3.5],
      [12.5, 12.5],
      [3.5, 12.5],
      [3.5, 3.5],
    ],
    [
      [3.5, 5.5],
      [12.5, 5.5],
    ],
  ],
  restore: [
    [
      [3, 6],
      [10, 6],
      [10, 13],
      [3, 13],
      [3, 6],
    ],
    [
      [6, 6],
      [6, 3],
      [13, 3],
      [13, 10],
      [10, 10],
    ],
  ],
  tile: [
    [
      [2.5, 3.5],
      [13.5, 3.5],
      [13.5, 12.5],
      [2.5, 12.5],
      [2.5, 3.5],
    ],
    [
      [8, 3.5],
      [8, 12.5],
    ],
    [
      [8, 8],
      [13.5, 8],
    ],
  ],
  pip: [
    [
      [2.5, 3.5],
      [13.5, 3.5],
      [13.5, 7],
    ],
    [
      [2.5, 3.5],
      [2.5, 12.5],
      [6.5, 12.5],
    ],
    [
      [8.5, 9],
      [14, 9],
      [14, 13],
      [8.5, 13],
      [8.5, 9],
    ],
  ],
  warning: [
    [
      [8, 2.5],
      [14, 13],
      [2, 13],
      [8, 2.5],
    ],
    [
      [8, 6.5],
      [8, 9.5],
    ],
    [
      [8, 11],
      [8, 11.4],
    ],
  ],
  undo: [
    [
      [6, 3],
      [3, 6],
      [6, 9],
    ],
    [
      [3, 6],
      [10, 6],
      [13, 8.5],
      [13, 10.5],
      [10.5, 13],
      [6, 13],
    ],
  ],
  rotate: [
    [
      [12.5, 2.5],
      [12.5, 6],
      [9, 6],
    ],
    [
      [12.5, 6],
      [10, 3.6],
      [6.5, 3.4],
      [3.6, 5.8],
      [3, 9],
      [5, 12],
      [8.4, 13],
      [11.6, 11.4],
    ],
  ],
  flip: [
    [
      [8, 2],
      [8, 14],
    ],
    [
      [6, 4],
      [2, 12],
      [6, 12],
      [6, 4],
    ],
    [
      [10, 4],
      [14, 12],
      [10, 12],
      [10, 4],
    ],
  ],
  lock: [
    [
      [3.5, 7.5],
      [12.5, 7.5],
      [12.5, 13],
      [3.5, 13],
      [3.5, 7.5],
    ],
    [
      [5.5, 7.5],
      [5.5, 4.5],
      [7, 3],
      [9, 3],
      [10.5, 4.5],
      [10.5, 7.5],
    ],
  ],
  external: [
    [
      [7, 4],
      [3, 4],
      [3, 13],
      [12, 13],
      [12, 9],
    ],
    [
      [9, 3],
      [13, 3],
      [13, 7],
    ],
    [
      [13, 3],
      [7.5, 8.5],
    ],
  ],
  home: [
    [
      [2.5, 8],
      [8, 3],
      [13.5, 8],
    ],
    [
      [4, 7],
      [4, 13],
      [12, 13],
      [12, 7],
    ],
  ],
  sidebar: [
    [
      [2.5, 3],
      [13.5, 3],
      [13.5, 13],
      [2.5, 13],
      [2.5, 3],
    ],
    [
      [6.5, 3],
      [6.5, 13],
    ],
  ],
  play: [
    [
      [5, 3],
      [12.5, 8],
      [5, 13],
      [5, 3],
    ],
  ],
  pause: [
    [
      [5.5, 3.5],
      [5.5, 12.5],
    ],
    [
      [10.5, 3.5],
      [10.5, 12.5],
    ],
  ],
};
export function drawIcon(
  ui: CanvasUI,
  r: Rect,
  icon: KitIcon,
  color: string = colors.textSecondary,
) {
  if (r.w <= 0 || r.h <= 0) return;
  if (typeof icon === "function") return icon(ui, r, color);
  const c = ui.ctx;
  const size = Math.min(r.w, r.h);
  const lines = strokes[icon];
  if (!lines && !["dot", "more", "info", "clock"].includes(icon))
    return drawHudIcon(ui, r, icon as HudIconKind, { color });
  c.save();
  c.translate(r.x + (r.w - size) / 2, r.y + (r.h - size) / 2);
  c.scale(size / 16, size / 16);
  c.strokeStyle = c.fillStyle = color;
  c.lineWidth = 1.5;
  c.lineJoin = c.lineCap = "round";
  c.beginPath();
  if (lines)
    for (const line of lines)
      line.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  else if (icon === "dot") c.arc(8, 8, 3, 0, Math.PI * 2);
  else if (icon === "more")
    for (const x of [3.5, 8, 12.5]) {
      c.moveTo(x + 1.3, 8);
      c.arc(x, 8, 1.3, 0, Math.PI * 2);
    }
  else {
    c.arc(8, 8, 5.8, 0, Math.PI * 2);
    c.moveTo(8, icon === "info" ? 7.4 : 4.6);
    c.lineTo(8, icon === "info" ? 11 : 8);
    if (icon === "clock") c.lineTo(10.6, 9.6);
    else {
      c.moveTo(8, 5);
      c.lineTo(8, 5.1);
    }
  }
  if (icon === "dot" || icon === "more" || icon === "play") c.fill();
  else c.stroke();
  c.restore();
}

export const textWidth = (
  ui: CanvasUI,
  text: string,
  size: number,
  face: CanvasTypeface = "label",
) => ui.measureWidth(canvasFont(size, face), text);

/** Spaced uppercase section title. */
export function overline(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  width: number,
  color: string = colors.primary,
  size = 13,
) {
  const c = ui.ctx;
  const spacing = 1.4;
  c.save();
  c.letterSpacing = `${spacing}px`;
  // Cached widths do not include the spacing.
  ui.text(
    nameText(text),
    x,
    y,
    size,
    color,
    Math.max(0, width - text.length * spacing),
  );
  c.restore();
}

/** Text aligned to the right edge. */
export function textRight(
  ui: CanvasUI,
  text: string,
  right: number,
  y: number,
  size: number,
  color: string,
  width?: number,
  face: CanvasTypeface = "label",
) {
  ui.ctx.save();
  ui.ctx.textAlign = "right";
  ui.text(text, right, y, size, color, width, false, face);
  ui.ctx.restore();
}
export function textCentre(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  width?: number,
  face: CanvasTypeface = "label",
) {
  ui.ctx.save();
  ui.ctx.textAlign = "center";
  ui.text(text, x, y, size, color, width, false, face);
  ui.ctx.restore();
}

export const proseHeight = (
  ui: CanvasUI,
  text: string,
  width: number,
  size = 14,
  lines = 99,
  face: "body" | "label" = "body",
) =>
  text
    ? Math.min(lines, ui.wrap(text, Math.max(1, width), size, face).length) *
      (size + 6)
    : 0;
/** Wrapped body text, cut to `lines` with an ellipsis. Returns the height used. */
export function prose(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  width: number,
  size = 14,
  color: string = colors.textSecondary,
  lines = 99,
  face: "body" | "label" = "body",
) {
  if (!text) return 0;
  const all = ui.wrap(text, Math.max(1, width), size, face);
  all.slice(0, lines).forEach((line, i) => {
    const cut = i === lines - 1 && all.length > lines;
    ui.text(
      (cut ? all.slice(i).join("") : line).trimEnd(),
      x,
      y + i * (size + 6),
      size,
      color,
      width,
      false,
      face,
    );
  });
  return Math.min(lines, all.length) * (size + 6);
}

export function chamfer(ui: CanvasUI, r: Rect, cut = 6) {
  ui.ctx.beginPath();
  chamferTo(ui.ctx, r, cut);
}
/** Add a chamfered outline to the current path, for example to cut a hole. */
export function chamferTo(c: CanvasUI["ctx"], r: Rect, cut = 6) {
  const k = controlCornerCut(r.w, r.h, cut * cornerShare());
  addOutline(c, r.x, r.y, r.w, r.h, k);
}

/** Fill, edge and focus ring shared by rows, tabs and rail items. */
export function plate(
  ui: CanvasUI,
  r: Rect,
  state: {
    hovered?: boolean;
    pressed?: boolean;
    focused?: boolean;
    selected?: boolean;
    /** Draw an edge at rest too. */
    outline?: boolean;
    tone?: string;
  },
) {
  const c = ui.ctx;
  const tone = state.tone ?? colors.primary;
  c.save();
  if (state.selected || state.hovered || state.pressed) {
    chamfer(ui, r);
    c.fillStyle = state.pressed
      ? alpha(tone, 0.3)
      : state.selected
        ? framed()
          ? alpha(tone, 0.17)
          : (!state.tone && builds.chosen?.()) || alpha(tone, 0.28)
        : colors.raised;
    c.fill();
    if (state.selected && !framed()) {
      c.fillStyle = tone;
      c.fillRect(r.x, r.y, 3, r.h);
    }
  } else if (state.outline && !framed()) {
    chamfer(ui, r);
    c.fillStyle = colors.input;
    c.fill();
  }
  if (framed() && (state.selected || state.outline)) {
    chamfer(ui, inset(r, 0.5));
    c.strokeStyle = state.selected ? tone : colors.border;
    c.lineWidth = 1;
    c.stroke();
  }
  if (state.focused) {
    chamfer(ui, inset(r, 1.5));
    c.strokeStyle = colors.text;
    c.lineWidth = uiTheme.frame.focusWidth;
    c.stroke();
  }
  c.restore();
}

/** Small count or status label. Returns its width. */
export function tag(
  ui: CanvasUI,
  text: string,
  right: number,
  cy: number,
  tone: string = colors.primary,
) {
  const w = Math.max(18, textWidth(ui, text, 12) + 10);
  const r = { x: right - w, y: cy - 8, w, h: 16 };
  const c = ui.ctx;
  c.save();
  chamfer(ui, r, 4);
  c.fillStyle = alpha(tone, 0.2);
  c.fill();
  c.strokeStyle = alpha(tone, 0.65);
  c.lineWidth = 1;
  c.stroke();
  c.restore();
  textCentre(ui, text, r.x + w / 2, r.y + 2, 12, colors.text);
  return w;
}

const keyNames: Record<string, string> = {
  mod: "Ctrl",
  escape: "Esc",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  " ": "Space",
};
/** "mod+shift+p" as key names. */
export const shortcutKeys = (shortcut: string) =>
  shortcut
    .split("+")
    .map(
      (k) =>
        keyNames[k.toLowerCase()] ??
        (k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1)),
    );
export const shortcutWidth = (ui: CanvasUI, shortcut: string, size = 12) =>
  shortcutKeys(shortcut).reduce(
    (w, k) => w + Math.max(size + 8, textWidth(ui, k, size) + 10) + 3,
    -3,
  );
/** Keycaps, right-aligned. Returns the width used. */
export function drawShortcut(
  ui: CanvasUI,
  shortcut: string,
  right: number,
  cy: number,
  size = 12,
  color: string = colors.textSecondary,
) {
  const width = shortcutWidth(ui, shortcut, size);
  const c = ui.ctx;
  let x = right - width;
  for (const key of shortcutKeys(shortcut)) {
    const w = Math.max(size + 8, textWidth(ui, key, size) + 10);
    const r = { x: x + 0.5, y: cy - size / 2 - 3.5, w: w - 1, h: size + 7 };
    c.save();
    chamfer(ui, r, 3);
    c.fillStyle = colors.input;
    c.fill();
    c.strokeStyle = colors.border;
    c.lineWidth = 1;
    c.stroke();
    c.restore();
    textCentre(ui, key, x + w / 2, cy - size / 2, size, color);
    x += w + 3;
  }
  return width;
}

/** Register a control this section painted itself. */
export function press(
  ui: CanvasUI,
  id: string,
  rect: Rect,
  a11y: GlassA11yMeta,
  action?: () => void,
  extra: Partial<Hit> = {},
): Hit {
  const hit: Hit = {
    id,
    rect,
    label: a11y.label,
    a11y,
    disabled: a11y.disabled || a11y.pending,
    action: action && !a11y.disabled && !a11y.pending ? action : undefined,
    ...extra,
  };
  ui.hits.push(hit);
  return hit;
}

/** A square button holding only an icon. */
export function iconButton(
  ui: CanvasUI,
  id: string,
  label: string,
  icon: KitIcon,
  r: Rect,
  action: () => void,
  options: {
    disabled?: boolean;
    selected?: boolean;
    tone?: string;
    expanded?: boolean;
  } = {},
) {
  const s = interaction(ui, id, options.disabled);
  plate(ui, r, {
    ...s,
    selected: options.selected,
    tone: options.tone,
  });
  const size = Math.min(16, r.w - 8, r.h - 8);
  drawIcon(
    ui,
    { x: r.x + (r.w - size) / 2, y: r.y + (r.h - size) / 2, w: size, h: size },
    icon,
    options.disabled
      ? alpha(colors.textMuted, 0.5)
      : s.hovered || options.selected
        ? (options.tone ?? colors.primary)
        : colors.textSecondary,
  );
  return press(
    ui,
    id,
    r,
    {
      role: "button",
      label,
      disabled: options.disabled,
      selected: options.selected,
      expanded: options.expanded,
    },
    action,
  );
}

export interface ScrollState {
  offset: number;
  limit: number;
}
export const scrollState = (): ScrollState => ({ offset: 0, limit: 0 });
/** Clip and scroll content that measures itself. Tab still reaches controls
 * outside the visible part, and scrolls them into view. */
export function scrollView(
  ui: CanvasUI,
  id: string,
  r: Rect,
  state: ScrollState,
  draw: (content: Rect) => number,
  options: { axis?: "y"; gutter?: boolean } = {},
) {
  if (r.w <= 0 || r.h <= 0) return;
  const to = (offset: number) => {
    const next = clamp(offset, 0, state.limit);
    const moved = next !== state.offset;
    state.offset = next;
    if (moved) ui.invalidate();
    return moved;
  };
  // At the end the wheel moves on to whatever contains this area.
  const wheel = (dy: number) => to(state.offset + dy);
  const gutter = options.gutter !== false && state.limit > 0 ? 10 : 0;
  const before = ui.hits.length;
  const c = ui.ctx;
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h);
  c.clip();
  const top = r.y - state.offset;
  const used = draw({ x: r.x, y: top, w: r.w - gutter, h: r.h });
  c.restore();
  const own = ui.hits.slice(before);
  const first = own.findIndex((h) => h.id === ui.focus && h.rect.h > 0);
  const focus = own[first];
  const track = local(ui, `${id}:scroll-focus`, () => ({ id: "" }));
  if (focus && ui.keyboard && track.id !== focus.id) {
    const above = focus.rect.y - r.y - 6,
      below = focus.rect.y + focus.rect.h - r.y - r.h + 6;
    if (above < 0) to(state.offset + above);
    else if (below > 0) {
      state.limit = Math.max(state.limit, state.offset + below);
      to(state.offset + below);
    }
  }
  track.id = focus?.id ?? "";
  ui.hits.length = before;
  // A finger scrolls the list wherever it starts: between the rows and on them. A tap
  // still presses a row.
  const pan =
    ui.pointerType === "touch" && state.limit > 0
      ? {
          drag: (_: number, dy: number) => to(state.offset - dy),
          drop: () => {},
        }
      : undefined;
  ui.hits.push({
    id: `${id}-scroll`,
    label: "",
    rect: r,
    skipTab: true,
    surface: true,
    action: () => {},
    wheel: state.limit > 0 ? wheel : undefined,
    ...pan,
  });
  for (const hit of own) {
    const x = Math.max(r.x, hit.rect.x),
      y = clamp(hit.rect.y, r.y, r.y + r.h);
    const w = Math.max(0, Math.min(r.x + r.w, hit.rect.x + hit.rect.w) - x),
      h = Math.max(0, Math.min(r.y + r.h, hit.rect.y + hit.rect.h) - y);
    ui.hits.push({
      ...hit,
      ...(hit.drag || hit.change ? undefined : pan),
      wheel: hit.wheel ?? (state.limit > 0 ? wheel : undefined),
      rect: { x, y, w, h },
    });
  }
  const limit = Math.max(0, Math.ceil(used - r.h));
  if (limit !== state.limit) {
    state.limit = limit;
    ui.invalidate();
  }
  if (state.offset > limit) to(limit);
  if (limit <= 0) return;
  const h = Math.max(26, (r.h * r.h) / (r.h + limit));
  const thumb = {
    x: r.x + r.w - 6,
    y: r.y + (state.offset / limit) * (r.h - h),
    w: 4,
    h,
  };
  const s = interaction(ui, `${id}-thumb`);
  c.fillStyle = alpha(colors.border, 0.35);
  c.fillRect(thumb.x + 1, r.y, 2, r.h);
  c.fillStyle = s.hovered || s.pressed ? colors.primary : colors.border;
  c.fillRect(thumb.x, thumb.y, thumb.w, thumb.h);
  ui.hits.push({
    id: `${id}-thumb`,
    label: "Scroll",
    rect: { x: thumb.x - 4, y: thumb.y, w: 12, h },
    skipTab: true,
    drag: (_, dy) => to(state.offset + (dy * limit) / Math.max(1, r.h - h)),
    wheel,
  });
}

/** Up, Down, Home, End and first-letter movement through a list of controls. */
export function moveFocus(
  ui: CanvasUI,
  e: CanvasKey,
  items: readonly { id: string; label: string; disabled?: boolean }[],
  options: { horizontal?: boolean; letters?: boolean } = {},
) {
  const live = items.filter((i) => !i.disabled);
  if (!live.length || e.ctrlKey || e.metaKey || e.altKey) return false;
  const at = live.findIndex((i) => i.id === ui.focus);
  const [back, next] = options.horizontal
    ? ["ArrowLeft", "ArrowRight"]
    : ["ArrowUp", "ArrowDown"];
  let to = -1;
  if (e.key === next) to = (at + 1) % live.length;
  else if (e.key === back) to = at <= 0 ? live.length - 1 : at - 1;
  else if (e.key === "Home") to = 0;
  else if (e.key === "End") to = live.length - 1;
  else if (options.letters && e.key.length === 1 && e.key !== " ") {
    const letter = e.key.toLowerCase();
    for (let i = 1; i <= live.length && to < 0; i++) {
      const j = (Math.max(at, -1) + i + live.length) % live.length;
      if (live[j].label.toLowerCase().startsWith(letter)) to = j;
    }
  }
  if (to < 0) return false;
  ui.focus = live[to].id;
  ui.keyboard = true;
  return true;
}

export const rowHeight = (ui: CanvasUI, height = 30) =>
  ui.pointerType === "touch" ? Math.max(44, height) : height;
export const viewportOf = (ui: CanvasUI): Rect => ({
  x: 0,
  y: 0,
  w: ui.width,
  h: ui.height,
});
/** Phone width: popups become sheets and rows of controls become menus. */
export const narrow = (ui: CanvasUI) => ui.width < 540;

/** Run a painter without showing it, to learn the height it needs. */
export function measureHeight(
  ui: CanvasUI,
  width: number,
  draw: (r: Rect) => number | void,
  fallback = 120,
) {
  const hits = ui.hits.slice(),
    panels = ui.panels.length,
    queue = ui["overlayQueue"].length;
  const c = ui.ctx;
  c.save();
  c.beginPath();
  c.rect(0, 0, 0, 0);
  c.clip();
  const height = draw({ x: 0, y: 0, w: width, h: 10_000 });
  c.restore();
  ui.hits = hits;
  ui.panels.length = panels;
  ui["overlayQueue"].length = queue;
  return typeof height === "number" ? height : fallback;
}

/** Thin measured bar in the style of the crew panel. */
export function meter(
  ui: CanvasUI,
  r: Rect,
  fraction: number,
  color: string = colors.primary,
) {
  const c = ui.ctx;
  c.save();
  c.fillStyle = colors.input;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = color;
  c.shadowColor = color;
  c.shadowBlur = 4;
  c.fillRect(
    r.x,
    r.y,
    r.w * clamp(Number.isFinite(fraction) ? fraction : 0, 0, 1),
    r.h,
  );
  c.restore();
}
export function rule(ui: CanvasUI, x: number, y: number, w: number) {
  ui.ctx.fillStyle = alpha(colors.border, 0.55);
  ui.ctx.fillRect(x, Math.round(y), w, 1);
}
