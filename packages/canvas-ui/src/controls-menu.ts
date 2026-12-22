import { type CanvasUI, palette } from "./toolkit";
import type { Rect } from "./layout";
export const STEERING_CONTROLS_HEIGHT = 134;
export function drawSteeringControls(ui: CanvasUI, rect: Rect) {
  ui.text("Flight and EVA", rect.x, rect.y, 18, palette.text, rect.w);
  ui.paragraph(
    "W/S thrust. A/D turn. At the helm, 1 selects guns and 2 selects missiles. Aim with the cursor and fire with left click or Space. T toggles return fire. M opens the map. Right-click to mark. P flies to the mark. X cruises. Hold Shift with W for the afterburner. It burns extra fuel and heats the engines. WASD cancels. In EVA, hold Shift with A/D to strafe. X stabilizes. H opens or closes your helmet visor.",
    { ...rect, y: rect.y + 30, h: STEERING_CONTROLS_HEIGHT - 30 },
    14,
    palette.muted,
  );
}
