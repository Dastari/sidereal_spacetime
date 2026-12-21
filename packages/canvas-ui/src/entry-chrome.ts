import { uiTheme } from "@sidereal/ui/theme";
import {
  canvasControlState,
  controlAction,
  type CanvasControlState,
} from "./component-state";
import type { GlassA11yMeta } from "./glass-focus";
import { contains, type Rect } from "./layout";
import { type CanvasUI, palette, type GridNavigation } from "./toolkit";
import { canvasFont, type CanvasTypeface } from "./typography";

/** Chamfered glass frames for the hangar screens. Colours come from the shared theme. */
const { colors } = uiTheme;
export const tint = (hex: string, alpha: number) => {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
};

function chamfer(c: CanvasRenderingContext2D, r: Rect, cut: number, inset = 0) {
  const x = r.x + inset,
    y = r.y + inset,
    right = r.x + r.w - inset,
    bottom = r.y + r.h - inset;
  const k = Math.max(0, Math.min(cut, r.w / 3, r.h / 3) - inset * 0.4);
  c.beginPath();
  c.moveTo(x + k, y);
  c.lineTo(right - k, y);
  c.lineTo(right, y + k);
  c.lineTo(right, bottom - k);
  c.lineTo(right - k, bottom);
  c.lineTo(x + k, bottom);
  c.lineTo(x, bottom - k);
  c.lineTo(x, y + k);
  c.closePath();
}
/** Bright strokes that follow the chamfer at each corner. */
function corners(
  c: CanvasRenderingContext2D,
  r: Rect,
  cut: number,
  length: number,
) {
  const k = Math.min(cut, r.w / 3, r.h / 3);
  const along = Math.min(length, r.w / 2 - k, r.h / 2 - k);
  c.beginPath();
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ]) {
    const x = sx > 0 ? r.x : r.x + r.w,
      y = sy > 0 ? r.y : r.y + r.h;
    c.moveTo(x, y + sy * (k + along));
    c.lineTo(x, y + sy * k);
    c.lineTo(x + sx * k, y);
    c.lineTo(x + sx * (k + along), y);
  }
}

export function drawEntryPanel(ui: CanvasUI, r: Rect) {
  const c = ui.ctx;
  c.save();
  chamfer(c, r, 15);
  const fill = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  fill.addColorStop(0, tint("#08204d", 0.86));
  fill.addColorStop(0.3, tint(colors.panel, 0.84));
  fill.addColorStop(1, tint(colors.background, 0.9));
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = tint(colors.primary, 0.5);
  c.lineWidth = 1;
  c.stroke();
  corners(c, r, 15, 24);
  c.strokeStyle = colors.primary;
  c.lineWidth = 2.5;
  c.shadowColor = colors.glow;
  c.shadowBlur = 11;
  c.stroke();
  c.restore();
}

