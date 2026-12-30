import type { Rect } from "./layout";

/** `wide`: panels either side of the stage. `short`: the same on a phone held
 * sideways. `tall`: the stage above, everything else below. */
export type EntryShape = "wide" | "short" | "tall";
export type EntryLayout = {
  shape: EntryShape;
  margin: number;
  brand: { x: number; y: number; size: number; w: number };
  /** Crew list, or the appearance editor. */
  left: Rect;
  /** Character details, or the name form. */
  right: Rect;
  /** Buttons along the bottom. */
  bar: Rect;
  /** Account and hints under the bar; no height on phones. */
  footer: Rect;
  /** Part of the screen the painting covers. */
  region: Rect;
  /** Where the characters stand clear of the panels. */
  free: Rect;
};
export type EntryLoadingLayout = EntryLayout & {
  /** Under the character: the bar, its lines and the buttons. */
  progress: Rect;
  compact: boolean;
};

/** Interface units per CSS pixel. The target is drawn for 1672 x 941. */
export function entryScale(width: number, height: number) {
  const fit = Math.min(width / 1672, height / 941);
  // Phones keep full-size text; the layout changes shape instead.
  if (width < 900 || height < 560) return 1;
  return Math.max(0.86, Math.min(1.7, fit));
}

const clamp = (v: number, low: number, high: number) =>
  Math.max(low, Math.min(high, v));

export function entryLayout(
  w: number,
  h: number,
  editing = false,
): EntryLayout {
  if (w >= 1000 && h >= 600) {
    const margin = w >= 1400 ? 30 : 18;
    if (editing) return editingLayout(w, h, margin);
    const footer = { x: 0, y: h - 36, w, h: 36 };
    const bar = { x: 0, y: footer.y - 84, w, h: 84 };
    const size = clamp(w * 0.044, 50, 74);
    const top = clamp(h * 0.194, 150, 196);
    // Never so wide on ultrawide screens that the eye has to travel.
    const leftWidth = clamp(w * 0.226, 286, 400);
    const rightWidth = clamp(w * 0.22, 280, 386);
    const left = {
      x: margin,
      y: top,
      w: leftWidth,
      h: Math.min(448, bar.y - 14 - top),
    };
    const rightTop = clamp(h * 0.16, 104, 160);
    const right = {
      x: w - margin - rightWidth,
      y: rightTop,
      w: rightWidth,
      h: bar.y - 14 - rightTop,
    };
    return {
      shape: "wide",
      margin,
      brand: { x: margin + 6, y: 26, size, w: size * 5.8 },
      left,
      right,
      bar,
      footer,
      region: { x: 0, y: 0, w, h },
      free: {
        x: left.x + left.w,
        y: 96,
        w: right.x - left.x - left.w,
        h: bar.y - 96 - 8,
      },
    };
  }
  if (w > h * 1.15) {
    const margin = 10;
    const bar = { x: 0, y: h - 58, w, h: 58 };
    const top = 46;
    const leftWidth = clamp(w * (editing ? 0.34 : 0.27), 168, 300);
    const rightWidth = clamp(w * 0.29, 168, 260);
    const height = bar.y - top - 8;
    const left = { x: margin, y: top, w: leftWidth, h: height };
    const right = {
      x: w - margin - rightWidth,
      y: top,
      w: rightWidth,
      h: height,
    };
    return {
      shape: "short",
      margin,
      brand: { x: margin + 2, y: 9, size: 25, w: 150 },
      left,
      right,
      bar,
      footer: { x: 0, y: h, w, h: 0 },
      region: { x: 0, y: 0, w, h },
      free: {
        x: left.x + left.w,
        y: 26,
        w: right.x - left.x - left.w,
        h: bar.y - 26,
      },
    };
  }
  const margin = w >= 600 ? 24 : 12;
  const small = h < 760;
  const barHeight = small ? 104 : 112;
  const bar = { x: 0, y: h - barHeight, w, h: barHeight };
  const head = 50;
  const stage = clamp(h * (editing ? 0.36 : 0.4), 170, 620);
  const listHeight = editing ? 0 : small ? 74 : 86;
  const list = {
    x: margin,
    y: head + stage + 6,
    w: w - margin * 2,
    h: listHeight,
  };
  const below = editing ? list.y : list.y + list.h + 8;
  const panel = {
    x: margin,
    y: below,
    w: w - margin * 2,
    h: Math.max(60, bar.y - below - 8),
  };
  return {
    shape: "tall",
    margin,
    brand: { x: margin, y: 12, size: 26, w: w - margin * 2 - 60 },
    left: editing ? panel : list,
    right: panel,
    bar,
    footer: { x: 0, y: h, w, h: 0 },
    region: { x: 0, y: 0, w, h: head + stage + 24 },
    free: { x: 0, y: head - 8, w, h: stage + 8 },
  };
}

/** The three steps of a new character: the steps on top, words either side of the figure
 * and near to it on every screen, the way on at the foot. The same places on every page. */
function editingLayout(w: number, h: number, margin: number): EntryLayout {
  const size = clamp(w * 0.036, 46, 60),
    top = 116,
    col = clamp((w - margin * 2 - 500) / 2, 300, 460),
    stage = Math.min(w - margin * 2 - col * 2, Math.max(620, h * 0.76)),
    x = (w - stage) / 2 - col,
    bar = { x, y: h - margin - 52, w: stage + col * 2, h: 52 },
    left = { x, y: top, w: col, h: bar.y - 16 - top };
  return {
    ...{ shape: "wide", margin, left, bar },
    right: { ...left, x: x + col + stage },
    brand: { x: margin, y: 24, size, w: size * 5.8 },
    footer: { x: 0, y: h, w, h: 0 },
    region: { x: 0, y: 0, w, h },
    free: { x: x + col, y: 88, w: stage, h: bar.y - 88 - 8 },
  };
}

/** The way into the game: the character over the whole width, the bar below. */
export function entryLoadingLayout(w: number, h: number): EntryLoadingLayout {
  const l = entryLayout(w, h);
  const compact = h < 560;
  const height = compact ? 74 : 184;
  const width = Math.min(compact ? 560 : 680, w - l.margin * 2);
  const progress = {
    x: (w - width) / 2,
    y: h - height - (compact ? 6 : clamp(h * 0.03, 14, 40)),
    w: width,
    h: height,
  };
  const top = l.shape === "short" ? 26 : l.shape === "tall" ? 60 : 96;
  const free = { x: 0, y: top, w, h: progress.y - top - 10 };
  return {
    ...l,
    progress,
    compact,
    bar: { x: 0, y: progress.y, w, h: h - progress.y },
    // The painting ends behind the bar, so the platform can stand above it.
    region: { x: 0, y: 0, w, h: progress.y + (compact ? 6 : 30) },
    free,
  };
}
