import { uiTheme } from "@sidereal/ui/theme";
import { drawGlassFocusRing } from "../glass-focus";
import { arrowDirection, nextInDirection } from "../input/focus-direction";
import { createChangeList, type ChangeItem } from "../kit/data/diff-view";
import { ownsKeyboard, pushControl } from "../kit/data/interaction";
import { createMapView, type MapFrame } from "../kit/data/map-view";
import { drawStatusMessage, type CollectionStatus } from "../kit/data/paint";
import {
  createPropertyGrid,
  type PropertyGroup,
} from "../kit/data/property-grid";
import { createScrollArea } from "../kit/data/scroll-area";
import { drawBadge, drawTag, tagWidth } from "../kit/display/badge";
import { drawButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import { drawIcon, iconPainter, type KitIcon } from "../kit/display/icon";
import {
  alpha,
  chamfer,
  clampLines,
  drawSectionHeading,
  drawText,
  textWidth,
  toneColor,
  type KitTone,
} from "../kit/display/text";
import { drawToolbar, type ToolbarItem } from "../kit/overlays/toolbar";
import type { Rect } from "../layout";
import { palette, type CanvasKey, type CanvasUI } from "../toolkit";
import {
  createDeveloperOutliner,
  type DeveloperOutlinerProps,
} from "./outliner";
import { drawDeveloperPanel } from "./panel";
import { createSceneTimeline, type StoryTimelineProps } from "./scene-timeline";

type Place = { readonly x: number; readonly y: number };

export type StoryNodeKind =
  "opening" | "line" | "choice" | "end" | "state" | "note";

export interface StoryGraphNode extends Place {
  readonly id: string;
  readonly kind: StoryNodeKind;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: KitIcon;
  readonly badge?: { readonly label: string; readonly tone?: KitTone };
  readonly tone?: KitTone;
  readonly width?: number;
  readonly height?: number;
  /** Highlighted during live preview (current node or state). */
  readonly active?: boolean;
  /** Red outline when validation fails on this node. */
  readonly invalid?: boolean;
  /** True for dialogue lines and reaction states that store `editor.{x, y}`. */
  readonly draggable?: boolean;
}

export interface StoryGraphEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly tone?: KitTone;
  readonly dashed?: boolean;
  readonly active?: boolean;
}

export interface StoryTraceRow {
  readonly id: string;
  readonly time: string;
  readonly badge: string;
  readonly tone?: KitTone;
  readonly text: string;
  readonly press?: () => void;
}

export interface StoryLinkRow {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly badge?: string;
  readonly tone?: KitTone;
  readonly icon?: KitIcon;
  readonly press: () => void;
}

export interface StoryTryoutChip {
  readonly id: string;
  readonly label: string;
  readonly icon?: KitIcon;
  readonly selected?: boolean;
  readonly tone?: KitTone;
  readonly press: () => void;
}

export interface StoryTryoutBar {
  readonly title: string;
  readonly chips: readonly StoryTryoutChip[];
  readonly actions: readonly StoryTryoutChip[];
  readonly close: () => void;
}

export interface StoryFormProps {
  readonly title: string;
  readonly detail: string;
  readonly icon: KitIcon;
  readonly close?: () => void;
  readonly tools: readonly ToolbarItem[];
  readonly groups: readonly PropertyGroup[];
  readonly links?: readonly StoryLinkRow[];
  readonly linksTitle?: string;
  readonly problems: readonly string[];
  readonly changes: readonly ChangeItem[];
  readonly discard?: () => void;
  readonly publish?: {
    readonly label: string;
    readonly run: () => void;
    readonly blocked?: string;
  };
}

export interface DeveloperStoriesProps {
  readonly outliner: DeveloperOutlinerProps;
  readonly tools: readonly ToolbarItem[];
  readonly graph?: {
    readonly nodes: readonly StoryGraphNode[];
    readonly edges: readonly StoryGraphEdge[];
    readonly key: string;
  };
  /** Alternative center view for scripted scenes (live stage + 6-track timeline). */
  readonly timeline?: StoryTimelineProps;
  readonly status?: CollectionStatus;
  readonly selected?: string;
  readonly select: (id: string | undefined) => void;
  readonly move?: (id: string, to: Place, done: boolean) => void;
  readonly tryout?: StoryTryoutBar;
  readonly traces: readonly StoryTraceRow[];
  readonly tracesTitle?: string;
  readonly tracesIcon?: KitIcon;
  readonly tracesEmpty?: string;
  readonly tracesDetail?: string;
  readonly form?: StoryFormProps;
  /** Space kept free at the bottom (e.g. while the live TalkWindow preview is open). */
  readonly reserveBottom?: number;
}

