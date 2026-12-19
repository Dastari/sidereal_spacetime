import { uiTheme } from "@sidereal/ui/theme";
import type { CanvasUI } from "./toolkit";
import type { Rect } from "./layout";

export type Reticle = "aim" | "contact" | "candidate" | "acquiring" | "locked";
const colors = uiTheme.colors;
export const reticleTone: Record<Reticle, string> = {
  aim: colors.text,
  contact: colors.primary,
  candidate: colors.text,
  acquiring: colors.signalYellow,
  locked: "#ff596e",
};

/** Corner marks leave the target itself unobstructed. Reused for accepted
 * hit feedback. Drawing these marks never adds a pointer or focus target. */
export function drawTargetBrackets(ui: CanvasUI, r: Rect, tone: string) {
  if (r.w < 8 || r.h < 8) return;
  const c = ui.ctx;
  const length = Math.min(13, Math.round(Math.min(r.w, r.h) * 0.22));
  c.save();
  c.lineJoin = "round";
  c.beginPath();
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      const x = r.x + (sx < 0 ? 1 : r.w - 1);
      const y = r.y + (sy < 0 ? 1 : r.h - 1);
      c.moveTo(x - sx * length, y);
      c.lineTo(x, y);
      c.lineTo(x, y - sy * length);
    }
  trace(c, tone, 2.4, true);
  c.restore();
}

/** Keep the dark outer hairline legible over luminous hulls. Limit blur
 * to the selected contact and pointer, independent of contact count. */
function trace(
  c: CanvasRenderingContext2D,
  tone: string,
  width: number,
  lit: boolean,
) {
  c.strokeStyle = colors.background;
  c.lineWidth = width + 1.8;
  c.stroke();
  if (lit) {
    c.shadowColor = tone;
    c.shadowBlur = 5;
  }
  c.strokeStyle = tone;
  c.lineWidth = width;
  c.stroke();
}

/** Lock states differ by silhouette even when colour is unavailable. */
export function drawReticle(
  ui: CanvasUI,
  x: number,
  y: number,
  radius: number,
  kind: Reticle,
  tone = reticleTone[kind],
) {
  if (!Number.isFinite(x + y + radius) || radius < 5) return;
  const c = ui.ctx;
  const locked = kind === "locked";
  if (locked || kind === "candidate") {
    drawTargetBrackets(
      ui,
      { x: x - radius, y: y - radius, w: 2 * radius, h: 2 * radius },
      tone,
    );
    if (!locked) return;
  }
  c.save();
  c.translate(x, y);
  c.lineJoin = "round";
  c.lineCap = "round";
  c.beginPath();
  if (kind === "aim") {
    for (let i = 0; i < 4; i++) {
      c.moveTo(0.57 * radius, 0);
      c.lineTo(radius, 0);
      c.rotate(Math.PI / 2);
    }
    c.moveTo(1.4, 0);
    c.arc(0, 0, 1.4, 0, 2 * Math.PI);
  } else {
    const sides = kind === "contact" ? 4 : 3;
    const sweep = (2 * Math.PI) / sides;
    const arc = locked ? radius * 0.68 : radius;
    c.rotate(-Math.PI / 2);
    for (let i = 0; i < sides; i++) {
      c.moveTo(Math.cos(sweep * 0.15) * arc, Math.sin(sweep * 0.15) * arc);
      c.arc(0, 0, arc, sweep * 0.15, sweep * 0.85);
      if (kind !== "contact") {
        c.moveTo(arc - 3, 0);
        c.lineTo(arc + 3, 4);
        c.lineTo(arc + 3, -4);
        c.closePath();
      }
      c.rotate(sweep);
    }
  }
  trace(
    c,
    tone,
    kind === "contact" ? 1.3 : locked ? 2 : 1.8,
    kind !== "contact",
  );
  c.restore();
}
