/** Direction A: a star of seven arms. The joining skills stand between the arms and hold it together. */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {
  badge,
  button,
  CYAN,
  details,
  DIM,
  drawNode,
  fill,
  INK,
  legend,
  levelBar,
  lit,
  nameAt,
  NIGHT,
  outline,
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

/** Combat stands at the lower left and industry at the lower right: the one gap in the ring. */
const FIRST = 4;
type Point = { x: number; y: number };
/** The point at a share of the way round an ellipse, so that nodes stand equally far apart. */
function ring(cx: number, cy: number, rx: number, ry: number) {
  const steps = 720,
    at: Point[] = [],
    long = [0];
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * Math.PI * 2;
    at.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
    if (i)
      long.push(
        long[i - 1]! +
          Math.hypot(at[i]!.x - at[i - 1]!.x, at[i]!.y - at[i - 1]!.y),
      );
  }
  return (share: number) => {
    const want = (((share % 1) + 1) % 1) * long[steps]!;
    let i = 0;
    while (long[i + 1]! < want) i++;
    return at[i]!;
  };
}
export function starTree(
  ui: CanvasUI,
  p: Person,
  r: Rect,
  chosen: string,
  options: {
    rx?: number;
    ry?: number;
    nudge?: Partial<Record<Branch, Point>>;
  } = {},
) {
  const c = ui.ctx,
    cx = r.x + r.w / 2,
    // Room for a name at the sides, and under the lowest skills.
    RX = options.rx ?? r.w / 2 - 74,
    RY = options.ry ?? r.h / 2 - 50,
    cy = r.y + r.h / 2 - 8,
    at = (k: number) => ring(cx, cy, RX * k, RY * k),
    one = at(0.46),
    two = at(0.735),
    three = at(1);
  const share = (b: Branch) => (BRANCHES.indexOf(b) - FIRST + 1) / 7;
  const places = new Map<string, Point>();
  for (const b of BRANCHES) {
    places.set(start(b).id, one(share(b)));
    paths(b).forEach((t, i) => {
      places.set(t.id, two(share(b) + (i ? 1 : -1) / 29));
      places.set(finalOf(t).id, three(share(b) + (i ? 1 : -1) / 30));
    });
  }
  for (const t of LINKS)
    places.set(t.id, one(share(t.joins![0] as Branch) + 1 / 14));
  const pos = (id: string) => places.get(id)!;
  // The ground of the arms you have begun.
  for (const b of BRANCHES) {
    const s = pos(start(b).id);
    const g = c.createRadialGradient(s.x, s.y, 10, s.x, s.y, RY * 0.62);
    const strength = Math.min(1, pointsIn(p, b) / 6);
    g.addColorStop(0, COLOR[b] + Math.round(18 + 46 * strength).toString(16));
    g.addColorStop(1, COLOR[b] + "00");
    c.fillStyle = g;
    c.fillRect(r.x, r.y, r.w, r.h);
  }
  const straight = (a: Point, b: Point) => () => {
    c.moveTo(a.x, a.y);
    c.lineTo(b.x, b.y);
  };
  const middle = { x: cx, y: cy };
  for (const b of BRANCHES) {
    const s = start(b),
      color = COLOR[b];
    wire(
      ui,
      straight(middle, pos(s.id)),
      p.own.has(s.id) ? "on" : "next",
      color,
    );
    for (const t of paths(b)) {
      wire(
        ui,
        straight(pos(s.id), pos(t.id)),
        lit(p, p.own.has(s.id), t),
        color,
      );
      const f = finalOf(t);
      wire(
        ui,
        straight(pos(t.id), pos(f.id)),
        lit(p, p.own.has(t.id + "+"), f),
        color,
      );
    }
    // Either one or the other.
    const [f, g] = paths(b).map((t) => pos(finalOf(t).id)) as [Point, Point];
    c.save();
    c.strokeStyle = "#8db0dc";
    c.lineWidth = 2;
    c.beginPath();
    straight(f, g)();
    c.stroke();
    c.restore();
  }
  for (const t of LINKS) {
    const own = p.own.has(t.id);
    (t.joins as readonly Branch[]).forEach((b, i) => {
      const from = share(t.joins![0] as Branch) + i / 14;
      wire(
        ui,
        () => {
          // Along the ring: the span of a bridge.
          for (let k = 0; k <= 12; k++) {
            const a = one(from + k / 12 / 14);
            c.lineTo(a.x, a.y);
          }
        },
        own ? "on" : pointsIn(p, b) >= 2 ? "next" : "off",
        COLOR[b],
      );
    });
  }
  const R = Math.min(29, RY * 0.081);
  // Names first where they hang under a node, then the nodes over every line.
  for (const b of BRANCHES) {
    const [f, g] = paths(b).map((t) => pos(finalOf(t).id)) as [Point, Point];
    badge(ui, (f.x + g.x) / 2, (f.y + g.y) / 2, "OR", "#8db0dc", NIGHT, 13);
  }
  for (const [id, a] of places) {
    const t = get(id),
      selected = id === chosen;
    if (t.joins) {
      const s = pos(start(t.joins[0] as Branch).id),
        e = pos(start(t.joins[1] as Branch).id);
      drawNode(ui, p, t, a.x, a.y, R * 0.92, {
        selected,
        along: Math.atan2(e.y - s.y, e.x - s.x),
      });
    } else
      drawNode(ui, p, t, a.x, a.y, t.needs.length && !t.final ? R * 0.94 : R, {
        selected,
      });
    nameAt(ui, t, p, a.x, a.y + R + (selected ? 17 : 10), {
      width: t.final
        ? 118
        : t.needs.length
          ? 108
          : t.joins && RX > RY * 1.5
            ? 150
            : 92,
    });
  }
  // The name of an arm stands in the middle of its fork.
  for (const b of BRANCHES) {
    const all = paths(b).flatMap((t) => [pos(t.id), pos(finalOf(t).id)]),
      x = all.reduce((n, a) => n + a.x, 0) / 4 + (options.nudge?.[b]?.x ?? 0),
      y = all.reduce((n, a) => n + a.y, 0) / 4 + (options.nudge?.[b]?.y ?? 0),
      n = pointsIn(p, b),
      size = RY > 400 ? 21 : 19;
    say(ui, b.toUpperCase(), x, y - size + 1, size, COLOR[b], {
      align: "center",
    });
    say(ui, n ? points(n) : "no points yet", x, y + 3, 14, SOFT, {
      align: "center",
    });
  }
  // Your level, where every arm begins.
  const M = Math.min(56, RY * 0.15);
  outline(ui, "start", cx, cy, M + 6);
  c.fillStyle = WINDOW;
  c.fill();
  outline(ui, "start", cx, cy, M);
  c.fillStyle = "#0b3a7c";
  c.fill();
  c.strokeStyle = CYAN;
  c.lineWidth = 3;
  c.stroke();
  say(ui, "LEVEL", cx, cy - M * 0.68, 14, SOFT, { align: "center" });
  say(ui, String(p.level), cx, cy - M * 0.38, M * 0.9, INK, {
    align: "center",
  });
  return places;
}
export function side(ui: CanvasUI, p: Person, r: Rect) {
  fill(ui, r, RAISED);
  const x = r.x + 24,
    w = r.w - 48;
  let y = r.y + 24;
  say(ui, "SKILLS", x, y, 34, INK);
  y += 48;
  say(ui, `LEVEL ${p.level}`, x, y, 17, SOFT);
  say(ui, `${p.into} / ${p.step} XP`, x + w, y, 17, SOFT, { align: "right" });
  y += 24;
  levelBar(ui, p, x, y, w);
  y += 26;
  fill(ui, { x, y, w, h: 62 }, CYAN);
  say(ui, String(p.points), x + 18, y + 9, 48, NIGHT);
  say(
    ui,
    "POINTS TO SPEND",
    x + 18 + textWidth(ui, String(p.points), 48) + 14,
    y + 13,
    19,
    NIGHT,
    { width: w - 70, least: 13 },
  );
  say(
    ui,
    "One for every level",
    x + 18 + textWidth(ui, String(p.points), 48) + 14,
    y + 35,
    15,
    NIGHT,
    { width: w - 70, least: 12 },
  );
  y += 72;
  button(
    ui,
    "Take back points",
    { x, y, w, h: 38 },
    { icon: "undo", fontSize: 16, disabled: !p.own.size },
  );
  y += 62;
  say(ui, "ON FOOT", x, y, 15, SOFT);
  slots(ui, p, "foot", x, y + 22, 62, 12);
  y += 102;
  say(ui, "AT THE HELM", x, y, 15, SOFT);
  slots(ui, p, "helm", x, y + 22, 62, 12);
  y += 98;
  const none = p.helm.every((s) => !s);
  if (none)
    y += ui.wrap("You know no skill for the helm yet.", w, 14, "body").length
      ? 0
      : 0;
  say(ui, none ? "No skill for the helm yet." : "", x, y - 6, 14, DIM);
  y += 14;
  const tall = 6 * 27 + 28;
  if (r.y + r.h - y > tall + 20) {
    y = r.y + r.h - tall - 14;
    say(ui, "THE SIGNS", x, y, 15, SOFT);
    legend(ui, x, y + 25, w);
  }
}
export function starSheet(ui: CanvasUI, p: Person, chosen: string) {
  const m = ui.width > 2000 ? 24 : 20,
    r = { x: m, y: m, w: ui.width - 2 * m, h: ui.height - 2 * m },
    L = 300,
    D = 392;
  fill(ui, r, WINDOW);
  side(ui, p, { x: r.x, y: r.y, w: L, h: r.h });
  starTree(ui, p, { x: r.x + L, y: r.y, w: r.w - L - D, h: r.h }, chosen, {
    nudge:
      ui.width > ui.height * 2.2
        ? {
            combat: { x: 28, y: 6 },
            industry: { x: -34, y: 6 },
            exploration: { x: -8, y: 4 },
          }
        : { exploration: { x: -10, y: 0 }, engineering: { x: -8, y: 0 } },
  });
  // Keys and stick go where the lines go.
  const hx = r.x + L + 22;
  say(ui, "ARROW KEYS, STICK", hx, r.y + 22, 14, SOFT);
  say(ui, "follow the lines", hx, r.y + 40, 14, DIM);
  const d = details(ui, p, get(chosen), {
    x: r.x + r.w - D,
    y: r.y,
    w: D,
    h: r.h,
  });
  closeSign(ui, r.x + r.w - 40, r.y + 12);
  return d;
}
export function closeSign(ui: CanvasUI, x: number, y: number) {
  const c = ui.ctx;
  c.strokeStyle = SOFT;
  c.lineWidth = 2.5;
  c.beginPath();
  c.moveTo(x + 7, y + 7);
  c.lineTo(x + 21, y + 21);
  c.moveTo(x + 21, y + 7);
  c.lineTo(x + 7, y + 21);
  c.stroke();
}
