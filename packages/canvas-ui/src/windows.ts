import { contains, type Rect } from "./layout";
export type FloatingWindow = {
  id: string;
  rect: Rect;
  scroll: number;
  limit: number;
  minimumWidth?: number;
  /** Opens this far down, where there is room. */
  top?: number;
  moved?: boolean;
  /** A neighbour has closed: it stays where it is, until there is no room. */
  kept?: boolean;
  preferredSize?: { w: number; h: number };
};
// One opening order per canvas, separate from each panel's focus / draw order.
type Desktop = {
  panes: Set<FloatingWindow>;
  width?: number;
  boundsKey?: string;
};
const desktops = new WeakMap<object, Desktop>();
const margin = 8,
  gap = 14;

/** False when a window had to lie on another one. */
function tileWindows(
  windows: Set<FloatingWindow>,
  width: number,
  bounds?: Rect,
) {
  const left = bounds ? bounds.x + margin : margin;
  const top = bounds ? bounds.y + margin : 64;
  const rightEdge = bounds ? bounds.x + bounds.w - margin : width - margin;
  const available = Math.max(1, rightEdge - left);
  const panes = [...windows];
  const room = available - gap * (panes.length - 1);
  const desired = panes.map((w) => w.preferredSize?.w ?? w.rect.w);
  const minimum = panes.map((w, i) => w.minimumWidth ?? desired[i]);
  const sum = (a: number[]) => a.reduce((n, v) => n + v, 0);
  // Compress scrollable panes only when doing so makes the entire row fit.
  let savings = sum(minimum) <= room ? Math.max(0, sum(desired) - room) : 0;
  let flexible = sum(desired) - sum(minimum);
  const occupied: Rect[] = [];
  let apart = true;
  for (const [i, pane] of panes.entries()) {
    const slack = desired[i] - minimum[i];
    const take = flexible ? Math.round((savings * slack) / flexible) : 0;
    savings -= take;
    flexible -= slack;
    pane.rect.w = Math.min(available, desired[i] - take);
    if (pane.moved || pane.kept) {
      pane.rect.x = Math.max(
        left,
        Math.min(rightEdge - pane.rect.w, pane.rect.x),
      );
      occupied.push(pane.rect);
    }
  }
  for (const [i, pane] of panes.entries()) {
    if (pane.moved || pane.kept) continue;
    let x = left;
    occupied.sort((a, b) => a.x - b.x);
    for (const rect of occupied) {
      if (x + pane.rect.w + gap <= rect.x) break;
      x = Math.max(x, rect.x + rect.w + gap);
    }
    const overflow = x + pane.rect.w > rightEdge;
    if (overflow) apart = false;
    pane.rect.x = overflow
      ? left + Math.min(24 * i, Math.max(0, available - pane.rect.w))
      : x;
    pane.rect.y = overflow
      ? top + Math.min(i, 4) * 32
      : Math.max(top, pane.top ?? top);
    occupied.push(pane.rect);
  }
  return apart;
}

/** The bounds that let a window fill this room and never leave it. */
export const around = (room: Rect): Rect => ({
  x: room.x - margin,
  y: room.y - margin,
  w: room.w + margin * 2,
  h: room.h + margin * 2,
});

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
  top() {
    return this.windows.at(-1);
  }
  has(id: string) {
    return this.windows.some((w) => w.id === id);
  }
  get(id: string) {
    return this.windows.find((w) => w.id === id);
  }
  isFocused(id: string) {
    return this.windows.at(-1)?.id === id;
  }
  focus(id: string) {
    const index = this.windows.findIndex((w) => w.id === id);
    if (index >= 0) this.windows.push(...this.windows.splice(index, 1));
  }
  cycle(step: 1 | -1 = 1) {
    if (this.windows.length < 2) return this.top();
    if (step > 0) {
      const next = this.windows.shift()!;
      this.windows.push(next);
    } else {
      const top = this.windows.pop()!;
      this.windows.unshift(top);
    }
    return this.top();
  }
  open(id: string, rect: Rect, minimumWidth?: number, top?: number) {
    if (!this.windows.some((w) => w.id === id)) {
      const pane = {
        minimumWidth,
        top,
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
        // One that was made narrow for its neighbour gets its width back.
        for (const pane of this.desktop.panes)
          pane.kept = pane.rect.w === pane.preferredSize?.w;
        this.desktop.width = undefined;
      }
    }
  }
  at(x: number, y: number) {
    return [...this.windows].reverse().find((w) => contains(w.rect, x, y));
  }
  /** Fit a window to its content. A new width makes room beside its neighbours. */
  resize(id: string, size: { w: number; h: number }) {
    const window = this.get(id);
    if (!window) return;
    if (this.desktop && window.preferredSize?.w !== size.w)
      this.desktop.width = undefined;
    window.preferredSize = size;
  }
  clamp(width: number, height: number, bounds?: Rect) {
    const boundsKey = bounds
      ? `${bounds.x}:${bounds.y}:${bounds.w}:${bounds.h}`
      : "";
    // Opening, closing or resizing tiles the desktop. Focusing and dragging
    // leave neighbouring panes alone, including during an item transfer.
    if (
      this.desktop &&
      (this.desktop.width !== width || this.desktop.boundsKey !== boundsKey)
    ) {
      const { panes } = this.desktop;
      if (!tileWindows(panes, width, bounds)) {
        for (const pane of panes) pane.kept = false;
        tileWindows(panes, width, bounds);
      }
      this.desktop.width = width;
      this.desktop.boundsKey = boundsKey;
    }
    const minX = bounds ? bounds.x + margin : margin;
    const maxW = bounds
      ? Math.max(1, bounds.w - margin * 2)
      : Math.max(1, width - 16);
    const maxH = bounds
      ? Math.max(1, bounds.h - margin * 2)
      : Math.max(1, height - 100);
    const maxXEdge = bounds ? bounds.x + bounds.w - margin : width - margin;
    const minYBase = bounds ? bounds.y + margin : 64;
    const maxYEdge = bounds ? bounds.y + bounds.h - margin : height - 16;
    for (const window of this.windows) {
      const w = Math.min(
        this.desktop
          ? window.rect.w
          : (window.preferredSize?.w ?? window.rect.w),
        maxW,
      );
      const h = Math.min(window.preferredSize?.h ?? window.rect.h, maxH);
      const minY = bounds
        ? Math.min(minYBase, Math.max(bounds.y, maxYEdge - h))
        : Math.min(64, Math.max(0, height - h - 8));
      window.rect = {
        w,
        h,
        x: Math.max(minX, Math.min(window.rect.x, maxXEdge - w)),
        y: Math.max(minY, Math.min(window.rect.y, maxYEdge - h)),
      };
    }
  }
  move(
    id: string,
    dx: number,
    dy: number,
    width: number,
    height: number,
    bounds?: Rect,
  ) {
    const window = this.windows.find((w) => w.id === id);
    if (!window) return;
    window.moved = true;
    window.rect.x += dx;
    window.rect.y += dy;
    this.clamp(width, height, bounds);
  }
}
