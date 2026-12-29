/** One card for a skill, and the four places that show it. All signs on a second sheet. */
import type { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {
  badge,
  CYAN,
  DIM,
  drawNode,
  fill,
  GOLD,
  INK,
  INSET,
  popCard,
  prose,
  RAISED,
  say,
  SOFT,
  textWidth,
  WINDOW,
  wire,
  outline,
  NIGHT,
} from "./draw";
import {
  BRANCHES,
  type Branch,
  COLOR,
  finalOf,
  get,
  kind,
  LINKS,
  paths,
  type Person,
  start,
} from "./model";
import { DRAWN, drawSign } from "./signs";

/** A skill inside a line of text: its sign and its name. */
export function link(
  ui: CanvasUI,
  id: string,
  x: number,
  y: number,
  size: number,
  over = false,
) {
  const t = get(id),
    name = t.name.toUpperCase(),
    w = textWidth(ui, name, size) + size + 18,
    b = (t.joins?.[0] ?? t.branch) as Branch;
  fill(ui, { x, y: y - 4, w, h: size + 9 }, over ? "#0b55a8" : "#0b3a7c");
  drawSign(ui, id, { x: x + 5, y: y - 1, w: size + 3, h: size + 3 }, COLOR[b]);
  say(ui, name, x + size + 12, y + 0.5, size, INK);
  fill(
    ui,
    { x: x + size + 12, y: y + size + 2, w: w - size - 18, h: 1.5 },
    COLOR[b],
  );
  return w;
}
export function cardSheet(ui: CanvasUI, p: Person) {
  const W = ui.width,
    H = ui.height,
    foot = "Click: open it in the tree   Shift + click: link in chat";
  fill(ui, { x: 0, y: 0, w: W, h: H }, WINDOW);
  say(ui, "ONE CARD FOR A SKILL, EVERYWHERE", 36, 26, 34);
  say(
    ui,
    "The same picture, words and numbers in all four places. A click opens the skills at this skill.",
    36,
    68,
    18,
    SOFT,
  );
  const cols = 4,
    cw = (W - 72 - 3 * 20) / cols,
    top = 112,
    h = H - top - 30;
  const box = (i: number, title: string) => {
    const r = { x: 36 + i * (cw + 20), y: top, w: cw, h };
    fill(ui, r, RAISED);
    say(ui, title, r.x + 22, r.y + 18, 21, CYAN);
    return r;
  };
  const w = 408;
  // In the tree.
  {
    const r = box(0, "1  IN THE TREE"),
      y = r.y + 122,
      x = r.x + r.w / 2,
      c = ui.ctx;
    wire(
      ui,
      () => {
        c.moveTo(x - 140, y);
        c.lineTo(x, y);
      },
      "on",
      COLOR.combat,
    );
    wire(
      ui,
      () => {
        c.moveTo(x, y);
        c.lineTo(x + 140, y);
      },
      "on",
      COLOR.medicine,
    );
    drawNode(ui, p, get("brace"), x - 140, y, 27);
    drawNode(ui, p, get("patch-up"), x + 140, y, 27);
    drawNode(ui, p, get("shield-patient"), x, y, 25, { selected: true });
    popCard(ui, get("shield-patient"), x - w / 2, y + 62, w, {
      p,
      foot,
      size: 17,
    });
  }
  // In the chat.
  {
    const r = box(1, "2  IN THE CHAT");
    fill(ui, { x: r.x + 20, y: r.y + 60, w: r.w - 40, h: 150 }, INSET);
    let y = r.y + 76;
    const x = r.x + 34;
    let at = x + say(ui, "FRIEND", x, y, 16, GOLD) + 10;
    say(ui, "Who can keep us alive in there?", at, y, 16);
    y += 30;
    at = x + say(ui, "YOU", x, y, 16, CYAN) + 10;
    at += say(ui, "I have", at, y, 16) + 8;
    link(ui, "triage-field", at, y, 16, true);
    y += 30;
    at = x + say(ui, "FRIEND", x, y, 16, GOLD) + 10;
    at += say(ui, "Good. I take", at, y, 16) + 8;
    link(ui, "cover-me", at, y, 16);
    say(ui, "Enter   Write a line", x, r.y + 178, 15, DIM);
    // The state is that of the person who reads it.
    popCard(ui, get("triage-field"), r.x + r.w / 2 - w / 2, r.y + 236, w, {
      p,
      foot,
      size: 17,
    });
  }
  // In a talk.
  {
    const r = box(2, "3  IN A CONVERSATION");
    fill(ui, { x: r.x + 20, y: r.y + 60, w: r.w - 40, h: 150 }, INSET);
    const x = r.x + 34;
    say(ui, "CLINIC, KEYSTONE", x, r.y + 74, 16, GOLD);
    prose(
      ui,
      "You run in every time somebody falls?",
      x,
      r.y + 100,
      r.w - 68,
      17,
    );
    const at =
        x + say(ui, "Learn", x, r.y + 130, 17, INK, { face: "body" }) + 8,
      lw = link(ui, "throw-medkit", at, r.y + 130, 16, true);
    say(ui, "first.", at + lw + 7, r.y + 130, 17, INK, { face: "body" });
    say(ui, "1   I will think about it.", x, r.y + 174, 16, SOFT);
    popCard(ui, get("throw-medkit"), r.x + r.w / 2 - w / 2, r.y + 236, w, {
      p,
      foot,
      size: 17,
    });
  }
  // On the background page.
  {
    const r = box(3, "4  ON THE BACKGROUND PAGE");
    fill(ui, { x: r.x + 20, y: r.y + 60, w: r.w - 40, h: 150 }, INSET);
    const x = r.x + 34;
    say(ui, "YOUR FIRST SKILL", x, r.y + 74, 15, SOFT);
    const step = (r.w - 68) / 7;
    BRANCHES.forEach((b, i) => {
      const t = start(b),
        cx = x + step * (i + 0.5),
        on = b === "piloting";
      if (on) {
        outline(ui, "start", cx, r.y + 134, 29);
        ui.ctx.strokeStyle = "#ffffff";
        ui.ctx.lineWidth = 2.5;
        ui.ctx.stroke();
      }
      outline(ui, "start", cx, r.y + 134, 22);
      ui.ctx.fillStyle = COLOR[b];
      ui.ctx.fill();
      drawSign(ui, t.id, { x: cx - 13, y: r.y + 121, w: 26, h: 26 }, "#041226");
    });
    say(ui, "LIGHT TOUCH", x + (r.w - 68) / 2, r.y + 176, 17, INK, {
      align: "center",
    });
    const hh = popCard(
      ui,
      get("light-touch"),
      r.x + r.w / 2 - w / 2,
      r.y + 236,
      w,
      {
        size: 17,
        foot: "Every skill of the tree has this card, also one that is not in the game yet:",
      },
    );
    // How the honest note looks. No skill needs it today.
    const y = r.y + 236 + hh + 14;
    badge(ui, r.x + r.w / 2, y + 14, "NOT IN THE GAME YET", GOLD, NIGHT, 16);
    prose(
      ui,
      "Only the look of the note. Today all 41 skills work.",
      r.x + 34,
      y + 38,
      r.w - 68,
      15,
      SOFT,
    );
  }
}
export function signSheet(ui: CanvasUI) {
  fill(ui, { x: 0, y: 0, w: ui.width, h: ui.height }, WINDOW);
  say(ui, "A SIGN FOR EVERY SKILL", 36, 26, 34);
  say(
    ui,
    "No mark: in the kit today.   Yellow corner: new, a proposal.",
    36,
    68,
    18,
    SOFT,
  );
  const w = (ui.width - 72) / 7,
    c = ui.ctx;
  const cell = (id: string, x: number, y: number, color: string) => {
    outline(ui, kind(get(id)), x + w / 2, y + 48, 42);
    c.fillStyle = "#0b3a7c";
    c.fill();
    c.strokeStyle = color;
    c.lineWidth = 3;
    c.stroke();
    const s = kind(get(id)) === "link" ? 44 : 50;
    drawSign(
      ui,
      id,
      { x: x + w / 2 - s / 2, y: y + 48 - s / 2, w: s, h: s },
      INK,
    );
    if (DRAWN[id])
      fill(ui, { x: x + w / 2 + 36, y: y + 4, w: 12, h: 12 }, GOLD);
    say(ui, get(id).name.toUpperCase(), x + w / 2, y + 102, 16, INK, {
      align: "center",
      width: w - 8,
      least: 12,
    });
  };
  BRANCHES.forEach((b, i) => {
    const x = 36 + i * w;
    say(ui, b.toUpperCase(), x + w / 2, 112, 20, COLOR[b], { align: "center" });
    [start(b), ...paths(b), ...paths(b).map(finalOf)].forEach((t, k) =>
      cell(t.id, x, 146 + k * 136, COLOR[b]),
    );
  });
  say(ui, "SKILLS THAT JOIN TWO BRANCHES", 36, 846, 20, SOFT);
  LINKS.forEach((t, i) =>
    cell(t.id, 36 + (i + 0.5) * w, 878, COLOR[t.joins![1] as Branch]),
  );
}
