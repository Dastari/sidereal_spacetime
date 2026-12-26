/**
 * The page of a screen that nobody uses, made for people across the room: one
 * picture, one number, one word, and the state as colour and shape. On a small
 * glass there is room for the picture alone. Only public things are on it.
 */
import { PLACE_LOOKS, type PlaceState } from "@sidereal/content/station-panels";
import type { ScreenFit } from "@sidereal/content/screen-fit";
import { drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette } from "../toolkit";
import { drawEmblem, drawScreenGround, drawStrip } from "./frame";
import type { IdlePicture } from "./pictures";
import {
  drawArt,
  type ScreenArt,
  type ScreenTone,
  toneColor,
  THROUGH,
} from "./sheet";
import type { ScreenLook } from "./themes";

export interface RoomPage {
  /** One short word: "Jobs". */
  readonly title: string;
  readonly icon: ScreenArt;
  readonly picture?: IdlePicture;
  readonly value?: string;
  /** What is counted: "free". */
  readonly word?: string;
  /** The number says nothing without its word: both, or the picture alone. */
  readonly together?: boolean;
  readonly tone?: ScreenTone;
  /** One thing after another, each for a few seconds, in place of the three above. */
  readonly turns?: readonly Pick<RoomPage, "picture" | "value" | "word">[];
  /** The picture behind the glass is what it shows, with the title large over it. */
  readonly through?: boolean;
  /** The picture has the whole glass, without the strip with the title. */
  readonly whole?: boolean;
  /** Somebody stands before it. No name and no figures of theirs. */
  readonly busy?: boolean;
  readonly state?: PlaceState;
  /** The server lets this player see nothing of it: a lock, and that is all. */
  readonly closed?: boolean;
}

/** A picture that moves takes one step a second, like the hand of a clock: a screen
 * that nobody uses is painted rarely. */
const STEP_MS = 1000,
  TURN_MS = 8000;

export function drawRoomPage(
  ui: CanvasUI,
  look: ScreenLook,
  fit: ScreenFit,
  page: RoomPage,
  still = false,
) {
  const at = performance.now(),
    { turns = [] } = page,
    p: RoomPage = turns.length
      ? { ...page, ...turns[Math.floor(at / TURN_MS) % turns.length] }
      : page;
  const { width: w, height: h } = ui,
    all = { x: 0, y: 0, w, h },
    status =
      p.state && p.state !== "open" && p.state !== "staff"
        ? PLACE_LOOKS[p.state]
        : undefined,
    tone = p.busy ? "warning" : p.closed ? "quiet" : p.tone,
    color =
      p.state === "staff"
        ? PLACE_LOOKS.staff.color
        : (status?.color ?? toneColor(tone)),
    c = ui.ctx,
    open = !p.closed && !p.busy,
    every = turns.length ? TURN_MS : STEP_MS,
    moves =
      open &&
      !status &&
      fit.least !== Infinity &&
      (turns.length > 1 || (!!p.picture && !still)),
    t = still ? 0 : Math.floor(at / STEP_MS),
    { least } = fit;
  if (moves) ui.wake(every - (at % every) + 1);
  ui.hits.push({
    ...{ id: "room", label: p.title, rect: all, surface: true, skipTab: true },
    action: () => {},
  });
  // Also while somebody else chooses a camera: everybody may see the picture.
  if (p.through && !p.closed && !p.busy && !status)
    return drawOver(ui, p, least);
  drawScreenGround(ui, look, all);
  // The state, wide enough to be seen as a colour.
  const edge = Math.max(2, Math.min(6, h * 0.08));
  const icon: ScreenArt = p.busy
    ? "user"
    : p.closed || status
      ? "lock"
      : p.icon;
  if (least === Infinity) {
    // One sign, as large as the glass.
    drawArt(
      ui,
      inset({ ...all, h: h - edge }, Math.max(1, h * 0.1)),
      icon,
      color,
    );
    c.fillStyle = color;
    c.fillRect(0, h - edge, w, edge);
    return;
  }
  const whole = open && p.whole,
    line = Math.round(least * 1.4),
    strip =
      h >= least * 4 &&
      !whole &&
      // The strip is there for its title.
      textWidth(ui, p.title.toUpperCase(), least) + line + 12 <= w
        ? line
        : 0;
  if (strip)
    drawStrip(
      ui,
      look,
      { x: 0, y: 0, w, h: strip },
      {
        ...{ title: p.title, icon: p.icon, size: least, edge: 5, t },
      },
    );
  const body = whole
    ? inset(all, 3)
    : inset({ x: 0, y: strip, w, h: h - strip - edge }, 5);
  c.fillStyle = color;
  if (!whole) c.fillRect(0, h - edge, w, edge);
  if (p.closed || p.busy || status) {
    // No picture of what somebody does there.
    const word = p.busy ? "In use" : (status?.short ?? "Closed"),
      mark = Math.min(body.h * 0.8, body.w * 0.35),
      space = body.w - mark - 7,
      size = largest(ui, word, space, body.h * 0.5, least),
      fits = textWidth(ui, word, size) <= space;
    if (!fits) return drawArt(ui, body, icon, color);
    drawArt(
      ui,
      { x: body.x, y: body.y + (body.h - mark) / 2, w: mark, h: mark },
      icon,
      color,
    );
    drawText(ui, word, body.x + mark + 7, body.y + (body.h - size) / 2, {
      ...{ size, color: palette.text },
    });
    return;
  }
  const emblem = !strip && !whole && !!look.emblem && w > h * 2.4,
    left = emblem ? body.h * 0.8 + 8 : 0,
    half = Math.min((body.w - left) * 0.52, body.h * 1.5),
    upright = body.h > body.w,
    room = upright ? body.w : body.w - left - half - 8,
    // Without a strip a wide glass says what it is in place of a number.
    said = strip || whole || p.value || p.word ? p : { ...p, word: p.title },
    // Under the picture on an upright glass, beside it on any other.
    under = body.h * 0.42,
    text = wordsOf(ui, said, room, upright ? under : body.h, least);
  if (emblem)
    drawEmblem(
      ui,
      { ...look, band: { ...look.band, ink: palette.blue } },
      {
        ...{ x: body.x, y: body.y + body.h * 0.1 },
        ...{ w: body.h * 0.8, h: body.h * 0.8 },
      },
    );
  const picture = {
    ...{ ...body, x: body.x + left },
    w: text.length && !upright ? half : body.w - left,
    h: text.length && upright ? body.h - under - 4 : body.h,
  };
  // What a job pays says more than its drawing, where there is room for one of them.
  const alone =
    !text.length && !upright && p.value
      ? wordsOf(ui, { ...p, word: undefined }, body.w, body.h, least)[0]
      : undefined;
  if (alone) {
    const { value, y, size } = alone;
    drawText(
      ui,
      value,
      body.x + (body.w - textWidth(ui, value, size)) / 2,
      body.y + y,
      { size, color },
    );
  } else if (p.picture) p.picture(ui, picture, t);
  else drawArt(ui, picture, icon, color);
  for (const { value, x, y, size, main } of text)
    drawText(
      ui,
      value,
      upright
        ? body.x + (body.w - textWidth(ui, value, size)) / 2
        : picture.x + half + 8 + x,
      upright ? body.y + body.h - under + y : body.y + y,
      {
        ...{ size, color: main ? color : palette.text },
      },
    );
}
/** A bar under the picture with the name of its place; a glass too small for letters
 * is all picture. */
