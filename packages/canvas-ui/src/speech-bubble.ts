import { chamfer, drawText, textWidth, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import { uiTheme } from "@sidereal/ui/theme";
import { palette, rgba, type CanvasUI } from "./toolkit";

/** What somebody in the world says in passing (#877). */
export interface SpeechBubble {
  id: string;
  /** Only scripted or server-delivered dialogue may enter chat. */
  historyKey?: string;
  /** Who says it. */
  name?: string;
  text: string;
  /** Letters that are out: whole words show, so nothing reads half. */
  shown: number;
  /** Just above their head, in CSS pixels. */
  x: number;
  y: number;
}
const SIZE = 15,
  LINE = 20,
  NAME_SIZE = 12,
  NAME = 16,
  PAD_X = 12,
  PAD_Y = 8,
  TAIL = 8,
  /** Three short lines at most; the longest remark has 80 letters. */
  WIDEST = 216,
  MARGIN = 8,
  /** So far above the head it still belongs to it. */
  RAISE = 160,
  /** It moves in steps of this many pixels, so that a player who walks does not
   * paint the whole screen again for less than one can see. */
  STEP = 2;

const inside = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const meet = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const step = (n: number) => Math.round(n / STEP) * STEP;

/** A head on the canvas: above its middle, and how high it is. */
export interface FaceOnScreen {
  x: number;
  y: number;
  h: number;
}
/** The screen area of one person's face, so speech bubbles stay off other faces. */
export const faceBox = ({ x, y, h }: FaceOnScreen): Rect => ({
  x: x - h * 0.65,
  y: y - 4,
  w: h * 1.3,
  h: h + 10,
});
/** What a tooltip leaves free beside somebody who may speak: the face, and a
 * remark above it. */
export const speechRoom = ({ x, y, h }: FaceOnScreen): Rect[] => [
  { x: x - h / 2, y, w: h, h },
  {
    x: x - WIDEST / 2,
    y: y - TAIL - NAME - LINE * 3 - PAD_Y * 2,
    w: WIDEST,
    h: TAIL + NAME + LINE * 3 + PAD_Y * 2,
  },
];

/** The words that are out so far. */
export function wordsOut(text: string, shown: number) {
  if (shown >= text.length) return text;
  const cut = text.indexOf(" ", Math.max(0, shown));
  // A word shows as soon as its first letter is said.
  return shown <= 0 ? "" : cut < 0 ? text : text.slice(0, cut);
}

/** Changes when the picture has to. */
export const speechRevision = (all: readonly SpeechBubble[]) =>
  all
    .map(
      ({ id, text, shown, x, y }) =>
        `say:${id}:${step(x)},${step(y)}:${text}:${wordsOut(text, shown).length}`,
    )
    .join("|");

/** Above the head, a little to a side of it, or higher, above what the player
 * works with. Nothing without room for it, or when the head is out of the
 * picture. */
export function placeSpeech(
  head: { x: number; y: number },
  size: { w: number; h: number },
  bounds: Rect,
  avoid: readonly Rect[] = [],
): Rect | undefined {
  const { x, y } = head;
  if (
    !Number.isFinite(x + y) ||
    x < bounds.x ||
    x > bounds.x + bounds.w ||
    y < bounds.y ||
    y > bounds.y + bounds.h
  )
    return undefined;
  const low = Math.round(step(y) - TAIL - size.h),
    heights = [
      low,
      ...avoid
        .map((other) => Math.floor(other.y - TAIL - size.h))
        .filter((top) => top < low && top >= low - RAISE)
        .sort((a, b) => b - a),
    ];
  for (const top of heights)
    for (const lean of [0, -0.36, 0.36, -0.46, 0.46]) {
      const rect = {
        x: Math.round(
          inside(
            step(x) - size.w / 2 + lean * size.w,
            bounds.x + MARGIN,
            bounds.x + bounds.w - MARGIN - size.w,
          ),
        ),
        y: top,
        ...size,
      };
      if (
        rect.y >= bounds.y + MARGIN &&
        x > rect.x + 10 &&
        x < rect.x + rect.w - 10 &&
        !avoid.some((other) => meet(rect, other))
      )
        return rect;
    }
  return undefined;
}

/** Returns the area it covers. It has no controls: clicks go through to the
 * world. */
export function drawSpeechBubble(
  ui: CanvasUI,
  bubble: SpeechBubble,
  options: { bounds: Rect; avoid?: readonly Rect[] },
): Rect | undefined {
  const said = wordsOut(bubble.text, bubble.shown);
  if (!said) return undefined;
  // The bubble has its full size from the first word, so it does not jump.
  const lines = ui
    .wrap(bubble.text, WIDEST, SIZE)
    .map((line) => line.trimEnd());
  const { ctx } = ui,
    head = bubble.name ? NAME : 0;
  const w = Math.ceil(
      Math.max(
        bubble.name ? textWidth(ui, nameText(bubble.name), NAME_SIZE) : 0,
        ...lines.map((line) => textWidth(ui, line, SIZE)),
      ) +
        PAD_X * 2,
    ),
    rect = placeSpeech(
      bubble,
      { w, h: head + lines.length * LINE + PAD_Y * 2 },
      options.bounds,
      options.avoid,
    );
  if (!rect) return undefined;
  const tail = inside(step(bubble.x), rect.x + 16, rect.x + rect.w - 16),
    foot = rect.y + rect.h;
  ctx.save();
  ctx.fillStyle = rgba(uiTheme.colors.panel, 0.94);
  ctx.strokeStyle = rgba(palette.text, 0.42);
  ctx.lineWidth = 1;
  chamfer(ui, rect, 7);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  // Starts just inside, to cover the border it interrupts.
  ctx.moveTo(tail - TAIL, foot - 1.5);
  ctx.lineTo(tail, foot + TAIL - 1);
  ctx.lineTo(tail + TAIL, foot - 1.5);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  if (bubble.name)
    drawText(ui, bubble.name, rect.x + PAD_X, rect.y + PAD_Y - 1, {
      name: true,
      size: NAME_SIZE,
      color: palette.blue,
    });
  let left = said.length;
  lines.forEach((line, i) => {
    if (left > 0)
      drawText(
        ui,
        line.slice(0, left),
        rect.x + PAD_X,
        rect.y + PAD_Y + head + i * LINE + 1,
        { size: SIZE },
      );
    left -= line.length + 1;
  });
  return { ...rect, h: rect.h + TAIL };
}
