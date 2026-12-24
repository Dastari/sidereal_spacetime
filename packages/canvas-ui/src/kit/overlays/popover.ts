import { drawGlassMedia, type GlassMediaSource } from "../../glass-media";
import { contains, type Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { nameText } from "../display/text";
import {
  clamp,
  colors,
  drawShortcut,
  iconButton,
  inset,
  interaction,
  local,
  measureHeight,
  meter,
  overline,
  type PopupTone,
  prose,
  proseHeight,
  rule,
  scrollState,
  scrollView,
  shortcutWidth,
  tag,
  textRight,
  textWidth,
  viewportOf,
} from "./parts";
import {
  placePopup,
  popupMotion,
  popupPanel,
  type PopupPlacement,
} from "./place";

/** A rectangle, or the id of a control drawn earlier in the same paint. The popup
 * follows that control and closes when it disappears. */
export type PopupAnchor = Rect | string;
export const anchorRect = (ui: CanvasUI, anchor: PopupAnchor) =>
  typeof anchor === "string"
    ? ui.hits.find((h) => h.id === anchor)?.rect
    : anchor;

export interface PopoverProps extends PopupPlacement {
  readonly width: number;
  readonly title?: string;
  readonly tone?: PopupTone;
  readonly arrow?: boolean;
  readonly initialFocus?: string;
  /** Draw the content and return the height it used. */
  readonly draw: (r: Rect) => number;
}

/** Small non-blocking content attached to a control. */
export function createPopover(ui: CanvasUI, id: string) {
  let anchor: PopupAnchor | undefined;
  let height = 0;
  const scroll = scrollState();
  const close = () => {
    anchor = undefined;
    ui.invalidate();
  };
  const open = (at: PopupAnchor) => {
    anchor = at;
    height = scroll.offset = 0;
    ui.invalidate();
  };
  return {
    isOpen: () => anchor !== undefined,
    open,
    close,
    toggle: (at: PopupAnchor) => (anchor === undefined ? open(at) : close()),
    draw(props: PopoverProps) {
      if (anchor === undefined) return;
      const at = anchorRect(ui, anchor);
      if (!at) return close();
      const pad = 14,
        head = props.title ? 34 : 0;
      const width = Math.min(props.width, ui.width - 16);
      height ||= measureHeight(ui, width - pad * 2, props.draw);
      const placed = placePopup(
        at,
        { w: width, h: height + pad * 2 + head },
        viewportOf(ui),
        props,
      );
      const r = placed.rect;
      ui.overlay({
        id,
        rect: r,
        initialFocus: props.initialFocus,
        motion: popupMotion(placed.side),
        dismiss: close,
        draw: () => {
          popupPanel(ui, r, {
            placed: props.arrow === false ? undefined : placed,
            tone: props.tone && colors[props.tone],
          });
          if (props.title) {
            overline(ui, props.title, r.x + pad, r.y + 14, r.w - 56);
            iconButton(
              ui,
              `${id}-close`,
              `Close ${props.title}`,
              "close",
              { x: r.x + r.w - 34, y: r.y + 7, w: 26, h: 26 },
              close,
            );
          }
          scrollView(
            ui,
            id,
            {
              x: r.x + pad,
              y: r.y + pad + head,
              w: r.w - pad * 2,
              h: r.h - pad * 2 - head,
            },
            scroll,
            (content) => {
              const used = props.draw(content);
              if (Math.abs(used - height) > 0.5) {
                height = used;
                ui.invalidate();
              }
              return used;
            },
          );
        },
      });
    },
  };
}

export const TOOLTIP_DELAY = 450;
export interface TooltipContent {
  readonly title?: string;
  readonly text?: string;
  readonly shortcut?: string;
  readonly rows?: readonly { label: string; value: string; tone?: string }[];
  readonly tone?: PopupTone;
}
interface TipState {
  target: string;
  since: number;
  shown: number;
  muted: string;
}
/** Explain a control on hover or keyboard focus. Call after drawing the control,
 * on every paint. After one has shown, neighbours show at once. */
export function drawTooltip(
  ui: CanvasUI,
  target: string,
  content: string | TooltipContent,
  options: PopupPlacement & { delay?: number; width?: number } = {},
) {
  const s = local<TipState>(ui, "tooltip", () => ({
    target: "",
    since: 0,
    shown: -1e9,
    muted: "",
  }));
  const active =
    (ui.hover === target && ui.pointerType !== "touch") ||
    (ui.keyboard && ui.focus === target);
  if (!active) {
    if (s.target === target) s.target = "";
    if (s.muted === target) s.muted = "";
    return false;
  }
  // A press has answered the question; stay quiet until the pointer returns.
  if (interaction(ui, target).pressed) s.muted = target;
  // So does the menu or panel this control opened, for as long as it is up.
  if (ui["overlays"]?.some((o) => o.returnFocus === target)) s.muted = target;
  if (s.muted === target) return false;
  const now = performance.now();
  if (s.target !== target) {
    const wait = now - s.shown < 300 ? 0 : (options.delay ?? TOOLTIP_DELAY);
    s.target = target;
    s.since = now + wait;
    if (wait) setTimeout(() => ui.invalidate(), wait + 5);
  }
  if (now < s.since) return false;
  const anchor = anchorRect(ui, target);
  if (!anchor || anchor.h <= 0) return false;
  s.shown = now;
  const tip: TooltipContent =
    typeof content === "string" ? { text: content } : content;
  const size = 13;
  const limit = Math.min(options.width ?? 260, ui.width - 16) - 20;
  const keys = tip.shortcut ? shortcutWidth(ui, tip.shortcut, 11) + 12 : 0;
  const natural = Math.max(
    tip.title ? textWidth(ui, tip.title, 15) + keys : 0,
    tip.text
      ? textWidth(ui, tip.text, size, "body") + 6 + (tip.title ? 0 : keys)
      : 0,
    ...(tip.rows ?? []).map(
      (row) =>
        textWidth(ui, row.label, size) + textWidth(ui, row.value, size) + 26,
    ),
  );
  const w = clamp(Math.ceil(natural), 24, limit);
  const textW = tip.title ? w : w - keys;
  const lines = tip.text ? proseHeight(ui, tip.text, textW, size) : 0;
  const h =
    12 + (tip.title ? 20 : 0) + lines + (tip.rows ? tip.rows.length * 19 : 0);
  const placed = placePopup(
    anchor,
    { w: w + 20, h: Math.max(28, h) },
    viewportOf(ui),
    { side: "top", ...options },
  );
  const r = placed.rect;
  ui.overlay({
    id: `${target}-tooltip`,
    capture: false,
    rect: r,
    dismiss: () => {},
    draw: () => {
      popupPanel(ui, r, { placed, tone: tip.tone && colors[tip.tone] });
      let y = r.y + 7;
      if (tip.title) {
        ui.text(tip.title, r.x + 10, y, 15, colors.text, w - keys);
        y += 20;
      }
      if (tip.shortcut)
        drawShortcut(ui, tip.shortcut, r.x + r.w - 10, r.y + 15, 11);
      y += prose(
        ui,
        tip.text ?? "",
        r.x + 10,
        y,
        textW,
        size,
        colors.textSecondary,
      );
      for (const row of tip.rows ?? []) {
        ui.text(row.label, r.x + 10, y + 1, size, colors.textSecondary, w);
        textRight(
          ui,
          row.value,
          r.x + r.w - 10,
          y + 1,
          size,
          row.tone ?? colors.text,
        );
        y += 19;
      }
    },
  });
  return true;
}

export interface SummaryCard {
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly tone?: PopupTone;
  readonly media?: GlassMediaSource;
  readonly text?: string;
  readonly meters?: readonly {
    label: string;
    value: number;
    max: number;
    unit?: string;
    color?: string;
  }[];
  readonly rows?: readonly { label: string; value: string; tone?: string }[];
  readonly note?: string;
}
/** Item or ship facts in a fixed order. Returns the height used. */
export function drawSummaryCard(ui: CanvasUI, r: Rect, card: SummaryCard) {
  const tone = colors[card.tone ?? "primary"];
  const media = card.media ? 58 : 0;
  let y = r.y;
  if (card.media)
    drawGlassMedia(ui, { x: r.x, y, w: media, h: media }, card.media);
  const x = r.x + (media ? media + 12 : 0),
    w = r.x + r.w - x;
  const badge = card.badge ? tag(ui, card.badge, r.x + r.w, y + 9, tone) : 0;
  ui.text(nameText(card.title), x, y, 18, colors.text, w - badge - 8);
  if (card.subtitle) ui.text(card.subtitle, x, y + 22, 13, tone, w);
  y += Math.max(media, card.subtitle ? 40 : 24) + 8;
  if (card.text) y += prose(ui, card.text, r.x, y, r.w, 13) + 6;
  for (const m of card.meters ?? []) {
    ui.text(m.label, r.x, y, 13, colors.textSecondary, r.w * 0.5);
    textRight(
      ui,
      `${m.value} / ${m.max}${m.unit ? " " + m.unit : ""}`,
      r.x + r.w,
      y,
      13,
      colors.text,
      r.w * 0.5,
    );
    meter(ui, { x: r.x, y: y + 17, w: r.w, h: 4 }, m.value / m.max, m.color);
    y += 28;
  }
  if (card.rows?.length) {
    if (card.meters || card.text) {
      rule(ui, r.x, y - 1, r.w);
      y += 7;
    }
    for (const row of card.rows) {
      ui.text(row.label, r.x, y, 13, colors.textSecondary, r.w * 0.55);
      textRight(
        ui,
        row.value,
        r.x + r.w,
        y,
        13,
        row.tone ?? colors.text,
        r.w * 0.45,
      );
      y += 19;
    }
  }
  if (card.note) {
    y += 3;
    y += prose(ui, card.note, r.x, y, r.w, 12, colors.textMuted);
  }
  return y - r.y;
}

export const HOVER_CARD_DELAY = 400;
/** A summary that opens while the pointer or keyboard focus rests on a control
 * and stays while the pointer is on the card. A tap opens it on touch. Call after
 * drawing the control, on every paint. */
export function drawHoverCard(
  ui: CanvasUI,
  target: string,
  card: SummaryCard | { width?: number; draw: (r: Rect) => number },
  options: PopupPlacement & { width?: number; delay?: number } = {},
) {
  const s = local(ui, "hover-card", () => ({
    target: "",
    openAt: 0,
    leftAt: 0,
    open: false,
    tapped: false,
    height: 0,
    rect: undefined as Rect | undefined,
  }));
  const touch = ui.pointerType === "touch";
  const on = touch
    ? interaction(ui, target).pressed
    : ui.hover === target || (ui.keyboard && ui.focus === target);
  const now = performance.now();
  const later = (ms: number) => void setTimeout(() => ui.invalidate(), ms + 5);
  if (on && s.target !== target) {
    const wait = touch || s.open ? 0 : (options.delay ?? HOVER_CARD_DELAY);
    Object.assign(s, {
      target,
      openAt: now + wait,
      leftAt: 0,
      open: false,
      tapped: touch,
      height: 0,
      rect: undefined,
    });
    if (wait) later(wait);
  }
  if (s.target !== target) return false;
  const close = () => {
    s.target = "";
    s.open = false;
    ui.invalidate();
  };
  const p = ui.pointerPosition();
  const held =
    on || s.tapped || (s.open && !!s.rect && contains(s.rect, p.x, p.y));
  if (held) s.leftAt = 0;
  else if (!s.leftAt) {
    // Long enough to cross the gap between the control and its card.
    s.leftAt = now + 160;
    later(160);
  }
  if (!held && (!s.open || now >= s.leftAt)) {
    close();
    return false;
  }
  if (now < s.openAt) return false;
  const anchor = anchorRect(ui, target);
  if (!anchor || anchor.h <= 0) return false;
  const pad = 14;
  const width = Math.min(options.width ?? 280, ui.width - 16);
  const paint =
    "draw" in card ? card.draw : (r: Rect) => drawSummaryCard(ui, r, card);
  s.height ||= measureHeight(ui, width - pad * 2, paint);
  const placed = placePopup(
    anchor,
    { w: width, h: s.height + pad * 2 },
    viewportOf(ui),
    { side: "right", align: "start", ...options },
  );
  s.open = true;
  s.rect = placed.rect;
  ui.passiveHover(placed.rect);
  ui.overlay({
    id: `${target}-card`,
    capture: s.tapped,
    interactive: true,
    rect: placed.rect,
    dismiss: close,
    motion: popupMotion(placed.side),
    draw: () => {
      popupPanel(ui, placed.rect, {
        placed,
        tone: "tone" in card && card.tone ? colors[card.tone] : undefined,
      });
      s.height = paint(inset(placed.rect, pad)) || s.height;
    },
  });
  return true;
}
