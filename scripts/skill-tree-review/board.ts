/** Direction B: a circuit board. Power comes from below and runs up seven columns. */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {
  badge,
  button,
  CYAN,
  details,
  drawNode,
  fill,
  levelBar,
  lit,
  nameAt,
  NIGHT,
  RAISED,
  say,
  slots,
  SOFT,
  textWidth,
  WINDOW,
  wire,
} from "./draw";
import {
  BRANCHES,
  type Branch,
  COLOR,
  finalOf,
  get,
  LINKS,
  paths,
  type Person,
  points,
  pointsIn,
  start,
} from "./model";
import { closeSign } from "./star";

type Point = { x: number; y: number };
export function boardTree(ui: CanvasUI, p: Person, r: Rect, chosen: string) {
  const c = ui.ctx,
    cw = r.w / 7,
    R = Math.min(29, r.h * 0.052),
    top = r.y + 58,
    bus = r.y + r.h - 16,
    // Four rows between the names and the power rail.
    row = (k: number) => top + R + 6 + (k * (bus - top - 2 * R - 44)) / 3,
    half = Math.min(62, cw * 0.26);
  const places = new Map<string, Point>();
  BRANCHES.forEach((b, i) => {
    const x = r.x + (i + 0.5) * cw;
    fill(
      ui,
      { x: r.x + i * cw + 3, y: r.y, w: cw - 6, h: r.h - 26 },
      i % 2 ? "#04214f" : "#05275c",
    );
    const n = pointsIn(p, b);
    if (n) {
      const g = c.createLinearGradient(0, bus, 0, r.y);
      g.addColorStop(0, COLOR[b] + "55");
      g.addColorStop(Math.min(1, 0.35 + n / 14), COLOR[b] + "00");
      c.fillStyle = g;
      c.fillRect(r.x + i * cw + 3, r.y, cw - 6, r.h - 26);
    }
    say(ui, b.toUpperCase(), x, r.y + 10, 20, COLOR[b], {
      align: "center",
      width: cw - 16,
      least: 14,
    });
    say(ui, n ? points(n) : "no points yet", x, r.y + 33, 14, SOFT, {
      align: "center",
    });
    places.set(start(b).id, { x, y: row(3) });
    paths(b).forEach((t, k) => {
      const dx = k ? half : -half;
      places.set(t.id, { x: x + dx, y: row(1.12) });
      places.set(finalOf(t).id, { x: x + dx, y: row(0) });
    });
  });
  for (const t of LINKS) {
    const i = BRANCHES.indexOf(t.joins![0] as Branch);
    places.set(t.id, { x: r.x + (i + 1) * cw, y: row(r.h > 700 ? 2.3 : 2.18) });
  }
  const pos = (id: string) => places.get(id)!;
  // The rail everything hangs on.
  fill(ui, { x: r.x, y: bus - 5, w: r.w, h: 10 }, CYAN);
  /** A trace: straight, with one bend at 45 degrees. */
  const trace =
    (a: Point, b: Point, bend = 0.5) =>
    () => {
      const dx = b.x - a.x,
        dy = b.y - a.y,
        k = Math.abs(dx) * Math.sign(dy),
        y = a.y + (dy - k) * bend;
      c.moveTo(a.x, a.y);
      c.lineTo(a.x, y);
      c.lineTo(b.x, y + k);
      c.lineTo(b.x, b.y);
    };
  for (const b of BRANCHES) {
    const s = pos(start(b).id),
      color = COLOR[b];
    wire(
      ui,
      trace({ x: s.x, y: bus }, s),
      p.own.has(start(b).id) ? "on" : "next",
      color,
    );
    for (const t of paths(b)) {
      const f = finalOf(t),
        a = pos(t.id);
      wire(ui, trace(s, a, 0.35), lit(p, p.own.has(start(b).id), t), color);
      wire(ui, trace(a, pos(f.id)), lit(p, p.own.has(t.id + "+"), f), color);
    }
  }
  for (const t of LINKS) {
    const l = pos(t.id);
    for (const b of t.joins as readonly Branch[]) {
      const s = pos(start(b).id),
        out = Math.sign(l.x - s.x);
      wire(
        ui,
        () => {
          const dx = Math.abs(l.x - s.x),
            dy = s.y - l.y;
          c.moveTo(s.x, s.y);
          // Along the row and up, or up and down the wall between the columns.
          if (dx > dy) c.lineTo(l.x - out * dy, s.y);
          else c.lineTo(l.x, s.y - dx);
          c.lineTo(l.x, l.y);
        },
        p.own.has(t.id) ? "on" : pointsIn(p, b) >= 2 ? "next" : "off",
        COLOR[b],
      );
    }
  }
  // The changeover switch between two final skills.
  for (const b of BRANCHES) {
    const [f, g] = paths(b).map(finalOf),
      a = pos(f!.id),
      e = pos(g!.id),
      x = (a.x + e.x) / 2,
      y = a.y,
      own = [f!, g!].find((t) => p.own.has(t.id));
    c.strokeStyle = "#8db0dc";
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(a.x + R, y);
    c.lineTo(e.x - R, y);
    c.stroke();
    badge(ui, x, y, "OR", own ? COLOR[b] : "#8db0dc", NIGHT, 13);
  }
  for (const [id, a] of places) {
    const t = get(id),
      selected = id === chosen;
    drawNode(ui, p, t, a.x, a.y, t.joins ? R * 0.94 : R, { selected });
    nameAt(ui, t, p, a.x, a.y + R + (selected ? 17 : 10), {
      width: t.joins ? 96 : t.needs.length ? half * 2 - 8 : 120,
    });
  }
}
export function boardSheet(ui: CanvasUI, p: Person, chosen: string) {
  const m = ui.width > 2000 ? 24 : 20,
    r = { x: m, y: m, w: ui.width - 2 * m, h: ui.height - 2 * m },
    D = 392,
    w = r.w - D;
  fill(ui, r, WINDOW);
  // Level and points along the top.
  fill(ui, { x: r.x, y: r.y, w, h: 74 }, RAISED);
  say(ui, "SKILLS", r.x + 24, r.y + 21, 34);
  const n = String(p.points),
    chip = 236,
    bx = r.x + 176,
    bw = w - 176 - chip - 210 - 60;
  say(ui, `LEVEL ${p.level}`, bx, r.y + 18, 17, SOFT);
  say(ui, `${p.into} / ${p.step} XP`, bx + bw, r.y + 18, 17, SOFT, {
    align: "right",
  });
  levelBar(ui, p, bx, r.y + 44, bw);
  const cx = bx + bw + 24;
  fill(ui, { x: cx, y: r.y + 13, w: chip, h: 48 }, CYAN);
  say(ui, n, cx + 16, r.y + 18, 40, NIGHT);
  say(
    ui,
    "POINTS TO SPEND",
    cx + 28 + textWidth(ui, n, 40),
    r.y + 28,
    19,
    NIGHT,
  );
  button(
    ui,
    "Take back points",
    { x: cx + chip + 14, y: r.y + 15, w: 196, h: 44 },
    { icon: "undo", fontSize: 16, disabled: !p.own.size },
  );
  boardTree(
    ui,
    p,
    { x: r.x + 14, y: r.y + 86, w: w - 28, h: r.h - 86 - 96 },
    chosen,
  );
  // The keys along the bottom.
  const y = r.y + r.h - 86;
  fill(ui, { x: r.x, y, w, h: 86 }, RAISED);
  const mid = r.x + w / 2;
  say(ui, "ON FOOT", mid - 60 - 3 * 72, y + 34, 17, SOFT, { align: "right" });
  slots(ui, p, "foot", mid - 44 - 3 * 72, y + 12, 62, 10);
  say(ui, "AT THE HELM", mid + 60, y + 34, 17, SOFT);
  slots(ui, p, "helm", mid + 60 + 110, y + 12, 62, 10);
  const d = details(ui, p, get(chosen), {
    x: r.x + r.w - D,
    y: r.y,
    w: D,
    h: r.h,
  });
  closeSign(ui, r.x + r.w - 40, r.y + 12);
  return d;
}