function drawOver(
  ui: CanvasUI,
  { title, word, tone }: RoomPage,
  least: number,
) {
  const { width: w, height: h } = ui,
    bar = Math.max(least * 1.5, h * 0.2),
    c = ui.ctx;
  if (bar > h * 0.45) return;
  const y = h - bar,
    dot = bar * 0.2,
    left = bar * 0.75,
    text = word ?? title,
    size = largest(ui, text, w - left - 8, bar * 0.78, least);
  c.fillStyle = THROUGH;
  c.fillRect(0, y, w, bar);
  c.fillStyle = toneColor(tone);
  c.beginPath();
  c.arc(bar * 0.4, y + bar / 2, dot, 0, Math.PI * 2);
  c.fill();
  if (textWidth(ui, text, size) <= w - left - 4)
    drawText(ui, text, left, y + (bar - size) / 2, {
      ...{ size, color: palette.text },
    });
}
interface Word {
  value: string;
  x: number;
  y: number;
  size: number;
  main?: boolean;
}
/** The number over its word, beside it on a low glass, or as much as has room. */
function wordsOf(
  ui: CanvasUI,
  { value, word, together }: RoomPage,
  w: number,
  h: number,
  least: number,
): Word[] {
  const wide = (text: string, size: number) => textWidth(ui, text, size);
  const one = (text: string, main?: boolean): Word[] => {
    const size = largest(ui, text, w, h, least);
    return wide(text, size) <= w && size <= h
      ? [{ value: text, x: 0, y: (h - size) / 2, size, main }]
      : [];
  };
  if (!value || !word) return value || word ? one(value ?? word!, !!value) : [];
  const under = largest(ui, value, w, h - least - 2, least);
  if (
    under + least + 2 <= h &&
    // The number is what counts, so it is clearly larger than its word.
    under >= least * 1.35 &&
    Math.max(wide(value, under), wide(word, least)) <= w
  ) {
    const y = (h - under - least - 2) / 2;
    return [
      { value, x: 0, y, size: under, main: true },
      { value: word, x: 0, y: y + under + 1, size: least },
    ];
  }
  const beside = Math.min(h * 0.86, 64);
  for (let size = beside; size >= least; size--) {
    const at = wide(value, size) + size * 0.3;
    if (at + wide(word, least) > w) continue;
    return [
      { value, x: 0, y: (h - size) / 2, size, main: true },
      { value: word, x: at, y: (h + size) / 2 - least, size: least },
    ];
  }
  return together ? [] : one(value, true);
}
/** The largest letters for a word in this room, never under the limit. */
function largest(
  ui: CanvasUI,
  text: string,
  w: number,
  h: number,
  least: number,
) {
  let size = Math.max(least, Math.min(h * 0.86, 64));
  while (size > least && textWidth(ui, text, size) > w) size--;
  return Math.max(least, size);
}
const inset = (r: Rect, by: number): Rect => ({
  ...{ x: r.x + by, y: r.y + by },
  ...{ w: Math.max(1, r.w - by * 2), h: Math.max(1, r.h - by * 2) },
});
