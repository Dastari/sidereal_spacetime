/** Linked machines in one picture: what flows where, and what holds it back. */
import { uiTheme } from "@sidereal/ui/theme";
import {
  createNodeCanvas,
  type GraphLink,
  type GraphNode,
  type GraphNodeState,
} from "../kit/data/node-canvas";
import { drawMeterBar } from "../kit/charts/meters";
import { drawIconButton } from "../kit/display/button";
import { drawSurface } from "../kit/display/card";
import { drawFlowLine, type FlowLineState } from "../kit/display/flow-line";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { controlHeight } from "../kit/display/layout";
import { drawText, nameLines, textWidth, toneColor } from "../kit/display/text";
import { drawGlassFocusRing } from "../glass-focus";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { laneColor } from "./lanes";
import {
  findBottleneck,
  stopLine,
  type JunctionKind,
  type LineFinding,
  type LineMachine,
  type LineStop,
  type LineStore,
  type LineView,
} from "./line";
import {
  drawItemArt,
  drawMachineArt,
  drawStateStrip,
  type MachineArt,
} from "./parts";
import { MACHINE_STATES, number } from "./status";
import { machineProgress, type LinkState } from "./view";

const { colors } = uiTheme;
const JUNCTION_ICONS: Readonly<Record<JunctionKind, KitIcon>> = {
  splitter: "split",
  merger: "merge",
  sorter: "filter",
  buffer: "layers",
  end: "warning",
};
const LINES: Readonly<Record<LinkState, FlowLineState>> = {
  moving: "moving",
  empty: "idle",
  held: "held",
  broken: "broken",
};
const LEGEND = [
  ["moving", "Moving"],
  ["idle", "Empty"],
  ["held", "Waiting"],
  ["broken", "Broken"],
] as const;

/** Outer size of the overview window. */
export const lineWindowSize = (width: number, height: number) => ({
  w: Math.min(width - 12, 1400),
  h: Math.min(height - 12, width < 700 ? height : 640),
});

