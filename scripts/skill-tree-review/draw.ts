/** What all three trees, the card and the background page share: nodes, lines, the card of a skill. */
import {
  drawButton,
  drawIcon,
  drawText,
  type KitIcon,
} from "../../packages/canvas-ui/src/kit/display";
import {
  alpha,
  textWidth,
} from "../../packages/canvas-ui/src/kit/display/text";
import { drawInputHint } from "../../packages/canvas-ui/src/kit/display/input-hint";
import type { Rect } from "../../packages/canvas-ui/src/layout";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import type { TalentNode } from "../../packages/content/src/progression";
import {
  ability,
  type Branch,
  canMaster,
  COLOR,
  get,
  byId,
  kind,
  needs,
  NODES,
  other,
  part,
  type Person,
  points,
  stateOf,
  type State,
} from "./model";
import { drawSign } from "./signs";

export const INK = "#f4faff",
  SOFT = "#b9daf5",
  CYAN = "#2fe6ff",
  NIGHT = "#02142f",
  WINDOW = "#021a47",
  RAISED = "#062660",
  INSET = "#011235",
  DIM = "#7fa3cf",
  GOLD = "#ffd36a",
  GREEN = "#5fe39a";
export const nothing = () => {};
export { alpha, drawIcon, drawInputHint, textWidth };
export type { KitIcon };

export type Put = NonNullable<Parameters<typeof drawText>[4]>;
export const say = (
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  size: number,
  color = INK,
  more: Put = {},
) => drawText(ui, text, x, y, { size, color, ...more });
/** A paragraph; tells its height. */
export function prose(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  w: number,
  size = 16,
  color = INK,
  gap = 6,
) {
  const lines = ui.wrap(text, w, size, "body");
  lines.forEach((line, i) =>
    ui.text(
      line.trimEnd(),
      x,
      y + i * (size + gap),
      size,
      color,
      undefined,
      false,
      "body",
    ),
  );
  return lines.length * (size + gap);
}
export function fill(ui: CanvasUI, r: Rect, color: string) {
  ui.ctx.fillStyle = color;
  ui.ctx.fillRect(r.x, r.y, r.w, r.h);
}
export const button = (
  ui: CanvasUI,
  label: string,
  r: Rect,
  options: Parameters<typeof drawButton>[5] = {},
) => drawButton(ui, "st-" + label + r.x + r.y, label, r, nothing, options);

