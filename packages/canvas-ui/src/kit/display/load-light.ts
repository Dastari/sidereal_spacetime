import { uiTheme } from "@sidereal/ui/theme";

/** A pass of light across the filled part, independent of the reported progress. */
export function drawLoadLight(
  c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  span: number,
  time: number,
) {
  const at = x - span + ((time / uiTheme.motion.pulse) % 1) * (w + span * 2);
  const light = c.createLinearGradient(at, 0, at + span, 0);
  const color = uiTheme.colors.text;
  light.addColorStop(0, color + "00");
  light.addColorStop(0.5, color + "bf");
  light.addColorStop(1, color + "00");
  c.fillStyle = light;
  c.fillRect(at, y, span, h);
}
