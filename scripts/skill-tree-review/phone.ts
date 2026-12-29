/** The tree on a phone: one branch at a time, its bridges at the two edges. */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {
  badge,
  button,
  cardHeight,
  CYAN,
  drawIcon,
  drawNode,
  edge,
  fill,
  INK,
  INSET,
  type KitIcon,
  lit,
  nameAt,
  NIGHT,
  RAISED,
  say,
  skillCard,
  SOFT,
  textWidth,
  WINDOW,
  wire,
} from "./draw";
import {
  ability,
  BRANCHES,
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
import { drawSign } from "./signs";
import { closeSign } from "./star";

export const SIGN: Record<Branch, KitIcon> = {
  combat: "crosshair",
  medicine: "medkit",
  exploration: "compass",
  piloting: "helm",
  gunnery: "guns",
  engineering: "wrench",
  industry: "crate",
};
type Point = { x: number; y: number };
export function phoneSheet(
  ui: CanvasUI,
  p: Person,
  chosen: string,
  branch: Branch,
) {
  const c = ui.ctx,
    tall = ui.height > ui.width,
    W = ui.width,
    H = ui.height;
  fill(ui, { x: 0, y: 0, w: W, h: H }, WINDOW);
  const inset = tall ? 0 : 38, // The camera of a phone held sideways.
    bar = tall ? 104 : 46,
    tabs: Rect = tall
      ? { x: 0, y: bar - 0, w: W, h: 58 }
      : { x: inset, y: 0, w: 58, h: H },
    D = 326,
    sheet: Rect = tall
      ? { x: 0, y: 500, w: W, h: H - 500 }
      : { x: W - D, y: 0, w: D, h: H },
    tree: Rect = tall
      ? { x: 0, y: tabs.y + tabs.h, w: W, h: sheet.y - tabs.y - tabs.h }
      : { x: tabs.x + tabs.w, y: 0, w: W - D - tabs.x - tabs.w, h: H };
  if (tall) {
    // Below the camera and the clock of the phone.
    say(ui, "SKILLS", 18, 56, 30);
    fill(ui, { x: W - 212, y: 50, w: 148, h: 42 }, CYAN);
    say(ui, String(p.points), W - 200, 54, 34, NIGHT);
    say(ui, "POINTS", W - 172, 64, 17, NIGHT);
    closeSign(ui, W - 44, 57);
  }
  // Seven branches, joined where a joining skill stands.
  const step = (tall ? tabs.w : tabs.h) / 7;
  fill(ui, tabs, INSET);
  BRANCHES.forEach((b, i) => {
    const r = tall
        ? { x: tabs.x + i * step, y: tabs.y, w: step, h: tabs.h }
        : { x: tabs.x, y: i * step, w: tabs.w, h: step },
      on = b === branch,
      n = pointsIn(p, b);
    if (on) fill(ui, r, "#0b55a8");
    const box = { x: r.x + r.w / 2 - 13, y: r.y + r.h / 2 - 18, w: 26, h: 26 };
    // The cross of the medkit is lost on the small sign of the kit.
    if (b === "medicine")
      drawSign(ui, "patch-up", box, on ? "#ffffff" : COLOR[b]);
    else
      drawIcon(ui, box, SIGN[b], {
        color: on ? "#ffffff" : COLOR[b],
        tint: 0.3,
      });
    say(
      ui,
      n ? String(n) : "–",
      r.x + r.w / 2,
      r.y + r.h / 2 + 9,
      14,
      on ? INK : SOFT,
      { align: "center" },
    );
    if (on)
      fill(
        ui,
        tall
          ? { x: r.x, y: r.y + r.h - 4, w: r.w, h: 4 }
          : { x: r.x + r.w - 4, y: r.y, w: 4, h: r.h },
        COLOR[b],
      );
  });
  LINKS.forEach((t, i) => {
    const s = stateOf(p, t),
      x = tall ? (i + 1) * step : tabs.x + tabs.w / 2,
      y = tall ? tabs.y + 14 : (i + 1) * step;
    if (s === "locked") return;
    c.save();
    c.translate(x, y);
    c.rotate(Math.PI / 4);
    c.fillStyle = s === "ready" ? CYAN : "#ffffff";
    c.fillRect(-4, -4, 8, 8);
    c.restore();
  });
  // The branch.
  const cx = tree.x + tree.w / 2,
    cy = tree.y + tree.h / 2,
    R = 25,
    places = new Map<string, Point>(),
    first = start(branch);
  const at = (along: number, across: number): Point =>
    tall
      ? { x: cx + across, y: tree.y + tree.h - along }
      : { x: tree.x + along, y: cy + across };
  const [a1, a2, a3] = tall ? [86, 180, 276] : [74, 208, 342];
  const spread = tall ? 74 : 82;
  places.set(first.id, at(a1!, tall ? 0 : -8));
  paths(branch).forEach((t, i) => {
    const s = (i ? 1 : -1) * spread - (tall ? 0 : 8);
    places.set(t.id, at(a2!, s));
    places.set(finalOf(t).id, at(a3!, s));
  });
  const joins = LINKS.filter((t) =>
    (t.joins as readonly string[]).includes(branch),
  );
  for (const t of joins) {
    const before = t.joins![1] === branch;
    places.set(
      t.id,
      tall
        ? { x: before ? 70 : W - 70, y: tree.y + tree.h - 86 }
        : at(a1!, before ? -8 - 128 : 104),
    );
  }
  const pos = (id: string) => places.get(id)!,
    line = (a: Point, b: Point) => () => {
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
    };
  const g = c.createRadialGradient(
    pos(first.id).x,
    pos(first.id).y,
    8,
    pos(first.id).x,
    pos(first.id).y,
    230,
  );
  g.addColorStop(0, COLOR[branch] + (pointsIn(p, branch) ? "55" : "22"));
  g.addColorStop(1, COLOR[branch] + "00");
  c.fillStyle = g;
  c.fillRect(tree.x, tree.y, tree.w, tree.h);
  const own = p.own.has(first.id);
  for (const t of paths(branch)) {
    const f = finalOf(t);
    wire(ui, line(pos(first.id), pos(t.id)), lit(p, own, t), COLOR[branch]);
    wire(
      ui,
      line(pos(t.id), pos(f.id)),
      lit(p, p.own.has(t.id + "+"), f),
      COLOR[branch],
    );
  }
  for (const t of joins)
    wire(
      ui,
      line(pos(first.id), pos(t.id)),
      p.own.has(t.id) ? "on" : pointsIn(p, branch) >= 2 ? "next" : "off",
      COLOR[branch],
    );
  const [f, h] = paths(branch).map((t) => pos(finalOf(t).id)) as [Point, Point];
  c.strokeStyle = "#8db0dc";
  c.lineWidth = 2;
  c.beginPath();
  line(f, h)();
  c.stroke();
  badge(
    ui,
    (f.x + h.x) / 2,
    (f.y + h.y) / 2 + (tall ? 0 : 14),
    "OR",
    "#8db0dc",
    NIGHT,
    14,
  );
  for (const [id, a] of places) {
    const t = get(id),
      s = id === chosen;
    drawNode(ui, p, t, a.x, a.y, R, {
      selected: s,
      along: tall ? 0 : Math.PI / 2,
    });
    nameAt(ui, t, p, a.x, a.y + R + (s ? 16 : 9), { width: 134, size: 14 });
  }
  // Which branch lies at the other end.
  for (const t of joins) {
    const b = t.joins!.find((x) => x !== branch) as Branch,
      a = pos(t.id);
    const to = "to " + b.toUpperCase();
    edge(
      ui,
      to,
      a.x - textWidth(ui, to, 14) / 2,
      a.y + R + (t.id === chosen ? 32 : 25),
      14,
    );
    say(ui, to, a.x, a.y + R + (t.id === chosen ? 32 : 25), 14, COLOR[b], {
      align: "center",
    });
  }
  const tag = branch.toUpperCase();
  if (tall) {
    say(ui, tag, 16, tree.y + 12, 20, COLOR[branch]);
    say(ui, points(pointsIn(p, branch)), W - 16, tree.y + 15, 15, SOFT, {
      align: "right",
    });
  } else {
    say(
      ui,
      tag,
      tree.x + tree.w - 12,
      tree.y + tree.h - 46,
      20,
      COLOR[branch],
      { align: "right" },
    );
    say(
      ui,
      points(pointsIn(p, branch)),
      tree.x + tree.w - 12,
      tree.y + tree.h - 24,
      15,
      SOFT,
      { align: "right" },
    );
  }
  // The card, with what one can do under it.
  fill(ui, sheet, RAISED);
  const t = get(chosen),
    pad = 16,
    bh = 48,
    w = sheet.w - 2 * pad,
    state = stateOf(p, t),
    a = ability(t),
    can =
      state === "ready"
        ? `LEARN · ${points(t.cost).toUpperCase()}`
        : canMaster(p, t)
          ? "MASTER · 2 POINTS"
          : "",
    keyed = !!a && (state === "learned" || state === "mastered");
  let top = sheet.y + 14;
  if (!tall) {
    fill(ui, { x: sheet.x + pad, y: 10, w: 116, h: 34 }, CYAN);
    say(ui, String(p.points), sheet.x + pad + 10, 13, 28, NIGHT);
    say(
      ui,
      "POINTS",
      sheet.x + pad + 18 + textWidth(ui, String(p.points), 28),
      20,
      15,
      NIGHT,
    );
    closeSign(ui, W - 44, 13);
    top = 56;
  }
  const foot = sheet.y + sheet.h - (tall ? 28 : 12) - bh,
    row = 0,
    room = foot - row - 10 - top;
  let size = 16;
  while (
    size > 13 &&
    cardHeight(ui, t, w, { p, size, short: true, touch: true }) > room
  )
    size--;
  const used = skillCard(
    ui,
    t,
    { x: sheet.x + pad, y: top, w },
    { p, size, short: true, touch: true },
  );
  const small = keyed ? 82 : 100;
  let right = sheet.x + sheet.w - pad;
  const more = (label: string, icon?: KitIcon) => {
    right -= small;
    button(
      ui,
      label,
      { x: right, y: foot, w: small, h: bh },
      { icon, fontSize: 16 },
    );
    right -= 8;
  };
  more("Link", "chat");
  // Which button of the screen it lies on; opens the row of three.
  if (keyed) more("Button");
  if (can)
    button(
      ui,
      can,
      { x: sheet.x + pad, y: foot, w: right - sheet.x - pad, h: bh },
      { variant: "primary", fontSize: 16 },
    );
  return { skill: chosen, size, left: Math.round(room - used) };
}
