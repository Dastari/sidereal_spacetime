import type { Instrument } from "./orbital-instruments";

// Decorative glass and metal inserts for the Blender kit's instrument bezels.
// One high-contrast shape per tile remains legible at a 20 px deck footprint.
const phosphor: Record<Instrument, [string, string]> = {
  chart: ["#4c76f5", "#90ecff"],
  adapter: ["#666382", "#aaa8b8"],
  course: ["#439aff", "#c1faff"],
  scanner: ["#16bdcf", "#84fff1"],
  patient: ["#3285ee", "#8dfffe"],
  pulse: ["#ee4873", "#ffb8bb"],
  garden: ["#18d69f", "#90ff95"],
  manifest: ["#e0942e", "#fff28d"],
  capacitor: ["#ef684e", "#ffc744"],
  security: ["#b34186", "#ffada7"],
  comms: ["#766aff", "#86faff"],
  grille: ["#4b4c66", "#bdc4d9"],
};

export function drawInstrument(
  ctx: CanvasRenderingContext2D,
  art: Instrument,
  wide: boolean,
) {
  const width = wide ? 218 : 128;
  ctx.scale(256 / width, 1);
  const [mid, lit] = phosphor[art],
    white = "#eeffff",
    dark = "#22316d";
  const fill = (ink: string, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = ink;
    ctx.fillRect(x, y, w, h);
  };
  const line = (ink: string, size: number, ...points: number[]) => {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2)
      ctx.lineTo(points[i], points[i + 1]);
    ctx.strokeStyle = ink;
    ctx.lineWidth = size;
    ctx.stroke();
  };
  const ring = (
    r: number,
    ink: string,
    size: number,
    from = 0,
    to = Math.PI * 2,
  ) => {
    ctx.beginPath();
    ctx.arc(64, 64, r, from, to);
    ctx.lineWidth = size;
    ctx.strokeStyle = ink;
    ctx.stroke();
  };
  fill(dark, 0, 0, width, 128);
  if (art === "adapter") {
    fill(mid, 1, 1, 126, 126);
    fill("#43405c", 7, 6, 114, 116);
    fill(lit, 7, 6, 114, 3);
    for (const x of [12, 106]) {
      for (const y of [15, 107]) fill(lit, x + 1, y, 7, 7);
      for (let i = 0; i < 5; i++) fill("#211d37", x - 3, 42 + i * 9, 15, 5);
    }
    return;
  }
  if (art === "grille") {
    // Recessed louvers and a safety tab instead of another glowing readout.
    fill(mid, 3, 4, 122, 120);
    for (let i = 0; i < 5; i++) {
      const y = 12 + i * 19;
      fill("#080c20", 10, y, 108, 17);
      fill("#747988", 12, y + 2, 104, 8);
      fill(lit, 12, y + 2, 104, 3);
      fill("#4a4658", 14, y + 9, 102, 4);
    }
    fill("#ff9526", 77, 111, 33, 6);
    fill(white, 77, 111, 13, 6);
    fill("#66d5ff", 15, 111, 10, 5);
    return;
  }

  const glass = ctx.createLinearGradient(0, 0, 0, 128);
  glass.addColorStop(0, lit);
  glass.addColorStop(0.07, mid);
  glass.addColorStop(0.9, dark);
  glass.addColorStop(1, mid);
  ctx.fillStyle = glass;
  ctx.fillRect(2, 2, width - 4, 124);
  const glow = ctx.createRadialGradient(61, 58, 4, 61, 58, 118);
  glow.addColorStop(0, mid);
  // Carry the instrument's own phosphor out to the dial. At deck zoom it
  // still separates the two bridge stations after the thin traces mip away.
  glow.addColorStop(0.32, mid);
  glow.addColorStop(0.75, dark);
  glow.addColorStop(1, "#090f37");
  ctx.fillStyle = glow;
  ctx.fillRect(5, 5, width - 10, 118);
  for (let i = 0; i < 6; i++) {
    fill("#91deff21", 14 + i * 20, 12, 1, 104);
    fill("#91deff21", 11, 14 + i * 20, width - 22, 1);
  }
  fill(lit, 9, 7, 44, 5);
  fill(white, 56, 7, 11, 5);
  fill(lit, width - 34, 7, 8, 5);
  fill("#ffbf49", width - 22, 7, 11, 5);
  fill(mid, 10, 116, width - 20, 4);
  if (wide) {
    fill(mid, 121, 19, 2, 90);
    fill("#91deff22", 128, 18, 82, 92);
    for (const [i, length] of [53, 71, 37].entries()) {
      fill(i === 0 ? white : lit, 132, 25 + i * 11, length, 5);
    }
    if (art === "course" || art === "comms" || art === "pulse") {
      line(lit, 5, 132, 93, 150, 92, 158, 77, 171, 88, 189, 68, 206, 62);
      fill(white, 184, 63, 9, 9);
    } else
      for (const [i, height] of [13, 23, 39, 32, 18, 29, 9].entries()) {
        fill(i === 2 ? white : lit, 132 + i * 11, 103 - height, 7, height);
      }
  } else {
    // Compact wall diagnostic grid, with a separate strip below the icon.
    fill("#111846bb", 9, 91, 110, 22);
    for (const [i, h] of [8, 14, 10, 6, 12, 15, 9].entries()) {
      fill(i === 1 ? white : lit, 14 + 6 * i, 110 - h, 4, h);
    }
    fill(lit, 67, 95, 46, 5);
    fill(white, 67, 104, 25, 4);
    fill(mid, 96, 104, 12, 4);
    ctx.translate(14, 2);
    ctx.scale(0.78, 0.78);
  }
  ctx.shadowColor = lit;
  ctx.shadowBlur = 3;
  switch (art) {
    case "chart":
      for (const [x, y] of [
        [19, 42],
        [32, 19],
        [96, 99],
        [102, 72],
      ]) {
        fill(white, x, y, 5, 5);
      }
      ctx.translate(64, 60);
      ctx.rotate(-0.48);
      ctx.beginPath();
      ctx.arc(0, 0, 31, 0, Math.PI * 2);
      ctx.fillStyle = lit;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(0, 0, 55, 10, 0, -0.85, Math.PI + 0.85);
      ctx.lineWidth = 6;
      ctx.strokeStyle = white;
      ctx.stroke();
      break;
    case "scanner":
      ring(40, lit, 6);
      ring(24, lit, 3);
      line(lit, 2, 16, 64, 112, 64);
      line(lit, 2, 64, 16, 64, 104);
      fill(white, 60, 60, 8, 8);
      fill("#ffb742", 36, 67, 13, 13);
      fill(white, 77, 46, 12, 12);
      fill(lit, 69, 85, 7, 7);
      break;
    case "course":
      ring(35, lit, 5, 0.39, Math.PI - 0.39);
      ring(35, lit, 5, Math.PI + 0.39, 2 * Math.PI - 0.39);
      line(lit, 5, 10, 64, 36, 64);
      line(lit, 5, 92, 64, 118, 64);
      ctx.beginPath();
      ctx.moveTo(64, 35);
      ctx.lineTo(90, 80);
      ctx.lineTo(64, 71);
      ctx.lineTo(38, 80);
      ctx.closePath();
      ctx.fillStyle = white;
      ctx.fill();
      fill("#ffc04b", 60, 83, 9, 8);
      break;
    case "patient":
      // Cabin diagnostic, entirely schematic. Brackets frame the scan area.
      for (const side of [-1, 1]) {
        const x = 64 + side * 42;
        for (const y of [23, 105])
          line(lit, 4, x - side * 14, y, x, y, x, y + (y === 23 ? 12 : -12));
        fill(lit, 64 + (side < 0 ? -14 : 4), 72, 10, 30);
        line(
          lit,
          8,
          64 + side * 13,
          46,
          64 + side * 23,
          50,
          64 + side * 28,
          74,
        );
      }
      fill(lit, 54, 19, 20, 19);
      fill(lit, 50, 43, 28, 32);
      fill(white, 63, 23, 11, 5);
      fill("#114383", 54, 52, 20, 5);
      fill("#114383", 54, 61, 20, 5);
      break;
    case "pulse":
      fill(white, 51, 17, 26, 60);
      fill(white, 34, 34, 60, 26);
      line(lit, 5, 10, 95, 42, 95, 51, 86, 63, 103, 76, 77, 85, 95, 118, 95);
      break;
    case "capacitor":
      ring(38, lit, 6, -0.57, 1.96);
      ring(38, lit, 6, 2.58, 5.11);
      line(white, 11, 72, 25, 48, 65, 80, 65, 56, 103);
      break;
    case "manifest":
      line(lit, 6, 27, 45, 64, 25, 101, 45, 101, 83, 64, 104, 27, 83, 27, 45);
      line(white, 6, 27, 45, 64, 65, 101, 45);
      line(white, 6, 64, 65, 64, 104);
      line(lit, 7, 44, 36, 80, 56, 80, 70);
      break;
    case "security":
      // Split bulkhead schematic, independent of the actual lock state.
      line(lit, 7, 28, 99, 28, 43, 45, 26, 83, 26, 100, 43, 100, 99);
      line(white, 6, 64, 27, 64, 100);
      line(lit, 6, 39, 59, 49, 68, 39, 77);
      line(lit, 6, 89, 59, 79, 68, 89, 77);
      break;
    case "garden":
      line(white, 6, 64, 98, 64, 63, 88, 40);
      line(lit, 7, 64, 63, 67, 40, 80, 29, 104, 24, 100, 52, 81, 63, 64, 63);
      line(lit, 7, 63, 79, 44, 80, 26, 67, 22, 47, 44, 49, 58, 61, 63, 79);
      fill(white, 40, 98, 48, 6);
      break;
    case "comms":
      for (const r of [24, 40]) {
        ring(r, lit, 6, -0.8, 0.8);
        ring(r, lit, 6, Math.PI - 0.8, Math.PI + 0.8);
      }
      fill(white, 53, 52, 22, 22);
      line(white, 5, 47, 103, 64, 67, 81, 103);
      fill("#ffac2e", 59, 28, 10, 8);
      break;
  }
}
