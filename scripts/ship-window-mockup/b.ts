/** Direction B: one card for each kind of part instead of one row for each part. Trouble comes first. */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import { palette, type CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {
  fill,
  go,
  icon,
  IVORY,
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
  toneInk,
  told,
  troubled,
  TROUBLE_WHY,
} from "./common";
import { drawShip } from "./map";
import { about, capacitorStrip, search } from "./pieces";
import { DOES, GROUPS, ofKind, part } from "./ship";

const H = 134,
  GAP = 12;
/** Small groups that fit into one row stand beside each other. */
const ORDER = (
  [
    "weapons",
    "shields",
    "cooling",
    "cargo",
    "engines",
    "power",
    "crew",
    "bridge",
    "lights",
  ] as const
).map((id) => GROUPS.find((g) => g.id === id)!);
/** One small square for each part: how many there are and which one is hurt. */
function pips(ui: CanvasUI, kind: string, x: number, y: number) {
  ofKind(kind).forEach((p, i) =>
    fill(ui, { x: x + i * 15, y, w: 11, h: 11 }, toneInk(told(p).tone)),
  );
  return ofKind(kind).length * 15;
}
function card(ui: CanvasUI, kind: string, r: Rect) {
  const on = S.kind === kind,
    state = kindState(kind),
    over = press(ui, `ship-kind-${kind}`, nameOf(kind), r, () =>
      go(ui, { kind }),
    );
  fill(ui, r, on ? IVORY : over ? "#263c80" : "#152457");
  if (on) fill(ui, { ...r, w: 5 }, CRIMSON);
  partPicture(ui, kind, { x: r.x + 10, y: r.y + 14, w: 88, h: 88 });
  const x = r.x + 108,
    w = r.w - 118;
  say(ui, nameOf(kind), x, r.y + 12, 17, on ? NAVY : palette.text, {
    width: w,
  });
  const used = pips(ui, kind, x, r.y + 40);
  say(
    ui,
    state.words,
    x + used + 5,
    r.y + 36,
    15,
    on ? "#1d6b45" : toneInk(state.tone),
    { width: w - used - 5 },
  );
  para(ui, DOES[kind]!, x, r.y + 62, w, 15, on ? "#46547f" : palette.muted, 3);
}
export function drawB(ui: CanvasUI, r: Rect) {
  const sideW = Math.min(420, 330 + r.w * 0.02),
    w = r.w - sideW - 40,
    cols = Math.max(3, Math.floor((w + GAP) / 330)),
    cw = (w - GAP * (cols - 1)) / cols;
  search(ui, r.x, r.y, 300);
  const chips = [
    ["all", "Everything"],
    ...GROUPS.map((g) => [
      g.id,
      g.id === "crew" ? "Crew" : g.name.split(" and ")[0]!,
    ]),
  ] as const;
  let x = r.x + 322;
  const room = (w - 322) / chips.length;
  for (const [id, name] of chips) {
    const on = id === "all",
      box = { x, y: r.y, w: room - 6, h: 42 };
    fill(ui, box, on ? IVORY : "#142355");
    say(ui, name, x + (room - 6) / 2, r.y + 11, 16, on ? NAVY : palette.text, {
      align: "center",
      width: room - 14,
    });
    x += room;
  }
  const view = { x: r.x, y: r.y + 62, w, h: r.h - 62 - 82 };
  let y = view.y;
  const bad = troubled();
  ui.scrollRegion(view, () => {
    if (bad.length) {
      say(ui, "Needs attention", r.x, y, 20, "#ff6076");
      y += 32;
      bad.forEach((id, i) => {
        const p = part(id),
          t = told(p),
          box = {
            x: r.x + i * ((w + GAP) / bad.length),
            y,
            w: (w + GAP) / bad.length - GAP,
            h: 104,
          };
        fill(ui, box, "#3d1537");
        fill(ui, { ...box, w: 5 }, toneInk(t.tone));
        partPicture(ui, p.kind, { x: box.x + 14, y: box.y + 10, w: 84, h: 84 });
        say(ui, nameOf(p.kind), box.x + 112, box.y + 12, 18);
        say(ui, p.place, box.x + 112, box.y + 38, 16, LIGHT, {
          width: box.w - 125,
        });
        say(
          ui,
          `${t.words.split(",")[0]}. ${TROUBLE_WHY[id] ?? ""}`,
          box.x + 112,
          box.y + 66,
          16,
          toneInk(t.tone),
          { width: box.w - 125 },
        );
      });
      y += 122;
    }
    let col = 0;
    // A row that does not fit whole waits for the scroll.
    const fits = () => y + 30 + H <= view.y + view.h;
    for (const g of ORDER) {
      // Small groups share a row.
      if (col && col + g.kinds.length > cols) {
        y += H + 50;
        col = 0;
      }
      let gx = r.x + col * (cw + GAP);
      if (fits()) {
        icon(ui, g.icon, gx, y, 20, LIGHT);
        say(ui, g.name, gx + 28, y, 18);
      }
      g.kinds.forEach((kind, i) => {
        if (i && col % cols === 0) {
          y += H + GAP;
          col = 0;
        }
        gx = r.x + col * (cw + GAP);
        if (fits()) card(ui, kind, { x: gx, y: y + 30, w: cw, h: H });
        col++;
      });
      if (col >= cols) {
        y += H + 50;
        col = 0;
      }
    }
  });
  fill(ui, { x: r.x + w + 8, y: view.y, w: 5, h: view.h }, "#142355");
  fill(
    ui,
    {
      x: r.x + w + 8,
      y: view.y,
      w: 5,
      h: Math.min(1, view.h / (y - view.y + H)) * view.h,
    },
    "#4a66b5",
  );
  capacitorStrip(ui, { x: r.x, y: r.y + r.h - 66, w, h: 66 });
  about(ui, { x: r.x + r.w - sideW, y: r.y, w: sideW, h: r.h }, S.kind, {
    locator: (box) =>
      drawShip(ui, box, {
        layer: ofKind(S.kind)[0]!.attach === "interior" ? "inside" : "roof",
        lit: ofKind(S.kind).map((p) => ({
          id: p.id,
          strong: true,
          color: ["warning", "danger"].includes(told(p).tone)
            ? toneInk(told(p).tone)
            : LIGHT,
        })),
      }),
  });
}
