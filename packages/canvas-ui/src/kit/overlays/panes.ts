import { contains, type Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import {
  alpha,
  chamfer,
  clamp,
  colors,
  drawIcon,
  iconButton,
  inset,
  interaction,
  type KitIcon,
  local,
  plate,
  press,
  textWidth,
} from "./parts";
import { drawMenu, menuIsOpen, type MenuEntry, toggleMenu } from "./menu";
import { drawTabs } from "./tabs";

const BAR = 10;

/** The bar between two panes: drag, arrow keys (Shift for larger steps), Home and
 * End for the limits, double press or Enter for the caller's reset. */
function separator(
  ui: CanvasUI,
  id: string,
  r: Rect,
  options: {
    /** True for a vertical bar that moves sideways. */
    across: boolean;
    label: string;
    value: number;
    /** Positive moves right or down, in pixels. */
    move: (by: number) => void;
    reset?: () => void;
  },
) {
  const { across, move } = options;
  const s = interaction(ui, id);
  const lit = s.hovered || s.pressed || s.focused;
  const c = ui.ctx;
  const line = across
    ? { x: r.x + r.w / 2 - 0.5, y: r.y, w: 1, h: r.h }
    : { x: r.x, y: r.y + r.h / 2 - 0.5, w: r.w, h: 1 };
  c.fillStyle = lit ? colors.primary : alpha(colors.border, 0.5);
  c.fillRect(line.x, line.y, line.w, line.h);
  const grip = across
    ? { x: r.x + r.w / 2 - 2, y: r.y + r.h / 2 - 16, w: 4, h: 32 }
    : { x: r.x + r.w / 2 - 16, y: r.y + r.h / 2 - 2, w: 32, h: 4 };
  c.save();
  c.fillStyle = lit ? colors.primary : colors.border;
  if (lit) {
    c.shadowColor = colors.primary;
    c.shadowBlur = 6;
  }
  c.fillRect(grip.x, grip.y, grip.w, grip.h);
  c.restore();
  if (s.focused) plate(ui, inset(r, across ? 0 : 2, across ? 2 : 0), s);
  const press2 = local(ui, `${id}-press`, () => ({ at: -1e9 }));
  // Fingers need more than the ten pixels the bar takes up.
  const reach = ui.pointerType === "touch" ? 17 : 0;
  press(
    ui,
    id,
    across ? inset(r, -reach, 0) : inset(r, 0, -reach),
    {
      role: "slider",
      label: options.label,
      valueText: `${Math.round(options.value * 100)}%`,
    },
    () => {
      const now = performance.now();
      if (now - press2.at < 350 || (ui.keyboard && s.focused))
        options.reset?.();
      press2.at = now;
    },
    {
      cursor: across ? "col-resize" : "row-resize",
      drag: (dx, dy) => {
        move(across ? dx : dy);
        ui.invalidate();
      },
      drop: () => {},
      key: (e: CanvasKey) => {
        const step = e.shiftKey ? 64 : 16;
        const by = {
          [across ? "ArrowLeft" : "ArrowUp"]: -step,
          [across ? "ArrowRight" : "ArrowDown"]: step,
          Home: -1e6,
          End: 1e6,
        }[e.key];
        if (!by) return false;
        move(by);
        return true;
      },
    },
  );
}

export interface SplitPaneProps {
  /** Share of the space taken by the first pane, from 0 to 1. */
  readonly ratio: number;
  readonly change: (ratio: number) => void;
  /** Stack the panes instead of placing them side by side. */
  readonly vertical?: boolean;
  /** Smallest size of each pane in pixels. */
  readonly minimum?: readonly [number, number];
  /** Ratio restored by a double press on the bar. */
  readonly initial?: number;
  readonly label?: string;
  /** Hide one pane and the bar. */
  readonly collapsed?: "first" | "second";
}
/** Divide an area in two. Returns both parts; draw into them afterwards. */
export function drawSplitPane(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: SplitPaneProps,
): { first: Rect; second: Rect } {
  const none = { ...r, w: 0, h: 0 };
  if (p.collapsed)
    return p.collapsed === "first"
      ? { first: none, second: r }
      : { first: r, second: none };
  const across = !p.vertical;
  const total = Math.max(1, (across ? r.w : r.h) - BAR);
  const [low, high] = p.minimum ?? [120, 120];
  const limit = (px: number) =>
    // When both minimums cannot fit, share the space in their proportion.
    low + high > total
      ? (total * low) / (low + high)
      : clamp(px, low, total - high);
  const size = Math.round(limit(p.ratio * total));
  const live = local(ui, `${id}-live`, () => ({ px: 0 }));
  if (!interaction(ui, id).pressed) live.px = size;
  separator(
    ui,
    id,
    across
      ? { x: r.x + size, y: r.y, w: BAR, h: r.h }
      : { x: r.x, y: r.y + size, w: r.w, h: BAR },
    {
      across,
      label: p.label ?? "Resize panes",
      value: size / total,
      move: (by) => {
        // Follow the pointer past the limit, so the bar waits for it to return.
        live.px += by;
        p.change(limit(live.px) / total);
        if (Math.abs(by) >= 1e6) live.px = limit(live.px);
      },
      reset: p.initial === undefined ? undefined : () => p.change(p.initial!),
    },
  );
  return across
    ? {
        first: { ...r, w: size },
        second: { ...r, x: r.x + size + BAR, w: total - size },
      }
    : {
        first: { ...r, h: size },
        second: { ...r, y: r.y + size + BAR, h: total - size },
      };
}

/** Serialisable arrangement: rows and columns of tab stacks. */
export type PaneNode =
  | {
      readonly id: string;
      readonly split: "row" | "column";
      readonly sizes: readonly number[];
      readonly children: readonly PaneNode[];
    }
  | {
      readonly id: string;
      readonly panels: readonly string[];
      readonly active: string;
    };
type Stack = Extract<PaneNode, { panels: readonly string[] }>;
export type PaneEdge = "left" | "right" | "top" | "bottom" | "centre";

export const paneStacks = (node: PaneNode): Stack[] =>
  "panels" in node ? [node] : node.children.flatMap(paneStacks);

/** Remove empty stacks and splits with a single child. */
function prune(node: PaneNode): PaneNode | undefined {
  if ("panels" in node) return node.panels.length ? node : undefined;
  const kept = node.children.flatMap((child, i) => {
    const next = prune(child);
    return next ? [{ next, size: node.sizes[i] ?? 1 }] : [];
  });
  if (!kept.length) return undefined;
  if (kept.length === 1) return kept[0].next;
  return {
    ...node,
    children: kept.map((k) => k.next),
    sizes: kept.map((k) => k.size),
  };
}
const mapStacks = (node: PaneNode, change: (s: Stack) => PaneNode): PaneNode =>
  "panels" in node
    ? change(node)
    : { ...node, children: node.children.map((n) => mapStacks(n, change)) };
const without = (s: Stack, panel: string): Stack => {
  const at = s.panels.indexOf(panel);
  if (at < 0) return s;
  const panels = s.panels.filter((x) => x !== panel);
  return {
    ...s,
    panels,
    active: s.active === panel ? (panels[Math.max(0, at - 1)] ?? "") : s.active,
  };
};
export const activatePanel = (layout: PaneNode, panel: string) =>
  mapStacks(layout, (s) =>
    s.panels.includes(panel) ? { ...s, active: panel } : s,
  );
/** Close a panel. The last one stays, so the layout is never empty. */
export const closePanel = (layout: PaneNode, panel: string) =>
  prune(mapStacks(layout, (s) => without(s, panel))) ?? layout;
/** Move a panel into another stack, or beside it to make a new one. */
export function movePanel(
  layout: PaneNode,
  panel: string,
  target: string,
  edge: PaneEdge,
): PaneNode {
  const stacks = paneStacks(layout);
  const from = stacks.find((s) => s.panels.includes(panel));
  const to = stacks.find((s) => s.id === target);
  if (!to || (from === to && (edge === "centre" || from.panels.length < 2)))
    return layout;
  let serial = 1;
  while (JSON.stringify(layout).includes(`"pane-${serial}"`)) serial++;
  const moved = mapStacks(layout, (s) => {
    const rest = without(s, panel);
    if (s.id !== target) return rest;
    if (edge === "centre")
      return { ...rest, panels: [...rest.panels, panel], active: panel };
    const added: Stack = {
      id: `pane-${serial}`,
      panels: [panel],
      active: panel,
    };
    const first = edge === "left" || edge === "top";
    return {
      id: `split-${serial}`,
      split: edge === "left" || edge === "right" ? "row" : "column",
      sizes: [1, 1],
      children: first ? [added, rest] : [rest, added],
    };
  });
  return prune(moved) ?? layout;
}
/** Move the bar after child `index` by a share of the split's length. */
export function resizePanes(
  layout: PaneNode,
  split: string,
  index: number,
  by: number,
  minimum: number,
): PaneNode {
  if ("panels" in layout) return layout;
  if (layout.id !== split)
    return {
      ...layout,
      children: layout.children.map((n) =>
        resizePanes(n, split, index, by, minimum),
      ),
    };
  const sum = layout.sizes.reduce((a, b) => a + b, 0);
  const low = minimum * sum;
  const pair = layout.sizes[index] + layout.sizes[index + 1];
  const first = clamp(
    layout.sizes[index] + by * sum,
    Math.min(low, pair / 2),
    Math.max(pair - low, pair / 2),
  );
  return {
    ...layout,
    sizes: layout.sizes.map((s, i) =>
      i === index ? first : i === index + 1 ? pair - first : s,
    ),
  };
}

/** Which part of a stack a dragged tab would land on. */
export function paneDropEdge(r: Rect, x: number, y: number): PaneEdge {
  const fx = (x - r.x) / Math.max(1, r.w),
    fy = (y - r.y) / Math.max(1, r.h);
  const near = Math.min(fx, 1 - fx, fy, 1 - fy);
  if (near > 0.24) return "centre";
  return near === fx
    ? "left"
    : near === 1 - fx
      ? "right"
      : near === fy
        ? "top"
        : "bottom";
}

export interface PanePanel {
  readonly title: string;
  readonly icon?: KitIcon;
  readonly closable?: boolean;
  readonly marker?: "unsaved" | "error";
  readonly draw: (r: Rect) => void;
}
export interface PaneLayoutProps {
  readonly layout: PaneNode;
  readonly change: (layout: PaneNode) => void;
  readonly panels: Readonly<Record<string, PanePanel>>;
  /** Below this width every panel becomes a tab of one stack. */
  readonly collapseBelow?: number;
  readonly locked?: boolean;
}
/** Several resizable panes whose tabs can be dragged to another pane, or to the
 * edge of one to divide it. The caller stores the layout. */
export function createPaneLayout(ui: CanvasUI, id: string) {
  let whole: string | undefined;
  let carried: { panel: string; x: number; y: number } | undefined;
  let areas: { stack: Stack; rect: Rect }[] = [];
  // A drag outlives the paint it began in, so it must read the newest layout.
  let latest: PaneLayoutProps;
  return {
    draw(r: Rect, p: PaneLayoutProps) {
      latest = p;
      const stacks = paneStacks(p.layout);
      if (whole && !stacks.some((s) => s.id === whole)) whole = undefined;
      const tight = r.w < (p.collapseBelow ?? 560);
      areas = [];
      const header = 34;
      const minimum = 90;

      const stack = (node: Stack, box: Rect) => {
        areas.push({ stack: node, rect: box });
        const active = node.panels.includes(node.active)
          ? node.active
          : node.panels[0];
        const panel = p.panels[active];
        ui.panel(box);
        const strip = { x: box.x + 5, y: box.y + 3, w: box.w - 10, h: header };
        const first = ui.hits.length;
        const movable = !p.locked && !tight;
        const tools = movable ? 30 : 0;
        drawTabs(
          ui,
          `${id}-${node.id}`,
          { ...strip, w: strip.w - tools },
          {
            items: node.panels.flatMap((key) => {
              const it = p.panels[key];
              return it
                ? [
                    {
                      id: key,
                      label: it.title,
                      icon: it.icon,
                      marker: it.marker,
                    },
                  ]
                : [];
            }),
            value: active,
            change: (key) => p.change(activatePanel(p.layout, key)),
          },
        );
        if (movable) {
          for (const hit of ui.hits.slice(first)) {
            const key = node.panels.find(
              (x) => hit.id === `${id}-${node.id}-${x}`,
            );
            if (!key) continue;
            hit.drag = () => {
              carried = { panel: key, ...ui.pointerPosition() };
              ui.invalidate();
            };
            hit.drop = (x, y) => {
              carried = undefined;
              const over = areas.find((a) => contains(a.rect, x, y));
              if (over)
                latest.change(
                  movePanel(
                    latest.layout,
                    key,
                    over.stack.id,
                    paneDropEdge(over.rect, x, y),
                  ),
                );
              ui.invalidate();
            };
            hit.cancel = () => {
              carried = undefined;
            };
          }
          const menu = `${id}-${node.id}-menu`,
            button = `${id}-${node.id}-options`;
          iconButton(
            ui,
            button,
            `${panel?.title ?? "Pane"} options`,
            "more",
            { x: box.x + box.w - 33, y: box.y + 6, w: 28, h: 26 },
            () => toggleMenu(ui, menu, button),
            { selected: menuIsOpen(ui, menu), expanded: menuIsOpen(ui, menu) },
          );
          drawMenu(ui, menu, options(node, active), { align: "end" });
        }
        const body = {
          x: box.x + 1,
          y: box.y + header + 4,
          w: box.w - 2,
          h: Math.max(0, box.h - header - 6),
        };
        if (panel && body.h > 0)
          ui.scrollRegion(body, () => panel.draw(inset(body, 10, 8)));
      };
      const options = (node: Stack, active: string): MenuEntry[] => {
        const others = stacks.filter((s) => s !== node);
        const alone = node.panels.length < 2;
        const beside = (edge: PaneEdge, label: string): MenuEntry => ({
          id: `split-${edge}`,
          label,
          disabledReason: alone ? "Needs a second tab here" : undefined,
          action: () => p.change(movePanel(p.layout, active, node.id, edge)),
        });
        return [
          {
            id: "whole",
            label: whole === node.id ? "Restore" : "Maximise",
            icon: whole === node.id ? "restore" : "maximise",
            action: () => {
              whole = whole === node.id ? undefined : node.id;
            },
          },
          {
            kind: "submenu",
            id: "move",
            label: "Move tab to",
            disabled: !others.length,
            entries: others.map((s) => ({
              id: s.id,
              label: p.panels[s.active]?.title ?? s.id,
              action: () =>
                p.change(movePanel(p.layout, active, s.id, "centre")),
            })),
          },
          beside("right", "Split right"),
          beside("bottom", "Split down"),
          ...(p.panels[active]?.closable
            ? ([
                { kind: "separator", id: "line" },
                {
                  id: "close",
                  label: "Close tab",
                  icon: "close",
                  action: () => p.change(closePanel(p.layout, active)),
                },
              ] as const)
            : []),
        ];
      };
      const walk = (node: PaneNode, box: Rect) => {
        if ("panels" in node) return stack(node, box);
        const across = node.split === "row";
        const n = node.children.length;
        const length = (across ? box.w : box.h) - BAR * (n - 1);
        const sum = node.sizes.reduce((a, b) => a + b, 0) || 1;
        let at = across ? box.x : box.y;
        node.children.forEach((child, i) => {
          const size =
            i === n - 1
              ? (across ? box.x + box.w : box.y + box.h) - at
              : Math.round((node.sizes[i] / sum) * length);
          walk(
            child,
            across ? { ...box, x: at, w: size } : { ...box, y: at, h: size },
          );
          at += size;
          if (i === n - 1) return;
          if (!p.locked)
            separator(
              ui,
              `${id}-${node.id}-bar-${i}`,
              across ? { ...box, x: at, w: BAR } : { ...box, y: at, h: BAR },
              {
                across,
                label: "Resize panes",
                value: node.sizes[i] / sum,
                move: (by) =>
                  latest.change(
                    resizePanes(
                      latest.layout,
                      node.id,
                      i,
                      by / Math.max(1, length),
                      minimum / Math.max(1, length),
                    ),
                  ),
                reset: () =>
                  p.change(
                    mapSizes(
                      p.layout,
                      node.id,
                      node.sizes.map(() => 1),
                    ),
                  ),
              },
            );
          at += BAR;
        });
      };
      if (tight) {
        const panels = stacks.flatMap((s) => s.panels);
        const narrow = local(ui, `${id}-narrow`, () => ({ active: "" }));
        if (!panels.includes(narrow.active)) narrow.active = stacks[0].active;
        const own = p;
        p = {
          ...own,
          change: (next) => {
            const chosen = paneStacks(next).find((s) => s.id === "all");
            if (chosen) narrow.active = chosen.active;
            ui.invalidate();
          },
          layout: { id: "all", panels, active: narrow.active },
        };
        return walk(p.layout, r);
      }
      const maximised = stacks.find((s) => s.id === whole);
      if (maximised) stack(maximised, r);
      else walk(p.layout, r);
      if (carried) drawCarried(ui, id, carried, areas, p.panels[carried.panel]);
    },
  };
}
const mapSizes = (
  node: PaneNode,
  split: string,
  sizes: readonly number[],
): PaneNode =>
  "panels" in node
    ? node
    : {
        ...node,
        sizes: node.id === split ? sizes : node.sizes,
        children: node.children.map((n) => mapSizes(n, split, sizes)),
      };

/** The landing place and the tab under the pointer. */
function drawCarried(
  ui: CanvasUI,
  id: string,
  carried: { x: number; y: number },
  areas: readonly { rect: Rect }[],
  panel: PanePanel | undefined,
) {
  const { x, y } = carried;
  const over = areas.find((a) => contains(a.rect, x, y));
  const title = panel?.title ?? "";
  const w = textWidth(ui, title, 15) + 52;
  const chip = { x: x + 12, y: y + 10, w, h: 32 };
  ui.overlay({
    id: `${id}-carried`,
    capture: false,
    rect: chip,
    dismiss: () => {},
    draw: () => {
      if (over)
        dropPreview(ui, edgeRect(over.rect, paneDropEdge(over.rect, x, y)));
      const c = ui.ctx;
      chamfer(ui, chip, 6);
      c.fillStyle = colors.raised;
      c.fill();
      c.strokeStyle = colors.primary;
      c.lineWidth = 1;
      c.stroke();
      if (panel?.icon)
        drawIcon(
          ui,
          { x: chip.x + 11, y: chip.y + 8, w: 16, h: 16 },
          panel.icon,
          colors.primary,
        );
      ui.text(title, chip.x + (panel?.icon ? 35 : 14), chip.y + 8, 15);
    },
  });
}
const edgeRect = (r: Rect, edge: PaneEdge): Rect =>
  edge === "left"
    ? { ...r, w: r.w / 2 }
    : edge === "right"
      ? { ...r, x: r.x + r.w / 2, w: r.w / 2 }
      : edge === "top"
        ? { ...r, h: r.h / 2 }
        : edge === "bottom"
          ? { ...r, y: r.y + r.h / 2, h: r.h / 2 }
          : r;
/** Where a dragged tab or window will land. */
export function dropPreview(ui: CanvasUI, r: Rect) {
  const c = ui.ctx;
  c.save();
  chamfer(ui, inset(r, 3), 10);
  c.fillStyle = alpha(colors.primary, 0.16);
  c.fill();
  c.strokeStyle = colors.primary;
  c.lineWidth = 2;
  c.shadowColor = colors.primary;
  c.shadowBlur = 10;
  c.stroke();
  c.restore();
}