export type EntryControlState = {
  hovered: boolean;
  pressed: boolean;
  focused: boolean;
  selected: boolean;
  disabled: boolean;
};
export type EntryControlOptions = CanvasControlState & {
  a11y?: Partial<GlassA11yMeta>;
  cut?: number;
  /** An empty place: dashed edge. */
  dashed?: boolean;
  /** Paint nothing but the content until hovered, focused or selected. */
  bare?: boolean;
  grid?: GridNavigation;
  /** Lets a list scroll when the drag starts on one of its controls. */
  drag?: (dx: number, dy: number) => void;
};
/** The control held down right now. The toolkit reports presses only to the hit. */
const held = new WeakMap<CanvasUI, string>();
/** A hangar control: state-dependent glass, then the caller's content. */
export function drawEntryControl(
  ui: CanvasUI,
  id: string,
  label: string,
  r: Rect,
  action: () => void,
  options: EntryControlOptions = {},
  content?: (state: EntryControlState) => void,
) {
  const c = ui.ctx;
  const { interactive } = canvasControlState(options);
  // A finger leaves no hover behind.
  const hovered = interactive && ui.pointerType !== "touch" && id === ui.hover;
  const state: EntryControlState = {
    hovered,
    pressed: interactive && held.get(ui) === id,
    focused: interactive && id === ui.focus && ui.keyboard,
    selected: !!options.selected,
    disabled: !interactive,
  };
  const primary = options.variant === "primary";
  const cut = options.cut ?? 9;
  const live = state.selected || (primary && interactive);
  c.save();
  if (!options.bare || hovered || live || state.pressed) {
    chamfer(c, r, cut, 0.5);
    const fill = c.createLinearGradient(0, r.y, 0, r.y + r.h);
    const strength = state.pressed ? 0.5 : live ? 0.34 : hovered ? 0.24 : 0;
    fill.addColorStop(0, tint(colors.background, 0.72));
    fill.addColorStop(1, tint(colors.panel, 0.82));
    c.fillStyle = fill;
    c.fill();
    if (strength) {
      const light = c.createLinearGradient(0, r.y, 0, r.y + r.h);
      light.addColorStop(0, tint(colors.glow, strength * 0.42));
      light.addColorStop(1, tint(colors.glow, strength));
      c.fillStyle = light;
      c.fill();
    }
    if (options.dashed) c.setLineDash([5, 5]);
    c.strokeStyle = live
      ? colors.primary
      : tint(colors.primary, !interactive ? 0.2 : hovered ? 0.95 : 0.46);
    c.lineWidth = live ? 2 : 1;
    if (live) {
      c.shadowColor = colors.glow;
      c.shadowBlur = 12;
    }
    c.stroke();
    c.setLineDash([]);
    if (live && r.w > 60) {
      corners(c, r, cut, 12);
      c.lineWidth = 3;
      c.stroke();
    }
    c.shadowBlur = 0;
  }
  const release = () => void held.delete(ui);
  if (state.focused) {
    chamfer(c, r, cut, 4);
    c.strokeStyle = colors.text;
    c.lineWidth = 1.5;
    c.stroke();
  }
  if (!interactive && !options.pending) c.globalAlpha *= 0.45;
  if (state.pressed) c.translate(0, 1);
  content?.(state);
  c.restore();
  ui.hits.push({
    id,
    label: options.pending ? label + ", pending" : label,
    a11y: {
      label,
      role: "button",
      selected: options.selected,
      disabled: options.disabled,
      pending: options.pending,
      ...options.a11y,
    },
    rect: r,
    grid: options.grid,
    disabled: !interactive,
    action: controlAction(action, () => options),
    press: () => held.set(ui, id),
    cancel: release,
    // Letting go after a scroll must not also choose what is underneath.
    ...(options.drag ? { drag: options.drag, drop: release } : {}),
  });
  return state;
}

/** Letter-spaced text. Spacing counts towards the fit, unlike in `ui.text`. */
export function drawSpaced(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  options: {
    spacing?: number;
    width?: number;
    align?: "left" | "center" | "right";
    face?: CanvasTypeface;
  } = {},
) {
  const c = ui.ctx;
  const { spacing = size * 0.12, width = Infinity, align = "left" } = options;
  const font = canvasFont(size, options.face ?? "label");
  const measure = (value: string) =>
    ui.measureWidth(font, value) + Math.max(0, value.length - 1) * spacing;
  let shown = text;
  if (measure(shown) > width) {
    while (shown.length > 1 && measure(shown + "…") > width)
      shown = shown.slice(0, -1).trimEnd();
    shown += "…";
  }
  const used = measure(shown);
  c.save();
  c.letterSpacing = spacing + "px";
  c.textAlign = "left";
  ui.text(
    shown,
    align === "center" ? x - used / 2 : align === "right" ? x - used : x,
    y,
    size,
    color,
    undefined,
    false,
    options.face,
  );
  c.restore();
  return used;
}