const GAP = 12,
  BAR = 44;

interface StoryBox {
  readonly id: string;
  readonly node: StoryGraphNode;
  readonly rect: Rect;
}

/** Three-column desktop layout matching the Stories reference, collapsing cleanly when narrow. */
export function storiesLayout(r: Rect, form: boolean, reserveBottom = 0) {
  const usableH = Math.max(260, r.h - Math.max(0, reserveBottom)),
    box = { ...r, h: usableH },
    phone = r.w < 760,
    list = r.w >= 1080 || (!phone && !form) ? 276 : 0,
    side = form && !phone ? Math.min(392, Math.max(320, r.w * 0.28)) : 0,
    left = list ? list + GAP : 0,
    centerW = Math.max(0, r.w - left - (side ? side + GAP : 0)),
    half = form && phone ? Math.round(usableH * 0.48) : 0,
    centerH = Math.max(0, usableH - (half ? half + GAP : 0)),
    tracesH =
      !phone && centerH >= 360
        ? Math.min(reserveBottom > 0 ? 118 : 182, Math.round(centerH * 0.26))
        : 0,
    graphH = Math.max(0, centerH - (tracesH ? tracesH + GAP : 0));
  return {
    outliner: list ? { ...box, w: list } : undefined,
    center: { x: box.x + left, y: box.y, w: centerW, h: graphH },
    traces: tracesH
      ? {
          x: box.x + left,
          y: box.y + graphH + GAP,
          w: centerW,
          h: tracesH,
        }
      : undefined,
    form: side
      ? { ...box, x: box.x + box.w - side, w: side }
      : half
        ? { ...box, y: box.y + usableH - half, h: half }
        : undefined,
  };
}

const NODE_W: Readonly<Record<StoryNodeKind, number>> = {
  opening: 204,
  line: 224,
  choice: 208,
  end: 176,
  state: 220,
  note: 220,
};
const NODE_H: Readonly<Record<StoryNodeKind, number>> = {
  opening: 56,
  line: 64,
  choice: 52,
  end: 50,
  state: 66,
  note: 56,
};

function nodeBounds(
  nodes: readonly StoryGraphNode[],
): readonly [number, number, number, number] {
  if (!nodes.length) return [-320, -200, 320, 200];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const n of nodes) {
    const hw = (n.width ?? NODE_W[n.kind]) / 2 + 16,
      hh = (n.height ?? NODE_H[n.kind]) / 2 + 16,
      topPad = n.badge ? 20 : 0;
    if (n.x - hw < minX) minX = n.x - hw;
    if (n.x + hw > maxX) maxX = n.x + hw;
    if (n.y - hh < minY) minY = n.y - hh;
    if (n.y + hh + topPad > maxY) maxY = n.y + hh + topPad;
  }
  return [minX, minY, maxX, maxY];
}

function drawDotGrid(ui: CanvasUI, frame: MapFrame) {
  const c = ui.ctx,
    r = frame.rect,
    { scale } = frame.camera;
  c.save();
  c.fillStyle = uiTheme.surface.inset;
  c.fillRect(r.x, r.y, r.w, r.h);
  let step = 28;
  while (step / scale < 16) step *= 2;
  while (step / scale > 56) step /= 2;
  const [x0, y1] = frame.place(r.x, r.y),
    [x1, y0] = frame.place(r.x + r.w, r.y + r.h),
    startX = Math.floor(x0 / step) * step,
    startY = Math.floor(y0 / step) * step;
  c.fillStyle = alpha(palette.blue, 0.22);
  for (let gx = startX; gx <= x1; gx += step) {
    for (let gy = startY; gy <= y1; gy += step) {
      const [px, py] = frame.pixel([gx, gy]);
      c.fillRect(Math.round(px), Math.round(py), 1.5, 1.5);
    }
  }
  c.restore();
}

function drawArrowHead(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  color: string,
) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(-8, -4);
  c.lineTo(-8, 4);
  c.closePath();
  c.fill();
  c.restore();
}

