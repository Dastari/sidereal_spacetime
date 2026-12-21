import { uiTheme } from "@sidereal/ui/theme";
import {
  drawGlassMedia,
  resolveGlassMediaStatus,
  type GlassMediaSource,
} from "../../glass-media";
import { contains, type Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawButton, drawIconButton } from "./button";
import { drawIcon } from "./icon";
import { aspectRect } from "./layout";
import { drawLoading, drawSkeleton } from "./loading";
import { alpha, chamfer, drawText, textWidth } from "./text";

const { colors, surface } = uiTheme;

/** Picture in a chamfered frame. Its box is the same while loading, after an
 * error and once shown, so nothing around it moves. */
export function drawImage(
  ui: CanvasUI,
  id: string,
  r: Rect,
  source: GlassMediaSource,
  options: {
    /** Width over height. */
    readonly ratio?: number;
    readonly caption?: string;
    readonly retry?: () => void;
    readonly press?: () => void;
  } = {},
) {
  const box = options.ratio ? aspectRect(r, options.ratio, 0.5, 0) : r;
  const status = resolveGlassMediaStatus(source);
  const c = ui.ctx;
  c.save();
  chamfer(ui, box, 8);
  c.fillStyle = surface.inset;
  c.fill();
  c.save();
  c.clip();
  if (status === "ready") drawGlassMedia(ui, box, source);
  else if (status === "pending") {
    drawLoading(ui, box, { label: source.statusLabel });
  } else {
    const s = Math.min(30, box.h * 0.3);
    const label =
      source.statusLabel ??
      (status === "error" ? "Image did not load" : "No image");
    const button = status === "error" && options.retry && box.h >= 110;
    const top = box.y + (box.h - s - 24 - (button ? 40 : 0)) / 2;
    drawIcon(
      ui,
      { x: box.x + (box.w - s) / 2, y: top, w: s, h: s },
      status === "error" ? "warning" : "image",
      { color: status === "error" ? colors.danger : colors.textMuted },
    );
    drawText(ui, label, box.x + box.w / 2, top + s + 8, {
      size: 14,
      color: palette.muted,
      align: "center",
      width: box.w - 16,
    });
    if (button)
      drawButton(
        ui,
        id + "-retry",
        "Retry",
        { x: box.x + box.w / 2 - 44, y: top + s + 32, w: 88, h: 30 },
        options.retry!,
      );
  }
  if (options.caption && status === "ready") {
    const shade = c.createLinearGradient(
      0,
      box.y + box.h - 44,
      0,
      box.y + box.h,
    );
    shade.addColorStop(0, alpha(surface.scrim, 0));
    shade.addColorStop(1, alpha(surface.scrim, 0.92));
    c.fillStyle = shade;
    c.fillRect(box.x, box.y + box.h - 44, box.w, 44);
    drawText(ui, options.caption, box.x + 12, box.y + box.h - 23, {
      size: 14,
      width: box.w - 24,
    });
  }
  c.restore();
  const active = options.press && (ui.hover === id || ui.focus === id);
  chamfer(ui, box, 8);
  c.strokeStyle = active ? palette.blue : alpha(palette.line, 0.8);
  c.lineWidth = active ? 2 : 1;
  c.stroke();
  c.restore();
  if (options.press && status === "ready")
    ui.hits.push({
      id,
      rect: box,
      label: source.alt ?? options.caption ?? "Image",
      action: options.press,
    });
  return box;
}

