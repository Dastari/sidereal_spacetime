import { createMapView, type MapFrame } from "../kit/data/map-view";
import { createPropertyGrid } from "../kit/data/property-grid";
import type { PropertyGroup } from "../kit/data/property-grid";
import type { CollectionStatus } from "../kit/data/paint";
import { drawStatusMessage } from "../kit/data/paint";
import { pushControl } from "../kit/data/interaction";
import { drawButton } from "../kit/display/button";
import type { KitIcon } from "../kit/display/icon";
import { drawIcon } from "../kit/display/icon";
import { drawPlate } from "../kit/display/hud";
import { alpha, clampLines, drawText, textWidth } from "../kit/display/text";
import { drawToolbar, type ToolbarItem } from "../kit/overlays/toolbar";
import { chartWells, drawOrbits } from "../chart-gravity";
import { drawChartGrid } from "../tactical-map";
import { NAME_RANK, writeNames, type ChartName } from "../tactical-map-names";
import {
  chartPortraits,
  drawBodies,
  layoutBodies,
} from "../tactical-map-bodies";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import {
  createDeveloperOutliner,
  type DeveloperOutlinerProps,
} from "./outliner";
import { drawDeveloperPanel } from "./panel";

type Place = { readonly x: number; readonly y: number };
export interface SystemBodyMark extends Place {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly appearance?: string;
  readonly radius: number;
  readonly parentId?: string | null;
}
/** A zone or a field of rocks, by its outline in metres. */
export interface SystemAreaMark {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly outline: readonly Place[];
  /** Optional cutout loops (e.g. inner hole of a ring asteroid field). */
  readonly holes?: readonly (readonly Place[])[];
}
/** A deterministic rock dot drawn as live preview inside a procedural field. */
export interface SystemPreviewDot extends Place {
  readonly radius: number;
  readonly color: string;
  /** True when the rock hosts a loot crate, wreck, or scrap find. */
  readonly find?: boolean;
}
/** Active brush painting state for a painted blob asteroid field. */
export interface SystemPaintBrush {
  readonly op: "add" | "erase" | "density";
  readonly label: string;
  readonly radiusM: number;
  readonly stroke: (at: Place, phase: "start" | "move" | "end") => void;
}
/** Something of the live world, only for seeing what is near. */
export interface SystemThingMark extends Place {
  readonly id: string;
  readonly name: string;
  readonly icon: KitIcon;
}
/** A jump gate or service depot placed on the map: selectable and draggable. */
export interface SystemPointMark extends Place {
  readonly id: string;
  readonly name: string;
  readonly icon: KitIcon;
  readonly color: string;
  /** Direction in radians (0 = +Y). Drawn as an arrow when set. */
  readonly heading?: number;
  /** Radius in metres (e.g., service depot reach). Drawn as a dashed ring when set. */
  readonly radiusM?: number;
}
export interface SystemHandle extends Place {
  readonly id: string;
  readonly label: string;
  /** The one the form is about. */
  readonly chosen?: boolean;
  /** Drawn a little below its place, which has a name on it. */
  readonly low?: boolean;
  /** It pulls at this place: a round grip on a line to it. */
  readonly from?: Place;
}
export interface DeveloperSystemProps {
  /** The world is seen in place of the map. */
  readonly world?: boolean;
  readonly outliner: DeveloperOutlinerProps;
  readonly tools: readonly ToolbarItem[];
  /** What this map is, over the map on the left. */
  readonly title: string;
  readonly detail: string;
  readonly live?: {
    readonly label: string;
    readonly run: () => void;
    /** Why not now. Empty: there is nothing to do, and no need to say so. */
    readonly blocked?: string;
  };
  readonly map?: {
    readonly edge: Place & { readonly radius: number };
    readonly bodies: readonly SystemBodyMark[];
    readonly areas: readonly SystemAreaMark[];
    readonly previewDots?: readonly SystemPreviewDot[];
    readonly points?: readonly SystemPointMark[];
    readonly things: readonly SystemThingMark[];
  };
  readonly status?: CollectionStatus;
  readonly selected?: string;
  readonly select: (id: string | undefined) => void;
  /** Left out while nothing can be moved. `done`: the pointer was let go. */
  readonly move?: (id: string, to: Place, done: boolean) => void;
  /** Points of the selected thing that change its shape. */
  readonly handles?: readonly SystemHandle[];
  readonly reshape?: (handle: string, to: Place, done: boolean) => void;
  readonly pickHandle?: (handle: string) => void;
  /** Something is about to be put down. */
  readonly placing?: {
    readonly label: string;
    readonly put: (at: Place) => void;
  };
  /** Active brush mode for painting blob asteroid field strokes on the map. */
  readonly paint?: SystemPaintBrush;
  readonly form?: {
    readonly title: string;
    readonly detail: string;
    readonly icon: KitIcon;
    readonly tools: readonly ToolbarItem[];
    readonly groups: readonly PropertyGroup[];
    readonly close: () => void;
  };
}
const GAP = 12,
  BAR = 44;
