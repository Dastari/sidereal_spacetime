import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI, GridNavigation } from "../../toolkit";
import { createDrag } from "./drag";
import {
  clamp,
  isEnter,
  isSpace,
  keyboardOnly,
  ownsKeyboard,
  prefersReducedMotion,
  pushControl,
  targetSize,
} from "./interaction";
import {
  alpha,
  boxText,
  colors,
  drawGlyph,
  drawGlyphButton,
  drawItemSurface,
  drawSpinner,
  drawStatusMessage,
  framePath,
  hairline,
  textWidth,
  toneColor,
  type CollectionStatus,
  type DataTone,
} from "./paint";
import { drawGlassFocusRing } from "../../glass-focus";
import { createScrollArea } from "./scroll-area";
import { clockText, dayOf } from "./time-text";

export interface ScheduleLane {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly tone?: DataTone;
  /** Takes no work, such as an offline machine. */
  readonly disabled?: boolean;
}
export interface ScheduleTask {
  readonly id: string;
  readonly lane: string;
  /** Milliseconds. The end is exclusive. */
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly detail?: string;
  readonly tone?: DataTone;
  /** Done so far, 0 to 1. */
  readonly progress?: number;
  readonly locked?: boolean;
  readonly pending?: boolean;
  /** Why this task needs attention. */
  readonly problem?: string;
}
export interface ScheduleBlock {
  readonly start: number;
  readonly end: number;
  readonly label?: string;
  /** All lanes when missing. */
  readonly lane?: string;
}
export type ScheduleChange = Pick<
  ScheduleTask,
  "id" | "lane" | "start" | "end"
>;
export interface SchedulerProps {
  readonly lanes: readonly ScheduleLane[];
  /** Pass a new array when tasks change. */
  readonly tasks: readonly ScheduleTask[];
  /** Range that can be scrolled through. */
  readonly from: number;
  readonly to: number;
  readonly now?: number;
  readonly blocks?: readonly ScheduleBlock[];
  /** Moves and resizes land on multiples of this. Five minutes by default. */
  readonly snap?: number;
  readonly selected?: string;
  readonly onSelect?: (id: string) => void;
  readonly onOpen?: (task: ScheduleTask) => void;
  /** Without this the plan is read-only. */
  readonly onChange?: (change: ScheduleChange) => void;
  /** False, or a reason, refuses a change. Blocks are checked already. */
  readonly canPlace?: (change: ScheduleChange) => boolean | string;
  readonly formatTime?: (at: number) => string;
  readonly status?: CollectionStatus;
}

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
const steps = [
  1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080,
].map((m) => m * MINUTE);

/** Overlapping tasks share a lane on rows of their own. */
export function packLane(tasks: readonly ScheduleTask[]) {
  const ends: number[] = [];
  const rows = new Map<string, number>();
  for (const task of [...tasks].sort(
    (a, b) => a.start - b.start || b.end - a.end,
  )) {
    let row = ends.findIndex((end) => end <= task.start);
    if (row < 0) row = ends.length;
    ends[row] = task.end;
    rows.set(task.id, row);
  }
  return { rows, count: Math.max(1, ends.length) };
}

const AXIS = 30,
  BAR = 32,
  PAD = 6;
type Mode = "move" | "start" | "end";
interface Grab {
  readonly task: ScheduleTask;
  readonly mode: Mode;
  /** Pointer time and task start when it was picked up. */
  readonly at: number;
}