export function drawEntryButton(
  ui: CanvasUI,
  id: string,
  label: string,
  r: Rect,
  action: () => void,
  options: EntryControlOptions & {
    icon?: EntryIcon;
    size?: number;
    /** Icon only, with the label for assistive technology. */
    compact?: boolean;
  } = {},
) {
  const primary = options.variant === "primary";
  const danger = options.variant === "danger";
  return drawEntryControl(ui, id, label, r, action, options, (state) => {
    const color = danger
      ? palette.red
      : primary || state.selected
        ? colors.text
        : state.hovered
          ? colors.text
          : tint(colors.text, 0.92);
    const size =
      options.size ??
      Math.min(primary ? 23 : 18, r.h * 0.4, Math.max(13, r.w * 0.11));
    const icon = Math.min(size * 1.25, r.h * 0.5);
    const shown = options.pending ? label.replace(/…?$/, "…") : label;
    if (options.compact && options.icon) {
      const side = Math.min(r.w, r.h) * 0.46;
      drawEntryIcon(
        ui,
        {
          x: r.x + (r.w - side) / 2,
          y: r.y + (r.h - side) / 2,
          w: side,
          h: side,
        },
        options.icon,
        color,
      );
      return;
    }
    const roomy = !!options.icon && r.w > 150;
    const spacing = size * (primary ? 0.1 : 0.04);
    // Wide buttons keep the icon at the left edge of the label's own area.
    const lead = options.icon ? icon + (roomy ? 22 : 9) : 0;
    const font = canvasFont(size);
    const upper = shown.toUpperCase();
    const text = Math.min(
      ui.measureWidth(font, upper) + (upper.length - 1) * spacing,
      r.w - 16 - lead,
    );
    const left = r.x + (r.w - text - lead) / 2;
    if (options.icon)
      drawEntryIcon(
        ui,
        { x: left, y: r.y + (r.h - icon) / 2, w: icon, h: icon },
        options.icon,
        primary ? colors.primary : color,
      );
    drawSpaced(
      ui,
      upper,
      left + lead,
      r.y + (r.h - size) / 2 + 1,
      size,
      primary ? "#cdf5ff" : color,
      { spacing, width: text + 1 },
    );
  });
}

export type EntryIcon =
  | "play"
  | "plus"
  | "minus"
  | "wrench"
  | "back"
  | "left"
  | "right"
  | "dice"
  | "check"
  | "undo"
  | "exit"
  | "transfer"
  | "person"
  | "body"
  | "face"
  | "hair"
  | "outfit"
  | "colors";
