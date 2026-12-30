import { healthColor } from "../eva-reserves";
import { drawFactionEmblem } from "../faction-emblem";
import type { GlassMediaSource } from "../glass-media";
import { drawMeterBar } from "../kit/charts/meters";
import { drawIconButton } from "../kit/display/button";
import { drawIcon } from "../kit/display/icon";
import { drawInputHint, hintWidth } from "../kit/display/input-hint";
import { interaction, plate, press } from "../kit/overlays/parts";
import { drawPortrait } from "../kit/display/stage";
import {
  drawSeparator,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import { createScrollArea, GUTTER } from "../kit/data/scroll-area";
import type { Rect } from "../layout";
import { type CanvasUI, palette } from "../toolkit";
import {
  drawLinkCard,
  closeLinkCard,
  drawLinkText,
  layoutLinkText,
  linkTextHeight,
  type LinkTextLayout,
} from "./link-text";
import { drawQuestOffer, questOfferHeight } from "./quest-card";
import {
  CHOICE_LOOK,
  HINT_LOOK,
  plainText,
  type TalkActions,
  type TalkChoice,
  type TalkView,
} from "./view";

/** Letters a second, and how long a full stop holds. */
const PACE = 52;
const EDGE = 16,
  PAD = 16,
  TEXT = 20;
const GAP = 4;

export interface TalkLayout {
  readonly panel: Rect;
  readonly face: Rect;
  readonly plate: Rect;
  readonly text: Rect;
  readonly choices: Rect;
  /** One column, for narrow screens. */
  readonly stacked: boolean;
  /** The talk covers the player's own readings. */
  readonly compact: boolean;
  /** Height of one answer. */
  readonly row: number;
}
/** Where the talk lies: along the bottom, beside the player's own readings, and never higher than
 * it must. The rest of the screen stays free, because the world goes on. */
export function talkLayout(
  screen: { readonly w: number; readonly h: number },
  p: {
    readonly choices: number;
    readonly offer: boolean;
    /** Measured height of the speech text when there are no choices, or of a whole offer. */
    readonly textHeight?: number;
    /** What stays in sight at the bottom left: life, air. */
    readonly status?: Rect;
  },
): TalkLayout {
  const beside = p.status ? p.status.x + p.status.w + 14 : EDGE,
    wide = screen.w - beside - EDGE >= 900 && screen.h >= 420,
    noChoices = p.choices === 0;
  if (wide) {
    const w = Math.min(1180, screen.w - beside - EDGE),
      row = Math.max(
        38,
        Math.min(
          44,
          Math.floor((screen.h * 0.38 - 60) / Math.max(4, p.choices)) - GAP,
        ),
      ),
      rows = p.choices > 0 ? p.choices * (row + GAP) - GAP : 0,
      // When a line has no choices (e.g. a scripted scene), size tightly to the text.
      h =
        noChoices && !p.offer
          ? Math.max(148, Math.min(262, Math.ceil((p.textHeight ?? 56) + 64)))
          : // One height for nearly every talk, so nothing jumps from line to line.
            Math.max(
              262,
              rows + 58,
              // An offer shows what it pays without scrolling, where there is room.
              p.offer
                ? Math.min(
                    Math.max(380, (p.textHeight ?? 0) + 60),
                    screen.h * 0.6,
                  )
                : 0,
            ),
      x = Math.max(beside, Math.min((screen.w - w) / 2, screen.w - EDGE - w)),
      panel = { x, y: screen.h - EDGE + 6 - h, w, h },
      faceW = noChoices && !p.offer && h < 210 ? 150 : 186,
      plateH = 50,
      // Keep a stable head-and-shoulders crop even for a long, scrolling offer.
      faceH = Math.min(Math.round(faceW * 1.28), h - plateH - 34),
      faceY = panel.y + PAD,
      cropW = Math.min(faceW, Math.round(faceH * 1.25)),
      left = panel.x + 14 + faceW + 20,
      inner = panel.x + panel.w - PAD - left,
      choiceW = noChoices ? 0 : Math.round(Math.min(450, inner * 0.48)),
      textTop = panel.y + 42,
      textW = noChoices ? inner - 12 : inner - choiceW - 22;
    return {
      panel,
      face: {
        x: panel.x + 14 + (faceW - cropW) / 2,
        y: faceY,
        w: cropW,
        h: faceH,
      },
      plate: {
        x: panel.x + 14,
        y: faceY + faceH + 8,
        w: faceW,
        h: plateH,
      },
      text: {
        x: left,
        y: textTop,
        w: Math.max(120, textW),
        h: Math.max(48, panel.y + h - 14 - textTop),
      },
      choices: {
        x: panel.x + panel.w - PAD - choiceW,
        y: panel.y + 42,
        w: choiceW,
        h: choiceW > 0 ? h - 42 - 14 : 0,
      },
      stacked: false,
      compact: false,
      row,
    };
  }
  const w = screen.w - 2 * Math.min(EDGE, 8),
    low = screen.h < 520,
    // Two columns on a phone that lies flat, one on a phone that stands up.
    side = !noChoices && w >= 600 && (low || p.choices >= 5),
    face = low ? 66 : 84,
    row = low ? 34 : 42,
    rows = p.choices > 0 ? p.choices * (row + 6) - 6 : 0,
    textH = p.offer
      ? 236
      : noChoices && p.textHeight !== undefined
        ? Math.max(48, Math.min(180, Math.ceil(p.textHeight + 12)))
        : low
          ? 62
          : 134,
    h = Math.min(
      screen.h - 16,
      side
        ? Math.max(12 + face + 8 + textH + 12, 48 + rows + 12)
        : 12 + face + 10 + textH + (rows > 0 ? 10 + rows : 0) + 12,
    ),
    panel = { x: (screen.w - w) / 2, y: screen.h - 8 - h, w, h },
    choicesH = Math.min(rows, side ? h - 60 : Math.max(row, h - face - 112)),
    choiceW = noChoices ? 0 : side ? Math.round(w * 0.46) : w - 24,
    leftW = side ? w - choiceW - 36 : w - 24;
  return {
    panel,
    face: { x: panel.x + 12, y: panel.y + 12, w: face, h: face },
    plate: {
      x: panel.x + 12 + face + 10,
      y: panel.y + 12,
      w: leftW - face - 10 - (side ? 0 : 76),
      h: 46,
    },
    text: {
      x: panel.x + 12,
      y: panel.y + 12 + face + 10,
      w: leftW,
      h: side
        ? h - face - 34
        : Math.max(44, h - face - (rows > 0 ? 44 + choicesH : 34)),
    },
    choices: {
      x: panel.x + w - 12 - choiceW,
      y: side ? panel.y + 48 : panel.y + h - 12 - choicesH,
      w: choiceW,
      h: choicesH,
    },
    stacked: !side,
    compact: true,
    row,
  };
}

/** One answer: what kind it is, its key, the words, and what the author gives away. */
export function drawTalkChoice(
  ui: CanvasUI,
  id: string,
  r: Rect,
  choice: TalkChoice,
  index: number,
  p: { readonly selected: boolean; readonly blocked: boolean; press(): void },
) {
  const look = CHOICE_LOOK[choice.kind],
    off = !!choice.locked || p.blocked,
    selected = p.selected && !off,
    reward = choice.hint === "reward",
    tint = off
      ? palette.muted
      : reward
        ? palette.gold
        : choice.kind === "quest"
          ? palette.blue
          : look.color,
    cy = r.y + r.h / 2,
    m = r.h >= 44 ? 22 : 19;
  // The same flat rows as Inspect. Keep the meaning in the glyph and hint,
  // so only the active answer needs a ground.
  plate(ui, r, {
    ...interaction(ui, id, off),
    selected,
    tone: choice.kind === "threat" ? tint : undefined,
  });
  drawIcon(
    ui,
    { x: r.x + 12, y: cy - m / 2, w: m, h: m },
    choice.locked ? "lock" : look.icon,
    { color: tint },
  );
  let right = r.x + r.w - 10;
  if (ui.pointerType !== "touch" && index < 9) {
    const key = String(index + 1),
      s = Math.min(22, r.h - 12);
    right -= hintWidth(ui, key, s);
    drawInputHint(ui, right, cy - s / 2, key, { size: s, disabled: off });
    right -= 8;
  }
  if (choice.hint && !choice.locked) {
    const hint = HINT_LOOK[choice.hint],
      s = 18;
    if (choice.hintText) {
      right -= textWidth(ui, choice.hintText, 15);
      drawText(ui, choice.hintText, right, cy - 7, {
        size: 15,
        color: hint.color,
      });
      right -= 4;
    }
    right -= s;
    drawIcon(ui, { x: right, y: cy - s / 2, w: s, h: s }, hint.icon, {
      color: hint.color,
    });
    right -= 8;
  }
  const x = r.x + m + 22,
    w = right - x,
    main = r.h >= 44 ? 18 : 17;
  if (choice.locked) {
    const small = Math.min(14, Math.floor(r.h / 3));
    drawText(ui, choice.text, x, cy - main * 0.5 - small * 0.62, {
      size: main - 1,
      least: 14,
      color: palette.muted,
      width: w,
    });
    drawText(ui, choice.locked, x, cy + small * 0.42, {
      size: small,
      color: palette.gold,
      width: w,
    });
  } else {
    // A long answer gets smaller, then takes two lines, before it loses words.
    let size = main;
    while (size > 14 && textWidth(ui, choice.text, size) > w) size--;
    const one = textWidth(ui, choice.text, size) <= w;
    if (!one) size = Math.min(14, (r.h - 6) / 2 - 2);
    const lines = one
      ? [choice.text]
      : clampLines(ui, choice.text, w, 2, size, "label").lines;
    lines.forEach((line, i) =>
      drawText(
        ui,
        line,
        x,
        cy - (lines.length * (size + 2)) / 2 + i * (size + 2),
        { size, color: off ? palette.muted : palette.text, width: w },
      ),
    );
  }
  const hint = choice.hint && HINT_LOOK[choice.hint];
  press(
    ui,
    id,
    r,
    {
      role: "button",
      label: choice.text,
      description:
        choice.locked ??
        (hint
          ? [hint.word, choice.hintText].filter(Boolean).join(" ")
          : look.word),
      disabled: off,
      selected,
    },
    p.press,
    {
      label: `${index + 1}. ${choice.text}${choice.locked ? `. Not possible: ${choice.locked}` : ""}`,
    },
  );
}

export interface TalkWindowOptions {
  /** The head of the person, drawn by the game. */
  readonly portrait: (
    size: Rect,
    speaking: number,
    view: TalkView,
  ) => GlassMediaSource;
  /** The player's own readings at the bottom left, which stay in sight. */
  readonly status?: () => Rect | undefined;
  /** Health from 0 to 1, for screens where the talk covers those readings. */
  readonly life?: () => number | undefined;
  /** Only when this page is actually presented, including on phones. */
  readonly presented?: (view: TalkView) => void;
  readonly now?: () => number;
}

/** The talk with one person at a time (#879). */
/** The words of an offer, and the height of them and of its card in this width. */
function offerWords(ui: CanvasUI, view: TalkView, w: number) {
  const words = layoutLinkText(ui, view.parts, w - 12, 17),
    h = view.parts.length ? linkTextHeight(words) + 12 : 0;
  return { words, h, height: h + questOfferHeight(ui, view.offer!, w) };
}
export function createTalkWindow(
  read: () => TalkView | undefined,
  actions: TalkActions,
  options: TalkWindowOptions,
) {
  const now = options.now ?? (() => performance.now());
  let key = "",
    since = 0,
    /** Letters that a press on "show all" brought in at once. */
    all = false,
    letters = 0,
    history = false,
    /** The portrait is still on its way. */
    waiting = false,
    selected = 0,
    past: ReturnType<typeof createScrollArea> | undefined,
    body: ReturnType<typeof createScrollArea> | undefined,
    replies: ReturnType<typeof createScrollArea> | undefined,
    reveal = true,
    laid:
      | { key: string; w: number; size: number; layout: LinkTextLayout }
      | undefined,
    rect: Rect | undefined;

  function follow(ui: CanvasUI, view: TalkView) {
    if (view.key === key) return;
    closeLinkCard(ui, "talk-link-");
    key = view.key;
    options.presented?.(view);
    since = now();
    all = ui.still();
    // Pay that waits comes before the shop.
    selected = view.choices.findIndex((c) => !c.locked && c.hint === "reward");
    if (selected < 0) selected = view.choices.findIndex((c) => !c.locked);
    history = false;
    letters = plainText(view.parts).length;
    body = replies = undefined;
    reveal = true;
  }
  const shown = () => (all ? Infinity : ((now() - since) / 1000) * PACE);
  const typing = () => shown() < letters;
  const choose = (view: TalkView, index: number) => {
    const choice = view.choices[index];
    if (!choice || choice.locked || view.pending || !view.connected) return;
    selected = index;
    actions.choose(choice.n);
  };

  function drawFace(ui: CanvasUI, view: TalkView, l: TalkLayout) {
    const face = options.portrait(l.face, typing() ? shown() : Infinity, view);
    waiting = face.status === "pending";
    drawPortrait(ui, l.face, face);
    const p = l.plate,
      color = view.faction?.color ?? palette.blue,
      mark = view.faction ? 28 : 0,
      size = l.compact ? 20 : 22,
      x = p.x + (l.compact && l.stacked ? 6 : 0),
      w = p.x + p.w - x;
    drawText(ui, view.name, x, p.y + 2, {
      name: true,
      size,
      least: 14,
      width: w,
    });
    drawText(ui, view.role, x, p.y + 27, {
      size: 16,
      least: 12,
      color,
      width: w - mark,
    });
    if (view.faction)
      drawFactionEmblem(
        ui,
        { x: x + w - 26, y: p.y + 21, w: 26, h: 26 },
        view.faction.emblem,
        color,
      );
    const life = l.compact ? options.life?.() : undefined;
    if (life !== undefined) {
      const y = p.y + 57;
      drawIcon(ui, { x, y: y - 5, w: 15, h: 15 }, "heart", {
        color: healthColor(life),
      });
      drawMeterBar(
        ui,
        { x: x + 20, y, w: w - 20, h: 5 },
        life,
        healthColor(life),
      );
    }
  }

  function drawBody(ui: CanvasUI, view: TalkView, l: TalkLayout) {
    const r = l.text;
    if (history) {
      past ??= createScrollArea(ui, "talk-past", {
        anchor: "end",
        label: "What was said",
      });
      past.draw(r, (v) => {
        let y = v.y;
        for (const { own, text } of view.history) {
          drawText(ui, own ? "You" : nameText(view.name), v.x, y, {
            size: 13,
            color: own ? palette.gold : palette.blue,
          });
          y += 17;
          for (const line of ui.wrap(text, v.w - 6, 15, "body")) {
            drawText(ui, line, v.x, y, { size: 15, face: "body" });
            y += 20;
          }
          y += 8;
        }
        return { h: y - v.y };
      });
      return;
    }
    if (view.offer) {
      body ??= createScrollArea(ui, "talk-offer", { label: "The quest" });
      body.draw(r, (v) => {
        // First what they say about it, then what it is.
        const { words, h, height } = offerWords(ui, view, v.w);
        if (h) drawLinkText(ui, "talk", words, v.x + 4, v.y, shown());
        drawQuestOffer(
          ui,
          "talk-offer",
          { x: v.x, y: v.y + h, w: v.w, h: 0 },
          view.offer!,
        );
        return { h: height };
      });
      return;
    }
    const size = r.h < 90 ? 16 : r.h < 170 ? 18 : TEXT;
    if (laid?.key !== view.key || laid.w !== r.w || laid.size !== size) {
      laid = {
        key: view.key,
        w: r.w,
        size,
        layout: layoutLinkText(ui, view.parts, r.w - 12, size),
      };
    }
    const { layout } = laid,
      h = linkTextHeight(layout);
    if (h + 8 <= r.h)
      drawLinkText(ui, "talk", layout, r.x + 4, r.y + 4, shown());
    else {
      body ??= createScrollArea(ui, "talk-text", { label: "What they say" });
      if (layout.width > r.w - 12 - GUTTER)
        laid.layout = layoutLinkText(ui, view.parts, r.w - 12 - GUTTER, size);
      const wrapped = laid.layout;
      body.draw(r, (v) => {
        drawLinkText(ui, "talk", wrapped, v.x + 4, v.y + 4, shown());
        return { h: linkTextHeight(wrapped) + 8 };
      });
    }
  }

  return {
    get rect() {
      return rect;
    },
    get typing() {
      return !!key && typing();
    },
    /** Keys while a talk is open. True when the key was used. */
    key(code: string) {
      const view = read();
      if (!view) return false;
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code);
      if (digit) {
        choose(view, Number(digit[1]) - 1);
        return true;
      }
      if (code === "ArrowDown" || code === "ArrowUp") {
        const by = code === "ArrowDown" ? 1 : -1,
          many = view.choices.length;
        for (let i = 1; i <= many; i++) {
          const next = (selected + i * by + i * many) % many;
          if (view.choices[next]!.locked) continue;
          selected = next;
          reveal = true;
          break;
        }
        return true;
      }
      if (code === "Enter") {
        choose(view, selected);
        return true;
      }
      if (code === "Space" && typing()) {
        all = true;
        return true;
      }
      if (code === "KeyH") {
        history = !history;
        return true;
      }
      return false;
    },
    draw(ui: CanvasUI) {
      const view = read();
      if (!view) {
        if (key) closeLinkCard(ui, "talk-link-");
        key = "";
        rect = undefined;
        return;
      }
      follow(ui, view);
      if (ui.phone) {
        rect = ui.phone.room(ui);
        ui.phone.conversation(ui, view, {
          history,
          leave: actions.leave,
          toggle: () => {
            history = !history;
            ui.invalidate();
          },
          skip:
            typing() && !history
              ? () => {
                  all = true;
                  ui.invalidate();
                }
              : undefined,
          face: (l) => drawFace(ui, view, l),
          words: (l) => drawBody(ui, view, l),
          reply: (box, i) =>
            drawTalkChoice(
              ui,
              "talk-choice-" + view.choices[i].n,
              box,
              view.choices[i],
              i,
              {
                selected: i === selected,
                blocked: view.pending || !view.connected,
                press: () => choose(view, i),
              },
            ),
        });
        if (laid && !history && !view.offer)
          drawLinkCard(ui, "talk", laid.layout.links, rect.y);
        if (typing() || waiting || !ui.still()) ui.wake(typing() ? 33 : 100);
        return;
      }
      const status = options.status?.();
      let textHeight: number | undefined;
      if (view.choices.length === 0 && !view.offer && !history) {
        const probe = talkLayout(
          { w: ui.width, h: ui.height },
          { choices: 0, offer: false, status },
        );
        textHeight = linkTextHeight(
          layoutLinkText(ui, view.parts, probe.text.w - 12, TEXT),
        );
      } else if (view.offer) {
        const { text } = talkLayout(
          { w: ui.width, h: ui.height },
          { choices: view.choices.length, offer: true, status },
        );
        // Beside a scroll bar, so that it is never too little.
        textHeight = offerWords(ui, view, text.w - 16).height;
      }
      const l = talkLayout(
        { w: ui.width, h: ui.height },
        {
          choices: view.choices.length,
          offer: !!view.offer,
          textHeight,
          status,
        },
      );
      rect = l.panel;
      const r = l.panel;
      ui.panel(r, true, view.faction?.color);
      drawFace(ui, view, l);
      if (!l.compact) {
        const head = history
            ? "What was said"
            : view.offer
              ? "Quest offer"
              : view.faction?.name,
          left = l.text.x + 4;
        let end = l.text.x + l.text.w - (l.choices.w ? 4 : 82);
        if (typing() && !history && ui.pointerType !== "touch") {
          const w = hintWidth(ui, "Space", 20),
            x = end - w - 8 - textWidth(ui, "Show all", 14),
            y = r.y + 12;
          drawInputHint(ui, x, y, "Space", { size: 20 });
          drawText(ui, "Show all", x + w + 8, y + 3, {
            size: 14,
            color: palette.muted,
          });
          end = x - 12;
        }
        if (head && (view.connected || l.choices.w))
          drawText(ui, head, left, r.y + 14, {
            size: 16,
            width: end - left,
            color: history || view.offer ? palette.blue : view.faction?.color,
          });
        if (l.choices.w > 0)
          drawSeparator(
            ui,
            { x: l.choices.x - 12, y: r.y + 12, w: 1, h: r.h - 24 },
            { vertical: true },
          );
      }
      // A key or a controller reaches the answers first, then the links, then the head line.
      const blocked = view.pending || !view.connected,
        gap = l.compact ? 6 : GAP,
        pitch = l.row + gap,
        height = view.choices.length * pitch - gap;
      const answers = (area: Pick<Rect, "x" | "y" | "w">) => {
        view.choices.forEach((choice, i) =>
          drawTalkChoice(
            ui,
            `talk-choice-${choice.n}`,
            {
              x: area.x,
              y: area.y + i * pitch,
              w: area.w,
              h: l.row,
            },
            choice,
            i,
            {
              selected: i === selected,
              blocked,
              press: () => choose(view, i),
            },
          ),
        );
      };
      if (height > l.choices.h) {
        replies ??= createScrollArea(ui, "talk-answers", { label: "Replies" });
        replies.draw(l.choices, answers, { h: height });
        if (reveal && selected >= 0)
          replies.scrollIntoView({
            x: 0,
            y: selected * pitch,
            w: l.choices.w,
            h: l.row,
          });
      } else answers(l.choices);
      reveal = false;
      // A press anywhere on the words shows them all.
      if (typing() && !history)
        ui.hits.push({
          id: "talk-skip",
          label: "Show all of the text",
          rect: l.text,
          keepFocus: true,
          action: () => {
            all = true;
            ui.invalidate();
          },
        });
      drawBody(ui, view, l);
      // Its controls sit in the head line, over the answers.
      const small = 36,
        top = l.stacked ? r.y + 10 : r.y + 6;
      let right = r.x + r.w - 12 - small;
      drawIconButton(
        ui,
        "talk-leave",
        "close",
        "Leave",
        { x: right, y: top, w: small, h: small },
        actions.leave,
        { part: "close" },
      );
      right -= small + 8;
      if (view.choices.length > 0 || view.history.length > 0) {
        drawIconButton(
          ui,
          "talk-history",
          "history",
          "What was said",
          { x: right, y: top, w: small, h: small },
          () => {
            history = !history;
            ui.invalidate();
          },
          { selected: history, part: "arrow" },
        );
      }
      if (!view.connected)
        drawText(
          ui,
          "Offline",
          l.stacked ? r.x + r.w - 88 : l.choices.w > 0 ? l.choices.x : l.text.x,
          r.y + (l.stacked ? 52 : 15),
          {
            size: 14,
            color: palette.red,
          },
        );
      if (laid && !history && !view.offer)
        drawLinkCard(ui, "talk", laid.layout.links, r.y);
      // The person breathes and blinks at a lower rate than they speak.
      if (typing()) ui.wake(33);
      else if (!ui.still()) ui.wake(66);
      else if (waiting) ui.wake(120);
    },
  };
}