export interface CarouselSlide {
  readonly label: string;
  readonly draw: (r: Rect) => void;
}
/** One slide at a time, by button, indicator, arrow key or swipe. */
export function createCarousel(
  ui: CanvasUI,
  options: { readonly index?: number; readonly playing?: boolean } = {},
) {
  let index = options.index ?? 0,
    playing = options.playing ?? true,
    from = 0,
    movedAt = -Infinity,
    pull = 0,
    shownAt = performance.now();
  return {
    index: () => index,
    draw(
      id: string,
      r: Rect,
      slides: readonly CarouselSlide[],
      props: {
        readonly loop?: boolean;
        /** Milliseconds per slide. Never runs with reduced motion. */
        readonly autoplay?: number;
        readonly onChange?: (index: number) => void;
      } = {},
    ) {
      const n = slides.length;
      if (!n) return;
      index = Math.min(index, n - 1);
      const reduced = ui.still();
      const now = performance.now();
      const go = (next: number) => {
        const target = props.loop
          ? (next + n) % n
          : Math.max(0, Math.min(n - 1, next));
        pull = 0;
        shownAt = performance.now();
        if (target !== index) {
          from = next > index ? 1 : -1;
          movedAt = performance.now();
          index = target;
          props.onChange?.(index);
        }
        ui.invalidate();
      };
      const stage = { ...r, h: r.h - 40 };
      const held =
        contains(r, ui.pointerPosition().x, ui.pointerPosition().y) ||
        ui.focus.startsWith(id);
      const auto = !!props.autoplay && !reduced && n > 1;
      if (auto && playing) {
        if (held) shownAt = now;
        const left = props.autoplay! - (now - shownAt);
        if (left <= 0) go(index + 1 < n || props.loop ? index + 1 : 0);
        else ui.wake(left);
      }
      const t = reduced
        ? 1
        : Math.min(1, (now - movedAt) / uiTheme.motion.slow);
      const ease = 1 - (1 - t) ** 3;
      const offset = from * (1 - ease) * stage.w + pull;
      if (t < 1) ui.fluid = true;
      if (t < 1) ui.invalidate();
      const c = ui.ctx;
      drawFrame(ui, stage);
      ui.hits.push({
        id,
        rect: stage,
        label: `${slides[index].label}, slide ${index + 1} of ${n}`,
        a11y: {
          role: "region",
          label: slides[index].label,
          position: { index, total: n },
        },
        action: () => {},
        drag: (dx) => {
          pull += dx;
          ui.invalidate();
        },
        drop: () => {
          const by = pull;
          if (Math.abs(by) > stage.w * 0.18) go(index + (by < 0 ? 1 : -1));
          else pull = 0;
          ui.invalidate();
        },
        cancel: () => {
          pull = 0;
        },
        key: ({ key }) => {
          if (key === "ArrowRight") go(index + 1);
          else if (key === "ArrowLeft") go(index - 1);
          else if (key === "Home") go(0);
          else if (key === "End") go(n - 1);
          else return false;
          return true;
        },
      });
      ui.scrollRegion(stage, () => {
        c.save();
        chamfer(ui, stage, 10);
        c.clip();
        slides[index].draw({ ...stage, x: stage.x + offset });
        const side = offset > 0 ? -1 : 1;
        const beside = props.loop ? (index + side + n) % n : index + side;
        if (Math.abs(offset) > 0.5 && slides[beside]) {
          const start = ui.hits.length;
          slides[beside].draw({
            ...stage,
            x: stage.x + offset + side * stage.w,
          });
          // Only the current slide takes input.
          ui.hits.length = start;
        }
        c.restore();
      });
      const bar = { x: r.x, y: r.y + r.h - 32, w: r.w, h: 32 };
      const last = index === n - 1;
      drawIconButton(
        ui,
        id + "-previous",
        "chevron-left",
        "Previous",
        { x: bar.x, y: bar.y, w: 36, h: 32 },
        () => go(index - 1),
        { disabled: !props.loop && index === 0, quiet: true },
      );
      drawIconButton(
        ui,
        id + "-next",
        "chevron-right",
        "Next",
        { x: bar.x + 40, y: bar.y, w: 36, h: 32 },
        () => go(index + 1),
        { disabled: !props.loop && last, quiet: true },
      );
      let right = bar.x + bar.w;
      if (auto) {
        right -= 36;
        drawIconButton(
          ui,
          id + "-play",
          playing ? "pause" : "play",
          playing ? "Pause" : "Play",
          { x: right, y: bar.y, w: 36, h: 32 },
          () => {
            playing = !playing;
            shownAt = performance.now();
            ui.invalidate();
          },
          { quiet: true },
        );
        right -= 10;
      }
      const room = right - bar.x - 90;
      if (n * 22 > room)
        drawText(ui, `${index + 1} / ${n}`, right, bar.y + 9, {
          size: 14,
          color: palette.muted,
          align: "right",
        });
      else
        slides.forEach((slide, i) => {
          const dot = {
            x: right - (n - i) * 22,
            y: bar.y + 4,
            w: 22,
            h: 24,
          };
          const current = i === index;
          c.fillStyle = current
            ? palette.blue
            : ui.hover === `${id}-dot-${i}`
              ? palette.text
              : alpha(palette.line, 0.8);
          c.fillRect(
            dot.x + 3,
            dot.y + (current ? 9 : 10.5),
            16,
            current ? 5 : 2,
          );
          ui.hits.push({
            id: `${id}-dot-${i}`,
            rect: dot,
            label: slide.label + (current ? ", current slide" : ""),
            skipTab: true,
            action: () => go(i),
          });
        });
    },
  };
}
function drawFrame(ui: CanvasUI, r: Rect) {
  const c = ui.ctx;
  c.save();
  chamfer(ui, r, 10);
  c.fillStyle = surface.inset;
  c.fill();
  c.strokeStyle = alpha(palette.line, 0.8);
  c.stroke();
  c.restore();
}

