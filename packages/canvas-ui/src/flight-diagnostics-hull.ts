import { onDark } from "./later-builds";
import { MAP_PAPER } from "./kit/data/map-view";
import { alpha, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { type CanvasUI, palette as p } from "./toolkit";
import type { FlightReading, Tab } from "./flight-diagnostics-model";

export const force = (v: number) =>
  v >= 1e6 ? (v / 1e6).toFixed(2) + " MN" : (v / 1000).toFixed(1) + " kN";
const offset = (v: number, negative: string, positive: string) =>
  Math.abs(v) < 0.005
    ? ""
    : Math.abs(v).toFixed(2) + " m " + (v < 0 ? negative : positive);
export function massOffset(r: FlightReading) {
  const { flight: f, plan } = r;
  if (!f) return "Awaiting flight data";
  return (
    [
      offset(f.cy - plan.cy, "aft", "fore"),
      offset(f.cx - plan.cx, "port", "starboard"),
    ]
      .filter(Boolean)
      .join(", ") || "Centred"
  );
}
export const drawFlightHull = (...of: Parameters<typeof paintFlightHull>) =>
  onDark(() => paintFlightHull(...of));
function paintFlightHull(ui: CanvasUI, r: Rect, data: FlightReading, tab: Tab) {
  const { plan, flight: f } = data,
    c = ui.ctx;
  const x = r.x + r.w / 2,
    y = r.y + r.h / 2;
  const compact = r.h < 386 || r.w < 380;
  const scale = Math.min(
    (r.w * 0.51) / Math.max(1, plan.beam),
    (r.h * 0.55) / Math.max(1, plan.length),
  );
  const X = (n: number) => x + (n - plan.cx) * scale,
    Y = (n: number) => y - (n - plan.cy) * scale;
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h);
  c.clip();
  c.fillStyle = MAP_PAPER;
  c.fillRect(r.x, r.y, r.w, r.h);
  const gap = Math.max(12, scale);
  c.beginPath();
  c.strokeStyle = alpha(p.line, 0.16);
  c.lineWidth = 0.8;
  for (let dx = 0; dx < r.w / 2; dx += gap)
    for (const s of [-1, 1]) {
      c.moveTo(x + dx * s, r.y);
      c.lineTo(x + dx * s, r.y + r.h);
    }
  for (let dy = 0; dy < r.h / 2; dy += gap)
    for (const s of [-1, 1]) {
      c.moveTo(r.x, y + dy * s);
      c.lineTo(r.x + r.w, y + dy * s);
    }
  c.stroke();
  c.strokeStyle = alpha(p.blue, 0.5);
  c.setLineDash([4, 5]);
  c.beginPath();
  c.moveTo(r.x, y);
  c.lineTo(r.x + r.w, y);
  c.moveTo(x, r.y);
  c.lineTo(x, r.y + r.h);
  c.stroke();
  c.setLineDash([]);
  for (const { plate, rings } of plan.hulls) {
    c.beginPath();
    for (const loop of rings) {
      loop.forEach(([u, v], i) =>
        i ? c.lineTo(X(u), Y(v)) : c.moveTo(X(u), Y(v)),
      );
      c.closePath();
    }
    c.fillStyle = alpha(plate ? p.muted : p.blue, 0.2);
    c.fill("evenodd");
    c.strokeStyle = alpha(plate ? p.muted : p.blue, 0.7);
    c.lineWidth = 1.5;
    c.stroke();
    c.save();
    c.clip("evenodd");
    c.strokeStyle = alpha(p.blue, 0.22);
    c.lineWidth = 0.7;
    c.beginPath();
    for (let i = -Math.ceil(plan.length / 2); i <= plan.length / 2; i++) {
      c.moveTo(r.x, y + i * scale);
      c.lineTo(r.x + r.w, y + i * scale);
    }
    for (let i = -Math.ceil(plan.beam / 2); i <= plan.beam / 2; i++) {
      c.moveTo(x + i * scale, r.y);
      c.lineTo(x + i * scale, r.y + r.h);
    }
    c.stroke();
    c.restore();
  }
  const max = Math.max(
    0.01,
    ...data.systems.map((m) => (tab === "Power" ? m.draw : m.thermal)),
  );
  for (const m of data.systems) {
    const u = X(m.x),
      v = Y(m.y),
      w = m.w * scale,
      h = m.h * scale;
    const intensity =
      tab === "Power" ? m.draw / max : tab === "Thermal" ? m.thermal / max : 0;
    c.fillStyle = m.broken
      ? p.red
      : intensity > 0
        ? alpha(p.gold, 0.23 + 0.77 * intensity)
        : m.drive
          ? m.throttle > 0.001
            ? p.blue
            : alpha(p.blue, 0.55)
          : m.weapon
            ? p.text
            : m.attach === "interior"
              ? alpha(p.muted, 0.22)
              : alpha(p.muted, 0.7);
    c.strokeStyle = MAP_PAPER;
    c.lineWidth = 1;
    c.fillRect(u, v, w, h);
    c.strokeRect(u, v, w, h);
    if (m.weapon && Math.min(w, h) > 7) {
      const radius = Math.min(w, h) * 0.36;
      c.beginPath();
      c.arc(u + w / 2, v + h / 2, radius, 0, 2 * Math.PI);
      c.fillStyle = MAP_PAPER;
      c.fill();
      c.strokeStyle = p.text;
      c.stroke();
      c.fillStyle = p.blue;
      for (const side of [-1, 1])
        c.fillRect(
          u + w / 2 + side * radius * 0.32 - 0.8,
          v + h * 0.08,
          1.6,
          h * 0.48,
        );
    } else if (m.drive && w > 6 && h > 7) {
      c.fillStyle = MAP_PAPER;
      for (let j = 3; j < h - 1; j += 4) c.fillRect(u + 2, v + j, w - 4, 1.6);
      c.fillStyle = p.blue;
      c.fillRect(u + 1, v + h - 2, w - 2, 1.5);
    } else if (w > 8 && h > 8) {
      c.strokeStyle = alpha(p.text, 0.4);
      c.strokeRect(u + 2, v + 2, w - 4, h - 4);
    }
  }
  const size = compact ? 12 : 14;
  for (const [i, label] of [
    "Forward",
    "Reverse",
    "Port",
    "Starboard",
  ].entries()) {
    const dx = i === 2 ? -1 : i === 3 ? 1 : 0,
      dy = i === 0 ? -1 : i === 1 ? 1 : 0;
    const tone = i === 1 ? p.gold : p.blue;
    const a = x + dx * r.w * 0.275,
      b = y + dy * r.h * 0.335;
    const u = x + dx * r.w * 0.45,
      v = y + dy * r.h * 0.455;
    c.save();
    c.translate(u, v);
    c.rotate(Math.atan2(dy, dx));
    c.fillStyle = tone;
    const len = Math.hypot(u - a, v - b),
      tip = Math.min(13, len * 0.48);
    c.fillRect(-len, -2, len - tip + 1, 4);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(-tip, tip * 0.63);
    c.lineTo(-tip, -tip * 0.63);
    c.fill();
    c.restore();
    const align = dx ? "center" : "left";
    const tx = dx ? x + dx * r.w * 0.37 : x + 14,
      ty = dx
        ? y - 2 * size - 8
        : dy < 0
          ? r.y + 10
          : r.y + r.h - 2 * size - 17;
    const width = r.w * (dx ? 0.245 : 0.38);
    drawText(ui, label, tx, ty, { size, color: tone, width, align });
    drawText(ui, f ? force(f.force[i]) : "—", tx, ty + size + 3, {
      size: size + 1,
      width,
      align,
    });
  }
  function marker(u: number, v: number, tone: string, radius: number) {
    c.beginPath();
    c.moveTo(u - radius, v);
    c.lineTo(u + radius, v);
    c.moveTo(u, v - radius);
    c.lineTo(u, v + radius);
    c.strokeStyle = MAP_PAPER;
    c.lineWidth = 4;
    c.stroke();
    c.strokeStyle = tone;
    c.lineWidth = 2;
    c.stroke();
  }
  marker(x, y, p.blue, 9);
  if (f) {
    const u = X(f.cx),
      v = Y(f.cy);
    marker(u, v, p.gold, 13);
    c.strokeStyle = p.gold;
    c.beginPath();
    c.arc(u, v, 8, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = MAP_PAPER;
    c.fillRect(u + 13, v - 10, 38, 20);
    drawText(ui, "CoM", u + 17, v - 7, { size: 13, color: p.gold });
  }
  const legend = (text: string, y: number, color: string) =>
    drawText(ui, text, r.x + 10, y, { size: 13, color, width: r.w * 0.44 });
  if (!compact) {
    legend("Mass offset", r.y + 10, p.muted);
    legend(massOffset(data), r.y + 28, p.text);
  }
  legend("+  Centre of mass", r.y + r.h - 42, p.gold);
  legend("+  Hull centre", r.y + r.h - 23, p.blue);
  c.restore();
}
