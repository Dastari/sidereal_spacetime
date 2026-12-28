import { drawGlassFocusRing } from "../../glass-focus";
import { drawFlowLine, type FlowLineProps } from "../display/flow-line";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI, GridNavigation } from "../../toolkit";
import {
  clamp,
  isEnter,
  isPressed,
  isSpace,
  keyboardOnly,
  ownsKeyboard,
  prefersReducedMotion,
  pushControl,
  targetSize,
} from "./interaction";
import { layerNodes, type LayoutDirection } from "./node-layout";
import {
  alpha,
  badgeWidth,
  boxText,
  colors,
  drawBadge,
  drawDataIcon,
  drawGlyph,
  drawGlyphButton,
  drawLevel,
  drawStatusMessage,
  framePath,
  selectedFill,
  textWidth,
  toneColor,
  type CollectionStatus,
  type DataBadge,
  type DataIcon,
  type DataTone,
} from "./paint";

export interface GraphPort {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly tone?: DataTone;
}
export interface GraphNode {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly icon?: DataIcon;
  readonly tone?: DataTone;
  readonly badge?: DataBadge;
  /** Level along the foot, such as research done. */
  readonly level?: number;
  /** Shown dimmed with a lock, but still selectable. */
  readonly locked?: boolean;
  /** Rows a link can attach to. */
  readonly ports?: readonly GraphPort[];
  /** For a box the caller paints. Its links spread over the side they meet. */
  readonly size?: { readonly w: number; readonly h: number };
}
export interface GraphNodeState {
  readonly selected: boolean;
  readonly hovered: boolean;
  readonly pressed: boolean;
  readonly focused: boolean;
  /** At the other end of a link of the marked box. */
  readonly linked: boolean;
}
export interface GraphEnd {
  readonly node: string;
  readonly port?: string;
}
export interface GraphLink {
  readonly id: string;
  readonly from: GraphEnd;
  readonly to: GraphEnd;
  readonly label?: string;
  readonly tone?: DataTone;
  /** Not in effect yet, or carries nothing. */
  readonly dashed?: boolean;
  /** Moving marks along the link, for something flowing now. */
  readonly flowing?: boolean;
  /** Draw it as a belt or pipe instead of a plain line. */
  readonly line?: Pick<FlowLineProps, "kind" | "state">;
}
export type GraphPositions = ReadonlyMap<
  string,
  { readonly x: number; readonly y: number }
>;
export interface NodeCanvasProps {
  /** Pass new arrays when nodes or links change. */
  readonly nodes: readonly GraphNode[];
  readonly links: readonly GraphLink[];
  readonly selected?: string;
  readonly onSelect?: (id: string | undefined) => void;
  readonly onOpen?: (node: GraphNode) => void;
  /** Open with the first press. For diagrams that have nothing to select. */
  readonly openOnPress?: boolean;
  /** Paint a box in place of the standard one. */
  readonly render?: (node: GraphNode, r: Rect, state: GraphNodeState) => void;
  /** Places in canvas units. Nodes without one are laid out automatically. */
  readonly positions?: GraphPositions;
  /** Lets nodes be dragged. Runs when a move ends. */
  readonly onPositions?: (positions: GraphPositions) => void;
  /** Add a mark in the middle of a link, over the line and under the boxes. */
  readonly mark?: (link: GraphLink, at: { x: number; y: number }) => void;
  readonly status?: CollectionStatus;
}

const ROW = 24,
  MIN_SCALE = 0.25,
  MAX_SCALE = 2;
const heightOf = (n: GraphNode) =>
  n.size?.h ??
  (n.detail || n.badge ? 54 : 38) +
    (n.level === undefined ? 0 : 8) +
    (n.ports?.length ? n.ports.length * ROW + 6 : 0);

const endKey = (end: GraphLink["from"]) => `${end.node}/${end.port ?? ""}`;

/** Links that leave different boxes of one layer turn at different places, so
 * their runs do not merge into one line. */
