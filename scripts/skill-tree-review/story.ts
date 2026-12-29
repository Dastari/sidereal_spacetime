/** The background page: seven people with a past, and one place that shows what you get. */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { drawFactionEmblem } from "../../packages/canvas-ui/src/faction-emblem";
import {
  CONTACTS,
  STARTER_GEAR,
  STORIES,
} from "../../packages/content/src/backgrounds";
import type { EmblemId } from "../../packages/content/src/ship-prefab";
import {
  alpha,
  button,
  CYAN,
  DIM,
  drawIcon,
  drawNode,
  fill,
  GOLD,
  INK,
  INSET,
  type KitIcon,
  kindText,
  outline,
  prose,
  RAISED,
  say,
  SOFT,
  textWidth,
  WINDOW,
  wire,
  badge,
  NIGHT,
} from "./draw";
import { type Branch, COLOR, finalOf, get, NEW, paths } from "./model";
import { drawSign } from "./signs";
import { closeSign } from "./star";

export type Story = (typeof STORIES)[number];
const EMBLEM: Record<string, Exclude<EmblemId, "none">> = {
  federation: "planet",
  riftjack: "skull",
  aurelian: "sun",
  frontier: "gear",
  choir: "crystal",
  security: "lamp",
};
const figures = new Map<string, HTMLImageElement>();
export function figure(ui: CanvasUI, id: string) {
  let f = figures.get(id);
  if (!f) {
    figures.set(id, (f = new Image()));
    f.onload = () => ui.invalidate();
    f.src = `/output/skill88/fig/${id}.png`;
  }
  return f.complete && f.naturalWidth ? f : undefined;
}
/** Numbers of the rules: before, and with the skill. */
const NUMBERS: Record<string, readonly [string, string, string][]> = {
  "strong-back": [["You carry", "32 kg", "36 kg"]],
  "deep-breath": [
    ["Suit oxygen", "100%", "125%"],
    ["You hold your breath", "5 s", "10 s"],
  ],
  "patch-up": [["A medkit restores", "50 health", "65 health"]],
  "fault-finder": [["Damaged parts", "behind walls", "in sight"]],
  brace: [
    ["Your armour, 2 s", "as worn", "60%"],
    ["Ready again after", "", "22 s"],
  ],
  "light-touch": [
    ["Brakes and turns", "100%", "110%"],
    ["Jet propellant", "100%", "75%"],
  ],
  "cool-hands": [
    ["Full damage reaches", "100%", "110%"],
    ["Heat of the guns", "100%", "85%"],
  ],
};
/** The skill, in words and numbers, and where it stands in the tree. */
export function perk(
  ui: CanvasUI,
  id: string,
  x: number,
  y0: number,
  w: number,
  size = 16,
  change = true,
) {
  const t = get(id),
    b = t.branch as Branch,
    c = ui.ctx;
  let y = y0;
  outline(ui, "start", x + 30, y + 28, 26);
  c.fillStyle = COLOR[b];
  c.fill();
  drawSign(ui, id, { x: x + 13, y: y + 11, w: 34, h: 34 }, "#041226");
  const bw = change ? 104 : 0;
  say(ui, t.name.toUpperCase(), x + 72, y + 6, size + 8, INK, {
    width: w - 80 - bw,
    least: 15,
  });
  say(ui, kindText(t), x + 72, y + size + 19, size - 1, SOFT, {
    width: w - 80 - bw,
    least: 11,
  });
  if (change)
    button(
      ui,
      "Change",
      { x: x + w - bw, y: y + 8, w: bw, h: 40 },
      { fontSize: 16 },
    );
  y += 68;
  y += prose(ui, t.text, x, y, w, size + 1) + 5;
  y += prose(ui, t.why, x, y, w, size, SOFT) + 8;
  const list = NUMBERS[id]!,
    cw = (w - (list.length - 1) * 8) / list.length;
  list.forEach(([label, was, is], i) => {
    const r = { x: x + i * (cw + 8), y, w: cw, h: 60 };
    fill(ui, r, INSET);
    say(ui, label, r.x + 12, y + 8, 15, SOFT, { width: cw - 20, least: 11 });
    let at = r.x + 12;
    if (was) {
      at += say(ui, was, at, y + 30, 19, DIM) + 8;
      drawIcon(ui, { x: at, y: y + 31, w: 17, h: 17 }, "arrow-right", {
        color: DIM,
      });
      at += 25;
    }
    say(ui, is, at, y + 28, 22, COLOR[b], {
      width: r.x + cw - at - 6,
      least: 14,
    });
  });
  y += 70;
  return y - y0;
}
/** The branch it belongs to, small: what you can learn after it. */
export function place(
  ui: CanvasUI,
  id: string,
  x: number,
  y: number,
  w: number,
  title = true,
) {
  const t = get(id),
    b = t.branch as Branch,
    c = ui.ctx,
    h = 118,
    top = y + (title ? 26 : 0);
  if (title) say(ui, "ITS PLACE IN THE TREE", x, y, 15, SOFT);
  fill(ui, { x, y: top, w, h }, INSET);
  const p = { ...NEW, own: new Set([id]) },
    r = 15,
    sx = x + 34,
    px = x + w * 0.36,
    fx = x + w * 0.7,
    cy = top + h / 2;
  const [u, v] = [cy - 27, cy + 27];
  paths(b).forEach((n, i) => {
    const yy = i ? v : u,
      f = finalOf(n);
    wire(
      ui,
      () => {
        c.moveTo(sx, cy);
        c.lineTo(px, yy);
      },
      "next",
      COLOR[b],
    );
    wire(
      ui,
      () => {
        c.moveTo(px, yy);
        c.lineTo(fx, yy);
      },
      "off",
      COLOR[b],
    );
    drawNode(ui, p, n, px, yy, r, { plain: true });
    drawNode(ui, p, f, fx, yy, r, { plain: true });
    for (const [q, qx] of [
      [n, px],
      [f, fx],
    ] as const) {
      const room = (qx === px ? fx - r - 6 : x + w - 4) - (qx + r + 8);
      fill(
        ui,
        {
          x: qx + r + 5,
          y: yy - 9,
          w: Math.min(room, textWidth(ui, q.name.toUpperCase(), 13)) + 6,
          h: 18,
        },
        INSET,
      );
      say(
        ui,
        q.name.toUpperCase(),
        qx + r + 8,
        yy - 6.5,
        13,
        q === n ? INK : SOFT,
        { width: room, least: 10 },
      );
    }
  });
  badge(ui, fx, cy, "OR", "#8db0dc", NIGHT, 11);
  drawNode(ui, p, t, sx, cy, 20, { plain: true });
  return h + (title ? 26 : 0);
}
export function contact(
  ui: CanvasUI,
  s: Story,
  x: number,
  y: number,
  w: number,
  change = true,
  note = "Starts friendly towards you, +10. All others start at zero.",
) {
  fill(ui, { x, y, w, h: 66 }, INSET);
  drawFactionEmblem(
    ui,
    { x: x + 10, y: y + 10, w: 46, h: 46 },
    EMBLEM[s.faction]!,
    "#dcecff",
  );
  const bw = change ? 104 : 0;
  say(ui, CONTACTS.get(s.faction)!.toUpperCase(), x + 68, y + 9, 19, INK, {
    width: w - 80 - bw,
    least: 13,
  });
  const lines = ui.wrap(note, w - 84 - bw, 14, "body");
  lines
    .slice(0, 2)
    .forEach((l, i) =>
      ui.text(
        l.trimEnd(),
        x + 68,
        y + 31 + i * 16,
        14,
        SOFT,
        undefined,
        false,
        "body",
      ),
    );
  if (change)
    button(
      ui,
      "Change",
      { x: x + w - bw - 8, y: y + 13, w: bw, h: 40 },
      { fontSize: 16 },
    );
  return 66;
}
export function risk(
  ui: CanvasUI,
  s: Story,
  x: number,
  y: number,
  w: number,
  size = 16,
) {
  drawIcon(ui, { x, y: y + 1, w: 20, h: 20 }, "warning", { color: GOLD });
  return Math.max(24, prose(ui, s.risk, x + 30, y, w - 30, size, GOLD));
}
/** The same as one paragraph, where the panel is narrow. */
function bag(ui: CanvasUI, x: number, y: number, w: number) {
  const words = STARTER_GEAR.map(({ label }) => label)
    .join(", ")
    .replace(/, (\w)/g, (_, a: string) => ", " + a.toLowerCase());
  drawIcon(ui, { x, y: y + 1, w: 20, h: 20 }, "backpack", { color: SOFT });
  const h = prose(ui, words + ".", x + 30, y, w - 30, 15, INK, 5);
  drawIcon(ui, { x, y: y + h + 3, w: 20, h: 20 }, "coins", { color: GOLD });
  say(ui, "500 CR", x + 30, y + h + 4, 17, GOLD);
  return h + 26;
}
const GEAR: readonly KitIcon[] = [
  "backpack",
  "suit",
  "pistol",
  "ammo",
  "scan",
  "power-cell",
];
export function gear(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  columns = 2,
) {
  const cw = (w - (columns - 1) * 8) / columns,
    rows = Math.ceil(STARTER_GEAR.length / columns);
  let size = 15;
  while (
    size > 12 &&
    STARTER_GEAR.some(({ label }) => textWidth(ui, label, size) > cw - 40)
  )
    size--;
  STARTER_GEAR.forEach(({ label }, i) => {
    const r = {
      x: x + (i % columns) * (cw + 8),
      y: y + Math.floor(i / columns) * 40,
      w: cw,
      h: 34,
    };
    fill(ui, r, INSET);
    drawIcon(ui, { x: r.x + 8, y: r.y + 7, w: 20, h: 20 }, GEAR[i]!, {
      color: SOFT,
    });
    say(ui, label, r.x + 34, r.y + 17 - size / 2, size, INK);
  });
  y += rows * 40;
  fill(ui, { x, y, w, h: 34 }, "#0b3a7c");
  drawIcon(ui, { x: x + 8, y: y + 7, w: 20, h: 20 }, "coins", { color: GOLD });
  say(ui, "Cash", x + 36, y + 9, 15, INK);
  say(ui, "500 CR", x + w - 12, y + 7, 18, GOLD, { align: "right" });
  return rows * 40 + 34;
}
const head = (ui: CanvasUI, text: string, x: number, y: number) =>
  say(ui, text, x, y, 15, SOFT);
