import { drawInventoryIcon } from "../inventory";
import { drawItemTooltip } from "../item-details";
import { drawIcon } from "../kit/display/icon";
import { alpha, chamfer, textWidth } from "../kit/display/text";
import { placePopup, popupPanel } from "../kit/overlays/place";
import { drawSummaryCard } from "../kit/overlays/popover";
import type { Rect } from "../layout";
import { drawMoneyIcon } from "../money";
import { type CanvasUI, palette } from "../toolkit";
import { LINK_LOOK, type TalkLink, type TalkPart } from "./view";

interface Run {
  readonly text: string;
  readonly x: number;
  readonly line: number;
  /** Letters before it, for text that appears bit by bit. */
  readonly from: number;
  readonly link?: number;
}
export interface LinkTextLayout {
  readonly runs: readonly Run[];
  readonly links: readonly {
    readonly link: TalkLink;
    readonly label: string;
    /** One box for each line it runs over. */
    readonly boxes: readonly { line: number; x: number; w: number }[];
    readonly from: number;
  }[];
  readonly lines: number;
  readonly letters: number;
  readonly size: number;
  readonly pitch: number;
  readonly width: number;
}

/** Wraps text with links. The whole text is laid out at once, so nothing moves while it appears. */
export function layoutLinkText(
  ui: CanvasUI,
  parts: readonly TalkPart[],
  width: number,
  size: number,
): LinkTextLayout {
  const runs: Run[] = [],
    links: {
      link: TalkLink;
      label: string;
      boxes: { line: number; x: number; w: number }[];
      from: number;
    }[] = [];
  const space =
      textWidth(ui, "a a", size, "body") - textWidth(ui, "aa", size, "body"),
    mark = Math.round(size * 1.05) + 4;
  let x = 0,
    line = 0,
    from = 0,
    gap = false;
  for (const part of parts) {
    const text = typeof part === "string" ? part : part.label,
      at = typeof part === "string" ? undefined : links.length;
    if (at !== undefined)
      links.push({
        link: (part as Exclude<TalkPart, string>).link,
        label: text,
        boxes: [],
        from,
      });
    text.split(/(\s+)/).forEach((word, i) => {
      if (!word) return;
      if (!word.trim()) {
        for (const c of word)
          if (c === "\n") {
            line++;
            x = 0;
          }
        gap = !word.includes("\n");
        from += word.length;
        return;
      }
      const lead = at !== undefined && i === 0 ? mark : 0,
        w = textWidth(ui, word, size, "body") + lead;
      // A mark such as a full stop belongs to the word before it.
      const before = gap && x > 0 ? space : 0;
      if (x > 0 && x + before + w > width) {
        line++;
        x = 0;
      } else x += before;
      if (at !== undefined) {
        const { boxes } = links[at]!,
          last = boxes.at(-1);
        if (last?.line === line) last.w = x + w - last.x;
        else boxes.push({ line, x, w });
      }
      runs.push({ text: word, x: x + lead, line, from, link: at });
      x += w;
      from += word.length;
      gap = false;
    });
  }
  return {
    runs,
    links,
    lines: line + 1,
    letters: from,
    size,
    pitch: Math.round(size * 1.42),
    width,
  };
}
export const linkTextHeight = (l: LinkTextLayout) => l.lines * l.pitch;

/** Draws the first `shown` letters. Links work as soon as they are complete. */
export function drawLinkText(
  ui: CanvasUI,
  id: string,
  l: LinkTextLayout,
  x: number,
  y: number,
  shown = Infinity,
  /** Lines outside this are not drawn, for text that scrolls. */
  view?: { readonly y: number; readonly h: number },
) {
  const inView = (line: number) =>
    !view ||
    (y + line * l.pitch >= view.y - 2 &&
      y + (line + 1) * l.pitch <= view.y + view.h + 4);
  l.links.forEach(({ link, label, boxes, from }, i) => {
    if (shown < from + 1) return;
    const look = LINK_LOOK[link.kind],
      target = `${id}-link-${i}`,
      whole = shown >= from + label.length,
      active = ui.hover === target || ui.focus === target;
    for (const [n, box] of boxes.entries()) {
      if (!inView(box.line)) continue;
      const by = y + box.line * l.pitch;
      if (whole) {
        const c = ui.ctx;
        c.fillStyle = alpha(look.color, active ? 0.28 : 0.12);
        chamfer(
          ui,
          { x: x + box.x - 3, y: by - 3, w: box.w + 6, h: l.pitch - 1 },
          4,
          0,
        );
        c.fill();
        c.fillStyle = alpha(look.color, active ? 1 : 0.6);
        c.fillRect(x + box.x, by + l.size + 3, box.w, 1.5);
      }
      if (n === 0) {
        const s = Math.round(l.size * 1.05),
          at = { x: x + box.x, y: by + (l.size - s) / 2 + 1, w: s, h: s };
        if (link.kind === "money") drawMoneyIcon(ui, at, link.currency);
        else drawIcon(ui, at, look.icon, { color: look.color });
      }
      if (whole)
        ui.hits.push({
          id: target,
          label: `${label}, ${link.kind}`,
          rect: { x: x + box.x - 3, y: by - 4, w: box.w + 6, h: l.pitch },
          skipTab: n > 0,
          cursor: "pointer",
          keepFocus: true,
          action: () => {
            if ("pin" in link) link.pin?.();
          },
        });
    }
  });
  for (const run of l.runs) {
    if (run.from >= shown || !inView(run.line)) continue;
    const link = run.link === undefined ? undefined : l.links[run.link]!.link;
    ui.text(
      shown >= run.from + run.text.length
        ? run.text
        : run.text.slice(0, Math.floor(shown - run.from)),
      x + run.x,
      y + run.line * l.pitch,
      l.size,
      link ? LINK_LOOK[link.kind].color : palette.text,
      undefined,
      false,
      "body",
    );
  }
}

/** The card of the link under the pointer or the keyboard. Call it last, so that it lies on top. */
export function drawLinkCard(
  ui: CanvasUI,
  id: string,
  links: LinkTextLayout["links"],
  /** Top of the window it belongs to: the card stands over it and hides none of the words. */
  top?: number,
) {
  const at = ui.hits.find(
    (h) =>
      h.id.startsWith(`${id}-link-`) &&
      (ui.hover === h.id || (ui.keyboard && ui.focus === h.id)),
  );
  const link = at && links[Number(at.id.slice(id.length + 6))]?.link;
  if (!at || !link || link.kind === "money") return;
  const anchor =
    top === undefined || top > at.rect.y
      ? at.rect
      : { ...at.rect, y: top, h: at.rect.y + at.rect.h - top };
  if (link.kind === "item") {
    drawItemTooltip(
      ui,
      link.definition,
      anchor,
      { icon: drawInventoryIcon },
      "top",
    );
    return;
  }
  const w = Math.min(290, ui.width - 16),
    // Measured first: the height follows from the text.
    c = ui.ctx;
  c.save();
  c.globalAlpha = 0;
  const h =
    drawSummaryCard(ui, { x: 0, y: 0, w: w - 28, h: 0 }, link.card) + 24;
  c.restore();
  const { rect } = placePopup(
    anchor,
    { w, h },
    { x: 0, y: 0, w: ui.width, h: ui.height },
    { side: "top", align: "start", gap: 8 },
  );
  popupPanel(ui, rect);
  drawSummaryCard(
    ui,
    { x: rect.x + 14, y: rect.y + 13, w: rect.w - 28, h } as Rect,
    link.card,
  );
}
