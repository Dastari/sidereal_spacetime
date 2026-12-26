import type { Rect } from "../layout";
import type { TalkLayout } from "../talk/window";
import type { TalkView } from "../talk/view";
import { frame } from "../kit/phone/frame";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import { drawButton } from "../kit/display/button";
import { drawText } from "../kit/display/text";
import { palette, type CanvasUI } from "../toolkit";
import { rect } from "./play";
export function talkBoxes(a: Rect, count: number): TalkLayout {
  const stacked = a.h > a.w;
  const size = stacked ? 86 : Math.min(156, a.w * 0.23),
    left = stacked ? 0 : size + 14;
  const width = stacked ? a.w : count ? Math.floor((a.w - left) * 0.48) : 0;
  const h = stacked ? Math.min(a.h * 0.49, count * 66) : a.h;
  return {
    panel: a,
    face: rect(a.x, a.y, size, size),
    plate: stacked
      ? rect(a.x + size + 4, a.y + 10, a.w - size - 4, 66)
      : rect(a.x, a.y + size + 8, size, 70),
    text: stacked
      ? rect(a.x, a.y + size + 12, a.w, a.h - size - h - 24)
      : rect(a.x + left, a.y, a.w - left - width - 12, a.h),
    choices: rect(a.x + a.w - width, a.y + a.h - h, width, h),
    compact: true,
    stacked,
    row: 56,
  };
}
export function conversation(
  ui: CanvasUI,
  v: TalkView,
  actions: {
    history: boolean;
    toggle: () => void;
    leave: () => void;
    skip?: () => void;
    face: (l: TalkLayout) => void;
    words: (l: TalkLayout) => void;
    reply: (r: Rect, i: number) => void;
  },
) {
  ui.hits.length = 0;
  ui.modal = true;
  const area = frame(
    ui,
    {
      id: "talk",
      title: !v.connected
        ? "Offline"
        : actions.history
          ? "History"
          : v.offer
            ? "Offer"
            : "Talk",
      headerActions: [
        {
          id: "talk-history",
          label: actions.history ? "Talk" : "History",
          onActivate: actions.toggle,
        },
      ],
    },
    actions.leave,
  );
  const l = talkBoxes(area, v.choices.length);
  actions.face(l);
  if (actions.skip)
    ui.hits.push({
      id: "talk-skip",
      label: "Show all",
      rect: l.text,
      action: actions.skip,
    });
  actions.words(l);
  const nav = local(ui, "conversation", () => ({
    key: v.key,
    scroll: scrollState(),
  }));
  if (v.key !== nav.key) {
    nav.scroll.offset = 0;
    nav.key = v.key;
  }
  scrollView(ui, "replies", l.choices, nav.scroll, (r) => {
    v.choices.forEach((_, i) =>
      actions.reply(rect(r.x, r.y + i * (l.row + 10), r.w, l.row), i),
    );
    return v.choices.length * (l.row + 10) - 10;
  });
}
export function pageLinks(
  ui: CanvasUI,
  id: string,
  r: Rect,
  entries: readonly string[],
  active: string,
  change: (id: string) => void,
) {
  const w = (r.w + 8) / entries.length - 8;
  entries.forEach((label, i) =>
    drawButton(
      ui,
      id + "-" + label,
      w < 90 && label === "Equipment"
        ? "Gear"
        : w < 75 && label === "Overview"
          ? "Ship"
          : w < 75 && label === "Mounts"
            ? "Gear"
            : label === "finished" && w < 85
              ? "Done"
              : label === "knowledge" && w < 90
                ? "Facts"
                : label[0].toUpperCase() + label.slice(1),
      rect(r.x + i * (w + 8), r.y, w, 48),
      () => {
        change(label);
        ui.invalidate();
      },
      { selected: label === active, fontSize: w < 85 ? 14 : 16 },
    ),
  );
  return rect(r.x, r.y + 58, r.w, r.h - 58);
}
export function overview(
  ui: CanvasUI,
  r: Rect,
  name: string,
  power: string,
  open: (id: string) => void,
  live: boolean,
  inspect: boolean,
) {
  const wide = r.w >= 500;
  drawText(ui, name, r.x, r.y, {
    name: true,
    size: 19,
    width: wide ? r.w - 235 : r.w,
  });
  drawText(ui, power, r.x, r.y + 24, {
    size: 15,
    color: palette.blue,
    width: wide ? r.w - 235 : r.w,
  });
  const b = wide
    ? rect(r.x + r.w - 225, r.y, 225, 48)
    : rect(r.x, r.y + 54, r.w, 48);
  const w = (b.w - 8) / 2;
  if (live)
    drawButton(
      ui,
      "systems-map-open",
      "Map",
      rect(b.x, b.y, w, 48),
      () => open("map"),
      { icon: "route", fontSize: 16 },
    );
  drawButton(
    ui,
    "systems-design-open",
    "Plans",
    rect(b.x + w + 8, b.y, w, 48),
    () => open("plans"),
    { icon: "layers", fontSize: 16, disabled: !inspect },
  );
  return rect(r.x, b.y + 58, r.w, r.y + r.h - b.y - 58);
}
export function character(
  ui: CanvasUI,
  name: string,
  close: () => void,
  draw: (r: Rect, visible: Rect) => number,
) {
  ui.hits.length = 0;
  ui.modal = true;
  const area = frame(
    ui,
    { id: "character", title: name || "Character" },
    close,
  );
  const scroll = local(ui, "character-sheet", scrollState);
  scrollView(ui, "character-body", area, scroll, (r) => draw(r, area));
}
