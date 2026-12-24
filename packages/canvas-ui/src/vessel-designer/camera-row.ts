import { drawIconButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";

export interface DesignerCameraProps {
  readonly nearer: () => void;
  readonly farther: () => void;
  readonly turnLeft: () => void;
  readonly turnRight: () => void;
  readonly whole: () => void;
}
/** The camera for people who do not know the keys, in the upper corner of the picture. */
export function drawDesignerCamera(
  ui: CanvasUI,
  area: Rect,
  p: DesignerCameraProps,
) {
  const size = ui.pointerType === "touch" ? 44 : 36,
    row = [
      ["left", "rotate-cw", "Turn the ship left", "Q", p.turnLeft],
      ["right", "rotate-ccw", "Turn the ship right", "E", p.turnRight],
      ["farther", "zoom-out", "Farther", "Wheel", p.farther],
      ["nearer", "zoom-in", "Nearer", "Wheel", p.nearer],
      ["whole", "maximise", "The whole ship", "F", p.whole],
    ] as const,
    w = row.length * (size + 4) + 8,
    r = { x: area.x + area.w - w, y: area.y, w, h: size + 12 };
  drawPlate(ui, r, { opacity: 0.92 });
  row.forEach(([id, icon, label, key, run], i) =>
    drawIconButton(
      ui,
      "designer-camera-" + id,
      icon,
      `${label} (${key})`,
      { x: r.x + 6 + i * (size + 4), y: r.y + 6, w: size, h: size },
      run,
    ),
  );
  return r;
}