export type Form = "start" | "path" | "final" | "link";
/** Another outline for each kind, so that nobody needs the colour to tell them apart. */
export function outline(
  ui: CanvasUI,
  form: string,
  x: number,
  y: number,
  r: number,
) {
  const c = ui.ctx;
  c.beginPath();
  if (form === "path") {
    c.arc(x, y, r, 0, Math.PI * 2);
    return;
  }
  const n = form === "start" ? 6 : form === "final" ? 8 : 4,
    turn = form === "start" ? Math.PI / 6 : form === "final" ? Math.PI / 8 : 0,
    // Equal weight to the eye.
    size = form === "link" ? r * 1.22 : form === "start" ? r * 1.08 : r * 1.06;
  for (let i = 0; i < n; i++) {
    const a = turn + (i * Math.PI * 2) / n;
    c.lineTo(x + Math.cos(a) * size, y + Math.sin(a) * size);
  }
  c.closePath();
}
/** Both colours of a joining skill, one side each. */
export function paintOf(
  ui: CanvasUI,
  t: TalentNode,
  x: number,
  y: number,
  r: number,
  along = 0,
) {
  if (!t.joins) return COLOR[t.branch as Branch];
  const [a, b] = t.joins as readonly [Branch, Branch];
  const dx = Math.cos(along) * r,
    dy = Math.sin(along) * r;
  const g = ui.ctx.createLinearGradient(x - dx, y - dy, x + dx, y + dy);
  g.addColorStop(0, COLOR[a]);
  g.addColorStop(0.42, COLOR[a]);
  g.addColorStop(0.58, COLOR[b]);
  g.addColorStop(1, COLOR[b]);
  return g;
}
export interface NodeLook {
  readonly selected?: boolean;
  /** Direction from the first branch of a joining skill to the second. */
  readonly along?: number;
  readonly plain?: boolean;
}
export function drawNode(
  ui: CanvasUI,
  p: Person,
  t: TalentNode,
  x: number,
  y: number,
  r: number,
  look: NodeLook = {},
) {
  const c = ui.ctx,
    form = kind(t),
    state = stateOf(p, t),
    have = state === "learned" || state === "mastered",
    paint = paintOf(ui, t, x, y, r, look.along);
  c.save();
  if (look.selected) {
    outline(ui, form, x, y, r + 11);
    c.fillStyle = alpha("#ffffff", 0.14);
    c.fill();
    c.strokeStyle = "#ffffff";
    c.lineWidth = 2.5;
    c.stroke();
  }
  // The ground covers the lines that end here.
  outline(ui, form, x, y, r + 3);
  c.fillStyle = WINDOW;
  c.fill();
  outline(ui, form, x, y, r);
  if (have) {
    c.shadowColor = t.joins ? "#ffffff" : (paint as string);
    c.shadowBlur = 14;
    c.fillStyle = paint;
    c.fill();
    c.shadowBlur = 0;
  } else {
    c.fillStyle = state === "ready" ? "#0b3a7c" : "#04204f";
    c.fill();
    c.globalAlpha = state === "ready" ? 1 : 0.55;
    c.setLineDash(state === "ready" ? [] : [5, 4]);
    c.strokeStyle = paint;
    c.lineWidth = state === "ready" ? 3 : 2;
    c.stroke();
    c.setLineDash([]);
  }
  c.globalAlpha = 1;
  const s = r * (form === "link" ? 1.05 : 1.16);
  drawSign(
    ui,
    t.id,
    { x: x - s / 2, y: y - s / 2, w: s, h: s },
    have ? "#041226" : state === "ready" ? "#ffffff" : "#8db0dc",
  );
  if (state === "mastered") {
    outline(ui, form, x, y, r + 5.5);
    c.strokeStyle = paint;
    c.lineWidth = 2.5;
    c.stroke();
  }
  if (state === "excluded") {
    c.strokeStyle = "#8db0dc";
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(x - r * 0.95, y + r * 0.95);
    c.lineTo(x + r * 0.95, y - r * 0.95);
    c.stroke();
  }
  c.restore();
  if (look.plain) return;
  // What can be done here: a plus with its price, a star for mastered.
  const bx = x + r * 0.82,
    by = y - r * 0.82;
  if (state === "mastered") badge(ui, bx, by, "★", INK, NIGHT);
  else if (state === "ready") badge(ui, bx, by, `+${t.cost}`, CYAN, NIGHT);
  else if (canMaster(p, t)) badge(ui, bx, by, "★+2", CYAN, NIGHT);
}
export function badge(
  ui: CanvasUI,
  x: number,
  y: number,
  text: string,
  color: string,
  ink: string,
  size = 14,
) {
  const c = ui.ctx,
    star = text.startsWith("★"),
    rest = star ? text.slice(1) : text,
    tw = rest ? textWidth(ui, rest, size, "label") : 0,
    w = Math.max(size + 6, tw + 10 + (star ? size - 1 : 0)),
    h = size + 5;
  c.fillStyle = WINDOW;
  c.fillRect(x - w / 2 - 2, y - h / 2 - 2, w + 4, h + 4);
  c.fillStyle = color;
  c.fillRect(x - w / 2, y - h / 2, w, h);
  let left = x - (tw + (star ? size - 1 : 0)) / 2;
  if (star) {
    starShape(ui, left + (size - 3) / 2 + (rest ? 0 : 1), y, size * 0.46);
    c.fillStyle = ink;
    c.fill();
    left += size - 1;
  }
  if (rest) say(ui, rest, left, y - size / 2 + 0.5, size, ink);
}
export function starShape(ui: CanvasUI, x: number, y: number, r: number) {
  const c = ui.ctx;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5,
      s = i % 2 ? r * 0.45 : r;
    c.lineTo(x + Math.cos(a) * s, y + Math.sin(a) * s);
  }
  c.closePath();
}
/** Dark around the letters, for a name over a line. */
export function edge(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  size: number,
) {
  for (let a = 0; a < 12; a++)
    for (const d of [1.5, 3])
      ui.text(
        text,
        x + Math.cos((a * Math.PI) / 6) * d,
        y + Math.sin((a * Math.PI) / 6) * d,
        size,
        "#021533",
      );
}
/** A name under or beside its node, over whatever line runs there. */
export function nameAt(
  ui: CanvasUI,
  t: TalentNode,
  p: Person,
  x: number,
  y: number,
  options: {
    size?: number;
    width?: number;
    align?: "center" | "left" | "right";
    up?: boolean;
  } = {},
) {
  const state = stateOf(p, t),
    size = options.size ?? 14,
    width = options.width ?? 104,
    align = options.align ?? "center",
    color =
      state === "learned" || state === "mastered" || state === "ready"
        ? INK
        : state === "excluded"
          ? "#6f91bd"
          : "#a6c6ec";
  const lines = ui
    .wrap(t.name.toUpperCase(), width, size, "label")
    .map((l) => l.trimEnd());
  const top = options.up ? y - lines.length * (size + 1) : y;
  lines.forEach((line, i) => {
    const w = textWidth(ui, line, size, "label"),
      left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    edge(ui, line, left, top + i * (size + 1), size);
    say(ui, line, left, top + i * (size + 1), size, color);
  });
}
/** A line between two skills. Lit once both ends are yours. */
export function wire(
  ui: CanvasUI,
  way: () => void,
  lit: "on" | "next" | "off",
  color: string | CanvasGradient,
) {
  const c = ui.ctx;
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  c.beginPath();
  way();
  if (lit === "on") {
    c.strokeStyle = color;
    c.globalAlpha = 0.28;
    c.lineWidth = 14;
    c.stroke();
    c.globalAlpha = 1;
    c.lineWidth = 5;
    c.stroke();
  } else {
    c.strokeStyle = lit === "next" ? color : "#3f68a3";
    c.lineWidth = lit === "next" ? 2.5 : 2;
    c.setLineDash(lit === "next" ? [] : [3, 6]);
    c.stroke();
  }
  c.restore();
}
/** Whether a line that ends at `t` is lit, open, or not yet. */
export const lit = (p: Person, from: boolean, t: TalentNode) => {
  const s = stateOf(p, t);
  return from && (s === "learned" || s === "mastered")
    ? "on"
    : from && s !== "excluded"
      ? "next"
      : "off";
};

