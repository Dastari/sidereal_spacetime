import { drawSlot } from "./slot-grid";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { drawProductionFlow } from "./production-flow";
import { drawGauge } from "./glass-controls";
import { drawHudIcon } from "./hud-icons";
import { drawGlassMedia, type GlassMediaSource } from "./glass-media";

/** Isolated routing specimen. No world order, inventory or connection is created. */
export function createProcessorGallery(
  ui: CanvasUI,
  reduced: () => boolean,
  art: Record<string, GlassMediaSource> = {},
) {
  let running = true,
    blocked = false,
    elapsed = 0,
    previous = 0;
  return ({ x, y, w, h }: Rect) => {
    const now = performance.now(),
      active = running && !blocked;
    if (active && previous) elapsed += Math.min(80, now - previous);
    previous = now;
    if (active) ui.invalidate();
    const state = blocked ? "blocked" : running ? "running" : "idle";
    const percent = (elapsed % 12000) / 12000;
    const compact = w < 560;
    const cy = y + (h - 80) / 2;
    const row = Math.min(118, (h - 136) / 3);
    if (w < 200 || h < 205) return;
    const middle = x + w * (compact ? 0.36 : 0.405),
      size = Math.min(w * 0.31, h - 120, 340);
    const inlet = x + w * 0.17,
      end = x + w * (compact ? 0.715 : 0.75);
    const large = row >= 68 && w >= 700;
    const options = {
      timeMs: elapsed,
      reducedMotion: reduced(),
      state,
    } as const;
    const left = middle - size * 0.4,
      right = middle + size * 0.4;
    drawProductionFlow(ui, {
      ...options,
      kind: "belt",
      from: { x: inlet, y: cy },
      to: { x: left, y: cy },
    });
    const branches = ["Iron", "Copper", "Residue"];
    branches.forEach((name, i) => {
      const yy = cy + (i - 1) * row;
      drawProductionFlow(ui, {
        ...options,
        kind: "belt",
        state: i === 2 && blocked ? "blocked" : active ? "running" : "idle",
        from: { x: right, y: cy + (i - 1) * Math.min(25, size / 5) },
        to: { x: end, y: yy },
      });
      const color =
        i === 2 ? (blocked ? palette.red : palette.gold) : palette.green;
      const a = end + 6;
      const terminalW = x + w - a;
      const cardH = Math.min(84, row - 8);
      if (cardH > 45)
        drawSlot(
          ui,
          { x: a, y: yy - cardH / 2, w: terminalW, h: cardH },
          { well: true },
        );
      const pic = art[["iron-ingot", "copper-cathode", "raw-scrap"][i]];
      const iconSize = large && pic ? Math.min(terminalW * 0.32, cardH - 8) : 0;
      if (iconSize)
        drawGlassMedia(
          ui,
          { x: a + 8, y: yy - iconSize / 2, w: iconSize, h: iconSize },
          pic,
        );
      const tx = a + iconSize + 9,
        tw = terminalW - iconSize - 18;
      const fraction = [0.55, 0.27, 0.18][i];
      const spacious = cardH >= 55;
      ui.text(
        name,
        tx,
        yy - (spacious ? 22 : 12),
        large ? 17 : 13,
        palette.text,
        tw,
      );
      if (spacious)
        ui.text(
          Math.round(fraction * 100) + "%" + (large ? "  yield" : ""),
          tx,
          yy - 2,
          13,
          color,
          tw,
        );
      ui.bar(
        { x: tx, y: yy + (spacious ? 15 : 5), w: tw, h: spacious ? 7 : 5 },
        fraction,
        color,
      );
      const c = ui.ctx;
      c.save();
      c.beginPath();
      c.arc(end, yy, 6, 0, 2 * Math.PI);
      c.fillStyle = color;
      c.strokeStyle = palette.well;
      c.lineWidth = 3;
      c.fill();
      c.stroke();
      c.restore();
    });
    const source = {
      x,
      y: cy - Math.min(row, 80) * 0.55,
      w: inlet - x - 8,
      h: Math.min(row, 80),
    };
    if (row >= 76) {
      drawSlot(
        ui,
        { x, y: source.y - 9, w: source.w, h: source.h + 40 },
        { well: true },
      );
    }
    if (art["raw-scrap"]) drawGlassMedia(ui, source, art["raw-scrap"]);
    else drawHudIcon(ui, source, "cargo", { color: palette.muted });
    ui.text(
      "Scrap",
      x + 10,
      source.y + source.h + 2,
      14,
      palette.text,
      source.w,
    );
    const machine = {
      x: middle - size / 2,
      y: cy - size / 2,
      w: size,
      h: size,
    };
    if (art.recycler) drawGlassMedia(ui, machine, art.recycler);
    else drawHudIcon(ui, machine, "gear", { color: palette.blue });
    ui.text(
      blocked ? "Residue blocked" : active ? "Sorting & grinding" : "Standby",
      x,
      y,
      16,
      blocked ? palette.red : palette.blue,
      w,
    );
    if (row >= 80) {
      const stages = ["Intake", "Shredder", "Sorter"];
      const phase = Math.floor(percent * 3);
      const sw = Math.min((w - 12) / 3, 152);
      stages.forEach((label, i) => {
        const tx = x + (sw + 5) * i;
        const tone = blocked
          ? palette.red
          : !running
            ? palette.muted
            : i <= phase
              ? palette.green
              : palette.line;
        ui.text(
          label,
          tx,
          y + 30,
          14,
          i === phase ? palette.text : palette.muted,
          sw,
        );
        ui.bar(
          { x: tx, y: y + 52, w: sw - 5, h: 5 },
          i < phase ? 1 : i > phase ? 0 : percent * 3 - phase,
          tone,
        );
      });
    }
    const bar = y + h - 101;
    drawGauge(ui, { x, y: bar, w: 54, h: 54 }, percent, 1);
    ui.text("Cycle progress", x + 62, bar + 6, 14, palette.text, w - 72);
    ui.bar(
      { x: x + 62, y: bar + 28, w: w - 72, h: 10 },
      percent,
      blocked ? palette.red : palette.blue,
    );
    ui.button(
      "line-run",
      running ? "Standby" : "Run",
      { x, y: y + h - 44, w: (w - 8) / 2, h: 44 },
      () => {
        running = !running;
        ui.invalidate();
      },
      { variant: "secondary" },
    );
    ui.button(
      "line-jam",
      blocked ? "Clear jam" : "Block outlet",
      { x: x + (w + 8) / 2, y: y + h - 44, w: (w - 8) / 2, h: 44 },
      () => {
        blocked = !blocked;
        ui.invalidate();
      },
      { variant: blocked ? "danger" : "ghost" },
    );
  };
}
