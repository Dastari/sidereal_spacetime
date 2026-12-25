/**
 * Canvas UI overlay for scripted station scenes (#876): calm fade curtain, subtle framing, and an
 * always-skippable control (Esc or click on desktop; hold-to-skip button on touch/phone).
 */
import { uiTheme } from "@sidereal/ui/theme";
import { drawMeterBar } from "./kit/charts/meters";
import { pushControl } from "./kit/data/interaction";
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { alpha, drawText, nameText, textWidth } from "./kit/display/text";
import { palette, rgba, type CanvasUI } from "./toolkit";

export interface SceneOverlayView {
  /** Shown only in developer mode; omitted for players so internal scene titles stay hidden. */
  readonly title?: string;
  readonly fadeAlpha: number;
  readonly progress: number;
  readonly reducedMotion?: boolean;
  readonly skip: () => void;
}

/** Hold duration on touch screens so accidental taps do not skip the scene. */
export const SCENE_SKIP_HOLD_MS = 600;

export function createSceneOverlay(read: () => SceneOverlayView | undefined) {
  let holdingSince: number | undefined;
  let holdTriggered = false;

  const resetHold = () => {
    holdingSince = undefined;
    holdTriggered = false;
  };

  return {
    /** Escape always skips immediately on desktop. */
    key(code: string): boolean {
      const view = read();
      if (!view) return false;
      if (code === "Escape") {
        resetHold();
        view.skip();
        return true;
      }
      return false;
    },
    /** Touch hold progress (0..1) while the player holds the skip button. */
    holdProgress(nowMs = performance.now()): number {
      if (holdingSince === undefined) return 0;
      return Math.max(
        0,
        Math.min(1, (nowMs - holdingSince) / SCENE_SKIP_HOLD_MS),
      );
    },
    /** Start or stop holding the touch skip control (exposed for pointer/test driving). */
    setHolding(active: boolean, nowMs = performance.now()) {
      const view = read();
      if (!view || !active) {
        resetHold();
        return;
      }
      if (holdingSince === undefined) {
        holdingSince = nowMs;
        holdTriggered = false;
      }
      if (!holdTriggered && nowMs - holdingSince >= SCENE_SKIP_HOLD_MS) {
        holdTriggered = true;
        view.skip();
      }
    },
    draw(ui: CanvasUI, nowMs = performance.now()) {
      const view = read();
      if (!view) {
        resetHold();
        return;
      }
      const { ctx, width: w, height: h } = ui;
      const touch = ui.pointerType === "touch";

      // Advance touch hold if active.
      if (holdingSince !== undefined && !holdTriggered) {
        if (nowMs - holdingSince >= SCENE_SKIP_HOLD_MS) {
          holdTriggered = true;
          view.skip();
          return;
        }
        ui.invalidate();
      }

      // Calm fade curtain (covers world under TalkWindow / skip control).
      const fade = Math.max(0, Math.min(1, view.fadeAlpha));
      if (fade > 0.01) {
        ctx.save();
        ctx.fillStyle = rgba(uiTheme.colors.background, fade);
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      // Subtle cinematic top-right strip: progress line + skip (plus optional title in developer mode).
      const pad = 16;
      const btnW = touch ? 128 : 114;
      const btnH = touch ? 34 : 28;
      const shownTitle = view.title?.trim() ? nameText(view.title.trim()) : "";
      const barW = shownTitle
        ? Math.min(
            w - pad * 2,
            Math.max(
              touch ? 310 : 340,
              Math.ceil(textWidth(ui, shownTitle, 13, "title")) + btnW + 48,
            ),
          )
        : Math.min(w - pad * 2, touch ? 248 : 232);
      const barH = shownTitle ? (touch ? 50 : 44) : touch ? 44 : 38;
      const bar = { x: w - pad - barW, y: pad, w: barW, h: barH };
      ui.panels.push(bar);
      drawPlate(ui, bar, { opacity: 0.92, accent: palette.blue });

      const btn = {
        x: bar.x + bar.w - btnW - 8,
        y: bar.y + Math.round((bar.h - btnH) / 2),
        w: btnW,
        h: btnH,
      };
      const trackW = Math.max(40, btn.x - bar.x - 20);
      if (shownTitle) {
        drawText(ui, shownTitle, bar.x + 12, bar.y + 8, {
          size: 13,
          face: "title",
          color: palette.text,
          width: trackW,
        });
        drawMeterBar(
          ui,
          { x: bar.x + 12, y: bar.y + bar.h - 11, w: trackW, h: 4 },
          Math.max(0, Math.min(1, view.progress)),
          alpha(palette.blue, 0.85),
        );
      } else {
        drawMeterBar(
          ui,
          {
            x: bar.x + 12,
            y: bar.y + Math.round((bar.h - 4) / 2),
            w: trackW,
            h: 4,
          },
          Math.max(0, Math.min(1, view.progress)),
          alpha(palette.blue, 0.85),
        );
      }

      if (touch) {
        const fill = this.holdProgress(nowMs);
        drawPlate(ui, btn, {
          opacity: 0.95,
          accent: fill > 0 ? palette.gold : palette.blue,
        });
        drawText(
          ui,
          fill > 0 ? "Holding…" : "Hold to skip",
          btn.x + 10,
          btn.y + 6,
          {
            size: 13,
            color: fill > 0 ? palette.gold : palette.text,
            width: btn.w - 20,
          },
        );
        drawMeterBar(
          ui,
          { x: btn.x + 10, y: btn.y + btn.h - 7, w: btn.w - 20, h: 3 },
          fill,
          palette.gold,
        );
        pushControl(ui, {
          id: "scene-skip-hold",
          label: "Hold to skip scene",
          rect: btn,
          a11y: { role: "button", label: "Hold to skip scene" },
          drag: () => this.setHolding(true, performance.now()),
          drop: () => this.setHolding(false),
          cancel: () => this.setHolding(false),
          action: () => {
            // Accessibility / keyboard activation still allows skipping immediately.
            if (holdingSince === undefined) {
              this.setHolding(true, nowMs);
            }
          },
        });
      } else {
        drawButton(
          ui,
          "scene-skip",
          "Skip (Esc)",
          btn,
          () => {
            resetHold();
            view.skip();
          },
          { variant: "ghost" },
        );
      }
    },
  };
}
export type SceneOverlay = ReturnType<typeof createSceneOverlay>;