export const kindText = (t: TalentNode) =>
  t.joins
    ? "JOINS " + t.joins.map((b) => b.toUpperCase()).join(" AND ")
    : t.branch.toUpperCase() +
      { start: " · FIRST SKILL", path: "", final: " · FINAL SKILL" }[
        kind(t) as "start" | "path" | "final"
      ];
const STATE: Record<State, [KitIcon, string, string]> = {
  mastered: ["star", "MASTERED", GREEN],
  learned: ["check", "LEARNED", GREEN],
  ready: ["add", "YOU CAN LEARN THIS NOW", CYAN],
  locked: ["lock", "LOCKED", GOLD],
  excluded: ["close", "NOT POSSIBLE", GOLD],
};
/** The row "how it is used" of a skill. */
export function use(t: TalentNode, touch = false) {
  const a = ability(t);
  if (!a)
    return t.id === "half-load"
      ? "On foot, with the reload key"
      : t.id === "strip-it" || t.id === "field-bench"
        ? "In the menu of a thing in your bag"
        : touch
          ? "Needs no button"
          : "Needs no key";
  return `${a.seat === "foot" ? "On foot" : "At the helm"}, on a ${touch ? "button" : "key"}`;
}
export interface CardLook {
  /** The person who reads it, for the state. Without it only what the skill is. */
  readonly p?: Person;
  readonly size?: number;
  readonly state?: boolean;
  readonly foot?: string;
  /** Where the skill stands, as the small picture of its branch. */
  readonly place?: boolean;
  readonly short?: boolean;
  readonly touch?: boolean;
}
/** THE card of a skill. The tree, the chat, a talk and the background page all draw this one. */
export function skillCard(
  ui: CanvasUI,
  t: TalentNode,
  r: { x: number; y: number; w: number },
  look: CardLook = {},
) {
  const size = look.size ?? 15,
    { x, w } = r,
    p = look.p,
    big = size > 15 ? 62 : 52;
  let y = r.y;
  const cx = x + big / 2 + 2,
    c = ui.ctx,
    paint = paintOf(ui, t, cx, y + big / 2, big / 2);
  c.save();
  outline(ui, kind(t), cx, y + big / 2, big / 2 - 2);
  c.fillStyle = paint;
  c.fill();
  c.restore();
  const s = big * 0.6;
  drawSign(
    ui,
    t.id,
    { x: cx - s / 2, y: y + (big - s) / 2, w: s, h: s },
    "#041226",
  );
  const tx = x + big + 14,
    tw = w - big - 14;
  say(ui, t.name.toUpperCase(), tx, y + 4, size + 7, INK, {
    width: tw,
    least: size + 1,
  });
  say(ui, kindText(t), tx, y + size + 17, size - 2, SOFT, {
    width: tw,
    least: 11,
  });
  y += big + 12;
  const said = p && ["ready", "learned", "mastered"].includes(stateOf(p, t));
  if (p && look.state !== false && !(look.short && said)) {
    const state = stateOf(p, t),
      [icon, text, color] = STATE[state],
      words =
        state === "excluded"
          ? `YOU CHOSE ${other(t).name.toUpperCase()}`
          : canMaster(p, t)
            ? "LEARNED. YOU CAN MASTER IT NOW"
            : text;
    fill(ui, { x, y, w, h: size + 13 }, INSET);
    drawIcon(ui, { x: x + 8, y: y + 6, w: size + 1, h: size + 1 }, icon, {
      color,
    });
    say(ui, words, x + size + 17, y + 6.5, size, color, {
      width: w - size - 24,
      least: 11,
    });
    y += size + 25;
  }
  y += prose(ui, t.text, x, y, w, size) + 6;
  if (t.why && !look.short) y += prose(ui, t.why, x, y, w, size - 1, SOFT) + 6;
  const more = byId.get(t.id + "+");
  if (more) {
    const inner = w - 24,
      lines = ui.wrap(more.text, inner, size - 1, "body").length,
      h = size + 18 + lines * (size + 5);
    fill(ui, { x, y, w, h }, INSET);
    c.fillStyle = p && stateOf(p, t) === "mastered" ? GREEN : GOLD;
    starShape(ui, x + 18, y + 9 + size / 2, size * 0.5);
    c.fill();
    say(
      ui,
      p && stateOf(p, t) === "mastered"
        ? "MASTERED"
        : `MASTERING ADDS · ${points(more.cost).toUpperCase()}`,
      x + 32,
      y + 9,
      size - 1,
      SOFT,
      { width: inner - 20 },
    );
    prose(ui, more.text, x + 12, y + size + 14, inner, size - 1, INK, 6);
    y += h + 10;
  }
  const a = ability(t);
  const row = (label: string, value: string, color = INK) => {
    say(ui, label, x, y, size, DIM);
    say(ui, value, x + w, y, size, color, {
      align: "right",
      width: w - textWidth(ui, label, size) - 12,
      least: 11,
    });
    y += size + 8;
  };
  y += 2;
  if (!look.short || !p?.own.has(t.id)) row("Cost", points(t.cost));
  row("How to use it", use(t, look.touch));
  if (a && !look.short) {
    if (a.lastsMs > 1000) row("Lasts", a.lasts);
    row("Ready again after", a.wait);
  }
  const fit = part(t);
  if (fit) {
    y += 2;
    y += prose(
      ui,
      `Needs ${fit.name}. ${fit.help ?? ""}`.trim(),
      x,
      y,
      w,
      size - 1,
      GOLD,
    );
  }
  if (p && look.state !== false) {
    const list = needs(p, t);
    if (
      list.length &&
      stateOf(p, t) !== "excluded" &&
      !(look.short && p.own.has(t.id))
    ) {
      y += 4;
      for (const n of list) {
        drawIcon(ui, { x, y, w: size, h: size }, n.met ? "check" : "lock", {
          color: n.met ? GREEN : GOLD,
        });
        say(ui, n.text, x + size + 8, y, size, n.met ? SOFT : GOLD, {
          width: w - size - 8,
          least: 11,
        });
        y += size + 7;
      }
    }
  }
  if (look.foot) {
    y += 8;
    fill(ui, { x, y, w, h: 1 }, "#1b4a8c");
    y += 9;
    y += prose(ui, look.foot, x, y, w, size - 2, DIM, 5);
  }
  return y - r.y;
}
/** The height of a card, without drawing it. */
export function cardHeight(
  ui: CanvasUI,
  t: TalentNode,
  w: number,
  look: CardLook,
) {
  ui.ctx.save();
  ui.ctx.beginPath();
  ui.ctx.rect(0, 0, 0, 0);
  ui.ctx.clip();
  const h = skillCard(ui, t, { x: 0, y: 0, w }, look);
  ui.ctx.restore();
  return h;
}
/** The card as a popover over the page. */
export function popCard(
  ui: CanvasUI,
  t: TalentNode,
  x: number,
  y: number,
  w: number,
  look: CardLook,
) {
  const h = cardHeight(ui, t, w - 36, look) + 32;
  ui.ctx.save();
  ui.ctx.shadowColor = "#000000c0";
  ui.ctx.shadowBlur = 26;
  fill(ui, { x, y, w, h }, "#0a2f6b");
  ui.ctx.restore();
  skillCard(ui, t, { x: x + 18, y: y + 17, w: w - 36 }, look);
  return h;
}
const KEYS = { foot: ["6", "7", "8"], helm: ["C", "B", "7"] };
/** The three keys of a seat, with what lies on them. */
export function slots(
  ui: CanvasUI,
  p: Person,
  seat: "foot" | "helm",
  x: number,
  y: number,
  size: number,
  gap = 10,
) {
  const c = ui.ctx;
  p[seat].forEach((id, i) => {
    const r = { x: x + i * (size + gap), y, w: size, h: size };
    fill(ui, r, id ? "#0b3a7c" : INSET);
    if (id) {
      const t = get(id),
        s = size * 0.62;
      fill(
        ui,
        { x: r.x, y: r.y + size - 4, w: size, h: 4 },
        COLOR[t.branch as Branch],
      );
      drawSign(
        ui,
        id,
        { x: r.x + (size - s) / 2, y: r.y + (size - s) / 2, w: s, h: s },
        INK,
      );
    } else {
      c.save();
      c.strokeStyle = "#3f68a3";
      c.setLineDash([4, 4]);
      c.strokeRect(r.x + 0.5, r.y + 0.5, size - 1, size - 1);
      c.restore();
    }
    say(ui, KEYS[seat][i]!, r.x + 5, r.y + 3, 14, id ? INK : SOFT);
  });
}
/** What stands at the left of every tree: level, points, the skills on keys, the signs explained. */
export function levelBar(
  ui: CanvasUI,
  p: Person,
  x: number,
  y: number,
  w: number,
) {
  fill(ui, { x, y, w, h: 8 }, INSET);
  fill(ui, { x, y, w: (w * p.into) / p.step, h: 8 }, CYAN);
}
export function legend(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  columns = 1,
) {
  const c = ui.ctx,
    items: [string, (x: number, y: number) => void][] = [
      [
        "Learned",
        (a, b) => {
          c.beginPath();
          c.arc(a, b, 9, 0, 7);
          c.fillStyle = COLOR.medicine;
          c.fill();
        },
      ],
      [
        "Mastered",
        (a, b) => {
          c.beginPath();
          c.arc(a, b, 7, 0, 7);
          c.fillStyle = COLOR.medicine;
          c.fill();
          c.beginPath();
          c.arc(a, b, 10.5, 0, 7);
          c.strokeStyle = COLOR.medicine;
          c.lineWidth = 2;
          c.stroke();
          badge(ui, a + 15, b - 6, "★", INK, NIGHT, 10);
        },
      ],
      [
        "You can learn it now",
        (a, b) => {
          c.beginPath();
          c.arc(a, b, 9, 0, 7);
          c.fillStyle = "#0b3a7c";
          c.fill();
          c.strokeStyle = COLOR.medicine;
          c.lineWidth = 2.5;
          c.stroke();
          badge(ui, a + 15, b - 6, "+1", CYAN, NIGHT, 10);
        },
      ],
      [
        "Locked",
        (a, b) => {
          c.save();
          c.beginPath();
          c.arc(a, b, 9, 0, 7);
          c.setLineDash([4, 3]);
          c.strokeStyle = "#8db0dc";
          c.lineWidth = 2;
          c.stroke();
          c.restore();
        },
      ],
      [
        "Lost to the other final skill",
        (a, b) => {
          c.save();
          c.beginPath();
          c.arc(a, b, 9, 0, 7);
          c.setLineDash([4, 3]);
          c.strokeStyle = "#8db0dc";
          c.lineWidth = 2;
          c.stroke();
          c.setLineDash([]);
          c.beginPath();
          c.moveTo(a - 9, b + 9);
          c.lineTo(a + 9, b - 9);
          c.lineWidth = 2.5;
          c.stroke();
          c.restore();
        },
      ],
      [
        "Joins two branches",
        (a, b) => {
          outline(ui, "link", a, b, 9);
          const g = c.createLinearGradient(a - 9, 0, a + 9, 0);
          g.addColorStop(0.5, COLOR.combat);
          g.addColorStop(0.5, COLOR.medicine);
          c.fillStyle = g;
          c.fill();
        },
      ],
    ];
  const cw = w / columns;
  items.forEach(([label, paint], i) => {
    const a = x + (i % columns) * cw,
      b = y + Math.floor(i / columns) * 27;
    paint(a + 12, b + 10);
    say(ui, label, a + 42, b + 2, 15, SOFT, { width: cw - 46, least: 12 });
  });
  return Math.ceil(items.length / columns) * 27;
}
/** What one can reach from here. */
export function opens(t: TalentNode) {
  return NODES.filter((n) =>
    n.joins
      ? kind(t) === "start" && (n.joins as readonly string[]).includes(t.branch)
      : n.needs.some((need) => need === t.id || need === t.id + "+"),
  );
}
/** The details beside a tree: the card and what one can do with it. */
export function details(ui: CanvasUI, p: Person, t: TalentNode, r: Rect) {
  fill(ui, r, RAISED);
  const x = r.x + 24,
    w = r.w - 48,
    room = r.h - 24 - (24 + 50 + 60 + 72 + 20);
  // As large as it fits.
  let size = 18;
  while (size > 15 && cardHeight(ui, t, w, { p, size }) > room) size--;
  const h = skillCard(ui, t, { x, y: r.y + 24, w }, { p, size });
  const bottom = r.y + r.h - 24,
    next = opens(t);
  let y = r.y + 24 + h + 22;
  if (next.length && bottom - y > 210 + next.length * 40) {
    say(ui, "IT OPENS", x, y, 15, SOFT);
    y += 26;
    for (const n of next) {
      fill(ui, { x, y, w, h: 36 }, INSET);
      drawNode(ui, p, n, x + 20, y + 18, 12, { plain: true });
      say(ui, n.name.toUpperCase(), x + 42, y + 9.5, 17, INK, {
        width: w - 150,
        least: 12,
      });
      const b = n.joins?.find((j) => j !== t.branch);
      say(
        ui,
        b ? "with " + b.toUpperCase() : points(n.cost),
        x + w - 12,
        y + 11,
        14,
        SOFT,
        { align: "right" },
      );
      y += 40;
    }
  }
  y = bottom;
  const state = stateOf(p, t),
    a = ability(t),
    have = state === "learned" || state === "mastered";
  const line = (
    label: string,
    options: Parameters<typeof button>[3],
    bh = 44,
  ) => {
    y -= bh;
    button(ui, label, { x, y, w, h: bh }, { fontSize: 17, ...options });
    y -= 10;
  };
  line("Link in chat  (Shift + click)", { icon: "chat", fontSize: 16 }, 40);
  if (state === "ready")
    line(
      `LEARN · ${points(t.cost).toUpperCase()}`,
      { variant: "primary", icon: "add" },
      50,
    );
  else if (canMaster(p, t))
    line("MASTER · 2 POINTS", { variant: "primary", icon: "star" }, 50);
  if (have && a) {
    y -= 58;
    const at = p[a.seat].indexOf(t.id);
    say(
      ui,
      at < 0 ? "PUT IT ON A KEY" : "ON KEY " + KEYS[a.seat][at],
      x,
      y + 8,
      16,
      INK,
    );
    say(ui, a.seat === "foot" ? "On foot" : "At the helm", x, y + 28, 14, SOFT);
    slots(ui, p, a.seat, x + w - 3 * 58 + 10, y, 48);
    y -= 14;
  }
  return { skill: t.id, size, free: Math.round(y - (r.y + 24 + h)) };
}
