/**
 * Canvas UI timeline and 2D stage preview widget for scripted scenes in the Stories room (#876).
 * Reusable kit surface: renders live cast & camera framing on a dot-grid stage, plus a 6-track
 * scrubbable timeline where cues can be clicked or dragged horizontally (snapped to 100 ms).
 */
import { uiTheme } from "@sidereal/ui/theme";
import { pushControl } from "../kit/data/interaction";
import { drawBadge } from "../kit/display/badge";
import { drawPlate } from "../kit/display/hud";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import {
  alpha,
  chamfer,
  drawText,
  nameText,
  toneColor,
  type KitTone,
} from "../kit/display/text";
import type { Rect } from "../layout";
import { palette, rgba, type CanvasUI } from "../toolkit";

export type TimelineCueKind =
  "camera" | "fade" | "move" | "turn" | "say" | "music";

export interface TimelineActorView {
  readonly id: string;
  readonly label: string;
  readonly isPlayer: boolean;
  readonly x: number;
  readonly y: number;
  readonly facing: number;
  readonly moving: boolean;
  readonly speaking: boolean;
  readonly selected?: boolean;
}

export interface TimelineCueView {
  readonly id: string;
  readonly kind: TimelineCueKind;
  readonly atMs: number;
  readonly durationMs: number;
  readonly label: string;
  readonly invalid?: boolean;
}

export interface StoryTimelineProps {
  readonly key: string;
  readonly durationMs: number;
  readonly playheadMs: number;
  readonly playing: boolean;
  readonly reducedMotion: boolean;
  readonly fadeAlpha: number;
  readonly camera: {
    readonly x: number;
    readonly y: number;
    readonly distance: number;
    readonly yaw: number;
  };
  readonly actors: readonly TimelineActorView[];
  readonly speech?: {
    readonly speaker: string;
    readonly text: string;
    readonly bubble: boolean;
  };
  readonly cues: readonly TimelineCueView[];
  readonly selectedCueId?: string;
  readonly selectCue: (cueId: string | undefined) => void;
  readonly selectActor: (actorId: string) => void;
  readonly scrub: (timeMs: number) => void;
  readonly moveCue?: (cueId: string, atMs: number, done: boolean) => void;
}

const TRACKS: readonly {
  readonly kind: TimelineCueKind;
  readonly label: string;
  readonly icon: KitIcon;
  readonly tone: KitTone;
}[] = [
  { kind: "camera", label: "Camera", icon: "camera", tone: "primary" },
  { kind: "fade", label: "Fade", icon: "eye", tone: "neutral" },
  { kind: "move", label: "Walk", icon: "move", tone: "success" },
  { kind: "turn", label: "Turn", icon: "compass", tone: "primary" },
  { kind: "say", label: "Speech", icon: "chat", tone: "warning" },
  { kind: "music", label: "Music", icon: "music", tone: "primary" },
];

const LABEL_W = 104;
const RULER_H = 26;
const SNAP_MS = 100;

const fmtSec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const snapMs = (ms: number, max: number) =>
  Math.max(0, Math.min(max, Math.round(ms / SNAP_MS) * SNAP_MS));

