import type { KitTone } from "../kit/display/text";
import { alpha, drawText, textWidth, toneColor } from "../kit/display/text";
import { palette, type CanvasUI } from "../toolkit";
import { uiTheme } from "@sidereal/ui/theme";

/** A thing in the world that carries its name on the picture. */
export interface DeveloperMarker {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  /** Half of its width on screen. */
  readonly size: number;
  readonly state?: "selected" | "hovered";
  readonly tone?: KitTone;
}
const HEIGHT = 20;
/** Below the bar. */
const TOP = 58;

/** Names that do not cover each other. The first ones in the list win. */
export function freeLabels<
  T extends { readonly x: number; readonly y: number; readonly w: number },
>(labels: readonly T[], height: number): T[] {
  const kept: T[] = [];
  for (const l of labels)
    if (
      !kept.some(
        (k) =>
          Math.abs(k.y - l.y) < height && k.x < l.x + l.w && l.x < k.x + k.w,
      )
    )
      kept.push(l);
  return kept;
}

/** Names over things in the world, and a ring round the one that is selected. */
export function drawDeveloperMarkers(
  ui: CanvasUI,
  markers: readonly DeveloperMarker[],
) {
  const c = ui.ctx,
    rank = { selected: 0, hovered: 1 },
    order = [...markers].sort(
      (a, b) => (a.state ? rank[a.state] : 2) - (b.state ? rank[b.state] : 2),
    );
  const labels = freeLabels(
    order.map((m) => {
      const w = textWidth(ui, m.label, 13) + 14;
      return {
        m,
        w,
        x: m.x - w / 2,
        // The name of something larger than the picture stays in the picture.
        y: Math.max(
          Math.min(TOP, m.y),
          m.y - Math.max(12, m.size) - HEIGHT - 4,
        ),
      };
    }),
    HEIGHT + 2,
  );
  c.save();
  for (const m of markers) {
    if (!m.state) continue;
    c.strokeStyle =
      m.state === "selected" ? palette.gold : alpha(palette.text, 0.7);
    c.lineWidth = m.state === "selected" ? 2 : 1.5;
    c.beginPath();
    c.arc(m.x, m.y, Math.max(12, m.size), 0, Math.PI * 2);
    c.stroke();
  }
  for (const { m, x, y, w } of labels) {
    c.fillStyle = alpha(uiTheme.surface.panelBottom, m.state ? 0.95 : 0.72);
    c.fillRect(x, y, w, HEIGHT);
    if (m.state === "selected") {
      c.fillStyle = palette.gold;
      c.fillRect(x, y + HEIGHT - 2, w, 2);
    }
    drawText(ui, m.label, x + w / 2, y + 3, {
      size: 13,
      align: "center",
      color: m.tone ? toneColor(m.tone) : palette.text,
    });
  }
  c.restore();
}