/** Tasks on a time axis, one lane per machine or crew member. */
export function createScheduler(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const area = createScrollArea(ui, id, {
    axis: "both",
    label: options.label,
    reducedMotion: options.reducedMotion ?? prefersReducedMotion,
    shade: false,
  });
  const focusId = `${id}-tasks`;
  /** Pixels per millisecond. */
  let scale = 0;
  let cursor = "";
  let lifted: { from: ScheduleTask; now: ScheduleChange } | undefined;
  let message: string | undefined;
  let preview: { change: ScheduleChange; refused?: string } | undefined;
  let latest: SchedulerProps | undefined;
  let laneTops: { lane: ScheduleLane; y: number; h: number }[] = [];
  let reveal: string | undefined;
  let first = true;
  let cache:
    | {
        tasks: unknown;
        lanes: unknown;
        by: Map<
          string,
          { tasks: ScheduleTask[]; rows: Map<string, number>; count: number }
        >;
        order: ScheduleTask[];
      }
    | undefined;
  const drag = createDrag<Grab>(ui, { area });

  const snapTo = (p: SchedulerProps, at: number) => {
    const snap = p.snap ?? 5 * MINUTE;
    return p.from + Math.round((at - p.from) / snap) * snap;
  };
  const timeAtPointer = (p: SchedulerProps) =>
    p.from + (ui.pointerPosition().x - area.viewport.x + area.x) / scale;
  const refusal = (p: SchedulerProps, change: ScheduleChange) => {
    const lane = p.lanes.find((l) => l.id === change.lane);
    if (!lane) return "No lane here";
    if (lane.disabled) return `${lane.label} takes no work`;
    if (change.start < p.from || change.end > p.to) return "Outside the plan";
    const block = p.blocks?.find(
      (b) =>
        (!b.lane || b.lane === change.lane) &&
        b.start < change.end &&
        b.end > change.start,
    );
    if (block) return block.label ?? "Blocked";
    const answer = p.canPlace?.(change) ?? true;
    return answer === true
      ? undefined
      : answer === false
        ? "Not possible"
        : answer;
  };
  const same = (a: ScheduleChange, b: ScheduleChange) =>
    a.lane === b.lane && a.start === b.start && a.end === b.end;
  const zoom = (by: number, anchorX?: number) => {
    const p = latest;
    if (!p) return;
    const v = area.viewport,
      x = anchorX ?? v.w / 2;
    const at = (area.x + x) / scale;
    scale = clamp(scale * by, v.w / (p.to - p.from), 160 / (5 * MINUTE));
    pendingX = at * scale - x;
    ui.invalidate();
  };
  /** Applied once the wider content is known. */
  let pendingX: number | undefined;
  const boxOf = (p: SchedulerProps, change: ScheduleChange, row = 0): Rect => {
    const lane = laneTops.find((l) => l.lane.id === change.lane);
    return {
      x: (change.start - p.from) * scale,
      y: (lane?.y ?? 0) + PAD + row * (BAR + 4),
      w: Math.max(6, (change.end - change.start) * scale),
      h: BAR,
    };
  };
  const rowOf = (task: ScheduleTask) =>
    cache?.by.get(task.lane)?.rows.get(task.id) ?? 0;

  const grabChange = (p: SchedulerProps, grab: Grab): ScheduleChange => {
    const { task, mode } = grab,
      moved = timeAtPointer(p) - grab.at,
      snap = p.snap ?? 5 * MINUTE;
    if (mode === "start")
      return {
        ...pick(task),
        start: Math.min(snapTo(p, task.start + moved), task.end - snap),
      };
    if (mode === "end")
      return {
        ...pick(task),
        end: Math.max(snapTo(p, task.end + moved), task.start + snap),
      };
    const y = ui.pointerPosition().y - area.viewport.y + area.y;
    const lane =
      laneTops.find((l) => y >= l.y && y < l.y + l.h)?.lane.id ?? task.lane;
    const start = snapTo(p, task.start + moved);
    return { id: task.id, lane, start, end: start + task.end - task.start };
  };
  const pick = ({ id: taskId, lane, start, end }: ScheduleTask) => ({
    id: taskId,
    lane,
    start,
    end,
  });

  const key = (e: CanvasKey): boolean => {
    const p = latest;
    if (!p || !cache) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const typed = ownsKeyboard(ui);
    if (typed && (e.key === "+" || e.key === "=")) return (zoom(1.5), true);
    if (typed && e.key === "-") return (zoom(1 / 1.5), true);
    const task = cache.order.find((t) => t.id === cursor);
    if (!task) return false;
    const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0,
      dy = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const snap = p.snap ?? 5 * MINUTE;
    if (lifted) {
      let next = lifted.now;
      if (dx && e.shiftKey)
        next = {
          ...next,
          end: Math.max(next.start + snap, next.end + dx * snap),
        };
      else if (dx)
        next = {
          ...next,
          start: next.start + dx * snap,
          end: next.end + dx * snap,
        };
      else if (dy) {
        const i = p.lanes.findIndex((l) => l.id === next.lane);
        next = {
          ...next,
          lane: p.lanes[clamp(i + dy, 0, p.lanes.length - 1)].id,
        };
      } else if (e.key === "Escape") {
        lifted = undefined;
        message = undefined;
        return true;
      } else if ((isSpace(e) || isEnter(e)) && !e.repeat) {
        const why = refusal(p, next);
        if (why) {
          message = why;
          return true;
        }
        if (!same(next, lifted.from)) p.onChange?.(next);
        lifted = undefined;
        message = undefined;
        return true;
      }
      lifted = { ...lifted, now: next };
      message = refusal(p, next);
      area.scrollIntoView(boxOf(p, next), 24);
      return true;
    }
    const lane = cache.by.get(task.lane)!.tasks;
    let to: ScheduleTask | undefined;
    if (dx) to = lane[lane.indexOf(task) + dx];
    else if (dy) {
      const middle = (task.start + task.end) / 2;
      let i = p.lanes.findIndex((l) => l.id === task.lane) + dy;
      for (; !to && i >= 0 && i < p.lanes.length; i += dy)
        for (const t of cache.by.get(p.lanes[i].id)?.tasks ?? [])
          if (
            !to ||
            Math.abs((t.start + t.end) / 2 - middle) <
              Math.abs((to.start + to.end) / 2 - middle)
          )
            to = t;
    } else if (e.key === "Home") to = cache.order[0];
    else if (e.key === "End") to = cache.order.at(-1);
    else if (typed && isSpace(e)) {
      if (e.repeat) return true;
      if (p.onChange && !task.locked && !task.pending) {
        lifted = { from: task, now: pick(task) };
        message = undefined;
      } else p.onSelect?.(task.id);
      return true;
    } else if (typed && isEnter(e)) {
      if (e.repeat) return true;
      p.onSelect?.(task.id);
      p.onOpen?.(task);
      return true;
    } else return false;
    ui.keyboard = true;
    ui.focus = focusId;
    if (to) {
      cursor = to.id;
      area.scrollIntoView(boxOf(p, to, rowOf(to)), 24);
    }
    return true;
  };
  const grid: GridNavigation = {
    hint: "",
    enter: () => {
      ui.focus = focusId;
      reveal = cursor;
    },
    key: () => false,
  };

  function drawBar(
    p: SchedulerProps,
    task: ScheduleTask,
    r: Rect,
    clip: Rect,
    ghost = false,
    refused = false,
  ) {
    const c = ui.ctx,
      barId = `${id}:${task.id}`;
    const tone = refused
      ? colors.danger
      : toneColor(task.problem ? "warning" : (task.tone ?? "primary"));
    const selected = p.selected === task.id,
      hovered = ui.hover === barId || ui.hover.startsWith(`${barId}/`);
    c.save();
    if (!ghost && preview?.change.id === task.id) c.globalAlpha = 0.35;
    framePath(ui, r, 0.5, 6);
    c.fillStyle = colors.panel;
    c.fill();
    c.fillStyle = alpha(tone, selected ? 0.36 : hovered || ghost ? 0.28 : 0.18);
    c.fill();
    if (task.progress !== undefined) {
      c.save();
      c.clip();
      c.fillStyle = alpha(tone, 0.3);
      c.fillRect(r.x, r.y, r.w * clamp(task.progress, 0, 1), r.h);
      c.fillStyle = tone;
      c.fillRect(r.x, r.y + r.h - 3, r.w * clamp(task.progress, 0, 1), 3);
      c.restore();
      framePath(ui, r, 0.5, 6);
    }
    c.lineWidth = selected || ghost ? 1.5 : 1;
    c.strokeStyle = alpha(tone, selected || hovered || ghost ? 1 : 0.65);
    if (task.locked) c.setLineDash([4, 3]);
    if (selected) {
      c.shadowColor = tone;
      c.shadowBlur = 5;
    }
    c.stroke();
    c.restore();
    if (!ghost && cursor === task.id && ui.focus === focusId && ui.keyboard)
      drawGlassFocusRing(ui, r, { inset: 0 });
    // The label stays readable while the start is scrolled away.
    let x = Math.max(r.x, clip.x) + 8;
    const right = Math.min(r.x + r.w, clip.x + clip.w) - 6;
    const icon = task.problem ? "warning" : task.locked ? "lock" : undefined;
    if (icon && right - x > 22) {
      drawGlyph(ui, { x, y: r.y, w: 13, h: r.h }, icon, tone);
      x += 18;
    }
    if (task.pending && right - x > 22) {
      drawSpinner(ui, x, r.y + (r.h - 14) / 2, 14);
      x += 20;
    }
    // Below about three letters a name says nothing; the tooltip has it.
    if (right - x > 28) {
      const lw = Math.min(right - x, textWidth(ui, task.label, 14) + 1);
      boxText(ui, task.label, { x, y: r.y, w: lw, h: r.h - 1 }, 14);
      if (task.detail && right - x - lw > 40)
        boxText(
          ui,
          task.detail,
          { x: x + lw + 8, y: r.y, w: right - x - lw - 8, h: r.h - 1 },
          13,
          colors.textSecondary,
        );
    }
  }

  function draw(r: Rect, p: SchedulerProps) {
    latest = p;
    if (p.status) {
      lifted = undefined;
      drawStatusMessage(ui, id, r, p.status);
      return;
    }
    const format = p.formatTime ?? clockText;
    if (cache?.tasks !== p.tasks || cache.lanes !== p.lanes) {
      const by = new Map<string, ScheduleTask[]>(
        p.lanes.map((l) => [l.id, []]),
      );
      for (const task of p.tasks) by.get(task.lane)?.push(task);
      const packed = new Map(
        [...by].map(([lane, tasks]) => {
          tasks.sort((a, b) => a.start - b.start);
          return [lane, { tasks, ...packLane(tasks) }];
        }),
      );
      cache = {
        tasks: p.tasks,
        lanes: p.lanes,
        by: packed,
        order: p.lanes.flatMap((l) => packed.get(l.id)!.tasks),
      };
      if (!cache.order.some((t) => t.id === cursor))
        cursor = cache.order[0]?.id ?? "";
    }
    if (lifted && ui.focus !== focusId) lifted = message = undefined;
    const c = ui.ctx;
    const barH = targetSize(ui, 28);
    const labelW = clamp(r.w * 0.24, 76, 170);

    // Toolbar: what is lifted or selected, then the view controls.
    const task =
      cache.order.find((t) => t.id === (lifted?.from.id ?? p.selected)) ??
      undefined;
    const buttons = [
      ["out", "minus", "Zoom out", () => zoom(1 / 1.5)],
      ["in", "plus", "Zoom in", () => zoom(1.5)],
      [
        "fit",
        "fit",
        "Show the whole plan",
        () => {
          scale = 0;
        },
      ],
      ...(p.now === undefined
        ? []
        : [
            [
              "now",
              "clock",
              "Go to now",
              () =>
                area.scrollTo(
                  { x: (p.now! - p.from) * scale - area.viewport.w / 3 },
                  true,
                ),
            ] as const,
          ]),
    ] as const;
    const toolsW = buttons.length * (barH + 3);
    buttons.forEach(([name, glyph, label, run], i) =>
      drawGlyphButton(
        ui,
        `${id}-${name}`,
        glyph,
        label,
        {
          x: r.x + r.w - toolsW + i * (barH + 3) + 3,
          y: r.y,
          w: barH,
          h: barH,
        },
        run,
        { framed: true },
      ),
    );
    const shownChange = lifted?.now ?? task;
    if (task && shownChange)
      boxText(
        ui,
        message ??
          `${task.label}  ${format(shownChange.start)} to ${format(shownChange.end)}`,
        { x: r.x + 2, y: r.y, w: r.w - toolsW - 10, h: barH },
        14,
        message ? colors.danger : colors.textSecondary,
      );

    const top = r.y + barH + 6;
    const box = {
      x: r.x + labelW,
      y: top + AXIS,
      w: r.w - labelW,
      h: r.h - barH - 6 - AXIS,
    };
    if (box.w <= 0 || box.h <= 0) return;
    const least = box.w / Math.max(1, p.to - p.from);
    if (!scale) scale = least;
    scale = Math.max(scale, least);
    let height = 0;
    laneTops = p.lanes.map((lane) => {
      const h = cache!.by.get(lane.id)!.count * (BAR + 4) - 4 + PAD * 2 + 1;
      const at = { lane, y: height, h };
      height += h;
      return at;
    });
    const size = { w: (p.to - p.from) * scale, h: height };
    if (pendingX !== undefined || reveal !== undefined || first) {
      area.draw(box, () => {}, size);
      if (pendingX !== undefined) area.scrollTo({ x: pendingX });
      const target = cache.order.find((t) => t.id === reveal);
      if (target) area.scrollIntoView(boxOf(p, target, rowOf(target)), 24);
      if (first && p.now !== undefined)
        area.scrollTo({ x: (p.now - p.from) * scale - box.w / 3 });
      pendingX = reveal = undefined;
      first = false;
    }
    preview = undefined;
    if (drag.active) {
      const change = grabChange(p, drag.active.payload);
      const refused = same(change, drag.active.payload.task)
        ? undefined
        : refusal(p, change);
      preview = { change, refused };
      drag.over = { key: change.lane, place: "inside", refused };
    } else if (lifted) preview = { change: lifted.now, refused: message };

    // Ticks: the finest step that leaves room for its labels.
    const step = steps.find((s) => s * scale >= 64) ?? steps.at(-1)!;
    const origin = dayOf(p.from);

    area.draw(
      box,
      (view) => {
        const v = view.viewport;
        const timeAt = (x: number) => p.from + (x - view.x) / scale;
        const xAt = (t: number) => view.x + (t - p.from) * scale;
        const t0 = timeAt(v.x),
          t1 = timeAt(v.x + v.w);
        const visible = laneTops.filter(
          (l) => view.y + l.y < v.y + v.h && view.y + l.y + l.h > v.y,
        );
        for (const { lane, y, h } of visible) {
          const ly = view.y + y;
          if (lane.disabled) {
            c.fillStyle = alpha(colors.input, 0.65);
            c.fillRect(v.x, ly, v.w, h);
          } else if (preview?.change.lane === lane.id) {
            c.fillStyle = alpha(
              preview.refused ? colors.danger : colors.primary,
              0.08,
            );
            c.fillRect(v.x, ly, v.w, h);
          }
          hairline(ui, v.x, ly + h - 1, v.w);
        }
        c.fillStyle = alpha(colors.border, 0.2);
        for (
          let t = origin + Math.ceil((t0 - origin) / step) * step;
          t <= t1;
          t += step
        )
          c.fillRect(Math.round(xAt(t)), v.y, 1, v.h);
        for (const block of p.blocks ?? []) {
          if (block.end < t0 || block.start > t1) continue;
          const lane = block.lane
            ? laneTops.find((l) => l.lane.id === block.lane)
            : { y: 0, h: height };
          if (!lane) continue;
          const at = {
            x: Math.max(v.x, xAt(block.start)),
            y: view.y + lane.y,
            w: 0,
            h: lane.h,
          };
          at.w = Math.min(v.x + v.w, xAt(block.end)) - at.x;
          c.save();
          c.beginPath();
          c.rect(at.x, Math.max(v.y, at.y), at.w, Math.min(v.h, at.h));
          c.clip();
          c.fillStyle = alpha(colors.input, 0.6);
          c.fillRect(at.x, at.y, at.w, at.h);
          c.strokeStyle = alpha(colors.textMuted, 0.3);
          c.lineWidth = 1;
          c.beginPath();
          for (let x = at.x - (at.x % 9) - at.h; x < at.x + at.w; x += 9) {
            c.moveTo(x, at.y + at.h);
            c.lineTo(x + at.h, at.y);
          }
          c.stroke();
          if (block.label)
            boxText(
              ui,
              block.label,
              {
                x: at.x + 8,
                y: Math.max(v.y, at.y),
                w: at.w - 12,
                h: Math.min(24, at.h),
              },
              12,
              colors.textMuted,
            );
          c.restore();
        }
        if (p.now !== undefined && p.now >= t0 && p.now <= t1) {
          c.fillStyle = colors.warning;
          c.fillRect(Math.round(xAt(p.now)) - 1, v.y, 2, v.h);
        }
        const at = cache!.order.find((t) => t.id === cursor);
        if (at) {
          const lane = p.lanes.find((l) => l.id === at.lane)!;
          const shown = lifted?.now ?? at;
          ui.hits.push({
            id: focusId,
            grid,
            rect: keyboardOnly(v),
            label: at.label,
            key,
            action: () => {},
            a11y: {
              role: "option",
              label: at.label,
              selected: p.selected === at.id,
              pending: at.pending,
              valueText: lifted ? "lifted" : undefined,
              description: [
                p.lanes.find((l) => l.id === shown.lane)?.label ?? lane.label,
                `${format(shown.start)} to ${format(shown.end)}`,
                message ?? at.problem,
                at.progress === undefined
                  ? ""
                  : `${Math.round(at.progress * 100)}% done`,
              ]
                .filter(Boolean)
                .join(". "),
              position: {
                index: cache!.order.indexOf(at),
                total: cache!.order.length,
              },
            },
          });
          grid.hint = lifted
            ? "Arrow keys move it. Shift and Left or Right change its length. Space drops it. Escape puts it back"
            : "Arrow keys move. Enter selects" +
              (p.onChange ? ". Space lifts the task" : "");
        }
        for (const { lane } of visible) {
          const entry = cache!.by.get(lane.id)!;
          for (const t of entry.tasks) {
            if (t.start >= t1) break;
            if (t.end <= t0) continue;
            const b = boxOf(p, t, entry.rows.get(t.id));
            const at = { ...b, x: b.x + view.x, y: b.y + view.y };
            const barId = `${id}:${t.id}`;
            const editable = !!p.onChange && !t.locked && !t.pending;
            const attach = (
              hit: Parameters<typeof drag.attach>[0],
              mode: Mode,
            ) =>
              editable &&
              drag.attach(hit, {
                payload: () => ({ task: t, mode, at: grabbedAt }),
                label: () => {
                  const change = preview?.change ?? t;
                  return `${format(change.start)} to ${format(change.end)}`;
                },
                area: mode === "move" ? area : undefined,
                drop: (grab) => {
                  const change = grabChange(latest!, grab);
                  if (!same(change, t) && !refusal(latest!, change))
                    latest!.onChange!(change);
                },
              });
            const choose = () => {
              cursor = t.id;
              ui.focus = focusId;
              grabbedAt = timeAtPointer(p);
            };
            const hit = pushControl(ui, {
              id: barId,
              label: t.label,
              rect: at,
              skipTab: true,
              key,
              press: choose,
              action: () => {
                ui.focus = focusId;
                if (p.selected === t.id) p.onOpen?.(t);
                p.onSelect?.(t.id);
              },
            });
            attach(hit, "move");
            drawBar(p, t, at, v);
            // Handles are kept off bars too short to also be moved.
            if (
              editable &&
              at.w > 40 &&
              (ui.hover.startsWith(barId) || p.selected === t.id)
            )
              for (const mode of ["start", "end"] as const) {
                const handle = {
                  x: mode === "start" ? at.x : at.x + at.w - 9,
                  y: at.y,
                  w: 9,
                  h: at.h,
                };
                c.fillStyle = colors.primary;
                c.fillRect(
                  mode === "start" ? handle.x + 3 : handle.x + 4,
                  at.y + 9,
                  2,
                  at.h - 18,
                );
                attach(
                  pushControl(ui, {
                    id: `${barId}/${mode}`,
                    label: `Change ${mode} of ${t.label}`,
                    rect: handle,
                    skipTab: true,
                    key,
                    press: choose,
                  }),
                  mode,
                );
              }
          }
        }
        if (preview) {
          const t = cache!.order.find((x) => x.id === preview!.change.id);
          if (t) {
            const b = boxOf(
              p,
              preview.change,
              preview.change.lane === t.lane ? rowOf(t) : 0,
            );
            drawBar(
              p,
              t,
              { ...b, x: b.x + view.x, y: b.y + view.y },
              v,
              true,
              !!preview.refused,
            );
          }
        }
      },
      size,
    );

    // Lane names and the axis scroll with the content along one direction.
    const v = area.viewport;
    ui.scrollRegion({ x: r.x, y: v.y, w: labelW, h: v.h }, () => {
      ui.hits.push({
        id: `${id}-lanes`,
        label: options.label,
        rect: { x: r.x, y: v.y, w: labelW, h: v.h },
        skipTab: true,
        a11y: { role: "region", label: options.label },
        action: () => {},
        wheel: (dy) => area.scrollBy(0, dy),
      });
      for (const { lane, y, h } of laneTops) {
        const ly = v.y - area.y + y;
        if (ly > v.y + v.h || ly + h < v.y) continue;
        if (preview?.change.lane === lane.id)
          drawItemSurface(
            ui,
            { x: r.x, y: ly + 1, w: labelW - 4, h: h - 3 },
            { selected: true },
          );
        const off = lane.disabled;
        c.fillStyle = toneColor(off ? "muted" : (lane.tone ?? "primary"));
        c.fillRect(r.x + 3, ly + 10, 3, 24);
        boxText(
          ui,
          lane.label,
          {
            x: r.x + 12,
            y: ly + (lane.detail ? 6 : 0),
            w: labelW - 20,
            h: lane.detail ? 18 : 44,
          },
          15,
          off ? colors.textMuted : colors.text,
        );
        if (lane.detail)
          boxText(
            ui,
            lane.detail,
            { x: r.x + 12, y: ly + 23, w: labelW - 20, h: 16 },
            12,
            off ? colors.textMuted : colors.textSecondary,
          );
        hairline(ui, r.x, ly + h - 1, labelW);
      }
    });
    c.save();
    c.beginPath();
    c.rect(v.x, top, v.w, AXIS);
    c.clip();
    const xAt = (t: number) => v.x - area.x + (t - p.from) * scale;
    const from = p.from + area.x / scale,
      to = p.from + (area.x + v.w) / scale;
    const showNow = p.now !== undefined && p.now >= from && p.now <= to,
      nowLabel = showNow ? format(p.now!) : "",
      nowW = textWidth(ui, nowLabel, 12) + 12,
      nowX = showNow ? clamp(xAt(p.now!) - nowW / 2, v.x, v.x + v.w - nowW) : 0;
    for (
      let t = origin + Math.floor((from - origin) / step) * step;
      t <= to;
      t += step
    ) {
      const x = xAt(t),
        midnight = (t - origin) % DAY === 0;
      const label =
        midnight && step >= HOUR && t !== origin
          ? new Date(t).toLocaleDateString(undefined, {
              weekday: "short",
              day: "numeric",
            })
          : format(t);
      // The current time takes the place of a mark it would cover.
      if (
        !showNow ||
        x + 4 > nowX + nowW ||
        x + 6 + textWidth(ui, label, 12) < nowX
      )
        ui.text(
          label,
          x + 4,
          top + 9,
          12,
          midnight ? colors.text : colors.textMuted,
          step * scale - 6,
        );
      c.fillStyle = alpha(colors.border, 0.5);
      c.fillRect(Math.round(x), top + 8, 1, AXIS - 8);
    }
    if (showNow) {
      const at = { x: nowX, y: top + 5, w: nowW, h: 19 };
      framePath(ui, at, 0.5, 4);
      c.fillStyle = colors.warning;
      c.fill();
      boxText(ui, nowLabel, at, 12, colors.input, "center");
    }
    c.restore();
    c.fillStyle = alpha(colors.border, 0.6);
    c.fillRect(r.x, box.y - 1, r.w, 1);
    if (!p.lanes.length)
      drawStatusMessage(ui, id, box, { kind: "empty", title: "No lanes" });
    drag.draw();
  }
  let grabbedAt = 0;

  return {
    draw,
    area,
    zoom,
    focusId,
    get cursor() {
      return cursor;
    },
    get lifted() {
      return lifted?.now;
    },
    focus(task?: string) {
      if (task) cursor = reveal = task;
      ui.focus = focusId;
      ui.invalidate();
    },
  };
}
