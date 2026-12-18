import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

// Half extents on a 48-unit artboard. The stencil stays the same size on
// every case so it remains legible even in a 30 px action bar slot.
const packs = {
  "ammo-mag-sidearm": { w: 15, h: 17, ink: "#6fe8ff", badge: "ring" },
  "ammo-mag-carbine": { w: 14, h: 22, ink: "#adef76", badge: "bars" },
  "ammo-mag-heavy-slug": { w: 21, h: 20, ink: "#ffbb55", badge: "block" },
  "ammo-pack-scatter": { w: 22, h: 16, ink: "#ff8072", badge: "grid" },
  "ammo-mag-penetrator": { w: 17, h: 22, ink: "#c9a1ff", badge: "diamond" },
} as const;

export const supplyIconIds = Object.keys(packs);

/** Paint a sealed supply case. Leave other definitions to the bitmap painter. */
export function drawSupplyIcon(ui: CanvasUI, r: Rect, id: string): boolean {
  if (
    !Object.hasOwn(packs, id) ||
    r.w <= 0 ||
    r.h <= 0 ||
    !Number.isFinite(r.x + r.y + r.w + r.h)
  )
    return false;

  const { w, h, ink, badge } = packs[id as keyof typeof packs];
  const c = ui.ctx;
  const scale = Math.min(r.w, r.h) / 48;
  const rubber = "#111d30";

  // A centered plate with clipped corners, also used for the stencil.
  function plate(x: number, y: number, cut: number, color: string, dy = 0) {
    c.beginPath();
    c.moveTo(-x + cut, dy - y);
    c.lineTo(x - cut, dy - y);
    c.lineTo(x, dy - y + cut);
    c.lineTo(x, dy + y - cut);
    c.lineTo(x - cut, dy + y);
    c.lineTo(-x + cut, dy + y);
    c.lineTo(-x, dy + y - cut);
    c.lineTo(-x, dy - y + cut);
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }

  c.save();
  c.translate(r.x + r.w / 2, r.y + r.h / 2);
  c.scale(scale, scale);
  c.shadowBlur = c.shadowOffsetX = c.shadowOffsetY = 0;

  // Recessed steel shell, raised lid, paired corner clasps and seal lights.
  plate(w + 1, h + 1, 6, rubber);
  plate(w, h, 5, "#65788e");
  plate(w, h - 1, 5, "#d4e3ee", -1);
  plate(w - 2, h - 3, 4, "#354960", 1);
  c.fillStyle = rubber;
  c.fillRect(-w, 6 - h, w * 2, 2);
  for (const x of [-w + 5, w - 9]) {
    c.fillRect(x, -h, 4, 9);
    c.fillRect(x, h - 6, 4, 6);
  }
  c.fillStyle = ink;
  c.fillRect(-4, 3 - h, 8, 2);
  c.fillRect(-4, h - 6, 3, 2);
  c.fillRect(1, h - 6, 3, 2);

  plate(w - 3, 9, 3, rubber, 1);
  plate(w - 5, 7, 2, ink, 1);
  c.fillStyle = rubber;
  switch (badge) {
    case "ring":
      plate(5, 5, 3, rubber, 1);
      plate(2, 2, 1, ink, 1);
      break;
    case "bars":
      c.fillRect(-5, -4, 4, 10);
      c.fillRect(1, -4, 4, 10);
      break;
    case "block":
      plate(7, 5, 2, rubber, 1);
      break;
    case "grid":
      for (const x of [-5, 1]) {
        c.fillRect(x, -4, 4, 4);
        c.fillRect(x, 2, 4, 4);
      }
      break;
    case "diamond":
      plate(6, 6, 6, rubber, 1);
      break;
  }
  c.restore();
  return true;
}
