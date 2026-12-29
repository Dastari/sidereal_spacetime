/** The window, its tabs, and the panel that tells about one kind of part. */
import { drawSearchBox } from "../../packages/canvas-ui/src/kit/forms/text-fields";
import { drawTabs } from "../../packages/canvas-ui/src/kit/overlays/tabs";
import type { Rect } from "../../packages/canvas-ui/src/layout";
import { palette, type CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import {
  bar,
  button,
  capacitor,
  capacitorBlock,
  ENERGY,
  facts,
  fill,
  go,
  heading,
  icon,
  kindState,
  LIGHT,
  n,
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
import { DOES, ofKind } from "./ship";

export const TABS = [
  "Overview",
  "Systems",
  "Propulsion",
  "Power",
  "Heat",
  "Signature",
];
/** The window and its tabs. Gives what is left for the page. */
export function frame(ui: CanvasUI, r: Rect, title = "Ship · MINOTS"): Rect {
  ui.windowFrame(
    "ship",
    title,
    r,
    true,
    () => {},
    () => {},
  );
  drawTabs(
    ui,
    "ship-tab",
    { x: r.x + 18, y: r.y + 54, w: r.w - 36, h: 40 },
    {
      items: TABS.map((id) => ({
        id,
        label: id,
        count: id === "Systems" ? 59 : undefined,
        marker:
          id === "Systems" && troubled().length
            ? ("error" as const)
            : undefined,
      })),
      value: S.tab,
      change: (tab) => go(ui, { tab }),
    },
  );
  return { x: r.x + 24, y: r.y + 112, w: r.w - 48, h: r.h - 132 };
}
export const search = (
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  results?: string,
) =>
  drawSearchBox(
    ui,
    "ship-search",
    { x, y, w },
    {
      value: S.search,
      change: (search) => go(ui, { search }),
      placeholder: "Search, e.g. tractor",
      clearable: true,
      results,
    },
  );

/** Everything about one kind: what it does, where each one is, how it does. */
export function about(
  ui: CanvasUI,
  r: Rect,
  kind: string,
  more: { show?: string; locator?: (r: Rect) => void } = {},
) {
  const all = ofKind(kind),
    state = kindState(kind),
    { x, w } = r;
  let y = r.y;
  partPicture(ui, kind, { x, y, w: 118, h: 118 });
  const lines = nameOf(kind).split(" "),
    size = lines.pop()!,
    name = lines.join(" ");
  const h = para(ui, name, x + 134, y + 10, w - 134, 23, palette.text, 2);
  say(ui, size, x + 134, y + 12 + h, 16, palette.muted);
  say(ui, state.words, x + 134, y + 36 + h, 17, toneInk(state.tone), {
    width: w - 134,
  });
  y += 134;
  y += para(ui, DOES[kind]!, x, y, w, 17, palette.text, 3) + 16;
  if (kind === "capacitor.lg") return void capacitorBlock(ui, x, y, w);
  y += heading(ui, all.length > 1 ? `Where they are` : "Where it is", x, y, w);
  if (more.locator) {
    more.locator({ x, y, w, h: 150 });
    y += 162;
  }
  for (const p of all.slice(0, 7)) {
    const t = told(p),
      only = all.length === 1;
    icon(
      ui,
      "locate",
      x,
      y + 1,
      18,
      t.tone === "danger" || t.tone === "warning" ? toneInk(t.tone) : LIGHT,
    );
    const used = para(
      ui,
      p.place + ".",
      x + 28,
      y,
      w - 28 - (only ? 0 : 76),
      only ? 18 : 15,
      palette.text,
      3,
    );
    if (!only)
      say(ui, t.words.split(",")[0]!, x + w, y, 15, toneInk(t.tone), {
        align: "right",
      });
    y += used + (only ? 14 : 9);
    if (TROUBLE_WHY[p.id] && t.tone !== "good")
      y +=
        para(
          ui,
          TROUBLE_WHY[p.id]!,
          x + 28,
          y - 4,
          w - 28,
          15,
          toneInk(t.tone),
        ) + 8;
  }
  y += 6;
  const list = facts(kind);
  if (list.length) {
    y += heading(ui, "What it can do", x, y, w);
    for (const [label, value] of list) {
      say(ui, label, x, y, 16, palette.muted);
      say(ui, value, x + w, y, 16, palette.text, {
        align: "right",
        width: w - 90,
      });
      y += 27;
    }
  }
  const bottom = r.y + r.h - 44,
    hurt = all.some((p) => TROUBLE_WHY[p.id] && told(p).tone !== "good");
  button(
    ui,
    "ship-show",
    more.show ?? "See it in 3D",
    x,
    bottom,
    w - 132,
    44,
    () => {},
    { variant: "primary", icon: "eye" },
  );
  if (hurt)
    button(
      ui,
      "ship-repair",
      "Repair",
      x + w - 122,
      bottom,
      122,
      44,
      () => {},
      { icon: "wrench" },
    );
  else
    button(
      ui,
      "ship-switch",
      S.state === "dark" && kind === "reactor.lg" ? "Start" : "Switch off",
      x + w - 122,
      bottom,
      122,
      44,
      () => {},
    );
}
/** One line at the foot of Systems: the quick store, always in sight. */
export function capacitorStrip(ui: CanvasUI, r: Rect, id = "ship-cap") {
  const c = capacitor(),
    over = press(ui, id, "Capacitor", r, () =>
      go(ui, { group: "power", kind: "capacitor.lg", search: "" }),
    );
  fill(ui, r, over ? "#1b2c63" : "#122152");
  fill(ui, { ...r, w: 4 }, ENERGY);
  icon(ui, "bolt", r.x + 20, r.y + r.h / 2 - 15, 30, ENERGY);
  say(ui, "CAPACITOR", r.x + 64, r.y + 13, 17);
  say(
    ui,
    c.shots
      ? `Enough for ${c.shots} railgun shots`
      : "Too little for a railgun shot",
    r.x + 64,
    r.y + 37,
    15,
    palette.muted,
  );
  say(
    ui,
    `${n(c.share * 100)}%`,
    r.x + 372,
    r.y + r.h / 2 - 17,
    34,
    c.share > 0.2 ? ENERGY : "#ff6076",
    { align: "right" },
  );
  const bx = r.x + 392,
    bw = Math.min(330, (r.w - 420) * 0.42);
  bar(ui, { x: bx, y: r.y + r.h / 2 - 7, w: bw, h: 14 }, c.share, ENERGY, 5);
  const tx = bx + bw + 28;
  say(
    ui,
    c.flow ? `▼ ${n(-c.flow)} kW going out` : "Draws from it",
    tx,
    r.y + 13,
    15,
    c.flow ? ENERGY : palette.muted,
  );
  say(
    ui,
    c.flow
      ? "Shield filling, railguns firing"
      : "Shield, railguns, engines, tractor beam",
    tx,
    r.y + 36,
    15,
    palette.text,
    { width: r.x + r.w - tx - 14 },
  );
}
