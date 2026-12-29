/** Direction C: a ship from above. Every branch is a room, and a joining skill is the door between two. */
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {
  badge,
  button,
  cardHeight,
  CYAN,
  drawNode,
  fill,
  levelBar,
  lit,
  nameAt,
  NIGHT,
  say,
  skillCard,
  slots,
  SOFT,
  textWidth,
  WINDOW,
  wire,
} from "./draw";
import {
  type Branch,
  canMaster,
  COLOR,
  finalOf,
  get,
  LINKS,
  paths,
  type Person,
  points,
  pointsIn,
  start,
  stateOf,
} from "./model";
import { closeSign } from "./star";

type Point = { x: number; y: number };
export function deckSheet(ui: CanvasUI, p: Person, chosen: string) {
  const c = ui.ctx;
  fill(ui, { x: 0, y: 0, w: ui.width, h: ui.height }, WINDOW);
  // The plan is 2060 x 700 and is laid over the page as large as it fits.
  const k = Math.min((ui.width - 60) / 2060, (ui.height - 80) / 690),
    ox = (ui.width - 2060 * k) / 2,
    oy = (ui.height - 690 * k) / 2 + 14,
    X = (x: number) => ox + x * k,
    Y = (y: number) => oy + y * k,
    R = 27 * Math.min(1, k * 1.05),
    S = 230,
    W = 440,
    H = 280,
    G = 130;
  const top = ["combat", "medicine", "exploration"] as const,
    low = ["industry", "engineering", "gunnery"] as const;
  const places = new Map<string, Point>();
  const put = (id: string, x: number, y: number) =>
    places.set(id, { x: X(x), y: Y(y) });
  const hull = () => {
    c.beginPath();
    const at: [number, number][] = [
      [0, 120],
      [60, 30],
      [S - 10, -14],
      [S + 3 * W + 60, -14],
      [S + 3 * W + 250, 90],
      [2060, 290],
      [2060, 400],
      [S + 3 * W + 250, 600],
      [S + 3 * W + 60, 704],
      [S - 10, 704],
      [60, 660],
      [0, 570],
    ];
    at.forEach(([x, y]) => c.lineTo(X(x), Y(y)));
    c.closePath();
  };
  hull();
  c.fillStyle = "#04214f";
  c.fill();
  c.strokeStyle = "#5e8fce";
  c.lineWidth = 7;
  c.stroke();
  // Engines at the stern.
  for (const y of [170, 300, 430, 520 - 10])
    fill(ui, { x: X(-22), y: Y(y - 20), w: 20 * k, h: 46 * k }, "#5e8fce");
  const room = (b: Branch, box: () => void, x: number, y: number) => {
    c.save();
    c.beginPath();
    box();
    c.closePath();
    const n = pointsIn(p, b);
    c.fillStyle = "#062a62";
    c.fill();
    c.fillStyle =
      COLOR[b] +
      Math.round(n ? 30 + Math.min(9, n) * 7 : 8)
        .toString(16)
        .padStart(2, "0");
    c.fill();
    c.strokeStyle = n ? COLOR[b] : "#3f68a3";
    c.lineWidth = 3;
    c.stroke();
    c.restore();
    say(ui, b.toUpperCase(), X(x), Y(y), 20, COLOR[b]);
    say(ui, n ? points(n) : "no points yet", X(x), Y(y) + 23, 14, SOFT);
  };
  const box = (x: number, y: number, w: number, h: number) => () =>
    c.rect(X(x), Y(y), w * k, h * k);
  top.forEach((b, i) => {
    const x = S + i * W;
    room(b, box(x + 4, 4, W - 8, H - 8), x + 18, 16);
    const [f, g] = paths(b) as never as [never, never];
    put(start(b).id, x + W / 2, 226);
    [f, g].forEach((t: never, j) => {
      put((t as { id: string }).id, x + W / 2 + (j ? 104 : -104), 138);
      put(finalOf(t).id, x + W / 2 + (j ? 72 : -40) + 20, 52);
    });
  });
  low.forEach((b, i) => {
    const x = S + i * W,
      y = H + G;
    room(b, box(x + 4, y + 4, W - 8, H - 8), x + 18, y + H - 52);
    put(start(b).id, x + W / 2, y + 46);
    paths(b).forEach((t, j) => {
      put(t.id, x + W / 2 + (j ? 104 : -104), y + 122);
      put(finalOf(t).id, x + W / 2 + (j ? 72 : -40) + 20, y + 204);
    });
  });
  const bx = S + 3 * W;
  room(
    "piloting",
    () =>
      [
        [bx + 4, 4],
        [bx + 54, 4],
        [bx + 236, 100],
        [2036, 298],
        [2036, 392],
        [bx + 236, 590],
        [bx + 54, 686],
        [bx + 4, 686],
      ].forEach(([x, y]) => c.lineTo(X(x!), Y(y!))),
    bx + 30,
    62,
  );
  put("light-touch", bx + 214, 345);
  paths("piloting").forEach((t, j) => {
    put(t.id, bx + 236, j ? 480 : 206);
    put(finalOf(t).id, bx + 372, j ? 430 : 254);
  });
  put("shield-patient", S + W, 226);
  put("shared-air", S + 2 * W, 226);
  put("scoop", bx, 226);
  put("parting-shot", bx, H + G + 46);
  put("vent-arc", S + 2 * W, H + G + 46);
  put("drone-foreman", S + W, H + G + 46);
  const pos = (id: string) => places.get(id)!;
  // The corridor carries the power.
  fill(
    ui,
    { x: X(S), y: Y(H + G / 2 - 3), w: (3 * W + 214) * k, h: 6 * k },
    CYAN,
  );
  const line = (a: Point, b: Point) => () => {
    c.moveTo(a.x, a.y);
    c.lineTo(b.x, b.y);
  };
  for (const b of [
    "combat",
    "medicine",
    "exploration",
    "piloting",
    "gunnery",
    "engineering",
    "industry",
  ] as const) {
    const s = pos(start(b).id),
      own = p.own.has(start(b).id);
    if (b !== "piloting")
      wire(
        ui,
        line({ x: s.x, y: Y(H + G / 2) }, s),
        own ? "on" : "next",
        COLOR[b],
      );
    for (const t of paths(b)) {
      const f = finalOf(t);
      wire(ui, line(s, pos(t.id)), lit(p, own, t), COLOR[b]);
      wire(
        ui,
        line(pos(t.id), pos(f.id)),
        lit(p, p.own.has(t.id + "+"), f),
        COLOR[b],
      );
    }
    const [f, g] = paths(b).map((t) => pos(finalOf(t).id)) as [Point, Point];
    c.strokeStyle = "#8db0dc";
    c.lineWidth = 2;
    c.beginPath();
    line(f, g)();
    c.stroke();
    badge(ui, (f.x + g.x) / 2, (f.y + g.y) / 2, "OR", "#8db0dc", NIGHT, 13);
  }
  for (const t of LINKS) {
    const l = pos(t.id);
    // The opening in the wall.
    fill(ui, { x: l.x - 6, y: l.y - R * 1.7, w: 12, h: R * 3.4 }, "#04214f");
    for (const b of t.joins as readonly Branch[])
      wire(
        ui,
        line(pos(start(b).id), l),
        p.own.has(t.id) ? "on" : pointsIn(p, b) >= 2 ? "next" : "off",
        COLOR[b],
      );
  }
  for (const [id, a] of places) {
    const t = get(id);
    drawNode(ui, p, t, a.x, a.y, R, { selected: id === chosen });
    nameAt(ui, t, p, a.x, a.y + R + (id === chosen ? 17 : 9), { width: 104 });
  }
  // Level and points in the engine room.
  const ex = X(30);
  say(ui, "SKILLS", ex, Y(150), 32);
  say(ui, `LEVEL ${p.level}`, ex, Y(150) + 44, 17, SOFT);
  levelBar(ui, p, ex, Y(150) + 68, 170 * k);
  fill(ui, { x: ex, y: Y(150) + 90, w: 170 * k, h: 74 }, CYAN);
  say(ui, String(p.points), ex + 14, Y(150) + 97, 56, NIGHT);
  const nw = textWidth(ui, String(p.points), 56);
  say(ui, "POINTS", ex + nw + 26, Y(150) + 108, 18, NIGHT);
  say(ui, "TO SPEND", ex + nw + 26, Y(150) + 128, 18, NIGHT, {
    width: 170 * k - nw - 30,
    least: 12,
  });
  button(
    ui,
    "Take back",
    { x: ex, y: Y(150) + 176, w: 170 * k, h: 40 },
    { icon: "undo", fontSize: 16 },
  );
  // The keys hang in the corridor.
  const sy = Y(H + G / 2) - 27;
  slots(ui, p, "foot", X(S + W) - 86, sy, 54, 6);
  slots(ui, p, "helm", X(S + 2 * W) - 86, sy, 54, 6);
  // The card beside the skill.
  const t = get(chosen),
    a = pos(chosen),
    cw = 350,
    size = 16,
    h = cardHeight(ui, t, cw - 40, { p, size }) + 40 + 108,
    left = a.x + cw + 70 > ui.width ? a.x - cw - 60 : a.x + 60,
    y = Math.max(20, Math.min(a.y - 90, ui.height - h - 20));
  c.save();
  c.shadowColor = "#000000d0";
  c.shadowBlur = 40;
  fill(ui, { x: left, y, w: cw, h }, "#0a2f6b");
  c.restore();
  c.beginPath();
  c.moveTo(left + 1, a.y - 13);
  c.lineTo(left - 14, a.y);
  c.lineTo(left + 1, a.y + 13);
  c.fillStyle = "#0a2f6b";
  c.fill();
  skillCard(ui, t, { x: left + 20, y: y + 20, w: cw - 40 }, { p, size });
  const can =
    stateOf(p, t) === "ready"
      ? `LEARN · ${points(t.cost).toUpperCase()}`
      : canMaster(p, t)
        ? "MASTER · 2 POINTS"
        : "";
  if (can)
    button(
      ui,
      can,
      { x: left + 20, y: y + h - 114, w: cw - 40, h: 46 },
      { variant: "primary", fontSize: 17 },
    );
  button(
    ui,
    "Link in chat  (Shift + click)",
    { x: left + 20, y: y + h - 58, w: cw - 40, h: 38 },
    { icon: "chat", fontSize: 15 },
  );
  closeSign(ui, ui.width - 48, 16);
  // The way about.
  say(
    ui,
    "Drag to move the plan, turn the wheel to come closer",
    ui.width - 70,
    ui.height - 30,
    15,
    SOFT,
    { align: "right" },
  );
}
