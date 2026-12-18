import { type CanvasUI, palette } from "./toolkit";
import type { Rect } from "./layout";
export const STEERING_CONTROLS_HEIGHT = 134;
export function drawSteeringControls(ui: CanvasUI, rect: Rect) {
  ui.text("Flight and EVA", rect.x, rect.y, 18, palette.text, rect.w);
  ui.paragraph(
    "W/S thrust forward or reverse. A/D turn your ship or suit. Tap Space at the helm to fire powered roof mounts. M opens the map. Right-click to mark. P flies to the mark. X cruises straight. WASD cancels. In EVA, hold Shift with A/D to strafe. X toggles suit stabilization.",
    { ...rect, y: rect.y + 30, h: STEERING_CONTROLS_HEIGHT - 30 },
    14,
    palette.muted,
  );
}
