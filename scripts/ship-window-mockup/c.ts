/** Direction C: no page at all. The camera flies to the part on the real ship, and the part lights up there. */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import {
  palette,
  rgba,
  type CanvasUI,
} from "../../packages/canvas-ui/src/toolkit";
import {
  button,
  capacitorBlock,
  facts,
  fill,
  go,
  icon,
  IVORY,
  kindsShown,
  kindState,
  LIGHT,
  NAVY,
  CRIMSON,
  nameOf,
  para,
  partPicture,
  press,
  S,
  say,
  textWidth,
  toneInk,
  told,
  troubled,
} from "./common";
import { drawShip } from "./map";
import { search } from "./pieces";
import { DOES, GROUPS, parts } from "./ship";

export interface Scene {
  picture: HTMLImageElement;
  masks: Record<
    string,
    { x: number; y: number; w: number; h: number; image: HTMLImageElement }
  >;
  crop: Rect;
}
export function drawC(ui: CanvasUI, scene: Scene) {
  const W = ui.width,
    H = ui.height,
    c = ui.ctx,
    s = W / scene.crop.w,
    kinds = kindsShown(),
    single = !!S.kind;
  c.imageSmoothingQuality = "high";
  c.drawImage(
    scene.picture,
    scene.crop.x,
    scene.crop.y,
    scene.crop.w,
    scene.crop.h,
    0,
    0,
    W,
    H,
  );
  const lit = parts.filter(
    (p) =>
      (single ? p.kind === S.kind : kinds.includes(p.kind)) &&
      scene.masks[p.id],
  );
  // Everything else steps back a little, so that the lit part stands out without hiding the ship.
  const veil = document.createElement("canvas"),
    dpr = c.getTransform().a;
  veil.width = W * dpr;
  veil.height = H * dpr;
  const v = veil.getContext("2d")!;
  v.scale(dpr, dpr);
  v.fillStyle = "rgba(4,8,26,.5)";
  v.fillRect(0, 0, W, H);
  v.globalCompositeOperation = "destination-out";
  const boxes = lit.map((p) => {
    const m = scene.masks[p.id]!,
      b = {
        x: (m.x - scene.crop.x) * s,
        y: (m.y - scene.crop.y) * s,
        w: m.w * s,
        h: m.h * s,
      };
    v.drawImage(m.image, b.x, b.y, b.w, b.h);
    return { p, m, b };
  });
  c.drawImage(veil, 0, 0, W, H);
  for (const { m, b } of boxes) {
    const line = document.createElement("canvas"),
      pad = 12,
      d = 3;
    line.width = (b.w + 2 * pad) * dpr;
    line.height = (b.h + 2 * pad) * dpr;
    const g = line.getContext("2d")!;
    g.scale(dpr, dpr);
    for (let i = 0; i < 16; i++)
      g.drawImage(
        m.image,
        pad + Math.cos((i * Math.PI) / 8) * d,
        pad + Math.sin((i * Math.PI) / 8) * d,
        b.w,
        b.h,
      );
    g.globalCompositeOperation = "source-in";
    g.fillStyle = LIGHT;
    g.fillRect(0, 0, b.w + 2 * pad, b.h + 2 * pad);
    g.globalCompositeOperation = "destination-out";
    g.drawImage(m.image, pad, pad, b.w, b.h);
    c.save();
    c.shadowColor = LIGHT;
    c.shadowBlur = 16 * dpr;
    c.drawImage(line, b.x - pad, b.y - pad, b.w + 2 * pad, b.h + 2 * pad);
    c.restore();
  }
  // The panel at the left: search, groups, and the parts of the open group.
  const panel = { x: 0, y: 0, w: 400, h: H };
  fill(ui, panel, rgba("#0a1230", 0.94));
  fill(ui, { x: 400, y: 0, w: 3, h: H }, CRIMSON);
  fill(ui, { x: 0, y: 0, w: 318, h: 52 }, IVORY);
  say(ui, "SHIP · MINOTS", 24, 14, 24, NAVY, { face: "title" });
  search(ui, 24, 72, 352);
  let y = 134;
  for (const g of GROUPS) {
    const open = g.id === S.group,
      own = parts.filter((p) => p.group === g.id),
      over = press(
        ui,
        `ship-group-${g.id}`,
        g.name,
        { x: 24, y, w: 352, h: 44 },
        () => go(ui, { group: g.id, kind: "" }),
      );
    fill(
      ui,
      { x: 24, y, w: 352, h: 44 },
      open ? "#2a4390" : over ? "#263c80" : "#142355",
    );
    icon(ui, g.icon, 36, y + 11, 22, LIGHT);
    say(ui, g.name, 70, y + 12, 18);
    say(
      ui,
      String(own.length),
      364,
      y + 13,
      16,
      own.some((p) => troubled().includes(p.id)) ? "#ff6076" : palette.muted,
      { align: "right" },
    );
    y += 48;
    if (!open) continue;
    for (const kind of g.kinds) {
      const on = kind === S.kind,
        box = { x: 40, y, w: 336, h: 56 },
        state = kindState(kind);
      press(ui, `ship-kind-${kind}`, nameOf(kind), box, () => go(ui, { kind }));
      fill(ui, box, on ? IVORY : "#0f1c49");
      if (on) fill(ui, { ...box, w: 5 }, CRIMSON);
      partPicture(ui, kind, { x: 50, y: y + 4, w: 48, h: 48 });
      say(ui, nameOf(kind), 110, y + 9, 16, on ? NAVY : palette.text, {
        width: 256,
      });
      say(
        ui,
        state.words,
        110,
        y + 31,
        15,
        on ? "#1d6b45" : toneInk(state.tone),
      );
      y += 60;
    }
    y += 6;
  }
  if (single && boxes[0]) {
    // The card stands at the part, tied to it by a line.
    const { b, p } = boxes[0]!,
      card = {
        x: Math.min(W - 444, b.x + b.w + 90),
        y: Math.max(40, b.y - 210),
        w: 404,
        h: 0,
      };
    const list = facts(S.kind),
      top = 96 + 20;
    card.h = top + 58 + 54 + list.length * 27 + 78;
    if (card.y + card.h > H - 60) card.y = H - 60 - card.h;
    c.strokeStyle = LIGHT;
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(b.x + b.w * 0.72, b.y + b.h * 0.12);
    c.lineTo(b.x + b.w * 0.72 + 46, card.y + 40);
    c.lineTo(card.x, card.y + 40);
    c.stroke();
    fill(ui, card, rgba("#0a1230", 0.95));
    fill(ui, { ...card, h: 3 }, LIGHT);
    const x = card.x + 20,
      w = card.w - 40;
    partPicture(ui, S.kind, { x, y: card.y + 14, w: 84, h: 84 });
    para(ui, nameOf(S.kind), x + 98, card.y + 18, w - 98, 21, palette.text, 2);
    say(ui, told(p).words, x + 98, card.y + 76, 17, toneInk(told(p).tone));
    let q = card.y + top;
    icon(ui, "locate", x, q + 2, 18, LIGHT);
    para(ui, p.place + ".", x + 28, q, w - 28, 17, palette.text, 2);
    q += 56;
    q += para(ui, DOES[S.kind]!, x, q, w, 16) + 12;
    for (const [label, value] of list) {
      say(ui, label, x, q, 16, palette.muted);
      say(ui, value, x + w, q, 16, palette.text, {
        align: "right",
        width: w - 80,
      });
      q += 27;
    }
    button(
      ui,
      "ship-next",
      "Switch off",
      x,
      card.y + card.h - 58,
      w / 2 - 6,
      42,
      () => {},
    );
    button(
      ui,
      "ship-use",
      "Use it",
      x + w / 2 + 6,
      card.y + card.h - 58,
      w / 2 - 6,
      42,
      () => {},
      { variant: "primary" },
    );
  } else
    for (const { b, p } of boxes) {
      // One name for each kind, at the one that stands freest.
      if (boxes.some((q) => q.p.kind === p.kind && q.b.y < b.y)) continue;
      const words = nameOf(p.kind),
        x = b.x + b.w / 2,
        y0 = Math.max(24, b.y - 74),
        w = words.length * 9.8 + 26;
      c.strokeStyle = LIGHT;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x, y0 + 32);
      c.lineTo(x, b.y + b.h * 0.28);
      c.stroke();
      c.fillStyle = LIGHT;
      c.beginPath();
      c.arc(x, b.y + b.h * 0.28, 4.5, 0, 7);
      c.fill();
      fill(ui, { x: x - w / 2, y: y0, w, h: 32 }, IVORY);
      say(ui, words, x, y0 + 7, 16, NAVY, { align: "center" });
    }
  // The quick store and a small plan, so that nobody gets lost.
  const store = { x: W - 444, y: H - 516, w: 404, h: 0 };
  if (S.group === "power" || S.group === "weapons") {
    store.h = 444;
    fill(ui, store, rgba("#0a1230", 0.95));
    fill(ui, { ...store, h: 3 }, "#ffd25e");
    say(ui, "CAPACITOR", store.x + 20, store.y + 18, 21);
    capacitorBlock(ui, store.x + 20, store.y + 58, store.w - 40);
  }
  const plan = { x: 424, y: H - 190, w: 300, h: 154 };
  fill(
    ui,
    { x: plan.x - 8, y: plan.y - 30, w: plan.w + 16, h: plan.h + 40 },
    rgba("#0a1230", 0.9),
  );
  say(ui, "You look at", plan.x, plan.y - 22, 14, palette.muted);
  drawShip(ui, plan, {
    layer: "roof",
    lit: lit.map((p) => ({ id: p.id, strong: single })),
  });
  const hint =
    "Turn the ship: hold and drag     Closer: wheel     Back to the game: Esc";
  const hw = textWidth(ui, hint, 15) + 32;
  fill(ui, { x: W - 24 - hw, y: H - 44, w: hw, h: 36 }, rgba("#0a1230", 0.9));
  say(ui, hint, W - 40, H - 34, 15, palette.muted, { align: "right" });
}
