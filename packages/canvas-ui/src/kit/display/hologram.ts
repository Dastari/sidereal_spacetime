import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawHoloFrame } from "./stage";

/** An accessible action placed over a projected object or an empty socket. */
export function drawHologram(
  ui: CanvasUI,
  id: string,
  rect: Rect,
  label: string,
  action: () => void,
  options: { empty?: boolean; disabled?: boolean } = {},
) {
  const hot = !options.disabled && (ui.hover === id || ui.focus === id);
  ui.hits.push({ id, rect, label, action, disabled: options.disabled });
  if (!options.empty) {
    if (hot) drawHoloFrame(ui, rect, 0.65);
    return;
  }
  const c = ui.ctx,
    t = ui.still() ? 0 : performance.now() / 1000;
  const size = Math.min(rect.w * 0.78, rect.h * 0.7, 112) * (hot ? 1.1 : 1);
  c.save();
  c.translate(
    rect.x + rect.w / 2,
    rect.y + rect.h * 0.56 + Math.sin(t * 1.8 + rect.x * 0.005) * size * 0.065,
  );
  c.scale(size / 100, size / 100);
  c.globalAlpha *= options.disabled ? 0.4 : 1;
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    c.lineTo(-11, -11);
    c.lineTo(-11, -46);
    c.lineTo(-7, -50);
    c.lineTo(7, -50);
    c.lineTo(11, -46);
    c.lineTo(11, -11);
    c.rotate(Math.PI / 2);
  }
  c.closePath();
  c.shadowColor = palette.blue;
  c.shadowBlur = hot ? 24 : 13;
  c.fillStyle = hot ? "#4aeaffaa" : "#19cfff55";
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = hot ? palette.text : palette.blue;
  c.stroke();
  c.clip();
  c.shadowBlur = 0;
  c.fillStyle = "#99faff80";
  for (let y = -50; y < 50; y += 4) c.fillRect(-50, y, 100, 1);
  c.restore();
}
