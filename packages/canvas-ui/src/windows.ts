import { contains, type Rect } from "./layout";
export type FloatingWindow = {
  id: string;
  rect: Rect;
  scroll: number;
  limit: number;
  minimumWidth?: number;
  moved?: boolean;
  preferredSize?: { w: number; h: number };
};
// One opening order per canvas, separate from each panel's focus / draw order.
type Desktop = { panes: Set<FloatingWindow>; width?: number };
const desktops = new WeakMap<object, Desktop>();
const margin = 8,
  gap = 14;

function tileWindows(windows: Set<FloatingWindow>, width: number) {
  const available = Math.max(1, width - margin * 2);
  const panes = [...windows];
  const room = available - gap * (panes.length - 1);
  const desired = panes.map((w) => w.preferredSize?.w ?? w.rect.w);
  const minimum = panes.map((w, i) => w.minimumWidth ?? desired[i]);
  const sum = (a: number[]) => a.reduce((n, v) => n + v, 0);
  // Compress scrollable panes only when doing so makes the entire row fit.
  let savings = sum(minimum) <= room ? Math.max(0, sum(desired) - room) : 0;
  let flexible = sum(desired) - sum(minimum);
  const occupied: Rect[] = [];
  for (const [i, pane] of panes.entries()) {
    const slack = desired[i] - minimum[i];
    const take = flexible ? Math.round((savings * slack) / flexible) : 0;
    savings -= take;
    flexible -= slack;
    pane.rect.w = Math.min(available, desired[i] - take);
    if (pane.moved) {
      pane.rect.x = Math.max(
        margin,
        Math.min(width - margin - pane.rect.w, pane.rect.x),
      );
      occupied.push(pane.rect);
    }
  }
  for (const [i, pane] of panes.entries()) {
    if (pane.moved) continue;
    let x = margin;
    occupied.sort((a, b) => a.x - b.x);
    for (const rect of occupied) {
      if (x + pane.rect.w + gap <= rect.x) break;
      x = Math.max(x, rect.x + rect.w + gap);
    }
    const overflow = x + pane.rect.w > width - margin;
    pane.rect.x = overflow
      ? margin + Math.min(24 * i, available - pane.rect.w)
      : x;
    pane.rect.y = overflow ? 64 + Math.min(i, 4) * 32 : 64;
    occupied.push(pane.rect);
  }
}

/** Presentation-only window order. Rectangles are clamped on every resize/drag. */
export class WindowStack {
  readonly windows: FloatingWindow[] = [];
  private readonly desktop?: Desktop;
  constructor(canvas?: object) {
    if (canvas) {
      this.desktop = desktops.get(canvas) ?? {
        panes: new Set<FloatingWindow>(),
      };
      desktops.set(canvas, this.desktop);
    }
  }
  focus(id: string) {
    const index = this.windows.findIndex((w) => w.id === id);
    if (index >= 0) this.windows.push(...this.windows.splice(index, 1));
  }
  open(id: string, rect: Rect, minimumWidth?: number) {
    if (!this.windows.some((w) => w.id === id)) {
      const pane = {
        minimumWidth,
        id,
        rect,
        scroll: 0,
        limit: 0,
        preferredSize: { w: rect.w, h: rect.h },
      };
      this.windows.push(pane);
      if (this.desktop) {
        this.desktop.panes.add(pane);
        this.desktop.width = undefined;
      }
    }
    this.focus(id);
  }
  close(id: string) {
    const index = this.windows.findIndex((w) => w.id === id);
    if (index >= 0) {
      const [removed] = this.windows.splice(index, 1);
      if (this.desktop) {
        this.desktop.panes.delete(removed);
        this.desktop.width = undefined;
      }
    }
  }
  at(x: number, y: number) {
    return [...this.windows].reverse().find((w) => contains(w.rect, x, y));
  }
  clamp(width: number, height: number) {
    // Opening, closing or resizing tiles the desktop. Focusing and dragging
    // leave neighbouring panes alone, including during an item transfer.
    if (this.desktop && this.desktop.width !== width) {
      tileWindows(this.desktop.panes, width);
      this.desktop.width = width;
    }
    for (const window of this.windows) {
      const w = Math.min(
        this.desktop
          ? window.rect.w
          : (window.preferredSize?.w ?? window.rect.w),
        Math.max(1, width - 16),
      );
      const h = Math.min(
        window.preferredSize?.h ?? window.rect.h,
        Math.max(1, height - 100),
      );
      window.rect = {
        w,
        h,
        x: Math.max(8, Math.min(window.rect.x, width - w - 8)),
        y: Math.max(
          Math.min(64, Math.max(0, height - h - 8)),
          Math.min(window.rect.y, height - h - 16),
        ),
      };
    }
  }
  move(id: string, dx: number, dy: number, width: number, height: number) {
    const window = this.windows.find((w) => w.id === id);
    if (!window) return;
    window.moved = true;
    window.rect.x += dx;
    window.rect.y += dy;
    this.clamp(width, height);
  }
}