function turnShifts(
  links: readonly GraphLink[],
  at: ReadonlyMap<string, { x: number; y: number }>,
  down: boolean,
) {
  const layers = new Map<number, string[]>();
  for (const link of links) {
    const place = at.get(link.from.node);
    if (!place) continue;
    const layer = Math.round(down ? place.y : place.x),
      ends = layers.get(layer) ?? [],
      key = endKey(link.from);
    if (!ends.includes(key)) ends.push(key);
    layers.set(layer, ends);
  }
  const shift = new Map<string, number>();
  for (const ends of layers.values())
    ends.forEach((key, i) => {
      const wide = Math.min(ends.length, 5);
      shift.set(key, ((i % 5) - (wide - 1) / 2) * 9);
    });
  return shift;
}

/** Several links on one side of a sized box stand apart, in the order of the
 * boxes they lead to. */
function spreadEnds(
  nodes: readonly GraphNode[],
  links: readonly GraphLink[],
  at: ReadonlyMap<string, { x: number; y: number }>,
  down: boolean,
) {
  const spread = new Map<string, number>();
  for (const node of nodes) {
    if (!node.size) continue;
    const side = down ? node.size.w : node.size.h;
    for (const leaving of [true, false]) {
      const middle = (l: GraphLink) => {
        const id = leaving ? l.to.node : l.from.node;
        const p = at.get(id),
          other = nodes.find((n) => n.id === id);
        return !p
          ? 0
          : down
            ? p.x + (other?.size?.w ?? 0) / 2
            : p.y + (other ? heightOf(other) : 0) / 2;
      };
      const ends = links
        .filter((l) => (leaving ? l.from.node : l.to.node) === node.id)
        .sort((a, b) => middle(a) - middle(b));
      const step = Math.min(24, side / (ends.length + 1));
      ends.forEach((l, i) =>
        spread.set(`${l.id}/${leaving}`, (i - (ends.length - 1) / 2) * step),
      );
    }
  }
  return spread;
}

/** Linked boxes on a canvas that pans and zooms: a tech tree, a ship's
 * systems or a factory's connections. */