export function systemLayout(r: Rect, form: boolean) {
  const phone = r.w < 700,
    list = r.w >= 1080 || (!phone && !form) ? 290 : 0,
    side = form && !phone ? Math.min(380, r.w * 0.42) : 0,
    left = list ? list + GAP : 0,
    half = form && phone ? Math.round(r.h * 0.45) : 0;
  return {
    outliner: list ? { ...r, w: list } : undefined,
    map: {
      x: r.x + left,
      y: r.y,
      w: r.w - left - (side ? side + GAP : 0),
      h: r.h - (half ? half + GAP : 0),
    },
    form: side
      ? { ...r, x: r.x + r.w - side, w: side }
      : half
        ? { ...r, y: r.y + r.h - half, h: half }
        : undefined,
  };
}
const circle = (at: Place, radius: number, n = 96) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [at.x + Math.cos(a) * radius, at.y + Math.sin(a) * radius] as const;
  });

/** The map of a star system to work on: everything in it as a list, on the chart and as a form. */
export function createDeveloperSystem(ui: CanvasUI, id: string) {
  const outliner = createDeveloperOutliner(ui, id + "-list", {
      expanded: ["bodies", "fields", "zones", "gates", "depots"],
    }),
    grid = createPropertyGrid(ui, id + "-fields", { label: "Values" }),
    portrait = chartPortraits(ui),
    view = createMapView(ui, id + "-map", {
      label: "Map of the star system",
      limits: [0.05, 4e6],
      margin: 60,
    });
  let last: MapFrame | undefined;

  /** A control that drags a place on the map. */
  const drag = (
    frame: MapFrame,
    from: Place,
    move: (to: Place, done: boolean) => void,
  ) => {
    let to = from;
    return {
      drag: (dx: number, dy: number) => {
        const { scale } = frame.camera;
        to = { x: to.x + dx * scale, y: to.y - dy * scale };
        move(to, false);
      },
      drop: () => move(to, true),
      cancel: () => move(from, true),
    };
  };
  /** The place where a drag began; the control is made anew in every picture. */
  let held: { key: string; grip: ReturnType<typeof drag> } | undefined;
  const grip = (
    key: string,
    frame: MapFrame,
    from: Place,
    move: ((to: Place, done: boolean) => void) | undefined,
  ) => {
    if (!move) return {};
    const own = () => {
      if (held?.key !== key) held = { key, grip: drag(frame, from, move) };
      return held.grip;
    };
    return {
      drag: (dx: number, dy: number) => own().drag(dx, dy),
      drop: () => {
        const h = held;
        held = undefined;
        if (h?.key === key) h.grip.drop();
      },
      cancel: () => {
        const h = held;
        held = undefined;
        if (h?.key === key) h.grip.cancel();
      },
    };
  };

  const drawMap = (all: Rect, p: DeveloperSystemProps) => {
    const { map } = p,
      r = map ? { ...all, y: all.y + BAR + 8, h: all.h - BAR - 8 } : all;
    if (!map) {
      drawPlate(ui, r, { opacity: 0.95 });
      if (p.status) drawStatusMessage(ui, id + "-status", r, p.status);
      return;
    }
    const { edge, areas, things, bodies } = map,
      c = ui.ctx;
    last = view.draw(
      r,
      {
        bounds: [
          edge.x - edge.radius,
          edge.y - edge.radius,
          edge.x + edge.radius,
          edge.y + edge.radius,
        ],
        areas: areas.map(({ id, name, color, outline, holes }) => ({
          ...{ id, name, color, press: !p.placing && !p.paint },
          loops: [
            outline.map(({ x, y }) => [x, y] as const),
            ...(holes ?? []).map((hole) =>
              hole.map(({ x, y }) => [x, y] as const),
            ),
          ],
        })),
        lines: [
          {
            id: "edge",
            points: circle(edge, edge.radius),
            color: alpha(palette.gold, 0.7),
            dash: [6, 6],
          },
        ],
        marks: things.map(({ id, name, icon, x, y }) => ({
          ...{ id, icon, label: name, at: [x, y] as const },
          ...{ color: palette.muted, size: 20 },
        })),
      },
      {
        selected: p.selected,
        onSelect: p.select,
        onPlace: ([x, y]) =>
          p.placing ? p.placing.put({ x, y }) : p.select(undefined),
        under: (frame) => {
          const project = ({ x, y }: Place) => {
              const [px, py] = frame.pixel([x, y]);
              return { x: px, y: py };
            },
            { scale } = frame.camera,
            wells = chartWells(bodies, project, r, scale),
            byId = new Map(bodies.map((b) => [b.id, b]));
          drawChartGrid(ui, r, { ...frame.camera }, undefined, wells);
          const span = Math.hypot(r.w, r.h) / 2;
          drawOrbits(
            c,
            bodies.flatMap((b) => {
              const parent = b.parentId ? byId.get(b.parentId) : undefined;
              if (!parent) return [];
              const at = project(parent),
                radius = Math.hypot(b.x - parent.x, b.y - parent.y) / scale,
                off = Math.hypot(at.x - r.x - r.w / 2, at.y - r.y - r.h / 2);
              return radius < 12 ||
                radius > 1e6 ||
                Math.abs(off - radius) > span + 1
                ? []
                : [{ ...at, radius, moon: parent.kind !== "star" }];
            }),
            wells,
          );
        },
        over: (frame) => {
          const project = ({ x, y }: { x: number; y: number }) => {
            const [px, py] = frame.pixel([x, y]);
            return { x: px, y: py };
          };
          if (map.previewDots?.length) {
            c.save();
            for (const dot of map.previewDots) {
              const at = project(dot);
              if (
                at.x < r.x - 10 ||
                at.x > r.x + r.w + 10 ||
                at.y < r.y - 10 ||
                at.y > r.y + r.h + 10
              )
                continue;
              const pr = Math.max(
                1.8,
                Math.min(6, dot.radius / frame.camera.scale),
              );
              c.beginPath();
              c.arc(at.x, at.y, pr, 0, Math.PI * 2);
              c.fillStyle = dot.color;
              c.fill();
              if (dot.find) {
                c.beginPath();
                c.arc(at.x, at.y, pr + 2.5, 0, Math.PI * 2);
                c.strokeStyle = palette.gold;
                c.lineWidth = 1.3;
                c.stroke();
              }
            }
            c.restore();
          }
          const chosen = bodies.find((b) => b.id === p.selected),
            seen = (list: readonly SystemBodyMark[]) =>
              layoutBodies(list as never, project, r.x + r.w, r.y + r.h).map(
                (m) => {
                  const { radius } = bodies.find((b) => b.id === m.id)!;
                  return {
                    ...m,
                    radius: Math.max(m.radius, radius / frame.camera.scale),
                  };
                },
              ),
            marks = seen(bodies);
          // Small ones are folded under a larger one near by, but never the selected one.
          if (chosen && !marks.some((m) => m.id === chosen.id))
            marks.push(...seen([chosen]));
          drawBodies(ui, marks, portrait);
          // The rule of the players' chart: no name over another or over a sign. The chosen one first.
          const names: ChartName[] = [],
            signs: Rect[] = [...frame.taken];
          const sign = (
            { x, y }: Place,
            half: number,
            words: string,
            { lit, ...name }: Pick<ChartName, "id" | "rank"> & { lit: boolean },
          ) => {
            // A star may be larger than the map; its name stands on it then.
            const side = Math.min(half, 24);
            signs.push({ x: x - side, y: y - side, w: side * 2, h: side * 2 });
            names.push({
              ...{ ...name, at: { x, y }, gap: half + 4, width: 200 },
              ...(lit && { rank: NAME_RANK.own, always: true }),
              first: "under",
              lines: [
                {
                  ...{ words, name: true, size: 12 },
                  color: lit ? palette.text : alpha(palette.text, 0.85),
                },
              ],
            });
          };
          for (const pt of map.points ?? []) {
            const at = project(pt),
              key = `${id}-point-${pt.id}`,
              on = pt.id === p.selected,
              lit = on || ui.hover === key;
            if (pt.radiusM) {
              const pr = pt.radiusM / frame.camera.scale;
              if (pr >= 6 && pr <= 2000) {
                c.save();
                c.beginPath();
                c.setLineDash([5, 5]);
                c.arc(at.x, at.y, pr, 0, Math.PI * 2);
                c.strokeStyle = alpha(pt.color, on ? 0.9 : 0.45);
                c.lineWidth = on ? 1.8 : 1.2;
                c.stroke();
                c.restore();
              }
            }
            if (pt.heading !== undefined) {
              const dx = Math.sin(pt.heading),
                dy = -Math.cos(pt.heading),
                tipX = at.x + dx * 22,
                tipY = at.y + dy * 22;
              c.save();
              c.beginPath();
              c.moveTo(at.x + dx * 12, at.y + dy * 12);
              c.lineTo(tipX, tipY);
              c.strokeStyle = on ? palette.gold : pt.color;
              c.lineWidth = 2;
              c.stroke();
              c.restore();
            }
            c.save();
            c.beginPath();
            c.arc(at.x, at.y, 12, 0, Math.PI * 2);
            c.fillStyle = "#061527";
            c.fill();
            c.strokeStyle = lit ? palette.gold : pt.color;
            c.lineWidth = on ? 2.2 : 1.5;
            c.stroke();
            c.restore();
            drawIcon(ui, { x: at.x - 8, y: at.y - 8, w: 16, h: 16 }, pt.icon, {
              color: lit ? palette.gold : pt.color,
            });
            sign(at, 14, pt.name, {
              ...{ id: key, rank: NAME_RANK.station, lit },
            });
            if (p.placing || p.paint) continue;
            pushControl(ui, {
              id: key,
              label: pt.name,
              rect: { x: at.x - 14, y: at.y - 14, w: 28, h: 28 },
              a11y: { role: "button", label: pt.name, selected: on },
              action: () => p.select(pt.id),
              ...grip(
                key,
                frame,
                pt,
                on && p.move
                  ? (to, done) => p.move!(pt.id, to, done)
                  : undefined,
              ),
              ...(on && p.move ? { cursor: "move" as const } : {}),
            });
          }
          for (const m of marks) {
            const body = bodies.find((b) => b.id === m.id)!,
              size = Math.min(m.radius, 2000),
              key = `${id}-body-${m.id}`,
              on = m.id === p.selected,
              lit = on || ui.hover === key;
            sign(
              m.pixel,
              m.radius,
              m.name + (m.nearby ? "  +" + m.nearby : ""),
              { id: key, rank: NAME_RANK.body, lit },
            );
            if (lit) {
              c.beginPath();
              c.arc(m.pixel.x, m.pixel.y, size + 5, 0, Math.PI * 2);
              c.strokeStyle = on ? palette.gold : alpha(palette.blue, 0.8);
              c.lineWidth = on ? 2 : 1.5;
              c.stroke();
            }
            if (p.placing || p.paint) continue;
            pushControl(ui, {
              id: key,
              label: m.name,
              rect: {
                x: m.pixel.x - size,
                y: m.pixel.y - size,
                w: size * 2,
                h: size * 2,
              },
              a11y: { role: "button", label: m.name, selected: on },
              action: () => p.select(m.id),
              // Only the selected one moves, so nobody moves a planet by looking round.
              ...grip(
                key,
                frame,
                body,
                on && p.move
                  ? (to, done) => p.move!(m.id, to, done)
                  : undefined,
              ),
              ...(on && p.move ? { cursor: "move" as const } : {}),
            });
          }
          const handles = (p.placing || p.paint ? [] : (p.handles ?? [])).map(
            (h) => {
              const at = project(h);
              if (h.low) at.y += 20;
              signs.push({ x: at.x - 7, y: at.y - 7, w: 14, h: 14 });
              return { h, at };
            },
          );
          writeNames(ui, names, signs, undefined, {
            ...{ x: r.x + 6, y: r.y + 4, w: r.w - 12, h: r.h - 8 },
          });
          // From far away they lie on each other; the first one is the one to move it with.
          const taken: Place[] = [];
          for (const { h, at } of handles) {
            if (taken.some((t) => Math.hypot(t.x - at.x, t.y - at.y) < 14))
              continue;
            taken.push(at);
            const key = `${id}-handle-${h.id}`,
              lit = h.chosen || ui.hover === key;
            c.fillStyle = lit ? palette.text : palette.gold;
            c.strokeStyle = "#04101e";
            c.lineWidth = 2;
            if (h.from) {
              const end = project(h.from),
                far = Math.hypot(end.x - at.x, end.y - at.y) || 1;
              c.save();
              c.strokeStyle = palette.gold;
              c.lineWidth = 1.5;
              c.beginPath();
              c.moveTo(at.x, at.y);
              // Up to the edge of the point, which was drawn before.
              c.lineTo(
                end.x + ((at.x - end.x) / far) * Math.min(7, far),
                end.y + ((at.y - end.y) / far) * Math.min(7, far),
              );
              c.stroke();
              c.restore();
              c.beginPath();
              c.arc(at.x, at.y, 5.5, 0, Math.PI * 2);
              c.fill();
              c.stroke();
            } else {
              c.fillRect(at.x - 5, at.y - 5, 10, 10);
              c.strokeRect(at.x - 5, at.y - 5, 10, 10);
            }
            pushControl(ui, {
              id: key,
              label: h.label,
              rect: { x: at.x - 11, y: at.y - 11, w: 22, h: 22 },
              cursor: "move",
              ...(p.pickHandle ? { action: () => p.pickHandle!(h.id) } : {}),
              ...grip(
                key,
                frame,
                h,
                p.reshape && ((to, done) => p.reshape!(h.id, to, done)),
              ),
            });
          }
          if (p.paint) {
            const brush = p.paint;
            const atWorld = (px: number, py: number) => {
              const [wx, wy] = frame.place(px, py);
              return { x: wx, y: wy };
            };
            pushControl(ui, {
              id: `${id}-paint`,
              label: brush.label,
              rect: r,
              cursor: "crosshair",
              press: () => {
                const pt = ui.pointerPosition();
                brush.stroke(atWorld(pt.x, pt.y), "start");
              },
              drag: () => {
                const pt = ui.pointerPosition();
                brush.stroke(atWorld(pt.x, pt.y), "move");
              },
              drop: (x, y) => brush.stroke(atWorld(x, y), "end"),
              action: (at) => {
                const pt = at ?? ui.pointerPosition();
                brush.stroke(atWorld(pt.x, pt.y), "end");
              },
            });
            const { x, y } = ui.pointerPosition();
            if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) {
              const pr = Math.max(
                8,
                Math.min(2000, brush.radiusM / frame.camera.scale),
              );
              c.save();
              c.beginPath();
              if (brush.op === "erase") c.setLineDash([6, 4]);
              c.arc(x, y, pr, 0, Math.PI * 2);
              c.strokeStyle =
                brush.op === "erase"
                  ? "#d95757"
                  : brush.op === "density"
                    ? "#4fd1c5"
                    : palette.gold;
              c.lineWidth = 1.8;
              c.stroke();
              c.fillStyle = alpha(
                brush.op === "erase"
                  ? "#d95757"
                  : brush.op === "density"
                    ? "#4fd1c5"
                    : palette.gold,
                0.1,
              );
              c.fill();
              c.restore();
            }
          } else if (p.placing) {
            const { x, y } = ui.pointerPosition();
            if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) {
              c.strokeStyle = palette.gold;
              c.lineWidth = 1.5;
              c.beginPath();
              c.arc(x, y, 14, 0, Math.PI * 2);
              c.moveTo(x - 22, y);
              c.lineTo(x + 22, y);
              c.moveTo(x, y - 22);
              c.lineTo(x, y + 22);
              c.stroke();
            }
          }
        },
      },
    );
    head(all, p);
  };
  /** Name of the map, tools and the way to the live world, over the map. */
  const head = (r: Rect, p: DeveloperSystemProps) => {
    const bar = { ...r, h: BAR };
    drawPlate(ui, bar, { opacity: 0.95 });
    ui.panels.push(bar);
    let right = bar.x + bar.w - 6;
    if (p.live) {
      const w = Math.ceil(textWidth(ui, p.live.label, 15)) + 64;
      right -= w;
      drawButton(
        ui,
        id + "-live",
        p.live.label,
        { x: right, y: bar.y + 6, w, h: 32 },
        p.live.run,
        {
          ...{ variant: "primary", icon: "upload" },
          disabled: p.live.blocked !== undefined,
        },
      );
      right -= 8;
    }
    const name = Math.min(
      Math.max(textWidth(ui, p.title, 15), textWidth(ui, p.detail, 12)) + 8,
      (right - bar.x) * 0.38,
    );
    drawText(ui, p.title, bar.x + 12, bar.y + 6, { size: 15, width: name });
    drawText(ui, p.detail, bar.x + 12, bar.y + 25, {
      ...{ size: 12, color: palette.muted, width: name },
    });
    const x = bar.x + 12 + name + 8;
    drawToolbar(
      ui,
      id + "-tools",
      { x, y: bar.y + 6, w: Math.max(0, right - x), h: 32 },
      p.tools,
      { frame: false },
    );
    const said = p.paint?.label ?? p.placing?.label ?? p.live?.blocked;
    if (!said) return;
    const text = clampLines(ui, said, r.w - 60, 1, 14).lines[0] ?? "",
      w = textWidth(ui, text, 14) + 44,
      // Under the tips of the tools: the one just pressed still shows its own.
      note = { x: r.x + (r.w - w) / 2, y: bar.y + BAR + 48, w, h: 30 };
    drawPlate(ui, note, { opacity: 0.95 });
    drawIcon(
      ui,
      { x: note.x + 10, y: note.y + 7, w: 16, h: 16 },
      p.paint ? "edit" : p.placing ? "locate" : "info",
      { color: palette.gold },
    );
    drawText(ui, text, note.x + 32, note.y + 7, { size: 14 });
  };
  return {
    outliner,
    fit: view.fit,
    /** Shows a place so that this much around it is on the picture. */
    focus(at: Place, reachM: number) {
      const w = last ? Math.min(last.rect.w, last.rect.h) : 600;
      view.focus([at.x, at.y], (reachM * 2) / Math.max(200, w));
    },
    /** The middle of what is seen, and metres to its edge. */
    middle: () =>
      last && {
        ...{ x: last.camera.x, y: last.camera.y },
        reachM: (Math.min(last.rect.w, last.rect.h) / 2) * last.camera.scale,
      },
    draw(r: Rect, p: DeveloperSystemProps) {
      const at = systemLayout(r, !!p.form);
      if (at.outliner) {
        ui.panels.push(at.outliner);
        outliner.draw(at.outliner, p.outliner);
      }
      if (p.world) head(at.map, p);
      else drawMap(at.map, p);
      if (!at.form || !p.form) return;
      const { title, detail, icon, close, tools, groups } = p.form,
        body = drawDeveloperPanel(ui, id + "-form", at.form, {
          ...{ title, detail, icon, close },
        });
      ui.panels.push(at.form);
      let { y } = body;
      if (tools.length) {
        drawToolbar(
          ui,
          id + "-form-tools",
          { x: body.x, y, w: body.w, h: 32 },
          tools,
          { frame: false },
        );
        y += 40;
      }
      grid.draw(
        { x: body.x - 4, y, w: body.w + 8, h: body.y + body.h - y },
        { groups },
      );
    },
  };
}
export type DeveloperSystemView = ReturnType<typeof createDeveloperSystem>;