/** Two pictures of the same size with a divider. `value` is the share of
 * `before` that shows, 0 to 1. */
export function drawCompareSlider(
  ui: CanvasUI,
  id: string,
  r: Rect,
  options: {
    readonly value: number;
    readonly change: (value: number) => void;
    readonly before: (r: Rect) => void;
    readonly after: (r: Rect) => void;
    readonly beforeLabel?: string;
    readonly afterLabel?: string;
    readonly vertical?: boolean;
  },
) {
  const value = Math.max(0, Math.min(1, options.value));
  const { vertical } = options;
  const at = vertical ? r.y + r.h * value : r.x + r.w * value;
  const c = ui.ctx;
  c.save();
  chamfer(ui, r, 10);
  c.clip();
  options.after(r);
  c.beginPath();
  if (vertical) c.rect(r.x, r.y, r.w, at - r.y);
  else c.rect(r.x, r.y, at - r.x, r.h);
  c.clip();
  options.before(r);
  c.restore();
  c.save();
  chamfer(ui, r, 10);
  c.strokeStyle = alpha(palette.line, 0.8);
  c.stroke();
  const active = ui.hover === id || ui.focus === id;
  c.fillStyle = active ? palette.blue : palette.text;
  if (vertical) c.fillRect(r.x, at - 1, r.w, 2);
  else c.fillRect(at - 1, r.y, 2, r.h);
  const knob = vertical
    ? { x: r.x + r.w / 2 - 16, y: at - 13, w: 32, h: 26 }
    : { x: at - 13, y: r.y + r.h / 2 - 16, w: 26, h: 32 };
  chamfer(ui, knob, 6);
  c.fillStyle = surface.panel;
  c.fill();
  c.strokeStyle = active ? palette.blue : palette.text;
  c.lineWidth = active ? 2 : 1.25;
  c.stroke();
  c.restore();
  drawIcon(
    ui,
    { x: knob.x + knob.w / 2 - 8, y: knob.y + knob.h / 2 - 8, w: 16, h: 16 },
    vertical ? "arrow-up-down" : "arrow-left-right",
    { color: active ? palette.blue : palette.text },
  );
  const label = (text: string | undefined, end: boolean) => {
    if (!text) return;
    const w = textWidth(ui, text, 13) + 16;
    const box = {
      x: end && !vertical ? r.x + r.w - w - 10 : r.x + 10,
      y: end && vertical ? r.y + r.h - 32 : r.y + 10,
      w,
      h: 22,
    };
    // Hide a label once the divider reaches it.
    if (
      vertical
        ? end
          ? at > box.y
          : at < box.y + 22
        : end
          ? at > box.x
          : at < box.x + w
    )
      return;
    c.save();
    chamfer(ui, box, 4);
    c.fillStyle = alpha(surface.scrim, 0.78);
    c.fill();
    c.restore();
    drawText(ui, text, box.x + 8, box.y + 5, { size: 13 });
  };
  label(options.beforeLabel, false);
  label(options.afterLabel, true);
  const set = (next: number) => {
    options.change(Math.max(0, Math.min(1, next)));
    ui.invalidate();
  };
  const follow = () => {
    const p = ui.pointerPosition();
    set(vertical ? (p.y - r.y) / r.h : (p.x - r.x) / r.w);
  };
  ui.hits.push({
    id,
    rect: r,
    label: `Compare ${options.beforeLabel ?? "before"} and ${options.afterLabel ?? "after"}`,
    a11y: {
      role: "slider",
      label: `Compare ${options.beforeLabel ?? "before"} and ${options.afterLabel ?? "after"}`,
      valueText: `${Math.round(value * 100)}%`,
    },
    action: () => {},
    press: follow,
    drag: follow,
    key: ({ key, shiftKey }) => {
      const step = shiftKey ? 0.1 : 0.02;
      const by: Record<string, number> = {
        [vertical ? "ArrowUp" : "ArrowLeft"]: -step,
        [vertical ? "ArrowDown" : "ArrowRight"]: step,
        PageUp: -0.1,
        PageDown: 0.1,
        Home: -1,
        End: 1,
      };
      if (!(key in by)) return false;
      set(value + by[key]);
      return true;
    },
  });
}

export function formatPlayTime(seconds: number) {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const tail = `${Math.floor((s % 3600) / 60)}:${String(s % 60).padStart(2, "0")}`;
  return s >= 3600 ? `${Math.floor(s / 3600)}:${tail.padStart(5, "0")}` : tail;
}