export function createLineOverview(
  ui: CanvasUI,
  id: string,
  options: { readonly art?: MachineArt } = {},
) {
  const art = options.art ?? {};
  const shared = {
    label: "Machines and belts",
    late: true,
    tools: false,
    reducedMotion: () => ui.still(),
  } as const;
  /** On a small screen names stay readable, and the line is moved with a finger. */
  const READABLE = 0.9;
  const across = createNodeCanvas(ui, `${id}-line`, {
    ...shared,
    layerGap: 62,
    nodeGap: 18,
    margin: 20,
  });
  const small = createNodeCanvas(ui, `${id}-line`, {
    ...shared,
    layerGap: 42,
    nodeGap: 8,
    margin: 6,
    least: READABLE,
  });
  const down = createNodeCanvas(ui, `${id}-line`, {
    ...shared,
    direction: "down",
    layerGap: 38,
    nodeGap: 9,
    margin: 6,
    least: READABLE,
  });
  let kept: { key: string; nodes: GraphNode[]; links: GraphLink[] } | undefined;

  function machine(r: Rect, s: LineMachine, tight: boolean) {
    const { view: v } = s;
    const look = MACHINE_STATES[v.state];
    const tone = v.stop?.tone ?? look.tone;
    const color = tone === "neutral" ? palette.muted : toneColor(tone);
    const pad = tight ? 7 : 11,
      size = tight ? 30 : 48,
      x = r.x + pad + size + (tight ? 5 : 9),
      right = r.x + r.w - pad;
    drawMachineArt(
      ui,
      { x: r.x + pad, y: r.y + pad, w: size, h: size - (tight ? 0 : 6) },
      v,
      art,
    );
    if (tight) {
      const { lines, size } = nameLines(ui, s.name, right - x, 2, 13);
      lines.forEach((line, i) =>
        drawText(ui, line, x, r.y + 7 + i * 15, { size }),
      );
    } else {
      drawText(ui, s.name, x, r.y + 11, {
        name: true,
        size: 15,
        width: right - x,
      });
      drawText(ui, v.output.item.name, x, r.y + 32, {
        name: true,
        size: 13,
        color: palette.muted,
        width: right - x,
      });
    }
    const y = r.y + r.h - (tight ? 32 : 34);
    drawIcon(ui, { x: r.x + pad, y, w: 14, h: 14 }, look.icon, { color });
    drawText(ui, stopLine(s), r.x + pad + 19, y, {
      size: tight ? 13 : 14,
      color,
      width: right - r.x - pad - 19,
    });
    // One bar for each lane, side by side.
    const lanes = s.lanes ?? [v];
    const w = (r.w - pad * 2 - 4 * (lanes.length - 1)) / lanes.length;
    lanes.forEach((lane, i) =>
      drawMeterBar(
        ui,
        { x: r.x + pad + i * (w + 4), y: r.y + r.h - 11, w, h: 4 },
        machineProgress(lane),
        s.lanes ? laneColor(lane) : color,
      ),
    );
  }
  function store(r: Rect, s: LineStore, tight: boolean) {
    const [first] = [...s.stock].sort((a, b) => b.count - a.count);
    const count = s.stock.reduce((n, x) => n + x.count, 0);
    const size = tight ? 26 : 34;
    const box = { x: r.x + 8, y: r.y + (r.h - size) / 2, w: size, h: size };
    if (first) drawItemArt(ui, box, first.item, art);
    else drawIcon(ui, box, "container", { color: palette.muted });
    const x = box.x + size + 7,
      w = r.x + r.w - 8 - x;
    const { lines, size: text } = nameLines(
      ui,
      s.name,
      w,
      tight ? 2 : 1,
      tight ? 13 : 15,
    );
    const h = lines.length * 16 + 17;
    lines.forEach((line, i) =>
      drawText(ui, line, x, r.y + (r.h - h) / 2 + i * 16, {
        size: text,
        width: w,
      }),
    );
    drawText(
      ui,
      s.closed
        ? "Closed"
        : !count
          ? "Empty"
          : s.uncounted
            ? "Has goods"
            : number(count),
      x,
      r.y + (r.h - h) / 2 + lines.length * 16 + 2,
      {
        size: 13,
        width: w,
        color: s.closed ? colors.warning : palette.muted,
      },
    );
  }
  function junction(r: Rect, s: Exclude<LineStop, LineMachine | LineStore>) {
    const color = s.kind === "end" ? colors.warning : palette.blue;
    drawIcon(
      ui,
      { x: r.x + r.w / 2 - 10, y: r.y + 6, w: 20, h: 20 },
      JUNCTION_ICONS[s.kind],
      { color },
    );
    drawText(
      ui,
      s.held === undefined ? s.name : `${s.held} / ${s.capacity}`,
      r.x + r.w / 2,
      r.y + r.h - 18,
      {
        name: true,
        size: 12,
        align: "center",
        color: palette.muted,
        width: r.w - 4,
      },
    );
  }

  /** New arrays only when the shape of the line changes, so a view that the
   * player moved stays where it is. */
  function graph(line: LineView, mode: string, widths: [number, number]) {
    const key = [
      mode,
      ...widths,
      ...line.stops.map((s) => s.id),
      ...line.belts.map((b) => b.from + b.to),
    ].join("|");
    const [mw, sw] = widths;
    const detail = (s: LineStop) =>
      s.kind === "machine" ? stopLine(s) : undefined;
    if (kept?.key !== key)
      kept = {
        key,
        nodes: line.stops.map((s) => ({
          id: s.id,
          title: s.name,
          size:
            s.kind === "machine"
              ? { w: mw, h: mode === "wide" ? 94 : 76 }
              : s.kind === "store"
                ? // Room for the badge above a name of two lines.
                  { w: sw, h: mode === "wide" ? 58 : 66 }
                : { w: 58, h: 48 },
        })),
        links: line.belts.map((b) => ({
          id: b.id,
          from: { node: b.from },
          to: { node: b.to },
        })),
      };
    // The boxes keep their places; what they say changes every second.
    kept.nodes.forEach((n, i) =>
      Object.assign(n, { detail: detail(line.stops[i]) }),
    );
    kept.links.forEach((l, i) => {
      const b = line.belts[i];
      Object.assign(l, {
        line: { kind: b.kind, state: LINES[b.state] },
        flowing: b.state === "moving",
        dashed: b.state === "empty",
        tone: b.state === "broken" ? "danger" : undefined,
      });
    });
    return kept;
  }

  function badge(r: Rect, finding: LineFinding) {
    const text = finding.kind === "limit" ? "Sets the pace" : "Check here";
    const color = toneColor(finding.tone);
    const w = textWidth(ui, text, 12) + 24;
    const c = ui.ctx;
    const box = { x: r.x + r.w - w - 6, y: r.y - 14, w, h: 18 };
    c.fillStyle = color;
    c.fillRect(box.x, box.y, box.w, box.h);
    drawIcon(
      ui,
      { x: box.x + 4, y: box.y + 3, w: 12, h: 12 },
      finding.kind === "limit" ? "gauge" : "warning",
      { color: colors.background },
    );
    drawText(ui, text, box.x + 19, box.y + 3, {
      size: 12,
      color: colors.background,
    });
  }

  return {
    draw(
      r: Rect,
      line: LineView,
      actions: { readonly open?: (machineId: string) => void } = {},
    ) {
      const mode =
        r.w < 620 && r.h > r.w
          ? "down"
          : r.h < 420 || ui.height < 500
            ? "small"
            : "wide";
      const tight = mode !== "wide";
      const pane = { wide: across, small, down }[mode];
      const finding = findBottleneck(line);
      const strip = finding
        ? drawStateStrip(
            ui,
            `${id}-finding`,
            r,
            {
              icon: finding.kind === "limit" ? "gauge" : "warning",
              tone: finding.tone,
              title: finding.title,
              text: finding.advice,
            },
            tight ? 56 : 68,
          ) + (tight ? 8 : 12)
        : 0;
      // The narrowest phones need the room for the line itself.
      const legend = mode === "small" || r.w < 330 ? 0 : 34;
      const area = { ...r, y: r.y + strip, h: r.h - strip - legend };
      const width =
        mode === "down"
          ? Math.max(104, Math.min(150, Math.floor((r.w - 12 - 18) / 3)))
          : 128;
      const { nodes, links } = graph(
        line,
        mode,
        tight ? [width, Math.min(width, 112)] : [206, 156],
      );
      const stops = new Map(line.stops.map((s) => [s.id, s]));
      const marked = new Set(finding?.at);
      const goods = new Map(line.belts.map((b) => [b.id, b]));
      pane.draw(area, {
        nodes,
        links,
        openOnPress: true,
        onOpen: (n) => {
          if (stops.get(n.id)?.kind === "machine") actions.open?.(n.id);
        },
        mark: (link, at) => {
          const belt = goods.get(link.id)!;
          const from = stops.get(belt.from);
          if (belt.state === "broken") {
            const box = { x: at.x - 14, y: at.y - 14, w: 28, h: 28 };
            drawSurface(ui, box, { cut: 6, opacity: 1, tone: "danger" });
            drawIcon(
              ui,
              { x: box.x + 6, y: box.y + 6, w: 16, h: 16 },
              "warning",
              { color: colors.danger },
            );
            return;
          }
          // Behind a junction the same goods go on, so they are shown once.
          if (tight || !belt.items.length) return;
          if (from?.kind !== "machine" && from?.kind !== "store") return;
          const size = 24;
          const box = {
            x: at.x - size / 2,
            y: at.y - size / 2,
            w: size,
            h: size,
          };
          drawSurface(ui, box, { cut: 5, opacity: 1 });
          drawItemArt(
            ui,
            { ...box, x: box.x + 2, y: box.y + 2, w: size - 4, h: size - 4 },
            belt.items[0],
            art,
          );
        },
        render: (node, box, state: GraphNodeState) => {
          const s = stops.get(node.id)!;
          const mark = marked.has(s.id) ? finding : undefined;
          const press = s.kind === "machine";
          drawSurface(ui, box, {
            kind: s.kind === "end" ? "dashed" : press ? "raised" : "inset",
            opacity: 1,
            cut: press ? 9 : 7,
            tone: mark?.tone,
            active: press && (state.hovered || mark?.kind === "limit"),
          });
          if (s.kind === "machine") machine(box, s, tight);
          else if (s.kind === "store") store(box, s, tight);
          else junction(box, s);
          if (mark) badge(box, mark);
          if (state.focused) drawGlassFocusRing(ui, box, { inset: -3 });
        },
      });
      let x = r.x + 2;
      const y = r.y + r.h - 20;
      for (const [state, label] of legend ? LEGEND : []) {
        drawFlowLine(ui, {
          from: { x: x + 3, y: y + 8 },
          to: { x: x + 33, y: y + 8 },
          kind: "belt",
          state,
          width: 10,
        });
        x += 41;
        x +=
          drawText(ui, label, x, y, { size: 13, color: palette.muted }) +
          (tight ? 8 : 20);
      }
      // A line that fits needs no zoom buttons on a small screen.
      if (tight && !pane.clipped) return;
      const size = controlHeight(ui, "sm");
      (
        [
          ["fit", "maximise", "Show everything", () => pane.fit()],
          // Fingers move the line; the names under more buttons would be hidden.
          ...(tight
            ? []
            : [["out", "zoom-out", "Zoom out", () => pane.zoom(0.8)] as const]),
          ["in", "zoom-in", "Zoom in", () => pane.zoom(1.25)],
        ] as const
      ).forEach(([key, icon, label, run], i) =>
        drawIconButton(
          ui,
          `${id}-${key}`,
          icon,
          label,
          {
            x: area.x + area.w - (i + 1) * (size + 6),
            y: area.y + area.h - size - 6,
            w: size,
            h: size,
          },
          run,
        ),
      );
    },
  };
}
export type LineOverview = ReturnType<typeof createLineOverview>;
