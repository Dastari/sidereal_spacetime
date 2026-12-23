import { drawnGood, SUBSTANCES } from "@sidereal/content/contraband";
import { PROVISIONS } from "@sidereal/content/provisions";
import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

export const provisionIconIds = [...PROVISIONS, ...SUBSTANCES].map((p) => p.id);
/** Wrapper and content colours of one product; the outline is the same for all. */
const INK: Readonly<Record<string, readonly [pack: string, food: string]>> = {
  "food-noodle-bowl": ["#d8554b", "#ffd98a"],
  "food-dumplings": ["#c98a4b", "#fff1d6"],
  "food-bean-stew": ["#4f9d69", "#b8653a"],
  "food-garden-wrap": ["#e8c98c", "#79c267"],
  "food-ration-bar": ["#4f86c6", "#e3b66b"],
  "drink-coffee": ["#efe6d8", "#8a5a3c"],
  "drink-tea": ["#efe6d8", "#8fc46a"],
  "drink-water": ["#bfe9ff", "#5fb8ee"],
  "drink-citrus-fizz": ["#ffb23e", "#fff3c4"],
  "drink-ring-tonic": ["#e2e9ff", "#b58cff"],
  // Drawn until the bottle of its own is approved (#718).
  "contraband-bilgefire": ["#ff9a1f", "#c8202c"],
};

/** Food, drink and contraband, drawn on a 48-unit board so a small slot stays readable. */
export function drawProvisionIcon(ui: CanvasUI, r: Rect, id: string): boolean {
  const item = drawnGood(id);
  const ink = INK[id];
  if (!item || !ink || !(r.w > 0) || !(r.h > 0)) return false;
  const [pack, food] = ink;
  const dark = uiTheme.surface.scrim,
    light = uiTheme.colors.text;
  const c = ui.ctx;
  const scale = Math.min(r.w, r.h) / 48;
  c.save();
  c.translate(r.x + r.w / 2, r.y + r.h / 2);
  c.scale(scale, scale);
  c.lineWidth = 2;
  c.lineJoin = "round";
  c.strokeStyle = dark;
  const shape = (color: string, path: () => void) => {
    c.beginPath();
    path();
    c.closePath();
    c.fillStyle = color;
    c.fill();
    c.stroke();
  };
  const box = (
    color: string,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number | number[] = 2,
  ) => shape(color, () => c.roundRect(x, y, w, h, radius));
  const taper = (
    color: string,
    top: number,
    bottom: number,
    y0: number,
    y1: number,
  ) =>
    shape(color, () => {
      c.moveTo(-top, y0);
      c.lineTo(top, y0);
      c.lineTo(bottom, y1);
      c.lineTo(-bottom, y1);
    });
  const steam = () => {
    c.save();
    c.strokeStyle = light;
    c.globalAlpha *= 0.7;
    c.lineCap = "round";
    for (const x of [-7, 0, 7]) {
      c.beginPath();
      c.moveTo(x, -13);
      c.quadraticCurveTo(x + 4, -16, x, -18);
      c.quadraticCurveTo(x - 3, -20, x, -22);
      c.stroke();
    }
    c.restore();
  };
  switch (item.shape) {
    case "bowl":
      steam();
      shape(food, () => c.ellipse(0, -4, 18, 6, 0, 0, Math.PI * 2));
      shape(pack, () => {
        c.moveTo(-20, -3);
        c.quadraticCurveTo(-16, 16, -8, 18);
        c.lineTo(8, 18);
        c.quadraticCurveTo(16, 16, 20, -3);
        c.quadraticCurveTo(0, 6, -20, -3);
      });
      break;
    case "box":
      box(pack, -19, 0, 38, 17, [2, 2, 5, 5]);
      for (const x of [-11, 0, 11])
        shape(food, () => c.arc(x, -1, 6.5, Math.PI, 0));
      box(pack, -19, 0, 38, 7);
      break;
    case "wrap":
      c.rotate(-0.5);
      box(food, -8, -19, 16, 14, 6);
      box(pack, -9, -12, 18, 17, 3);
      box(light, -10, 0, 20, 19, 3);
      break;
    case "bar":
      c.rotate(-0.35);
      box(food, 4, -8, 17, 16, 3);
      box(pack, -21, -10, 31, 20, 2);
      box(light, -14, -4, 16, 8, 1);
      break;
    case "cup":
      steam();
      taper(pack, 12, 9, -8, 20);
      taper(food, 11.4, 10, -1, 11);
      box(dark, -14, -12, 28, 5, 2);
      break;
    case "bottle":
      box(food, -4, -22, 8, 6, 1);
      shape(pack, () => {
        c.moveTo(-4, -16);
        c.lineTo(4, -16);
        c.lineTo(9, -8);
        c.lineTo(9, 20);
        c.lineTo(-9, 20);
        c.lineTo(-9, -8);
      });
      box(food, -9, -2, 18, 12, 0);
      break;
    case "can":
      box(pack, -10, -17, 20, 36, 4);
      box(food, -10, -7, 20, 14, 0);
      box(light, -8, -20, 16, 4, 2);
      break;
    case "glass":
      taper(pack, 14, 5, -16, 4);
      taper(food, 11, 5, -9, 4);
      box(pack, -1.5, 4, 3, 12, 0);
      box(pack, -9, 16, 18, 4, 2);
      break;
  }
  c.restore();
  return true;
}