export interface TransportProps {
  readonly playing: boolean;
  readonly position: number;
  readonly duration: number;
  readonly buffered?: number;
  readonly loading?: boolean;
  readonly error?: string;
  readonly volume?: number;
  readonly muted?: boolean;
  readonly title?: string;
  readonly toggle: () => void;
  readonly seek: (seconds: number) => void;
  readonly setVolume?: (volume: number) => void;
  readonly mute?: () => void;
  readonly previous?: () => void;
  readonly next?: () => void;
}
/** Play, seek and volume for a recording or cutscene. The caller owns playback. */
export function drawTransport(
  ui: CanvasUI,
  id: string,
  r: Rect,
  props: TransportProps,
) {
  const c = ui.ctx;
  drawFrame(ui, r);
  const touch = ui.pointerType === "touch";
  const h = Math.min(r.h - 8, touch ? 44 : 34);
  const y = r.y + (r.h - h) / 2;
  let x = r.x + 6;
  const button = (
    key: string,
    icon: Parameters<typeof drawIconButton>[2],
    label: string,
    run: () => void,
    options: { disabled?: boolean; pending?: boolean; selected?: boolean } = {},
  ) => {
    drawIconButton(ui, `${id}-${key}`, icon, label, { x, y, w: h, h }, run, {
      quiet: true,
      ...options,
    });
    x += h + 4;
  };
  const wide = r.w >= 420;
  if (props.previous && wide)
    button("previous", "skip-back", "Previous", props.previous);
  if (props.error) button("toggle", "refresh", "Retry", props.toggle);
  else
    button(
      "toggle",
      props.playing ? "pause" : "play",
      props.playing ? "Pause" : "Play",
      props.toggle,
      { pending: props.loading },
    );
  if (props.next && wide) button("next", "skip-forward", "Next", props.next);
  let right = r.x + r.w - 8;
  if (props.setVolume && r.w >= 340) {
    const w = r.w >= 480 ? 84 : 0;
    const volume = props.muted ? 0 : (props.volume ?? 1);
    if (w) {
      right -= w;
      drawTrack(ui, id + "-volume", { x: right, y, w, h }, volume, {
        label: "Volume",
        valueText: `${Math.round(volume * 100)}%`,
        change: props.setVolume,
        step: 0.05,
      });
    }
    right -= h;
    drawIconButton(
      ui,
      id + "-mute",
      volume === 0 ? "volume-off" : volume < 0.5 ? "volume-low" : "volume",
      volume === 0 ? "Unmute" : "Mute",
      { x: right, y, w: h, h },
      () => props.mute?.(),
      { quiet: true, selected: volume === 0 },
    );
    right -= 8;
  }
  if (props.error) {
    drawText(ui, props.error, x + 6, r.y + (r.h - 14) / 2, {
      size: 14,
      color: colors.danger,
      width: right - x - 6,
    });
    return;
  }
  const time = `${formatPlayTime(props.position)} / ${formatPlayTime(props.duration)}`;
  const timeWidth = textWidth(ui, time, 13) + 6;
  if (right - x > timeWidth + 70) {
    drawText(ui, time, right, r.y + (r.h - 13) / 2, {
      size: 13,
      color: palette.muted,
      align: "right",
    });
    right -= timeWidth + 8;
  }
  const track = { x: x + 2, y, w: Math.max(0, right - x - 2), h };
  const titled = !!props.title && r.h >= 46;
  if (titled)
    drawText(ui, props.title!, track.x + 6, r.y + 7, {
      size: 13,
      width: track.w - 12,
    });
  const duration = Math.max(0, props.duration);
  drawTrack(
    ui,
    id + "-seek",
    titled ? { ...track, y: track.y + 9 } : track,
    duration ? props.position / duration : 0,
    {
      label: "Position",
      valueText: `${formatPlayTime(props.position)} of ${formatPlayTime(duration)}`,
      buffered: props.buffered && duration ? props.buffered / duration : 0,
      change: (f) => props.seek(f * duration),
      step: duration ? 5 / duration : 0,
      disabled: !duration,
    },
  );
  c.globalAlpha = 1;
}
function drawTrack(
  ui: CanvasUI,
  id: string,
  r: Rect,
  value: number,
  options: {
    label: string;
    valueText: string;
    buffered?: number;
    disabled?: boolean;
    step: number;
    change: (value: number) => void;
  },
) {
  const c = ui.ctx;
  const f = Math.max(0, Math.min(1, value));
  const x = r.x + 6,
    w = Math.max(0, r.w - 12),
    y = Math.round(r.y + r.h / 2) - 2;
  const active = !options.disabled && (ui.hover === id || ui.focus === id);
  c.save();
  c.fillStyle = alpha(palette.line, 0.3);
  c.fillRect(x, y, w, 4);
  c.fillStyle = alpha(palette.muted, 0.35);
  c.fillRect(x, y, w * Math.min(1, options.buffered ?? 0), 4);
  c.fillStyle = options.disabled ? colors.textMuted : palette.blue;
  c.fillRect(x, y, w * f, 4);
  const k = active ? 7 : 5;
  chamfer(ui, { x: x + w * f - k, y: y + 2 - k, w: k * 2, h: k * 2 }, 3, 0);
  c.fillStyle = options.disabled ? colors.textMuted : palette.text;
  c.fill();
  c.restore();
  const set = (next: number) => {
    options.change(Math.max(0, Math.min(1, next)));
    ui.invalidate();
  };
  const follow = () => set((ui.pointerPosition().x - x) / Math.max(1, w));
  ui.hits.push({
    id,
    rect: r,
    label: options.label,
    a11y: {
      role: "slider",
      label: options.label,
      valueText: options.valueText,
      disabled: options.disabled,
    },
    disabled: options.disabled,
    action: () => {},
    press: follow,
    drag: follow,
    key: ({ key }) => {
      if (key === "ArrowLeft") set(f - options.step);
      else if (key === "ArrowRight") set(f + options.step);
      else if (key === "Home") set(0);
      else if (key === "End") set(1);
      else return false;
      return true;
    },
  });
}