/** Plain vector glyphs on a 24 unit grid. */
export function drawEntryIcon(
  ui: CanvasUI,
  r: Rect,
  kind: EntryIcon,
  color: string = colors.primary,
) {
  const c = ui.ctx;
  const scale = Math.min(r.w, r.h) / 24;
  if (!(scale > 0)) return;
  c.save();
  c.translate(r.x + r.w / 2 - 12 * scale, r.y + r.h / 2 - 12 * scale);
  c.scale(scale, scale);
  c.strokeStyle = c.fillStyle = color;
  c.lineWidth = 2.2;
  c.lineCap = "round";
  c.lineJoin = "round";
  const path = (points: number[][], close = false) => {
    c.beginPath();
    points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    if (close) c.closePath();
  };
  const line = (...points: number[][]) => {
    path(points);
    c.stroke();
  };
  const ring = (x: number, y: number, radius: number, from = 0, to = 7) => {
    c.beginPath();
    c.arc(x, y, radius, from, Math.min(to, from + Math.PI * 2));
    c.stroke();
  };
  switch (kind) {
    case "play":
      path(
        [
          [5, 2.5],
          [21, 12],
          [5, 21.5],
        ],
        true,
      );
      c.fill();
      break;
    case "plus":
    case "minus":
      c.lineWidth = 3;
      line([4, 12], [20, 12]);
      if (kind === "plus") line([12, 4], [12, 20]);
      break;
    case "wrench":
      path(
        [
          [3, 18.2],
          [11.4, 9.8],
          [10.9, 6.2],
          [14.4, 2.7],
          [17.6, 2.6],
          [14.9, 5.8],
          [18.2, 9.1],
          [21.4, 6.4],
          [21.3, 9.6],
          [17.8, 13.1],
          [14.2, 12.6],
          [5.8, 21],
        ],
        true,
      );
      c.fill();
      break;
    case "back":
    case "left":
      c.lineWidth = 3;
      line([15, 4], [7, 12], [15, 20]);
      break;
    case "right":
      c.lineWidth = 3;
      line([9, 4], [17, 12], [9, 20]);
      break;
    case "dice":
      path(
        [
          [4, 4],
          [20, 4],
          [20, 20],
          [4, 20],
        ],
        true,
      );
      c.stroke();
      for (const [x, y] of [
        [8.5, 8.5],
        [15.5, 8.5],
        [12, 12],
        [8.5, 15.5],
        [15.5, 15.5],
      ]) {
        c.beginPath();
        c.arc(x, y, 1.5, 0, 7);
        c.fill();
      }
      break;
    case "check":
      c.lineWidth = 3;
      line([4, 12.5], [9.5, 18], [20, 6]);
      break;
    case "undo":
      ring(12.5, 13, 7, -2.5, 2.4);
      line([3.5, 4], [6, 9.4], [11.8, 8.2]);
      break;
    case "exit":
      line([13, 4], [5, 4], [5, 20], [13, 20]);
      line([10, 12], [21, 12]);
      line([17, 8], [21, 12], [17, 16]);
      break;
    case "transfer":
      line([4, 8], [19, 8]);
      line([15, 4], [19, 8], [15, 12]);
      line([20, 16], [5, 16]);
      line([9, 12], [5, 16], [9, 20]);
      break;
    case "person":
    case "body":
      ring(12, 7, 4);
      line(
        [4.5, 21],
        [5.5, 15.5],
        [9, 13.6],
        [15, 13.6],
        [18.5, 15.5],
        [19.5, 21],
      );
      break;
    case "face":
      path(
        [
          [4, 4],
          [20, 4],
          [20, 20],
          [4, 20],
        ],
        true,
      );
      c.stroke();
      line([9, 9], [9, 12]);
      line([15, 9], [15, 12]);
      line([9.5, 16], [14.5, 16]);
      break;
    case "hair":
      line([4, 15], [4, 8], [8, 4], [16, 4], [20, 8], [20, 15]);
      line([4, 10], [9, 10], [11, 7.5], [14, 10], [20, 10]);
      break;
    case "outfit":
      path(
        [
          [8, 3],
          [3, 6.5],
          [5, 11],
          [7, 10],
          [7, 21],
          [17, 21],
          [17, 10],
          [19, 11],
          [21, 6.5],
          [16, 3],
          [12, 6],
        ],
        true,
      );
      c.stroke();
      break;
    case "colors":
      line(
        [12, 3],
        [18, 11],
        [17.4, 16.5],
        [12, 20.5],
        [6.6, 16.5],
        [6, 11],
        [12, 3],
      );
      line([9.6, 14.4], [12, 17]);
      break;
  }
  c.restore();
}

export function drawEntryMeter(
  ui: CanvasUI,
  r: Rect,
  fraction: number,
  color: string,
) {
  const c = ui.ctx;
  const value = Math.max(
    0,
    Math.min(1, Number.isFinite(fraction) ? fraction : 0),
  );
  c.save();
  c.fillStyle = tint(colors.background, 0.9);
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = tint(colors.primary, 0.28);
  c.lineWidth = 1;
  c.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  if (value) {
    c.fillStyle = color;
    c.shadowColor = color;
    c.shadowBlur = 6;
    c.fillRect(r.x + 1, r.y + 1, Math.max(1, (r.w - 2) * value), r.h - 2);
  }
  c.restore();
}

export function drawEntryRule(ui: CanvasUI, x: number, y: number, w: number) {
  ui.ctx.fillStyle = tint(colors.primary, 0.26);
  ui.ctx.fillRect(x, y, w, 1);
}

