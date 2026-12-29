/** A sign for every skill. Signs of the kit where one fits; the others are proposals, drawn to the
 * same grid of 24 and the same strokes. */
import {
  drawIcon,
  type KitIcon,
} from "../../packages/canvas-ui/src/kit/display";
import type { Rect } from "../../packages/canvas-ui/src/layout";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";

export const KNOWN: Readonly<Record<string, KitIcon>> = {
  "rally-point": "antenna",
  "deep-breath": "oxygen",
  "air-cache": "gas-cylinder",
  "light-touch": "joystick",
  redline: "gauge",
  "run-cold": "snowflake",
  "cool-hands": "turret",
  "called-shot": "target-lock",
  overcharge: "bolt",
  "jury-rig": "patch",
  "emergency-restart": "battery-charging",
  "strong-back": "backpack",
  "rush-job": "timer",
  "strip-it": "screwdriver",
  "field-bench": "toolbox",
  "drone-foreman": "drone",
};
type Sign = readonly [stroke: string, tint?: string, solid?: string];
const SHIELD =
    "M12 3L19.5 5.5V11C19.5 15.5 16.5 18.8 12 20.5C7.5 18.8 4.5 15.5 4.5 11V5.5Z",
  dot = (x: number, y: number, r = 1.3) =>
    `M${x - r} ${y}A${r} ${r} 0 1 1 ${x + r} ${y}A${r} ${r} 0 1 1 ${x - r} ${y}Z`;