export interface SketchPoint {
  readonly x: number;
  readonly y: number;
}
export type SketchStroke = readonly SketchPoint[];
/** Freehand pad for a signature or route note. Points are stored as fractions
 * of the pad, so a drawing keeps its shape at any size. */
export function drawSketchPad(
  ui: CanvasUI,
  id: string,
  r: Rect,
  strokes: readonly SketchStroke[],
  change: (strokes: readonly SketchStroke[]) => void,
  options: { readonly placeholder?: string; readonly disabled?: boolean } = {},
) {
  const c = ui.ctx;
  const pad = { ...r, h: r.h - 40 };
  drawFrame(ui, pad);
  if (!strokes.length)
    drawText(
      ui,
      options.placeholder ?? "Draw here",
      pad.x + pad.w / 2,
      pad.y + pad.h / 2 - 8,
      { size: 14, align: "center", color: colors.textMuted },
    );
  c.save();
  chamfer(ui, pad, 10);
  c.clip();
  c.strokeStyle = options.disabled ? colors.textMuted : palette.text;
  c.lineWidth = 2.25;
  c.lineCap = c.lineJoin = "round";
  c.beginPath();
  for (const stroke of strokes)
    stroke.forEach((p, i) => {
      const x = pad.x + p.x * pad.w,
        y = pad.y + p.y * pad.h;
      if (i) c.lineTo(x, y);
      else {
        c.moveTo(x, y);
        c.lineTo(x + 0.1, y);
      }
    });
  c.stroke();
  c.restore();
  // Pointer moves can outpace paints; keep the latest strokes here.
  let live = strokes;
  const point = () => {
    const p = ui.pointerPosition();
    return {
      x: Math.max(0, Math.min(1, (p.x - pad.x) / pad.w)),
      y: Math.max(0, Math.min(1, (p.y - pad.y) / pad.h)),
    };
  };
  const set = (next: readonly SketchStroke[]) => {
    live = next;
    change(next);
    ui.invalidate();
  };
  ui.hits.push({
    id,
    rect: pad,
    label: `Drawing, ${strokes.length} strokes`,
    disabled: options.disabled,
    action: () => {},
    press: () => set([...live, [point()]]),
    drag: () => set([...live.slice(0, -1), [...(live.at(-1) ?? []), point()]]),
    key: ({ key, ctrlKey, metaKey }) => {
      if (key === "Delete") set([]);
      else if (key.toLowerCase() === "z" && (ctrlKey || metaKey))
        set(live.slice(0, -1));
      else return false;
      return true;
    },
  });
  const off = options.disabled || !strokes.length;
  drawButton(
    ui,
    id + "-undo",
    "Undo",
    { x: r.x, y: r.y + r.h - 32, w: 84, h: 32 },
    () => set(live.slice(0, -1)),
    { icon: "undo", variant: "ghost", disabled: off },
  );
  drawButton(
    ui,
    id + "-clear",
    "Clear",
    { x: r.x + 90, y: r.y + r.h - 32, w: 84, h: 32 },
    () => set([]),
    { icon: "eraser", variant: "ghost", disabled: off },
  );
}