/** Corner brackets and faint edges around the selected character. */
export function drawHoloFrame(ui: CanvasUI, r: Rect, alpha: number) {
  if (alpha <= 0.01) return;
  const c = ui.ctx;
  const cut = Math.min(16, r.w * 0.06);
  c.save();
  c.globalAlpha *= alpha;
  chamfer(c, r, cut);
  c.strokeStyle = tint(colors.primary, 0.55);
  c.lineWidth = 1.2;
  c.stroke();
  corners(c, r, cut, r.w * 0.13);
  c.strokeStyle = colors.primary;
  c.lineWidth = Math.max(2.5, r.w * 0.016);
  c.shadowColor = colors.glow;
  c.shadowBlur = 16;
  c.stroke();
  c.restore();
}

/** Name and ship on the front of a platform. */
export function drawNamePlate(
  ui: CanvasUI,
  r: Rect,
  name: string,
  detail: string,
  focus: number,
  alpha: number,
) {
  if (alpha <= 0.01 || r.w < 24) return;
  const c = ui.ctx;
  c.save();
  c.globalAlpha *= alpha;
  chamfer(c, r, 8);
  c.fillStyle = tint(colors.background, 0.88);
  c.fill();
  c.strokeStyle = tint(colors.primary, 0.3 + focus * 0.5);
  c.lineWidth = 1 + focus * 0.5;
  c.stroke();
  const size = Math.max(11, Math.min(r.h * 0.42, 24));
  const sub = Math.max(10, size * 0.72);
  const top = r.y + (r.h - size - (detail ? sub + 3 : 0)) / 2;
  const middle = r.x + r.w / 2;
  drawSpaced(ui, name, middle, top, size, colors.text, {
    align: "center",
    spacing: 0,
    width: r.w - 12,
  });
  if (detail)
    drawSpaced(
      ui,
      detail.toUpperCase(),
      middle,
      top + size + 3,
      sub,
      focus > 0.5 ? colors.primary : tint(colors.primary, 0.85),
      { align: "center", spacing: sub * 0.05, width: r.w - 12 },
    );
  c.restore();
}

/** A list or panel body that scrolls by wheel, drag, touch and focus. */
export function createEntryScroller(ui: CanvasUI) {
  let offset = 0,
    limit = 0;
  let region: Rect | undefined;
  const by = (delta: number) => {
    const next = Math.max(0, Math.min(limit, offset + delta));
    if (next !== offset) {
      offset = next;
      ui.invalidate();
    }
  };
  return {
    by,
    get offset() {
      return offset;
    },
    get limit() {
      return limit;
    },
    reset() {
      offset = 0;
    },
    clear() {
      region = undefined;
    },
    contains: (x: number, y: number) => !!region && contains(region, x, y),
    /** Scroll until `y`..`y + h`, measured from the top of the content, is visible. */
    reveal(y: number, h: number) {
      if (!region) return;
      if (y < offset) offset = Math.max(0, y);
      else if (y + h > offset + region.h)
        offset = Math.min(limit, y + h - region.h);
      ui.invalidate();
    },
    draw(id: string, r: Rect, body: (top: number, width: number) => number) {
      region = r;
      if (r.h < 1 || r.w < 1) return;
      const bar = limit > 0 ? 11 : 0;
      ui.drag(id + "-scroll", "Scroll", r, (_, dy) => by(-dy));
      let used = 0;
      ui.scrollRegion(r, () => {
        used = body(r.y - offset, r.w - bar);
      });
      const next = Math.max(0, Math.ceil(used - r.h));
      if (next !== limit) {
        limit = next;
        offset = Math.min(offset, limit);
        ui.invalidate();
      }
      if (!limit) return;
      const thumb = Math.max(22, (r.h * r.h) / (r.h + limit));
      ui.ctx.fillStyle = tint(colors.primary, 0.18);
      ui.ctx.fillRect(r.x + r.w - 3, r.y, 2, r.h);
      ui.ctx.fillStyle = colors.primary;
      ui.ctx.fillRect(
        r.x + r.w - 4,
        r.y + ((r.h - thumb) * offset) / limit,
        4,
        thumb,
      );
    },
  };
}
export type EntryScroller = ReturnType<typeof createEntryScroller>;