/** Proposals. */
export const DRAWN: Readonly<Record<string, Sign>> = {
  // A shield set on the ground, with a strut behind it.
  brace: [
    "M8 3L15 5V10.5C15 14.5 12.3 17.2 8 19C3.9 17.2 2.5 14.5 2.5 10.5V5ZM15 9.5L21 20.5M2 21.5H22",
    "M8 3L15 5V10.5C15 14.5 12.3 17.2 8 19C3.9 17.2 2.5 14.5 2.5 10.5V5Z",
  ],
  // A magazine with half its rounds.
  "half-load": [
    "M7 2.5H17V18L15 21.5H7ZM10 13H14M10 16H14M10 19H13.5M7 10H17",
    "M7 10H17V18L15 21.5H7Z",
  ],
  // A heart held together over a crack.
  "last-stand": [
    "M12 20.5L4.4 12.6A4.6 4.6 0 0 1 11 6.2L12 7.3L13 6.2A4.6 4.6 0 0 1 19.6 12.6ZM12 7.3L9.8 11L14 13L11.5 16.5",
    "M12 7.3L9.8 11L14 13L11.5 16.5L12 20.5L19.6 12.6A4.6 4.6 0 0 0 13 6.2Z",
  ],
  // One person in front of another.
  "cover-me": [
    `${dot(16.5, 7, 2.7)}M12.5 20.5V16A4 4 0 0 1 20.5 16V20.5M2.5 6L6 4.8L9.5 6V12.5C9.5 15.8 8.2 18 6 19.3C3.8 18 2.5 15.8 2.5 12.5Z`,
    "M2.5 6L6 4.8L9.5 6V12.5C9.5 15.8 8.2 18 6 19.3C3.8 18 2.5 15.8 2.5 12.5Z",
  ],
  "patch-up": [
    "M5 7.5H19A2 2 0 0 1 21 9.5V18.5A2 2 0 0 1 19 20.5H5A2 2 0 0 1 3 18.5V9.5A2 2 0 0 1 5 7.5ZM8.5 7.5V5A1.5 1.5 0 0 1 10 3.5H14A1.5 1.5 0 0 1 15.5 5V7.5M12 10.7V17.3M8.7 14H15.3",
    "M5 7.5H19A2 2 0 0 1 21 9.5V18.5A2 2 0 0 1 19 20.5H5A2 2 0 0 1 3 18.5V9.5A2 2 0 0 1 5 7.5Z",
  ],
  // A drop inside a clock hand's sweep.
  "slow-dose": [
    "M12 6.5C14.5 9.7 16 11.8 16 14A4 4 0 0 1 8 14C8 11.8 9.5 9.7 12 6.5ZM12 2A10 10 0 1 1 3.3 7M3 2.8V7.2H7.4",
    "M12 6.5C14.5 9.7 16 11.8 16 14A4 4 0 0 1 8 14C8 11.8 9.5 9.7 12 6.5Z",
  ],
  // Pain that waits in an hourglass.
  numb: [
    "M5.5 2.5H18.5M5.5 21.5H18.5M7 2.5V6.5C7 9.5 12 10.5 12 12C12 13.5 7 14.5 7 17.5V21.5M17 2.5V6.5C17 9.5 12 10.5 12 12C12 13.5 17 14.5 17 17.5V21.5",
    "M7 6H17V6.5C17 9.5 12 10.5 12 12C12 10.5 7 9.5 7 6.5Z",
  ],
  "throw-medkit": [
    "M12.5 9.5H20.5A1 1 0 0 1 21.5 10.5V17.5A1 1 0 0 1 20.5 18.5H12.5A1 1 0 0 1 11.5 17.5V10.5A1 1 0 0 1 12.5 9.5ZM16.5 11.7V16.3M14.2 14H18.8M2.5 20C2.5 12 5 6.5 11.5 4.5M7.8 3L11.8 4.4L9.6 8",
    "M12.5 9.5H20.5A1 1 0 0 1 21.5 10.5V17.5A1 1 0 0 1 20.5 18.5H12.5A1 1 0 0 1 11.5 17.5V10.5A1 1 0 0 1 12.5 9.5Z",
  ],
  // A healing spot on the deck.
  "triage-field": [
    "M9.5 5.5H14.5V9.5H18.5V14.5H14.5V18.5H9.5V14.5H5.5V9.5H9.5ZM7 2.8A10.5 10.5 0 0 0 2.8 7M17 2.8A10.5 10.5 0 0 1 21.2 7M21.2 17A10.5 10.5 0 0 1 17 21.2M7 21.2A10.5 10.5 0 0 1 2.8 17",
    "M9.5 5.5H14.5V9.5H18.5V14.5H14.5V18.5H9.5V14.5H5.5V9.5H9.5Z",
  ],
  "map-swap": [
    "M2.5 4.5L6 3L9.5 4.5V11.5L6 10L2.5 11.5ZM14.5 13L18 11.5L21.5 13V20.5L18 19L14.5 20.5ZM13 5H19.5M16.5 2L19.5 5L16.5 8M11 18H4.5M7.5 15L4.5 18L7.5 21",
    "M2.5 4.5L6 3L9.5 4.5V11.5L6 10L2.5 11.5ZM14.5 13L18 11.5L21.5 13V20.5L18 19L14.5 20.5Z",
  ],
  // A ring on a line.
  "throw-line": [
    `${dot(16, 15.5, 5.5)}${dot(16, 15.5, 2.3)}M2.5 3C7 3 4 9 8 9C11 9 9.5 12.5 11.2 13M16 10V13.2M16 17.8V21M10.5 15.5H13.7M18.3 15.5H21.5`,
    dot(16, 15.5, 5.5),
  ],
  // A ship and the trail behind it.
  "read-wake": [
    "M16.5 2.5L21.5 9L16.5 8L12.5 11ZM12.5 12.5L10.5 15M9 11L6.5 14M8.8 17L6.5 19.5M5 16L2.8 18.5M14 15L12 17.5",
    "M16.5 2.5L21.5 9L16.5 8L12.5 11Z",
  ],
  // Three ships under way together.
  convoy: [
    "M12 2.5L15.5 10L12 8.5L8.5 10ZM5.5 10.5L9 18L5.5 16.5L2 18ZM18.5 10.5L22 18L18.5 16.5L15 18ZM12 14V21.5",
    "M12 2.5L15.5 10L12 8.5L8.5 10ZM5.5 10.5L9 18L5.5 16.5L2 18ZM18.5 10.5L22 18L18.5 16.5L15 18Z",
  ],
  // The brackets of a lock, and the ship out of them.
  "break-lock": [
    "M2.5 7V2.5H7M11 2.5H15.5V7M2.5 11V15.5H7M9 9H20.5M16.5 5L20.5 9L16.5 13M9 13L6 20.5M13 15L11 20.5",
  ],
  // A shield, one side pushed to the other.
  "shift-shields": [
    `${SHIELD}M12 3V20.5M14 11.5H7.5M10 9L7.5 11.5L10 14`,
    "M12 3L4.5 5.5V11C4.5 15.5 7.5 18.8 12 20.5Z",
  ],
  // One roof over two ships.
  umbrella: [
    "M2 12A10 9 0 0 1 22 12C19.5 10.3 17 10.3 15.3 12C13.4 10.3 10.6 10.3 8.7 12C7 10.3 4.5 10.3 2 12ZM8 15.5L10.5 21.5H5.5ZM16 15.5L18.5 21.5H13.5Z",
    "M2 12A10 9 0 0 1 22 12C19.5 10.3 17 10.3 15.3 12C13.4 10.3 10.6 10.3 8.7 12C7 10.3 4.5 10.3 2 12Z",
  ],
  // A fault seen through a wall.
  "fault-finder": [
    `${dot(10, 10, 7)}M15 15L21.5 21.5M10 6.5V10.5`,
    dot(10, 10, 7),
    dot(10, 13.3, 1.2),
  ],
  // A reactor pushed past its mark.
  "push-it": [
    "M12 21.5A8 8 0 0 1 4.6 10.5M12 21.5A8 8 0 0 0 19.4 10.5M8 9.5L12 5.5L16 9.5M8 5.5L12 1.8L16 5.5M12 10.5L9.7 14.5H14.3L12 18.5",
  ],
  // The health of one part moves to the other.
  cannibalise: [
    "M14.5 12.5H21.5V20.5H14.5ZM2.5 3.5H4.5M7.5 3.5H9.5V5.5M9.5 8.5V11.5H7.5M4.5 11.5H2.5V9M2.5 6V3.5M12.5 5.5H18V9.5M15.3 7L18 9.8L20.7 7",
    "M14.5 12.5H21.5V20.5H14.5Z",
  ],
  // Armour made to measure.
  "custom-order": [
    "M7.5 3L10 5H14L16.5 3L21 6L18.5 10.5V20.5H5.5V10.5L3 6ZM9 11.5V16.5M12 11.5V16.5M15 11.5V16.5M8 13H10M11 15H13M14 12.7H16",
    "M7.5 3L10 5H14L16.5 3L21 6L18.5 10.5V20.5H5.5V10.5L3 6Z",
  ],
  "shield-patient": [`${SHIELD}M12 7.5V15.5M8 11.5H16`, SHIELD],
  // Two tanks and the hose between them.
  "shared-air": [
    "M3 11A2.5 2.5 0 0 1 8 11V21H3ZM16 11A2.5 2.5 0 0 1 21 11V21H16ZM5.5 8.5V6C5.5 3.5 7 2.5 9 2.5H15C17 2.5 18.5 3.5 18.5 6V8.5M12 10V16M10 12L12 10L14 12",
    "M3 15H8V21H3ZM16 15H21V21H16Z",
  ],
  // A hull passes and takes somebody in.
  scoop: [
    `${dot(17, 6, 2.2)}M2.5 9C2.5 17 8 20.5 21.5 20.5M2.5 9L9 8M9 8C9 12.5 12.5 14.5 21.5 14.5V20.5M14.5 8.5L11.5 11M11.3 8V11.2H14.5`,
    "M2.5 9L9 8C9 12.5 12.5 14.5 21.5 14.5V20.5C8 20.5 2.5 17 2.5 9Z",
  ],
  // Away, and still shooting back.
  "parting-shot": [
    "M12 2.5L17 9H14V13.5H10V9H7ZM6 15.5L4 19M12 16.5V21.5M18 15.5L20 19",
    "M12 2.5L17 9H14V13.5H10V9H7Z",
  ],
  // One side of the shield, blown out.
  "vent-arc": [
    "M4 3.5C8.5 6 10.5 9 10.5 12C10.5 15 8.5 18 4 20.5M14 7C15.5 5.5 17 8.5 21 6.5M14 12C15.5 10.5 17 13.5 21 11.5M14 17C15.5 15.5 17 18.5 21 16.5",
    "M4 3.5C8.5 6 10.5 9 10.5 12C10.5 15 8.5 18 4 20.5Z",
  ],
};
const made = new Map<string, Path2D>();
const path = (d: string) => {
  let p = made.get(d);
  if (!p) made.set(d, (p = new Path2D(d)));
  return p;
};
export function drawSign(
  ui: CanvasUI,
  id: string,
  r: Rect,
  color: string,
  weight = 1,
) {
  const own = DRAWN[id];
  if (!own) {
    drawIcon(ui, r, KNOWN[id] ?? "star", { color, tint: 0.3 });
    return;
  }
  const c = ui.ctx,
    size = Math.min(r.w, r.h);
  c.save();
  c.translate(r.x + (r.w - size) / 2, r.y + (r.h - size) / 2);
  c.scale(size / 24, size / 24);
  c.fillStyle = color;
  if (own[1]) {
    c.save();
    c.globalAlpha *= 0.3;
    c.fill(path(own[1]));
    c.restore();
  }
  c.strokeStyle = color;
  c.lineWidth = Math.max(1.6, Math.min(2.2, 34 / size)) * weight;
  c.lineCap = c.lineJoin = "round";
  c.stroke(path(own[0]));
  if (own[2]) c.fill(path(own[2]));
  c.restore();
}