/** Stories workspace: grouped list, interactive node graph, trace log, and live inspector. */
export function createDeveloperStories(ui: CanvasUI, id: string) {
  const outliner = createDeveloperOutliner(ui, id + "-list", {
      expanded: ["conversations", "quests", "reactions", "scenes"],
    }),
    timeline = createSceneTimeline(ui, id + "-timeline"),
    grid = createPropertyGrid(ui, id + "-fields", { label: "Values" }),
    changes = createChangeList(ui, id + "-changes", {
      label: "What this changes",
    }),
    traceScroll = createScrollArea(ui, id + "-traces", {
      label: "Why did it start, or not?",
    }),
    linkScroll = createScrollArea(ui, id + "-links", {
      label: "Used by",
    }),
    view = createMapView(ui, id + "-graph", {
      label: "Story graph",
      limits: [0.35, 3.2],
      margin: 56,
      skipTab: true,
    });

  let shownKey = "",
    formOf = "",
    showNext = "";
  let lastReserve = 0;
  let held:
    | {
        key: string;
        from: Place;
        to: Place;
        move: (to: Place, done: boolean) => void;
      }
    | undefined;

  const grip = (
    key: string,
    frame: MapFrame,
    from: Place,
    move: ((to: Place, done: boolean) => void) | undefined,
  ) => {
    if (!move) return {};
    return {
      drag: (dx: number, dy: number) => {
        if (held?.key !== key) held = { key, from, to: from, move };
        const { scale } = frame.camera;
        held.to = {
          x: Math.round(held.to.x + dx * scale),
          y: Math.round(held.to.y - dy * scale),
        };
        held.move(held.to, false);
      },
      drop: () => {
        const h = held;
        held = undefined;
        if (h?.key === key) h.move(h.to, true);
      },
      cancel: () => {
        const h = held;
        held = undefined;
        if (h?.key === key) h.move(h.from, true);
      },
    };
  };

  const drawTryoutStrip = (r: Rect, bar: StoryTryoutBar) => {
    drawPlate(ui, r, { opacity: 0.96, accent: palette.blue });
    const row1Y = r.y + 8,
      row2Y = r.y + 40;
    let x = r.x + 12;
    drawIcon(ui, { x, y: row1Y + 5, w: 16, h: 16 }, "chat", {
      color: palette.gold,
    });
    x += 22;
    drawText(ui, bar.title, x, row1Y + 6, {
      size: 13,
      color: palette.gold,
    });
    let right = r.x + r.w - 10;
    const closeW = 68;
    right -= closeW;
    drawButton(
      ui,
      id + "-tryout-close",
      "Close",
      { x: right, y: row1Y, w: closeW, h: 26 },
      bar.close,
      { variant: "ghost" },
    );
    right -= 8;
    for (let i = bar.actions.length - 1; i >= 0; i--) {
      const a = bar.actions[i]!,
        w = Math.ceil(tagWidth(ui, a.label, { icon: a.icon }));
      if (right - w < x + 60) break;
      right -= w;
      drawTag(
        ui,
        `${id}-tryout-act-${a.id}`,
        { x: right, y: row1Y, w, h: 26 },
        a.label,
        {
          icon: a.icon,
          tone: a.tone ?? "primary",
          selected: a.selected,
          press: a.press,
        },
      );
      right -= 6;
    }
    // Second row: all player preset chips fit cleanly without competing with action buttons.
    let cx = r.x + 12;
    const maxRight = r.x + r.w - 10;
    for (const chip of bar.chips) {
      const w = Math.ceil(
        tagWidth(ui, chip.label, { icon: chip.icon, selectable: true }),
      );
      if (cx + w > maxRight) break;
      drawTag(
        ui,
        `${id}-tryout-chip-${chip.id}`,
        { x: cx, y: row2Y, w, h: 26 },
        chip.label,
        {
          icon: chip.icon,
          tone: chip.tone,
          selected: chip.selected,
          press: chip.press,
        },
      );
      cx += w + 6;
    }
  };

  const ring = (key: string, r: Rect) => {
    if (ui.focus === key && ui.keyboard) drawGlassFocusRing(ui, r);
  };
  const nodeKey = (node: string) => `${id}-node-${node}`;
  /** An arrow goes to the box that lies there, also out of sight; at the edge, off the graph. */
  const walk =
    (from: StoryGraphNode, frame: MapFrame, boxes: readonly StoryBox[]) =>
    (e: CanvasKey) => {
      const to = arrowDirection(e.key),
        at = boxes.find((b) => b.id === from.id);
      if (!to || !at || e.ctrlKey || e.metaKey || e.altKey || !ownsKeyboard(ui))
        return false;
      const next = nextInDirection(
        at.rect,
        boxes.filter((b) => b !== at),
        to,
      );
      if (!next) return false;
      ui.focus = nodeKey(next.id);
      const { rect: r } = frame,
        b = next.rect;
      if (
        b.x < r.x ||
        b.y < r.y ||
        b.x + b.w > r.x + r.w ||
        b.y + b.h > r.y + r.h
      )
        view.start({
          x: next.node.x,
          y: next.node.y,
          scale: frame.camera.scale,
        });
      ui.invalidate();
      return true;
    };

  let listOpen = false;
  const drawTools = (r: Rect, tools: readonly ToolbarItem[]) => {
    drawPlate(ui, r, { opacity: 0.95 });
    drawToolbar(
      ui,
      id + "-tools",
      { x: r.x + 10, y: r.y + 6, w: r.w - 20, h: 32 },
      tools,
      { frame: false },
    );
  };
  const drawGraph = (all: Rect, p: DeveloperStoriesProps) => {
    drawTools({ x: all.x, y: all.y, w: all.w, h: BAR }, p.tools);
    let top = all.y + BAR + 8;
    if (p.tryout) {
      drawTryoutStrip({ x: all.x, y: top, w: all.w, h: 74 }, p.tryout);
      top += 82;
    }
    const r = {
      x: all.x,
      y: top,
      w: all.w,
      h: Math.max(0, all.y + all.h - top),
    };
    if (p.timeline) {
      timeline.draw(r, p.timeline);
      return;
    }
    if (!p.graph) {
      drawPlate(ui, r, { opacity: 0.95 });
      if (p.status) drawStatusMessage(ui, id + "-status", r, p.status);
      return;
    }
    if (p.graph.key !== shownKey) {
      shownKey = p.graph.key;
      view.fit();
    }
    const { nodes, edges } = p.graph;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const bounds = nodeBounds(nodes);
    const c = ui.ctx;
    const next = byId.get(showNext);
    if (next) view.start({ x: next.x, y: next.y, scale: 1 });
    showNext = "";

    view.draw(
      r,
      { bounds },
      {
        selected: p.selected,
        onSelect: p.select,
        onPlace: () => p.select(undefined),
        under: (frame) => drawDotGrid(ui, frame),
        over: (frame) => {
          const zoom = 1 / frame.camera.scale;
          const nodeRect = (n: StoryGraphNode): Rect => {
            const [cx, cy] = frame.pixel([n.x, n.y]),
              w = (n.width ?? NODE_W[n.kind]) * zoom,
              h = (n.height ?? NODE_H[n.kind]) * zoom;
            return { x: cx - w / 2, y: cy - h / 2, w, h };
          };

          // Edges under nodes.
          for (const e of edges) {
            const a = byId.get(e.from),
              b = byId.get(e.to);
            if (!a || !b) continue;
            const ra = nodeRect(a),
              rb = nodeRect(b),
              same = a.id === b.id,
              down = rb.y >= ra.y + ra.h - 4,
              color = e.active
                ? palette.gold
                : e.tone
                  ? toneColor(e.tone)
                  : alpha(palette.blue, 0.72);
            c.save();
            c.strokeStyle = color;
            c.lineWidth = e.active ? 2.2 : 1.4;
            if (e.dashed) c.setLineDash([5, 4]);
            c.beginPath();
            let lx = 0,
              ly = 0,
              ax = 0,
              ay = 0,
              angle = Math.PI / 2;
            if (same) {
              const x0 = ra.x + ra.w,
                y0 = ra.y + ra.h * 0.35,
                y1 = ra.y + ra.h * 0.72,
                loop = Math.max(26, 36 * zoom);
              c.moveTo(x0, y0);
              c.lineTo(x0 + loop, y0);
              c.lineTo(x0 + loop, y1);
              c.lineTo(x0 + 2, y1);
              lx = x0 + loop;
              ly = (y0 + y1) / 2;
              ax = x0 + 2;
              ay = y1;
              angle = Math.PI;
            } else if (down) {
              const x1 = ra.x + ra.w / 2,
                y1 = ra.y + ra.h,
                x2 = rb.x + rb.w / 2,
                y2 = rb.y,
                midY = y1 + (y2 - y1) * 0.5;
              c.moveTo(x1, y1);
              c.lineTo(x1, midY);
              c.lineTo(x2, midY);
              c.lineTo(x2, y2 - 2);
              lx = (x1 + x2) / 2;
              ly = midY;
              ax = x2;
              ay = y2 - 2;
              angle = Math.PI / 2;
            } else {
              // Back-edge routes around the outside so it stays legible.
              const side = ra.x <= rb.x ? -1 : 1,
                x1 = side < 0 ? ra.x : ra.x + ra.w,
                y1 = ra.y + ra.h / 2,
                x2 = side < 0 ? rb.x : rb.x + rb.w,
                y2 = rb.y + rb.h / 2,
                gutter =
                  side < 0
                    ? Math.min(x1, x2) - Math.max(24, 34 * zoom)
                    : Math.max(x1, x2) + Math.max(24, 34 * zoom);
              c.moveTo(x1, y1);
              c.lineTo(gutter, y1);
              c.lineTo(gutter, y2);
              c.lineTo(x2 + (side < 0 ? -2 : 2), y2);
              lx = gutter;
              ly = (y1 + y2) / 2;
              ax = x2 + (side < 0 ? -2 : 2);
              ay = y2;
              angle = side < 0 ? 0 : Math.PI;
            }
            c.stroke();
            c.setLineDash([]);
            drawArrowHead(c, ax, ay, angle, color);
            if (e.label && zoom >= 0.44) {
              const text =
                  e.label.length > 22 ? e.label.slice(0, 21) + "…" : e.label,
                tw = textWidth(ui, text, 11) + 12,
                pill = { x: lx - tw / 2, y: ly - 9, w: tw, h: 18 };
              chamfer(ui, pill, 4);
              c.fillStyle = uiTheme.surface.panelBottom;
              c.fill();
              c.strokeStyle = alpha(color, 0.8);
              c.lineWidth = 1;
              c.stroke();
              drawText(ui, text, pill.x + 6, pill.y + 3, {
                size: 11,
                color: e.active ? palette.gold : palette.text,
              });
            }
            c.restore();
          }

          // Nodes on top.
          const boxes = nodes.map((node) => ({
            id: node.id,
            node,
            rect: nodeRect(node),
          }));
          for (const { node: n, rect: box } of boxes) {
            if (
              box.x + box.w < r.x - 10 ||
              box.x > r.x + r.w + 10 ||
              box.y + box.h < r.y - 10 ||
              box.y > r.y + r.h + 10
            )
              continue;
            const key = nodeKey(n.id),
              selected = n.id === p.selected,
              hovered = ui.hover === key,
              tint = n.invalid
                ? palette.red
                : selected || n.active
                  ? palette.gold
                  : n.tone
                    ? toneColor(n.tone)
                    : n.kind === "opening"
                      ? uiTheme.colors.accent
                      : n.kind === "end"
                        ? palette.muted
                        : palette.blue;
            c.save();
            chamfer(ui, box, Math.max(4, 7 * zoom));
            c.fillStyle = selected
              ? alpha(uiTheme.surface.raised, 0.97)
              : n.active
                ? alpha(palette.blue, 0.24)
                : alpha(uiTheme.surface.panelBottom, 0.94);
            c.fill();
            c.strokeStyle =
              selected || hovered || n.invalid || n.active
                ? tint
                : alpha(tint, 0.65);
            c.lineWidth = selected || n.active || n.invalid ? 2 : 1.2;
            if (selected || n.active) {
              c.shadowColor = tint;
              c.shadowBlur = 12;
            }
            c.stroke();
            c.restore();

            if (zoom >= 0.24) {
              const pad = Math.max(5, 9 * zoom),
                iconSize = Math.round(Math.max(10, 15 * zoom)),
                titleSize = Math.max(10, Math.min(15, 14 * zoom)),
                subSize = Math.max(9.5, Math.min(12.5, 12 * zoom));
              let tx = box.x + pad;
              if (n.icon) {
                drawIcon(
                  ui,
                  { x: tx, y: box.y + pad, w: iconSize, h: iconSize },
                  n.icon,
                  { color: tint },
                );
                tx += iconSize + 6;
              }
              const right = box.x + box.w - pad;
              drawText(ui, n.title, tx, box.y + pad, {
                size: titleSize,
                face: "title",
                color: selected ? "#ffffff" : palette.text,
                width: Math.max(20, right - tx),
              });
              if (n.subtitle && box.h >= 30)
                drawText(
                  ui,
                  n.subtitle,
                  box.x + pad,
                  box.y + pad + titleSize + 4,
                  {
                    size: subSize,
                    face: "body",
                    color: palette.muted,
                    width: Math.max(20, box.w - pad * 2),
                  },
                );
              if (n.badge && zoom >= 0.42) {
                // Sit above the card's top edge so the badge never covers the title or subtitle.
                const bw = Math.ceil(textWidth(ui, n.badge.label, 12) + 18),
                  bx = box.x + box.w - 6,
                  by = Math.round(box.y - 12);
                c.save();
                chamfer(ui, { x: bx - bw, y: by, w: bw, h: 20 }, 4);
                c.fillStyle = uiTheme.surface.inset;
                c.fill();
                c.restore();
                drawBadge(ui, bx, by, n.badge.label, {
                  tone: n.badge.tone ?? "neutral",
                  align: "right",
                });
              }
            }
            const canDrag = !!n.draggable && !!p.move;
            pushControl(ui, {
              id: key,
              label: n.title,
              rect: box,
              a11y: { role: "button", label: n.title, selected },
              action: () => p.select(n.id),
              key: walk(n, frame, boxes),
              ...grip(
                key,
                frame,
                n,
                canDrag ? (to, done) => p.move!(n.id, to, done) : undefined,
              ),
              ...(canDrag ? { cursor: "move" as const } : {}),
            });
            ring(key, box);
          }
        },
      },
    );
  };

  const drawTraces = (r: Rect, p: DeveloperStoriesProps) => {
    const body = drawDeveloperPanel(ui, id + "-trace-panel", r, {
      title: p.tracesTitle ?? "Why did it start, or not?",
      detail:
        p.tracesDetail ?? (p.traces.length ? `${p.traces.length} recent` : ""),
      icon: p.tracesIcon ?? "history",
    });
    if (!p.traces.length) {
      drawText(
        ui,
        p.tracesEmpty ??
          "Run Talk to them now or Try out, or wait for a live rule to fire, to see why each rule ran or held back.",
        body.x,
        body.y + 6,
        { size: 13, color: palette.muted, width: body.w },
      );
      return;
    }
    traceScroll.draw(body, (v) => {
      let y = v.y;
      for (const row of p.traces) {
        const key = `${id}-trace-${row.id}`,
          hovered = !!row.press && ui.hover === key,
          bw = textWidth(ui, row.badge, 11) + 16,
          textX = v.x + 56 + bw,
          textW = Math.max(80, v.w - (textX - v.x) - 4),
          lines = clampLines(ui, row.text, textW, 2, 13, "body").lines,
          rowH = Math.max(26, lines.length * 16 + 8),
          rowRect = { x: v.x, y, w: Math.max(0, v.w - 4), h: rowH - 2 };
        if (hovered) {
          const c = ui.ctx;
          c.save();
          chamfer(ui, rowRect, 4);
          c.fillStyle = alpha(palette.blue, 0.16);
          c.fill();
          c.strokeStyle = alpha(palette.gold, 0.7);
          c.lineWidth = 1;
          c.stroke();
          c.restore();
        }
        drawText(ui, row.time, v.x + 2, y + 3, {
          size: 12,
          color: palette.muted,
          width: 44,
        });
        const actualBw = drawBadge(ui, v.x + 48, y + 1, row.badge, {
          tone: row.tone ?? "neutral",
        });
        const actualTextX = v.x + 56 + actualBw,
          actualTextW = Math.max(80, v.w - (actualTextX - v.x) - 4);
        lines.forEach((line, i) =>
          drawText(ui, line, actualTextX, y + 2 + i * 16, {
            size: 13,
            face: "body",
            color: hovered ? "#ffffff" : palette.text,
            width: actualTextW,
          }),
        );
        if (row.press) {
          pushControl(ui, {
            id: key,
            label: row.text,
            rect: rowRect,
            a11y: { role: "button", label: `${row.badge}: ${row.text}` },
            action: row.press,
          });
          ring(key, rowRect);
        }
        y += rowH;
      }
      return { h: y - v.y };
    });
  };

  const drawForm = (r: Rect, p: StoryFormProps) => {
    const body = drawDeveloperPanel(ui, id + "-form", r, {
      title: p.title,
      detail: p.detail,
      icon: p.icon,
      close: p.close,
    });
    let y = body.y;
    if (p.tools.length) {
      drawToolbar(
        ui,
        id + "-form-tools",
        { x: body.x, y, w: body.w, h: 32 },
        p.tools,
        { frame: false },
      );
      y += 38;
    }
    const bottom = body.y + body.h,
      foot = p.discard || p.publish ? 38 : 0;
    let floor = bottom - foot;
    if (foot) {
      if (p.discard && p.publish) {
        const discardW = Math.min(104, Math.round(body.w * 0.34)),
          publishW = Math.max(100, body.w - discardW - 10);
        drawButton(
          ui,
          id + "-discard",
          "Discard",
          { x: body.x, y: floor, w: discardW, h: foot },
          p.discard,
          { variant: "ghost" },
        );
        drawButton(
          ui,
          id + "-publish",
          p.publish.label,
          { x: body.x + discardW + 10, y: floor, w: publishW, h: foot },
          p.publish.run,
          {
            variant: "primary",
            icon: "upload",
            disabled: !!p.publish.blocked,
          },
        );
      } else if (p.publish) {
        drawButton(
          ui,
          id + "-publish",
          p.publish.label,
          { x: body.x, y: floor, w: body.w, h: foot },
          p.publish.run,
          {
            variant: "primary",
            icon: "upload",
            disabled: !!p.publish.blocked,
          },
        );
      } else if (p.discard) {
        drawButton(
          ui,
          id + "-discard",
          "Throw draft away",
          { x: body.x, y: floor, w: body.w, h: foot },
          p.discard,
          { variant: "ghost" },
        );
      }
      floor -= 10;
    }
    const said = [
      ...p.problems.map((text) => ({ text, color: palette.red })),
      ...(p.publish?.blocked && !p.problems.length
        ? [{ text: p.publish.blocked, color: palette.muted }]
        : []),
    ].flatMap(({ text, color }) =>
      clampLines(ui, text, body.w, 2, 13).lines.map((line) => ({
        line,
        color,
      })),
    );
    const words = said.slice(0, 5);
    floor -= words.length * 17;
    words.forEach(({ line, color }, i) =>
      drawText(ui, line, body.x, floor + i * 17, { size: 13, color }),
    );
    if (words.length) floor -= 8;
    if (p.changes.length) {
      const h = Math.min(
        Math.max(72, (floor - y) * 0.36),
        32 + p.changes.length * (body.w < 380 ? 48 : 34),
      );
      if (floor - y > h + 90) {
        floor -= h;
        drawSectionHeading(
          ui,
          { x: body.x, y: floor, w: body.w, h: 24 },
          "Compared with live",
        );
        changes.draw(
          { x: body.x, y: floor + 26, w: body.w, h: h - 28 },
          { changes: p.changes },
        );
        floor -= 8;
      }
    }
    if (p.links?.length) {
      const onlyLinks = !p.groups.length;
      const desired = 30 + p.links.length * 42;
      const h = onlyLinks
        ? Math.max(0, floor - y)
        : Math.min(Math.max(84, (floor - y) * 0.34), desired);
      if (onlyLinks ? h > 36 : floor - y > h + 80) {
        const top = onlyLinks ? y : floor - h;
        if (!onlyLinks) floor -= h + 8;
        drawSectionHeading(
          ui,
          { x: body.x, y: top, w: body.w, h: 24 },
          p.linksTitle ?? "Used by",
        );
        linkScroll.draw(
          { x: body.x, y: top + 26, w: body.w, h: Math.max(0, h - 28) },
          (v) => {
            let ly = v.y;
            const c = ui.ctx;
            for (const link of p.links!) {
              const key = `${id}-link-${link.id}`,
                hovered = ui.hover === key,
                rowH = link.detail ? 38 : 28,
                rowRect = { x: v.x, y: ly, w: Math.max(0, v.w - 4), h: rowH };
              c.save();
              chamfer(ui, rowRect, 5);
              c.fillStyle = hovered
                ? alpha(palette.blue, 0.22)
                : alpha(uiTheme.surface.inset, 0.72);
              c.fill();
              c.strokeStyle = hovered
                ? palette.gold
                : alpha(link.tone ? toneColor(link.tone) : palette.blue, 0.45);
              c.lineWidth = hovered ? 1.4 : 1;
              c.stroke();
              c.restore();
              let tx = rowRect.x + 8;
              if (link.icon) {
                drawIcon(
                  ui,
                  { x: tx, y: rowRect.y + (link.detail ? 6 : 6), w: 14, h: 14 },
                  link.icon,
                  {
                    color: hovered
                      ? palette.gold
                      : link.tone
                        ? toneColor(link.tone)
                        : palette.blue,
                  },
                );
                tx += 20;
              }
              let right = rowRect.x + rowRect.w - 8;
              if (link.badge) {
                const bw = drawBadge(ui, right, rowRect.y + 4, link.badge, {
                  tone: link.tone ?? "neutral",
                  align: "right",
                });
                right -= bw + 6;
              }
              drawText(ui, link.label, tx, rowRect.y + 5, {
                size: 13,
                color: hovered ? "#ffffff" : palette.text,
                width: Math.max(40, right - tx),
              });
              if (link.detail) {
                drawText(ui, link.detail, tx, rowRect.y + 21, {
                  size: 11.5,
                  color: palette.muted,
                  width: Math.max(40, rowRect.x + rowRect.w - 8 - tx),
                });
              }
              pushControl(ui, {
                id: key,
                label: link.label,
                rect: rowRect,
                a11y: {
                  role: "button",
                  label: link.badge
                    ? `${link.label} (${link.badge})`
                    : link.label,
                },
                action: link.press,
              });
              ring(key, rowRect);
              ly += rowH + 4;
            }
            return { h: ly - v.y };
          },
        );
        if (onlyLinks) return;
      }
    }
    if (p.groups.length) {
      grid.draw(
        { x: body.x - 4, y, w: body.w + 8, h: Math.max(0, floor - y) },
        { groups: p.groups },
      );
    }
  };

  return {
    /** Scrolls the list to a story. */
    reveal: outliner.reveal,
    /** Opens the graph at this box, large enough to read. */
    showNode(node: string) {
      showNext = node;
      ui.invalidate();
    },
    resetView() {
      shownKey = "";
      view.fit();
    },
    draw(r: Rect, p: DeveloperStoriesProps) {
      const reserve = p.reserveBottom ?? 0;
      if (Math.abs(reserve - lastReserve) > 8) {
        lastReserve = reserve;
        view.fit();
      }
      let at = storiesLayout(r, !!p.form, reserve);
      ui.panels.push({ ...r, h: Math.max(0, r.h - reserve) });
      if (at.outliner) outliner.draw(at.outliner, p.outliner);
      // Without room for a column of its own the list takes the place of the graph.
      const listed = !at.outliner && (listOpen || (!p.graph && !p.timeline));
      // On a phone it needs the room of the form as well.
      const alone = listed && listOpen && !!at.form && at.form.x === r.x;
      if (alone) at = storiesLayout(r, false, reserve);
      const tools: readonly ToolbarItem[] = at.outliner
        ? p.tools
        : [
            {
              kind: "toggle",
              id: "list",
              label: "List",
              icon: iconPainter("task-list"),
              text: true,
              active: listed,
              change: (on) => {
                listOpen = on;
                ui.invalidate();
              },
            },
            ...p.tools,
          ];
      if (listed) {
        const { x, y, w } = at.center,
          top = y + BAR + 8,
          bottom = at.traces ? at.traces.y + at.traces.h : y + at.center.h,
          shut = (then: (id: string) => void) => (id: string) => {
            listOpen = false;
            then(id);
          };
        drawTools({ x, y, w, h: BAR }, tools);
        outliner.draw(
          { x, y: top, w, h: Math.max(0, bottom - top) },
          {
            ...p.outliner,
            // A tap on the story that is open goes back to it, so none is chosen here.
            selected: undefined,
            select: shut(p.outliner.select),
            goTo: shut(p.outliner.goTo),
          },
        );
      } else {
        drawGraph(at.center, { ...p, tools });
        if (at.traces) drawTraces(at.traces, p);
      }
      const about = `${p.graph?.key}|${p.selected}`;
      if (about !== formOf) grid.toTop();
      formOf = about;
      if (at.form && p.form) drawForm(at.form, p.form);
    },
  };
}