export function createSceneTimeline(ui: CanvasUI, id: string) {
  let heldCue:
    | {
        readonly cueId: string;
        readonly startMs: number;
        readonly maxAtMs: number;
        readonly msPerPx: number;
        dx: number;
        currentMs: number;
        readonly move: (atMs: number, done: boolean) => void;
      }
    | undefined;
  let scrubbing:
    | {
        readonly startMs: number;
        readonly maxMs: number;
        readonly msPerPx: number;
        dx: number;
        readonly scrub: (timeMs: number) => void;
      }
    | undefined;

  const drawStage = (r: Rect, p: StoryTimelineProps) => {
    drawPlate(ui, r, { opacity: 0.96, accent: palette.blue });
    const c = ui.ctx;
    const inner = {
      x: r.x + 8,
      y: r.y + 8,
      w: Math.max(40, r.w - 16),
      h: Math.max(40, r.h - 16),
    };
    c.save();
    c.beginPath();
    c.rect(inner.x, inner.y, inner.w, inner.h);
    c.clip();
    c.fillStyle = uiTheme.surface.inset;
    c.fillRect(inner.x, inner.y, inner.w, inner.h);

    // Compute world bounds around cast and camera target.
    let minX = p.camera.x - 4,
      maxX = p.camera.x + 4,
      minY = p.camera.y - 4,
      maxY = p.camera.y + 4;
    for (const a of p.actors) {
      if (a.x - 2 < minX) minX = a.x - 2;
      if (a.x + 2 > maxX) maxX = a.x + 2;
      if (a.y - 2 < minY) minY = a.y - 2;
      if (a.y + 2 > maxY) maxY = a.y + 2;
    }
    const spanX = Math.max(8, maxX - minX);
    const spanY = Math.max(6, maxY - minY);
    const scale = Math.min((inner.w - 40) / spanX, (inner.h - 44) / spanY);
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const toPx = (wx: number, wy: number): [number, number] => [
      inner.x + inner.w / 2 + (wx - midX) * scale,
      inner.y + inner.h / 2 - (wy - midY) * scale,
    ];

    // Subtle 1 m / 2 m dot grid.
    const step = scale < 14 ? 4 : scale < 28 ? 2 : 1;
    c.fillStyle = alpha(palette.blue, 0.22);
    for (let gx = Math.floor(minX / step) * step; gx <= maxX; gx += step) {
      for (let gy = Math.floor(minY / step) * step; gy <= maxY; gy += step) {
        const [px, py] = toPx(gx, gy);
        c.fillRect(Math.round(px), Math.round(py), 1.5, 1.5);
      }
    }

    // Camera target & calm view ring.
    const [cx, cy] = toPx(p.camera.x, p.camera.y);
    const camRadius = Math.max(
      12,
      Math.min(64, p.camera.distance * scale * 0.22),
    );
    c.save();
    c.strokeStyle = alpha(palette.blue, 0.72);
    c.lineWidth = 1.2;
    c.setLineDash([4, 3]);
    c.beginPath();
    c.arc(cx, cy, camRadius, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
    c.beginPath();
    c.moveTo(cx - 6, cy);
    c.lineTo(cx + 6, cy);
    c.moveTo(cx, cy - 6);
    c.lineTo(cx, cy + 6);
    c.stroke();
    c.restore();

    // Cast markers.
    for (const actor of p.actors) {
      const [ax, ay] = toPx(actor.x, actor.y);
      const key = `${id}-stage-actor-${actor.id}`;
      const hovered = ui.hover === key;
      const color = actor.selected
        ? palette.gold
        : actor.speaking
          ? palette.gold
          : actor.isPlayer
            ? uiTheme.colors.accent
            : palette.blue;
      const radius = actor.selected || hovered ? 11 : 9;
      c.save();
      c.fillStyle = alpha(color, actor.selected ? 0.35 : 0.22);
      c.strokeStyle = color;
      c.lineWidth = actor.selected || actor.speaking ? 2 : 1.4;
      c.beginPath();
      c.arc(ax, ay, radius, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      // Facing indicator arrow.
      const fx = Math.sin(actor.facing) * (radius + 7);
      const fy = -Math.cos(actor.facing) * (radius + 7);
      c.beginPath();
      c.moveTo(ax, ay);
      c.lineTo(ax + fx, ay + fy);
      c.stroke();
      c.restore();

      drawText(ui, nameText(actor.label), ax + radius + 5, ay - 7, {
        size: 11.5,
        color: actor.selected ? "#ffffff" : palette.text,
        width: 120,
      });

      pushControl(ui, {
        id: key,
        label: actor.label,
        rect: {
          x: ax - radius - 4,
          y: ay - radius - 4,
          w: (radius + 4) * 2,
          h: (radius + 4) * 2,
        },
        a11y: {
          role: "button",
          label: actor.label,
          selected: !!actor.selected,
        },
        action: () => p.selectActor(actor.id),
      });
    }

    // Fade curtain preview (capped at 0.78 so stage remains inspectable in editor).
    if (p.fadeAlpha > 0.02) {
      c.fillStyle = rgba(
        uiTheme.colors.background,
        Math.min(0.78, p.fadeAlpha),
      );
      c.fillRect(inner.x, inner.y, inner.w, inner.h);
    }

    // Top-left stage status badges.
    drawText(
      ui,
      `Stage · ${fmtSec(p.playheadMs)} / ${fmtSec(p.durationMs)}${p.reducedMotion ? " · Reduced motion" : ""}`,
      inner.x + 8,
      inner.y + 6,
      { size: 12, color: palette.muted },
    );
    if (p.fadeAlpha > 0.02) {
      drawBadge(
        ui,
        inner.x + inner.w - 8,
        inner.y + 4,
        `Fade ${Math.round(p.fadeAlpha * 100)}%`,
        { tone: "neutral", align: "right" },
      );
    }

    // Active speech caption preview at bottom of stage.
    if (p.speech) {
      const cap = {
        x: inner.x + 10,
        y: inner.y + inner.h - 34,
        w: inner.w - 20,
        h: 26,
      };
      c.save();
      chamfer(ui, cap, 5);
      c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.94);
      c.fill();
      c.strokeStyle = alpha(palette.gold, 0.65);
      c.lineWidth = 1;
      c.stroke();
      c.restore();
      const speakerLabel = nameText(p.speech.speaker);
      const tag = p.speech.bubble ? "Bubble" : "Talk";
      drawText(
        ui,
        `${speakerLabel} (${tag}): “${p.speech.text}”`,
        cap.x + 8,
        cap.y + 6,
        { size: 12, color: palette.text, width: cap.w - 16 },
      );
    }

    c.restore();
  };

  const drawTracks = (r: Rect, p: StoryTimelineProps) => {
    drawPlate(ui, r, { opacity: 0.96 });
    const c = ui.ctx;
    const duration = Math.max(1000, p.durationMs);
    const laneX = r.x + LABEL_W;
    const laneW = Math.max(80, r.w - LABEL_W - 28);
    const msToX = (ms: number) => laneX + (ms / duration) * laneW;
    const rulerRect = { x: laneX, y: r.y + 6, w: laneW, h: RULER_H };

    // Ruler header & tick marks.
    drawText(ui, fmtSec(p.playheadMs), r.x + 12, r.y + 11, {
      size: 13,
      face: "title",
      color: palette.gold,
      width: LABEL_W - 18,
    });
    const secStep = duration <= 12_000 ? 1 : duration <= 30_000 ? 2 : 5;
    c.save();
    c.strokeStyle = alpha(palette.blue, 0.32);
    c.lineWidth = 1;
    for (let s = 0; s * 1000 <= duration; s += secStep) {
      const tx = Math.round(msToX(s * 1000)) + 0.5;
      c.beginPath();
      c.moveTo(tx, r.y + RULER_H);
      c.lineTo(tx, r.y + r.h - 8);
      c.stroke();
      drawText(ui, `${s}s`, tx + 3, r.y + 10, {
        size: 10.5,
        color: palette.muted,
      });
    }
    c.restore();

    // Clickable & draggable scrubber ruler.
    pushControl(ui, {
      id: `${id}-ruler`,
      label: "Scrub scene timeline",
      rect: rulerRect,
      a11y: { role: "slider", label: "Scene playhead" },
      action: () => {
        const px = ui.pointerPosition().x - laneX;
        p.scrub(snapMs((px / laneW) * duration, duration));
      },
      drag: (dx) => {
        if (!scrubbing) {
          const px = ui.pointerPosition().x - laneX;
          const start = snapMs((px / laneW) * duration, duration);
          scrubbing = {
            startMs: start,
            maxMs: duration,
            msPerPx: duration / laneW,
            dx: 0,
            scrub: p.scrub,
          };
        }
        scrubbing.dx += dx;
        scrubbing.scrub(
          snapMs(
            scrubbing.startMs + scrubbing.dx * scrubbing.msPerPx,
            scrubbing.maxMs,
          ),
        );
      },
      drop: () => {
        scrubbing = undefined;
      },
      cancel: () => {
        scrubbing = undefined;
      },
      cursor: "ew-resize",
    });

    // 6 horizontal cue tracks.
    const bodyTop = r.y + RULER_H + 8;
    const bodyH = Math.max(60, r.h - RULER_H - 16);
    const trackH = Math.max(24, Math.floor(bodyH / TRACKS.length));

    TRACKS.forEach((track, ti) => {
      const ty = bodyTop + ti * trackH;
      const laneRect = { x: laneX, y: ty + 2, w: laneW, h: trackH - 4 };
      c.save();
      c.fillStyle = alpha(uiTheme.surface.inset, ti % 2 === 0 ? 0.72 : 0.45);
      c.fillRect(laneRect.x, laneRect.y, laneRect.w, laneRect.h);
      c.restore();

      drawIcon(
        ui,
        { x: r.x + 10, y: ty + Math.round((trackH - 14) / 2), w: 14, h: 14 },
        track.icon,
        { color: toneColor(track.tone) },
      );
      drawText(ui, track.label, r.x + 30, ty + Math.round((trackH - 13) / 2), {
        size: 12,
        color: palette.text,
        width: LABEL_W - 36,
      });

      const cues = p.cues.filter((cue) => cue.kind === track.kind);
      for (const cue of cues) {
        const key = `${id}-cue-${cue.id}`;
        const selected = cue.id === p.selectedCueId;
        const hovered = ui.hover === key;
        const x0 = msToX(cue.atMs);
        const spanPx =
          cue.durationMs > 0 ? (cue.durationMs / duration) * laneW : 0;
        const w = Math.max(
          54,
          Math.min(laneX + laneW - x0, Math.round(spanPx)),
        );
        const box: Rect = {
          x: Math.round(x0),
          y: ty + 3,
          w: Math.max(24, w),
          h: Math.max(18, trackH - 6),
        };
        const accent = cue.invalid
          ? palette.red
          : selected
            ? palette.gold
            : toneColor(track.tone);
        c.save();
        chamfer(ui, box, 4);
        c.fillStyle = selected
          ? alpha(accent, 0.32)
          : hovered
            ? alpha(accent, 0.24)
            : alpha(uiTheme.surface.panelBottom, 0.92);
        c.fill();
        c.strokeStyle =
          selected || hovered || cue.invalid ? accent : alpha(accent, 0.7);
        c.lineWidth = selected || cue.invalid ? 1.8 : 1.1;
        c.stroke();
        c.restore();

        drawText(
          ui,
          cue.label,
          box.x + 6,
          box.y + Math.round((box.h - 12) / 2),
          {
            size: 11.5,
            color: selected || hovered ? "#ffffff" : palette.text,
            width: Math.max(12, box.w - 12),
          },
        );

        const maxAt = Math.max(0, duration - cue.durationMs);
        pushControl(ui, {
          id: key,
          label: `${track.label}: ${cue.label}`,
          rect: box,
          a11y: { role: "button", label: cue.label, selected },
          action: () => p.selectCue(cue.id),
          ...(p.moveCue
            ? {
                drag: (dx: number) => {
                  if (heldCue?.cueId !== cue.id) {
                    heldCue = {
                      cueId: cue.id,
                      startMs: cue.atMs,
                      maxAtMs: maxAt,
                      msPerPx: duration / laneW,
                      dx: 0,
                      currentMs: cue.atMs,
                      move: (atMs, done) => p.moveCue!(cue.id, atMs, done),
                    };
                  }
                  heldCue.dx += dx;
                  const next = snapMs(
                    heldCue.startMs + heldCue.dx * heldCue.msPerPx,
                    heldCue.maxAtMs,
                  );
                  if (next !== heldCue.currentMs) {
                    heldCue.currentMs = next;
                    heldCue.move(next, false);
                  }
                },
                drop: () => {
                  const h = heldCue;
                  heldCue = undefined;
                  if (h?.cueId === cue.id) h.move(h.currentMs, true);
                },
                cancel: () => {
                  const h = heldCue;
                  heldCue = undefined;
                  if (h?.cueId === cue.id) h.move(h.startMs, true);
                },
                cursor: "ew-resize" as const,
              }
            : {}),
        });
      }
    });

    // Playhead needle over all tracks.
    const px = Math.round(msToX(p.playheadMs)) + 0.5;
    c.save();
    c.strokeStyle = palette.gold;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(px, r.y + 6);
    c.lineTo(px, r.y + r.h - 8);
    c.stroke();
    c.fillStyle = palette.gold;
    c.beginPath();
    c.moveTo(px - 5, r.y + 6);
    c.lineTo(px + 5, r.y + 6);
    c.lineTo(px, r.y + 13);
    c.closePath();
    c.fill();
    c.restore();
  };

  return {
    draw(r: Rect, p: StoryTimelineProps) {
      const gap = 8;
      const stageH = Math.min(230, Math.max(130, Math.round(r.h * 0.42)));
      const tracksH = Math.max(150, r.h - stageH - gap);
      drawStage({ x: r.x, y: r.y, w: r.w, h: stageH }, p);
      drawTracks({ x: r.x, y: r.y + stageH + gap, w: r.w, h: tracksH }, p);
    },
  };
}
export type SceneTimeline = ReturnType<typeof createSceneTimeline>;