export function createNodeCanvas(
  ui: CanvasUI,
  id: string,
  options: {
    label: string;
    direction?: LayoutDirection;
    nodeWidth?: number;
    /** Space between two layers, and between two boxes of one layer. */
    layerGap?: number;
    nodeGap?: number;
    /** Place each box as late as its links allow, so side chains join near
     * their use. */
    late?: boolean;
    /** False when the caller has its own zoom buttons. */
    tools?: boolean;
    /** Space kept around a diagram that fits. */
    margin?: number;
    /** The smallest scale to open at. A larger diagram begins at its start and is moved by hand. */
    least?: number;
    reducedMotion?: () => boolean;
  },
) {
  const nodeW = options.nodeWidth ?? 190,
    down = options.direction === "down",
    reduced = options.reducedMotion ?? prefersReducedMotion,
    focusId = `${id}-nodes`;
  const view = { x: 0, y: 0, scale: 1 };
  let box: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** Fits the diagram until the player moves it. */
  let fitted: "start" | "all" | false = "start";
  let cursor = "";
  let latest: NodeCanvasProps | undefined;
  /** A node being dragged, or moved with the keyboard, before it is reported. */
  let moving: { id: string; x: number; y: number } | undefined;
  let cache:
    | {
        nodes: unknown;
        links: unknown;
        positions: unknown;
        at: Map<string, { x: number; y: number }>;
        byId: Map<string, GraphNode>;
        /** Sideways shift of each link's turn, by the end it leaves from. */
        shift: Map<string, number>;
        /** Offset along a sized box, by link and end. */
        spread: Map<string, number>;
      }
    | undefined;

  const rectOf = (node: GraphNode): Rect => {
    const p =
      moving?.id === node.id
        ? moving
        : (cache!.at.get(node.id) ?? { x: 0, y: 0 });
    return {
      x: p.x,
      y: p.y,
      w: node.size?.w ?? nodeW,
      h: heightOf(node),
    };
  };
  const bounds = () => {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const node of cache!.byId.values()) {
      const r = rectOf(node);
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.w);
      y1 = Math.max(y1, r.y + r.h);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const toScreen = (r: Rect): Rect => ({
    x: box.x + view.x + r.x * view.scale,
    y: box.y + view.y + r.y * view.scale,
    w: r.w * view.scale,
    h: r.h * view.scale,
  });
  const fit = () => {
    if (!cache?.byId.size) return;
    const b = bounds(),
      pad = options.margin ?? 24;
    // Text below about two thirds is not readable, so open at the start of a
    // large diagram instead. Asked to show everything, it does.
    const scale = clamp(
      Math.min((box.w - pad * 2) / b.w, (box.h - pad * 2) / b.h),
      fitted === "all" ? MIN_SCALE : (options.least ?? 0.62),
      1.1,
    );
    view.scale = scale;
    const centre = (size: number, from: number, length: number) =>
      length * scale + pad * 2 <= size
        ? (size - length * scale) / 2 - from * scale
        : pad - from * scale;
    view.x = centre(box.w, b.x, b.w);
    view.y = centre(box.h, b.y, b.h);
    // Down the long side the start leads; across it the middle does.
    if (!down && b.h * scale + pad * 2 > box.h)
      view.y = (box.h - b.h * scale) / 2 - b.y * scale;
    if (down && b.w * scale + pad * 2 > box.w)
      view.x = (box.w - b.w * scale) / 2 - b.x * scale;
  };
  const hold = () => {
    // Some of the diagram always stays on screen.
    const b = bounds(),
      s = view.scale,
      keep = 60;
    view.x = clamp(view.x, keep - (b.x + b.w) * s, box.w - keep - b.x * s);
    view.y = clamp(view.y, keep - (b.y + b.h) * s, box.h - keep - b.y * s);
  };
  const pan = (dx: number, dy: number) => {
    fitted = false;
    view.x += dx;
    view.y += dy;
    hold();
    ui.invalidate();
  };
  const zoom = (by: number, at = { x: box.w / 2, y: box.h / 2 }) => {
    fitted = false;
    const scale = clamp(view.scale * by, MIN_SCALE, MAX_SCALE);
    view.x = at.x - ((at.x - view.x) / view.scale) * scale;
    view.y = at.y - ((at.y - view.y) / view.scale) * scale;
    view.scale = scale;
    hold();
    ui.invalidate();
  };
  const reveal = (node: GraphNode) => {
    const r = toScreen(rectOf(node)),
      pad = 20;
    const shift = (
      from: number,
      size: number,
      start: number,
      length: number,
    ) =>
      from < start + pad
        ? start + pad - from
        : from + size > start + length - pad
          ? Math.max(start + length - pad - from - size, start + pad - from)
          : 0;
    const dx = shift(r.x, r.w, box.x, box.w),
      dy = shift(r.y, r.h, box.y, box.h);
    if (dx || dy) pan(dx, dy);
  };
  const report = () => {
    const p = latest;
    if (!moving || !p?.onPositions || !cache) return;
    const next = new Map(cache.at);
    next.set(moving.id, { x: Math.round(moving.x), y: Math.round(moving.y) });
    cache.at = next;
    moving = undefined;
    p.onPositions(next);
  };

  const key = (e: CanvasKey): boolean => {
    const p = latest;
    if (!p || !cache?.byId.size) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const node = cache.byId.get(cursor);
    const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0,
      dy = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if ((dx || dy) && node) {
      ui.keyboard = true;
      ui.focus = focusId;
      const r = rectOf(node);
      if (e.shiftKey && p.onPositions) {
        moving = { id: node.id, x: r.x + dx * 16, y: r.y + dy * 16 };
        report();
        reveal(node);
        return true;
      }
      let best: GraphNode | undefined,
        cost = Infinity;
      const cx = r.x + r.w / 2,
        cy = r.y + r.h / 2;
      for (const other of cache.byId.values()) {
        if (other === node) continue;
        const o = rectOf(other),
          ox = o.x + o.w / 2 - cx,
          oy = o.y + o.h / 2 - cy;
        const ahead = ox * dx + oy * dy,
          aside = Math.abs(ox * dy) + Math.abs(oy * dx);
        if (ahead <= 8) continue;
        // Sideways distance counts more, so a press follows the row.
        const c = ahead + aside * 2.2;
        if (c < cost) {
          cost = c;
          best = other;
        }
      }
      if (best) {
        cursor = best.id;
        reveal(best);
      }
      return true;
    }
    if (e.key === "Home" || e.key === "End") {
      const list = [...cache.byId.values()];
      const to = e.key === "Home" ? list[0] : list[list.length - 1];
      ui.keyboard = true;
      ui.focus = focusId;
      cursor = to.id;
      reveal(to);
      return true;
    }
    if (!ownsKeyboard(ui)) return false;
    if (e.key === "+" || e.key === "=") return (zoom(1.25), true);
    if (e.key === "-") return (zoom(0.8), true);
    if (e.key === "0") {
      fitted = "all";
      ui.invalidate();
      return true;
    }
    if (e.key === "Escape" && p.selected !== undefined && p.onSelect) {
      p.onSelect(undefined);
      return true;
    }
    if (node && isEnter(e)) {
      if (e.repeat) return true;
      p.onSelect?.(node.id);
      p.onOpen?.(node);
      return true;
    }
    if (node && isSpace(e)) {
      if (!e.repeat) p.onSelect?.(p.selected === node.id ? undefined : node.id);
      return true;
    }
    return false;
  };
  const grid: GridNavigation = {
    hint: "",
    enter: () => {
      ui.focus = focusId;
      const node = cache?.byId.get(cursor);
      if (node) reveal(node);
    },
    key: () => false,
  };
  const wheel = (dy: number) => {
    const p = ui.pointerPosition();
    zoom(Math.exp(-clamp(dy, -240, 240) * 0.0016), {
      x: p.x - box.x,
      y: p.y - box.y,
    });
    return true;
  };

  /** Where a link meets a box, and the way it points there. */
  const joint = (link: GraphLink, other: GraphNode, leaving: boolean) => {
    const end = leaving ? link.from : link.to;
    const node = cache!.byId.get(end.node)!,
      r = rectOf(node),
      o = rectOf(other);
    const along = node.size
      ? (cache!.spread.get(`${link.id}/${leaving}`) ?? 0)
      : 0;
    const port = end.port
      ? (node.ports?.findIndex((p) => p.id === end.port) ?? -1)
      : -1;
    if (down && port < 0) {
      const below = leaving ? o.y >= r.y + r.h : o.y > r.y;
      return {
        x: r.x + r.w / 2 + along,
        y: below ? r.y + r.h : r.y,
        dx: 0,
        dy: below ? 1 : -1,
      };
    }
    // Links leave by the side facing the other box, and loops by the right.
    const right = node === other ? true : o.x + o.w / 2 >= r.x + r.w / 2;
    const y =
      port >= 0
        ? r.y + heightOf(node) - 3 - (node.ports!.length - port - 0.5) * ROW
        : node.size
          ? r.y + r.h / 2 + along
          : r.y + Math.min(27, r.h / 2);
    return { x: right ? r.x + r.w : r.x, y, dx: right ? 1 : -1, dy: 0 };
  };
  const drawLink = (link: GraphLink, active: boolean, phase: number) => {
    const from = cache!.byId.get(link.from.node),
      to = cache!.byId.get(link.to.node);
    if (!from || !to) return;
    const a = joint(link, to, true),
      b = joint(link, from, false);
    const c = ui.ctx;
    const s0 = toScreen({
      x: Math.min(a.x, b.x) - 60,
      y: Math.min(a.y, b.y) - 60,
      w: Math.abs(a.x - b.x) + 120,
      h: Math.abs(a.y - b.y) + 120,
    });
    if (
      s0.x > box.x + box.w ||
      s0.y > box.y + box.h ||
      s0.x + s0.w < box.x ||
      s0.y + s0.h < box.y
    )
      return;
    const tone = link.tone
      ? toneColor(link.tone)
      : active
        ? colors.primary
        : colors.border;
    c.strokeStyle = active || link.tone ? tone : alpha(tone, 0.85);
    c.lineWidth = active ? 2.2 : 1.5;
    c.setLineDash(link.dashed ? [5, 5] : []);
    c.beginPath();
    c.moveTo(a.x, a.y);
    const tip = 7,
      ex = b.x + b.dx * tip,
      ey = b.y + b.dy * tip;
    let mx = (a.x + ex) / 2,
      my = (a.y + ey) / 2;
    const shift = cache!.shift.get(endKey(link.from)) ?? 0;
    const facing = a.dx !== b.dx || a.dy !== b.dy;
    const forward = down
      ? a.dy !== 0 && b.dy !== 0 && (ey - a.y) * a.dy > 16
      : a.dx !== 0 && b.dx !== 0 && (ex - a.x) * a.dx > 16;
    if (link.line && facing && forward) {
      drawFlowLine(ui, { ...link.line, from: a, to: b, width: 16, down });
      if (link.label) linkLabel(link.label, mx, my, tone, active);
      latest?.mark?.(link, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      return;
    }
    if (facing && forward) {
      // Square run with the corners cut, as the frames have.
      if (down) {
        my += clamp(shift, -Math.abs(ey - a.y) / 3, Math.abs(ey - a.y) / 3);
        const cut = Math.min(8, Math.abs(ex - a.x) / 2, Math.abs(ey - a.y) / 2),
          sx = Math.sign(ex - a.x),
          sy = Math.sign(ey - a.y);
        c.lineTo(a.x, my - cut * sy);
        c.lineTo(a.x + cut * sx, my);
        c.lineTo(ex - cut * sx, my);
        c.lineTo(ex, my + cut * sy);
      } else {
        mx += clamp(shift, -Math.abs(ex - a.x) / 3, Math.abs(ex - a.x) / 3);
        const cut = Math.min(8, Math.abs(ex - a.x) / 2, Math.abs(ey - a.y) / 2),
          sx = Math.sign(ex - a.x),
          sy = Math.sign(ey - a.y);
        c.lineTo(mx - cut * sx, a.y);
        c.lineTo(mx, a.y + cut * sy);
        c.lineTo(mx, ey - cut * sy);
        c.lineTo(mx + cut * sx, ey);
      }
      c.lineTo(ex, ey);
    } else {
      const reach =
        from === to ? 46 : 40 + Math.hypot(ex - a.x, ey - a.y) * 0.25;
      const ax = a.x + a.dx * reach,
        ay = a.y + a.dy * reach,
        bx = ex + b.dx * reach,
        by = ey + b.dy * reach;
      c.bezierCurveTo(ax, ay, bx, by, ex, ey);
      mx = (a.x + 3 * ax + 3 * bx + ex) / 8;
      my = (a.y + 3 * ay + 3 * by + ey) / 8;
    }
    c.stroke();
    if (link.flowing) {
      c.strokeStyle = colors.text;
      c.lineWidth = 2;
      c.setLineDash([3, 21]);
      c.lineDashOffset = -phase;
      c.stroke();
      c.lineDashOffset = 0;
    }
    c.setLineDash([]);
    c.fillStyle = tone;
    c.beginPath();
    c.moveTo(b.x, b.y);
    c.lineTo(b.x + b.dx * tip - b.dy * 4, b.y + b.dy * tip - b.dx * 4);
    c.lineTo(b.x + b.dx * tip + b.dy * 4, b.y + b.dy * tip + b.dx * 4);
    c.fill();
    if (link.label && view.scale > 0.5)
      linkLabel(link.label, mx, my, tone, active);
  };
  const linkLabel = (
    text: string,
    x: number,
    y: number,
    tone: string,
    active: boolean,
  ) => {
    const c = ui.ctx;
    const w = textWidth(ui, text, 12) + 12,
      r = { x: x - w / 2, y: y - 9, w, h: 18 };
    framePath(ui, r, 0.5, 4);
    c.fillStyle = colors.panel;
    c.fill();
    c.strokeStyle = alpha(tone, 0.6);
    c.lineWidth = 1;
    c.stroke();
    boxText(
      ui,
      text,
      r,
      12,
      active ? colors.text : colors.textSecondary,
      "center",
    );
  };
  const drawNode = (node: GraphNode, r: Rect, state: GraphNodeState) => {
    const c = ui.ctx,
      off = !!node.locked,
      tone = off ? colors.textMuted : toneColor(node.tone ?? "primary");
    c.save();
    framePath(ui, r, 0.5, 8);
    c.fillStyle = colors.panel;
    c.fill();
    c.fillStyle = state.selected
      ? selectedFill()
      : state.pressed
        ? colors.raised
        : state.hovered
          ? alpha(colors.primary, 0.14)
          : alpha(colors.raised, off ? 0.15 : 0.5);
    c.fill();
    c.lineWidth = state.selected ? 2 : 1.2;
    c.strokeStyle =
      state.selected || state.hovered || state.linked
        ? off
          ? colors.textSecondary
          : colors.primary
        : alpha(tone, off ? 0.45 : 0.7);
    if (off) c.setLineDash([5, 4]);
    if (state.selected) {
      c.shadowColor = colors.primary;
      c.shadowBlur = 7;
    }
    c.stroke();
    c.restore();
    c.fillStyle = tone;
    c.fillRect(r.x + 2, r.y + 9, 3, 20);
    if (state.focused) drawGlassFocusRing(ui, r, { inset: -3 });
    let x = r.x + 13;
    const right = r.x + r.w - 10;
    if (node.icon) {
      drawDataIcon(ui, { x, y: r.y + 10, w: 18, h: 18 }, node.icon, tone, off);
      x += 26;
    }
    if (off)
      drawGlyph(
        ui,
        { x: right - 13, y: r.y + 12, w: 13, h: 13 },
        "lock",
        colors.textMuted,
      );
    // Below this size only the names can be read.
    const fine = view.scale > 0.5;
    boxText(
      ui,
      node.title,
      { x, y: r.y + 9, w: right - x - (off ? 18 : 0), h: 20 },
      15,
      off ? colors.textSecondary : colors.text,
    );
    let y = r.y + 30;
    if (fine && (node.detail || node.badge)) {
      const bw = node.badge
        ? Math.min((right - x) * 0.6, badgeWidth(ui, node.badge))
        : 0;
      if (node.badge)
        drawBadge(ui, right - bw, y - 1, node.badge, {
          h: 17,
          max: bw,
          disabled: off,
        });
      if (node.detail)
        boxText(
          ui,
          node.detail,
          { x, y, w: right - bw - x - 6, h: 15 },
          12,
          colors.textMuted,
        );
    }
    if (node.level !== undefined)
      drawLevel(
        ui,
        {
          x: r.x + 13,
          y: r.y + (node.detail || node.badge ? 51 : 35),
          w: r.w - 26,
          h: 4,
        },
        node.level,
        off ? "muted" : node.tone,
      );
    if (node.ports?.length && fine) {
      y = r.y + r.h - 3 - node.ports.length * ROW;
      for (const port of node.ports) {
        c.fillStyle = alpha(colors.border, 0.3);
        c.fillRect(r.x + 8, y, r.w - 16, 1);
        const color = toneColor(port.tone ?? (off ? "muted" : "primary"));
        c.fillStyle = color;
        c.fillRect(r.x + 13, y + ROW / 2 - 3, 6, 6);
        const dw = port.detail
          ? Math.min(r.w * 0.45, textWidth(ui, port.detail, 12) + 2)
          : 0;
        boxText(
          ui,
          port.label,
          { x: r.x + 26, y, w: r.w - 40 - dw, h: ROW },
          13,
          colors.textSecondary,
        );
        if (port.detail)
          boxText(
            ui,
            port.detail,
            { x: right - dw, y, w: dw, h: ROW },
            12,
            colors.textMuted,
            "end",
          );
        y += ROW;
      }
    }
  };

  function draw(r: Rect, p: NodeCanvasProps) {
    latest = p;
    const c = ui.ctx;
    c.save();
    c.fillStyle = alpha(colors.input, 0.55);
    c.fillRect(r.x, r.y, r.w, r.h);
    c.strokeStyle = alpha(colors.border, 0.5);
    c.lineWidth = 1;
    c.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
    c.restore();
    if (p.status || !p.nodes.length) {
      drawStatusMessage(
        ui,
        id,
        r,
        p.status ?? { kind: "empty", title: "Nothing to show" },
      );
      return;
    }
    if (box.w !== r.w || box.h !== r.h) {
      // Keep the middle of the view in the middle when the pane is resized.
      view.x += (r.w - box.w) / 2;
      view.y += (r.h - box.h) / 2;
    }
    box = r;
    if (
      cache?.nodes !== p.nodes ||
      cache.links !== p.links ||
      cache.positions !== p.positions
    ) {
      const at = new Map(p.positions ?? []);
      if (p.nodes.some((n) => !at.has(n.id))) {
        const auto = layerNodes(
          p.nodes.map((n) => ({
            id: n.id,
            w: n.size?.w ?? nodeW,
            h: heightOf(n),
          })),
          p.links.map((l) => ({ from: l.from.node, to: l.to.node })),
          {
            direction: options.direction,
            nodeGap: options.nodeGap,
            late: options.late,
            // Room for a label between two boxes, clear of the other links.
            layerGap: Math.max(
              options.layerGap ?? 64,
              ...p.links.map((l) =>
                l.label ? (down ? 72 : textWidth(ui, l.label, 12) + 56) : 0,
              ),
            ),
          },
        );
        // Placed nodes are respected; the rest go below them.
        let below = 0;
        for (const n of p.nodes) {
          const own = at.get(n.id);
          if (own) below = Math.max(below, own.y + heightOf(n) + 60);
        }
        for (const [node, place] of auto)
          if (!at.has(node)) at.set(node, { x: place.x, y: place.y + below });
      }
      cache = {
        nodes: p.nodes,
        links: p.links,
        positions: p.positions,
        at,
        byId: new Map(p.nodes.map((n) => [n.id, n])),
        shift: turnShifts(p.links, at, down),
        spread: spreadEnds(p.nodes, p.links, at, down),
      };
      if (!cache.byId.has(cursor))
        cursor =
          p.selected && cache.byId.has(p.selected) ? p.selected : p.nodes[0].id;
    }
    if (fitted) fit();
    grid.hint =
      "Arrow keys move. Space selects" +
      (p.onOpen ? ". Enter opens" : "") +
      (p.onPositions ? ". Shift and arrow keys move the box" : "") +
      ". Plus and minus zoom";

    ui.hits.push({
      id: `${id}-canvas`,
      label: options.label,
      rect: r,
      skipTab: true,
      a11y: { role: "region", label: options.label },
      action: () => p.onSelect?.(undefined),
      drag: pan,
      drop: () => {},
      wheel,
      key,
    });
    const node = cache.byId.get(cursor)!;
    const near = (from: boolean) =>
      p.links
        .filter((l) => (from ? l.from.node : l.to.node) === cursor)
        .map(
          (l) => cache!.byId.get(from ? l.to.node : l.from.node)?.title ?? "",
        )
        .filter(Boolean)
        .join(", ");
    const focused = ui.focus === focusId && ui.keyboard;
    // Links are only listed for a reader when the diagram has focus.
    const leads = focused ? near(true) : "",
      needs = focused ? near(false) : "";
    ui.hits.push({
      id: focusId,
      label: node.title,
      rect: keyboardOnly(r),
      grid,
      key,
      action: () => {},
      a11y: {
        role: "option",
        label: node.title,
        selected: p.selected === cursor,
        valueText: node.locked ? "locked" : node.badge?.label,
        description: [
          node.detail,
          needs && `From ${needs}`,
          leads && `To ${leads}`,
        ]
          .filter(Boolean)
          .join(". "),
      },
    });

    const hovered = p.nodes.find((n) => ui.hover === `${id}:${n.id}`)?.id;
    const marked = p.selected ?? hovered;
    ui.scrollRegion(r, () => {
      // Dots give the empty canvas a sense of movement.
      let pitch = 26 * view.scale;
      while (pitch < 18) pitch *= 2;
      c.fillStyle = alpha(colors.border, 0.32);
      const ox = ((view.x % pitch) + pitch) % pitch,
        oy = ((view.y % pitch) + pitch) % pitch;
      for (let y = r.y + oy; y < r.y + r.h; y += pitch)
        for (let x = r.x + ox; x < r.x + r.w; x += pitch)
          c.fillRect(x, y, 1.5, 1.5);
      const flowing = !reduced() && p.links.some((l) => l.flowing);
      const phase = flowing ? (performance.now() / 34) % 24 : 0;
      c.save();
      c.translate(r.x + view.x, r.y + view.y);
      c.scale(view.scale, view.scale);
      const touches = (l: GraphLink) =>
        marked !== undefined &&
        (l.from.node === marked || l.to.node === marked);
      for (const link of p.links)
        if (!touches(link)) drawLink(link, false, phase);
      for (const link of p.links)
        if (touches(link)) drawLink(link, true, phase);
      const linked = new Set(
        p.links.filter(touches).flatMap((l) => [l.from.node, l.to.node]),
      );
      const visible: { node: GraphNode; at: Rect }[] = [];
      for (const n of p.nodes) {
        const world = rectOf(n),
          at = toScreen(world);
        if (
          at.x > r.x + r.w ||
          at.y > r.y + r.h ||
          at.x + at.w < r.x ||
          at.y + at.h < r.y
        )
          continue;
        const nodeId = `${id}:${n.id}`;
        (p.render ?? drawNode)(n, world, {
          selected: p.selected === n.id,
          hovered: ui.hover === nodeId,
          pressed: isPressed(ui, nodeId),
          focused: focused && cursor === n.id,
          linked: linked.has(n.id),
        });
        visible.push({ node: n, at });
      }
      c.restore();
      for (const { node: n, at } of visible) {
        pushControl(ui, {
          id: `${id}:${n.id}`,
          label: n.title,
          rect: at,
          skipTab: true,
          key,
          wheel,
          a11y: {
            role: "option",
            label: n.title,
            selected: p.selected === n.id,
          },
          press: () => {
            cursor = n.id;
            ui.focus = focusId;
          },
          drag: (dx, dy) => {
            if (!latest?.onPositions) return pan(dx, dy);
            const from = moving?.id === n.id ? moving : rectOf(n);
            fitted = false;
            moving = {
              id: n.id,
              x: from.x + dx / view.scale,
              y: from.y + dy / view.scale,
            };
            ui.invalidate();
          },
          drop: () => {
            report();
            ui.invalidate();
          },
          cancel: () => {
            moving = undefined;
          },
          action: () => {
            ui.focus = focusId;
            // A second press on the chosen box opens it.
            if ((p.openOnPress || p.selected === n.id) && p.onOpen) p.onOpen(n);
            else p.onSelect?.(n.id);
          },
        });
      }
      // Slow steps are enough here. A repaint on every frame would redraw the
      // whole interface for as long as the diagram is open.
      if (flowing) ui.wake(50);
    });

    if (options.tools === false) return;
    const size = targetSize(ui, 28);
    const tools = [
      ["in", "plus", "Zoom in", () => zoom(1.25), view.scale >= MAX_SCALE],
      ["out", "minus", "Zoom out", () => zoom(0.8), view.scale <= MIN_SCALE],
      [
        "fit",
        "fit",
        "Show everything",
        () => {
          fitted = "all";
        },
        false,
      ],
    ] as const;
    tools.forEach(([name, glyph, label, run, disabled], i) => {
      const at = {
        x: r.x + r.w - size - 8,
        y: r.y + 8 + i * (size + 3),
        w: size,
        h: size,
      };
      c.fillStyle = colors.panel;
      c.fillRect(at.x + 3, at.y + 3, size - 6, size - 6);
      drawGlyphButton(ui, `${id}-${name}`, glyph, label, at, run, {
        framed: true,
        disabled,
      });
    });
  }
  return {
    draw,
    focusId,
    zoom,
    pan,
    get scale() {
      return view.scale;
    },
    /** Some of the diagram is outside the pane. */
    get clipped() {
      if (!cache?.byId.size) return false;
      const b = bounds(),
        s = view.scale;
      return (
        view.x + b.x * s < -1 ||
        view.y + b.y * s < -1 ||
        view.x + (b.x + b.w) * s > box.w + 1 ||
        view.y + (b.y + b.h) * s > box.h + 1
      );
    },
    get cursor() {
      return cursor;
    },
    fit() {
      fitted = "all";
      ui.invalidate();
    },
    /** Bring a node into view and move the keyboard cursor to it. */
    reveal(nodeId: string) {
      const node = cache?.byId.get(nodeId);
      if (!node) return;
      cursor = nodeId;
      reveal(node);
    },
    focus() {
      ui.focus = focusId;
      ui.invalidate();
    },
  };
}