/** What this past gives you: the one place for all of it. */
export function gets(ui: CanvasUI, s: Story, r: Rect) {
  fill(ui, r, RAISED);
  const wide = r.w > 640,
    pad = 22,
    cw = wide ? (r.w - 3 * pad) / 2 : r.w - 2 * pad;
  let x = r.x + pad,
    y = r.y + 18;
  say(ui, "WHAT YOU GET", x, y, 24);
  y += 40;
  head(ui, "YOUR FIRST SKILL", x, y);
  y += 25;
  y += perk(ui, s.perk, x, y, cw) + 6;
  y += place(ui, s.perk, x, y, cw) + 10;
  y +=
    prose(
      ui,
      "It uses your first point. You can take the point back at any time in Skills.",
      x,
      y,
      cw,
      14,
      DIM,
    ) + 12;
  const one = y;
  if (wide) {
    x += cw + pad;
    y = r.y + 58;
  }
  head(ui, "A CONTACT", x, y);
  y += 25;
  y += contact(ui, s, x, y, cw) + 16;
  head(ui, "WHERE YOU WAKE UP", x, y);
  y += 24;
  y +=
    prose(
      ui,
      "Aboard your ship near KEYSTONE. Dock and follow the line to your first job.",
      x,
      y,
      cw,
      16,
    ) + 2;
  if (s.id === "smuggler" || s.id === "raider") {
    button(
      ui,
      "Start at the pirate port instead",
      { x, y: y + 2, w: cw, h: 40 },
      { icon: "compass", fontSize: 16 },
    );
    y += 50;
  }
  y += 12;
  head(ui, "WITH YOU", x, y);
  y += 25;
  y += (wide ? gear(ui, x, y, cw) : bag(ui, x, y, cw)) + 16;
  head(ui, "GOOD TO KNOW", x, y);
  y += 25;
  y += risk(ui, s, x, y, cw);
  return { left: Math.round(r.y + r.h - Math.max(one, y)) };
}
function frameOf(ui: CanvasUI) {
  const m = 28;
  say(ui, "NEW CHARACTER", m, 26, 30);
  const steps = ["01  NAME & LOOK", "02  YOUR STORY", "03  REVIEW"];
  let x = ui.width - m;
  for (let i = 2; i >= 0; i--) {
    x -= textWidth(ui, steps[i]!, 19);
    say(ui, steps[i]!, x, 32, 19, i === 1 ? CYAN : SOFT);
    if (i === 1)
      fill(ui, { x, y: 56, w: textWidth(ui, steps[i]!, 19), h: 3 }, CYAN);
    x -= 44;
  }
  const y = ui.height - 68;
  button(
    ui,
    "Back",
    { x: m, y, w: 180, h: 46 },
    { icon: "chevron-left", fontSize: 18 },
  );
  button(
    ui,
    "Review character",
    { x: ui.width - m - 280, y, w: 280, h: 46 },
    { variant: "primary", fontSize: 18 },
  );
  return { x: m, y: 76, w: ui.width - 2 * m, h: y - 76 - 18 };
}
/** A picture of the person inside a box: the whole figure, or down to the belt. */
function person(
  ui: CanvasUI,
  s: Story,
  r: Rect,
  scale: number,
  top: number,
  dx = 0,
) {
  const f = figure(ui, s.id);
  if (!f) return;
  const c = ui.ctx,
    w = f.naturalWidth * scale,
    h = f.naturalHeight * scale;
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h);
  c.clip();
  c.drawImage(f, r.x + r.w / 2 - w / 2 + dx, r.y + top, w, h);
  c.restore();
}
function ground(ui: CanvasUI, s: Story, r: Rect, on: boolean) {
  const c = ui.ctx,
    g = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  // A white suit needs a dark ground, a dark one a light.
  const light =
    s.id === "medic"
      ? "#4d7fae"
      : s.id === "mechanic"
        ? "#3f6fb8"
        : s.id === "soldier"
          ? "#7892ad"
          : s.id === "smuggler"
            ? "#3f8f7b"
            : s.suit;
  g.addColorStop(0, light);
  g.addColorStop(1, "#04163a");
  c.fillStyle = g;
  c.fillRect(r.x, r.y, r.w, r.h);
  if (!on) fill(ui, r, "rgba(2,12,36,.38)");
}
/** Direction A: seven tall cards; the chosen one opens. */
export function storyCards(ui: CanvasUI, id: string) {
  const s = STORIES.find((x) => x.id === id)!,
    r = frameOf(ui),
    wide = ui.width > 2000,
    P = wide ? 800 : 520,
    gap = 10,
    all = r.w - P - 18,
    open = wide ? 400 : 400,
    small = (all - open - 6 * gap) / 6;
  let x = r.x;
  for (const one of STORIES) {
    const on = one === s,
      b = { x, y: r.y, w: on ? open : small, h: r.h },
      t = get(one.perk);
    ground(ui, one, b, on);
    if (on) {
      const lines = ui.wrap(one.story, b.w - 48, 18, "body").length,
        text = 66 + lines * 25 + 22,
        scale = Math.min((b.h - text - 24) / 700, 0.92);
      person(ui, one, b, scale, 22);
      const c = ui.ctx,
        ty = b.y + b.h - text;
      const g = c.createLinearGradient(0, ty - 50, 0, ty + 10);
      g.addColorStop(0, "rgba(4,22,58,0)");
      g.addColorStop(1, "rgba(4,22,58,.96)");
      c.fillStyle = g;
      c.fillRect(b.x, ty - 50, b.w, 60);
      fill(
        ui,
        { x: b.x, y: ty + 10, w: b.w, h: text - 10 },
        "rgba(4,22,58,.96)",
      );
      say(ui, one.name.toUpperCase(), b.x + 24, ty + 12, 34, INK, {
        width: b.w - 48,
        least: 22,
      });
      prose(ui, one.story, b.x + 24, ty + 60, b.w - 48, 18, INK, 7);
      c.strokeStyle = "#ffffff";
      c.lineWidth = 3;
      c.strokeRect(b.x + 1.5, b.y + 1.5, b.w - 3, b.h - 3);
    } else {
      const scale = (b.w * 1.66) / 400;
      person(
        ui,
        one,
        { ...b, h: b.h - 116 },
        scale,
        Math.max(14, b.h - 116 - 700 * scale - 6),
      );
      fill(
        ui,
        { x: b.x, y: b.y + b.h - 116, w: b.w, h: 116 },
        "rgba(4,22,58,.94)",
      );
      const names = ui.wrap(one.name.toUpperCase(), b.w - 24, 19, "label");
      names.forEach((l, i) =>
        say(ui, l.trimEnd(), b.x + 12, b.y + b.h - 106 + i * 21, 19, INK, {
          width: b.w - 20,
          least: 13,
        }),
      );
      // The first skill, large over the head.
      const room = b.h - 116 - 700 * scale,
        big = Math.min(64, room - 34);
      drawSign(
        ui,
        one.perk,
        {
          x: b.x + b.w / 2 - big / 2,
          y: b.y + room / 2 - big / 2,
          w: big,
          h: big,
        },
        "#e4f1ff",
      );
      say(
        ui,
        t.name.toUpperCase(),
        b.x + 12,
        b.y + b.h - 34,
        16,
        COLOR[t.branch as Branch],
        { width: b.w - 20, least: 11 },
      );
    }
    x += b.w + gap;
  }
  return gets(ui, s, { x: r.x + r.w - P, y: r.y, w: P, h: r.h });
}
/** Direction B: the seven stand in a line on the grid, and the chosen one steps forward. */
export function storyLine(ui: CanvasUI, id: string) {
  const at = STORIES.findIndex((x) => x.id === id),
    s = STORIES[at]!,
    r = frameOf(ui),
    wide = ui.width > 2000,
    P = wide ? 800 : 520,
    L = wide ? 400 : 370,
    c = ui.ctx,
    stage = { x: r.x + L, y: r.y, w: r.w - L - P, h: r.h },
    cx = stage.x + stage.w / 2,
    foot = stage.y + stage.h - 74;
  const spots = STORIES.map((one, i) => {
    let k = i - at;
    if (k > 3) k -= 7;
    if (k < -3) k += 7;
    return { one, k };
  }).sort((a, b) => Math.abs(b.k) - Math.abs(a.k));
  for (const { one, k } of spots) {
    const n = Math.abs(k),
      big = Math.min((stage.h - 100) / 700, 0.95, (stage.w * 0.42) / 400),
      scale = big * [1, 0.6, 0.48, 0.4][n]!,
      x = cx + Math.sign(k) * stage.w * [0, 0.23, 0.33, 0.405][n]!,
      y = foot - [0, 92, 134, 158][n]!,
      f = figure(ui, one.id);
    c.save();
    c.beginPath();
    c.ellipse(x, y, 175 * scale, 38 * scale, 0, 0, 7);
    c.fillStyle = alpha(n ? "#0a3f86" : "#0b55a8", 0.85);
    c.fill();
    c.strokeStyle = n ? "#5e8fce" : CYAN;
    c.lineWidth = n ? 2 : 4;
    c.stroke();
    c.restore();
    if (f) {
      const w = f.naturalWidth * scale,
        h = f.naturalHeight * scale;
      c.save();
      if (n) c.filter = `brightness(${[1, 0.72, 0.58, 0.48][n]})`;
      c.drawImage(f, x - w / 2, y - h + 8 * scale, w, h);
      c.restore();
    }
    if (n === 1) {
      const lines = ui.wrap(one.name.toUpperCase(), 96, 15, "label");
      lines.forEach((l, i) =>
        say(
          ui,
          l.trimEnd(),
          x,
          y + 30 * scale + 12 + i * 17,
          15,
          n === 1 ? INK : SOFT,
          { align: "center" },
        ),
      );
    }
  }
  const t = STORIES.length;
  // One step to the side, by click, arrow key or stick.
  for (const side of [-1, 1])
    button(
      ui,
      "",
      { x: cx + side * 70 - 26, y: stage.y + stage.h - 46, w: 52, h: 44 },
      { icon: side < 0 ? "chevron-left" : "chevron-right" },
    );
  say(ui, `${at + 1} / ${t}`, cx, stage.y + stage.h - 33, 18, SOFT, {
    align: "center",
  });
  // The story beside the person.
  const b = { x: r.x, y: r.y, w: L, h: r.h };
  fill(ui, b, alpha(RAISED, 0.94));
  fill(ui, { x: b.x, y: b.y, w: 8, h: b.h }, s.suit);
  fill(ui, { x: b.x, y: b.y, w: 8, h: 90 }, s.accent);
  say(ui, s.name.toUpperCase(), b.x + 32, b.y + 24, 38, INK, {
    width: L - 56,
    least: 24,
  });
  let y = b.y + 80;
  y += prose(ui, s.story, b.x + 32, y, L - 60, 20, INK, 9) + 24;
  head(ui, "ALL SEVEN", b.x + 32, y);
  y += 26;
  const rh = Math.min(52, (b.y + b.h - y - 16) / 7);
  for (const one of STORIES) {
    const on = one === s;
    fill(ui, { x: b.x + 32, y, w: L - 56, h: rh - 6 }, on ? "#0b55a8" : INSET);
    fill(ui, { x: b.x + 32, y, w: 5, h: rh - 6 }, one.suit);
    say(ui, one.name.toUpperCase(), b.x + 48, y + (rh - 6) / 2 - 8.5, 17, INK, {
      width: L - 150,
    });
    drawSign(
      ui,
      one.perk,
      { x: b.x + L - 58, y: y + (rh - 6) / 2 - 11, w: 22, h: 22 },
      COLOR[get(one.perk).branch as Branch],
    );
    y += rh;
  }
  return gets(ui, s, { x: r.x + r.w - P, y: r.y, w: P, h: r.h });
}
/** The Story page of the character sheet: reading it, and choosing it later. */
export function storySheet(ui: CanvasUI, id: string) {
  const s = STORIES.find((x) => x.id === id)!,
    w = 900,
    h = 900,
    y = 118;
  const left = { x: (ui.width - 2 * w - 40) / 2, y, w, h },
    right = { ...left, x: left.x + w + 40 };
  say(ui, "THE STORY PAGE, ONCE YOU HAVE A PAST", left.x, 70, 22, INK);
  say(ui, "THE SAME PAGE FOR SOMEBODY WHO CHOOSES LATER", right.x, 70, 22, INK);
  for (const r of [left, right]) {
    fill(ui, r, WINDOW);
    say(ui, "CHARACTER", r.x + 26, r.y + 22, 28);
    let x = r.x + 210;
    for (const tab of ["GEAR", "SUIT", "WALLET", "LOOKS", "STORY"]) {
      const tw = textWidth(ui, tab, 18);
      say(ui, tab, x, r.y + 28, 18, tab === "STORY" ? CYAN : SOFT);
      if (tab === "STORY") fill(ui, { x, y: r.y + 52, w: tw, h: 3 }, CYAN);
      x += tw + 30;
    }
    closeSign(ui, r.x + r.w - 44, r.y + 20);
  }
  {
    const r = left,
      b = { x: r.x, y: r.y + 74, w: 330, h: h - 74 };
    ground(ui, s, b, true);
    person(ui, s, b, 0.8, 60);
    const x = r.x + 356,
      cw = w - 382;
    let yy = r.y + 92;
    say(ui, s.name.toUpperCase(), x, yy, 34);
    yy += 50;
    yy += prose(ui, s.story, x, yy, cw, 17, INK, 7) + 14;
    head(ui, "THE SKILL THAT GOES WITH IT", x, yy);
    button(
      ui,
      "Show in the tree",
      { x: x + cw - 170, y: yy - 8, w: 170, h: 36 },
      { fontSize: 15 },
    );
    yy += 36;
    yy += perk(ui, s.perk, x, yy, cw, 16, false) + 2;
    yy += place(ui, s.perk, x, yy, cw) + 18;
    head(ui, "YOUR CONTACT", x, yy);
    yy += 25;
    yy +=
      contact(ui, s, x, yy, cw, false, "They knew you before all this.") + 18;
  }
  {
    const r = right,
      gap = 8,
      cw = (w - 52 - 6 * gap) / 7,
      top = r.y + 86;
    STORIES.forEach((one, i) => {
      const b = { x: r.x + 26 + i * (cw + gap), y: top, w: cw, h: 196 },
        on = one === s;
      ground(ui, one, b, on);
      person(ui, one, { ...b, h: 148 }, 0.36, 12);
      fill(ui, { x: b.x, y: b.y + 148, w: cw, h: 48 }, "rgba(4,22,58,.94)");
      const lines = ui.wrap(one.name.toUpperCase(), cw - 12, 15, "label");
      lines.forEach((l, k) =>
        say(
          ui,
          l.trimEnd(),
          b.x + cw / 2,
          b.y + (lines.length > 1 ? 155 : 163) + k * 17,
          15,
          INK,
          { align: "center", width: cw - 6, least: 11 },
        ),
      );
      if (on) {
        ui.ctx.strokeStyle = "#ffffff";
        ui.ctx.lineWidth = 3;
        ui.ctx.strokeRect(b.x + 1.5, b.y + 1.5, b.w - 3, b.h - 3);
      }
    });
    const x = r.x + 26,
      tw = w - 52,
      half = (tw - 24) / 2;
    let yy = top + 218;
    say(ui, s.name.toUpperCase(), x, yy, 30);
    yy += 44;
    const story = yy;
    yy += prose(ui, s.story, x, yy, half, 17, INK, 7) + 16;
    head(ui, "YOUR CONTACT", x, yy);
    yy += 25;
    yy +=
      contact(ui, s, x, yy, half, true, "They knew you before all this.") + 18;
    drawIcon(ui, { x, y: yy, w: 20, h: 20 }, "info", { color: GOLD });
    prose(
      ui,
      "Only your story and contact are saved. Your look, place, gear, credits, skills and standing stay the same. This choice is permanent.",
      x + 30,
      yy,
      half - 30,
      16,
      GOLD,
    );
    const x2 = x + half + 24;
    let y2 = story - 44;
    head(ui, "THE SKILL THAT GOES WITH IT", x2, y2);
    y2 += 26;
    y2 += perk(ui, s.perk, x2, y2, half, 16, false) + 2;
    y2 += place(ui, s.perk, x2, y2, half) + 14;
    prose(
      ui,
      "You do not get it now. Learn it for 1 point in Skills.",
      x2,
      y2,
      half,
      15,
      SOFT,
    );
    button(
      ui,
      "Later",
      { x, y: r.y + h - 70, w: 180, h: 46 },
      { fontSize: 18 },
    );
    button(
      ui,
      "THIS IS MY PAST",
      { x: r.x + w - 26 - 300, y: r.y + h - 70, w: 300, h: 46 },
      { variant: "primary", fontSize: 18 },
    );
  }
}
/** The page on a phone: one person at a time, seven faces to jump to. */
export function storyPhone(ui: CanvasUI, id: string) {
  const s = STORIES.find((x) => x.id === id)!,
    W = ui.width,
    H = ui.height,
    tall = H > W,
    c = ui.ctx;
  const pic: Rect = tall
    ? { x: 0, y: 0, w: W, h: 330 }
    : { x: 38, y: 0, w: 280, h: H };
  fill(ui, { x: 0, y: 0, w: W, h: H }, WINDOW);
  ground(ui, s, tall ? pic : { ...pic, x: 0, w: pic.w + 38 }, true);
  person(ui, s, pic, tall ? 0.56 : 0.56, tall ? 46 : 14, tall ? 0 : 0);
  // The faces of all seven.
  const n = 7,
    size = tall ? 46 : 38,
    room = pic.w - (tall ? 20 : 8),
    step = room / n,
    fy = pic.y + pic.h - size - 10;
  fill(
    ui,
    { x: tall ? 0 : 0, y: fy - 8, w: tall ? W : pic.w + 38, h: size + 18 },
    "rgba(2,14,40,.9)",
  );
  STORIES.forEach((one, i) => {
    const b = {
      x:
        pic.x +
        (tall ? 10 : 4) +
        i * step +
        (step - Math.min(size, step - 3)) / 2,
      y: fy,
      w: Math.min(size, step - 3),
      h: size,
    };
    ground(ui, one, b, one === s);
    const f = figure(ui, one.id);
    if (f) {
      c.save();
      c.beginPath();
      c.rect(b.x, b.y, b.w, b.h);
      c.clip();
      const k = (b.w * 1.06) / 400;
      c.drawImage(
        f,
        b.x + b.w / 2 - (f.naturalWidth * k) / 2,
        b.y + 2,
        f.naturalWidth * k,
        f.naturalHeight * k,
      );
      c.restore();
    }
    if (one === s) {
      c.strokeStyle = "#ffffff";
      c.lineWidth = 2.5;
      c.strokeRect(b.x, b.y, b.w, b.h);
    }
  });
  // One further, by a tap or a swipe.
  for (const [side, icon] of [
    [0, "chevron-left"],
    [1, "chevron-right"],
  ] as const)
    button(
      ui,
      "",
      {
        x: side ? pic.x + pic.w - 52 : pic.x + 8,
        y: pic.y + (fy - pic.y) / 2 - 8,
        w: 44,
        h: 48,
      },
      { icon },
    );
  const bar = tall ? 82 : 58,
    v: Rect = tall
      ? { x: 16, y: pic.h + 14, w: W - 32, h: H - pic.h - 14 - bar }
      : {
          x: pic.x + pic.w + 18,
          y: 12,
          w: W - pic.x - pic.w - 34,
          h: H - 12 - bar,
        };
  c.save();
  c.beginPath();
  c.rect(v.x - 8, v.y, v.w + 16, v.h);
  c.clip();
  let y = v.y;
  say(ui, s.name.toUpperCase(), v.x, y, 26);
  y += 38;
  y += prose(ui, s.story, v.x, y, v.w, 15, INK, 5) + 10;
  head(ui, "YOUR FIRST SKILL", v.x, y);
  y += 24;
  y += perk(ui, s.perk, v.x, y, v.w, 15) + 4;
  y += place(ui, s.perk, v.x, y, v.w) + 14;
  y += contact(ui, s, v.x, y, v.w) + 14;
  c.restore();
  // More below.
  const g = c.createLinearGradient(0, v.y + v.h - 34, 0, v.y + v.h);
  g.addColorStop(0, "rgba(2,26,71,0)");
  g.addColorStop(1, WINDOW);
  c.fillStyle = g;
  c.fillRect(v.x - 8, v.y + v.h - 34, v.w + 16, 34);
  fill(ui, { x: W - 6, y: v.y, w: 3, h: v.h }, INSET);
  fill(
    ui,
    { x: W - 6, y: v.y, w: 3, h: v.h * Math.min(1, v.h / (y - v.y + 220)) },
    CYAN,
  );
  const by = H - bar + (tall ? 6 : 4),
    bx = tall ? 16 : v.x;
  button(ui, "Back", { x: bx, y: by, w: 96, h: 46 }, { fontSize: 17 });
  button(
    ui,
    "Review character",
    { x: bx + 104, y: by, w: v.w - 104, h: 46 },
    { variant: "primary", fontSize: 17 },
  );
  return {};
}
