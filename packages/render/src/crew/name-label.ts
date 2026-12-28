import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

/** The plate above a head, in metres, and its picture. */
export const NAME_PLATE = { width: 1.4, height: 0.22, px: 512, py: 80 };
const LETTER = 46,
  LETTER_M = (LETTER / NAME_PLATE.py) * NAME_PLATE.height,
  /** Letters never get smaller than this on the page. */
  LEAST_PX = 14,
  /** From so far away that even this is not enough, no name is shown. */
  MOST = 6;

/** How much larger the plate has to be, or 0 where nobody could read it. */
export function nameScale(pxPerM: number) {
  const scale = Math.max(1, LEAST_PX / (LETTER_M * Math.max(pxPerM, 0.001)));
  return scale > MOST ? 0 : scale;
}

/** Page pixels of a metre at this place. */
export function pagePixelsPerMetre(camera: Camera, at: Vector3) {
  const engine = camera.getEngine(),
    h = engine.getRenderHeight() * engine.getHardwareScalingLevel();
  const away = Vector3.Distance(camera.globalPosition, at);
  return h / (2 * Math.tan(camera.fov / 2) * Math.max(away, 0.1));
}

/** The name on a dark plate that is as wide as the name. */
export function paintName(
  g: CanvasRenderingContext2D,
  name: string,
  color: string,
) {
  const { px, py } = NAME_PLATE;
  g.clearRect(0, 0, px, py);
  g.font = `700 ${LETTER}px Rajdhani, "Arial Narrow", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  let text = name.toUpperCase();
  const room = px - 60;
  while (text.length > 2 && g.measureText(text).width > room)
    text = text.replace(/.…?$/u, "…");
  const half = Math.min(room, g.measureText(text).width) / 2,
    mid = px / 2;
  g.fillStyle = "rgba(4, 10, 24, 0.78)";
  g.beginPath();
  g.arc(mid - half, py / 2, 28, Math.PI / 2, (Math.PI * 3) / 2);
  g.arc(mid + half, py / 2, 28, (Math.PI * 3) / 2, Math.PI / 2);
  g.closePath();
  g.fill();
  g.fillStyle = color;
  g.fillText(text, mid, py / 2 + 3);
  // The transparent ends of the texture need no room on the screen.
  return (2 * half + 56) / px;
}
