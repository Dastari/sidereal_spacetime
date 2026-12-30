import { cornerShare, outlinePath } from "../../component-state";
import { uiTheme, wornSkin } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { canvasFont, type CanvasTypeface } from "../../typography";
import { drawIcon, type KitIcon } from "./icon";

const { type, tracking, colors } = uiTheme;

export type KitTone =
  "neutral" | "primary" | "success" | "warning" | "danger" | "accent";
export const toneColor = (tone: KitTone): string =>
  tone === "neutral" ? colors.textSecondary : colors[tone];

/** Six-digit colour with an alpha channel. */
export const alpha = (hex: string, value: number) =>
  hex.slice(0, 7) +
  Math.round(Math.max(0, Math.min(1, value)) * 255)
    .toString(16)
    .padStart(2, "0");

/** The chamfered outline shared by tags, chips and wells. */
export function chamfer(ui: CanvasUI, r: Rect, cut: number, offset = 0.5) {
  const c = ui.ctx,
    x = r.x + offset,
    y = r.y + offset,
    w = Math.max(0, r.w - offset * 2),
    h = Math.max(0, r.h - offset * 2),
    k = Math.max(0, Math.min(cut * cornerShare(), w / 2, h / 2));
  outlinePath(c, x, y, w, h, k);
}

/** A name as the game shows it, whatever the data says (#944): in capitals.
 * Units after a number stay as they are: "5.7 mm RIFLE". Short messages
 * about a thing use it too; descriptions keep the name as the data has it. */
export const nameText = (name: string) =>
  name
    .split(
      /(\d\s?(?:m\/s|km\/s|mm|cm|m|km|g|kg|kN|kW|kWh|MJ|l|L|s|min|cr|hp)\b)/,
    )
    .map((part, i) => (i % 2 ? part : part.toUpperCase()))
    .join("")
    // A line never breaks between "MK" and its number.
    .replace(/\bMK (?=\d)/g, "MK\u00a0");

/** Structured action display: an uppercase verb, an optional quieter object name
 * (hidden when a heading already names the same thing), and an optional trailing detail. */
export interface ActionDisplay {
  readonly label: string;
  readonly object?: string;
  readonly detail?: string;
  readonly spoken?: string;
}

const normThing = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const baseThing = (s: string) =>
  normThing(s)
    .replace(/ (xs|sm|md|lg|xl)$/, "")
    .replace(/ ×\d+$/, "");

/** Whether `heading` already names the same thing as `object`. */
export function sameActionTarget(
  object: string | undefined,
  heading: string | undefined,
): boolean {
  if (!object || !heading) return false;
  const a = normThing(object),
    b = normThing(heading);
  return !!a && !!b && (a === b || baseThing(a) === baseThing(b));
}

const lowerFirst = (s: string) =>
  /^[A-Z]{2,}\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);

/** Screen reader words for an action: full natural words. */
export function actionSpoken(action: ActionDisplay): string {
  if (action.spoken) return action.spoken;
  const main = action.object
    ? `${action.label} ${lowerFirst(action.object)}`
    : action.label;
  return action.detail ? `${main} ${action.detail}` : main;
}

/** Visual parts of an action: bright uppercase `verb`, optional quieter uppercase `object`
 * (omitted when `heading` names the same thing), and optional trailing `detail` (units preserved). */
export function actionParts(
  action: ActionDisplay,
  heading?: string,
): { verb: string; object?: string; detail?: string } {
  const verb = nameText(action.label);
  const object =
    action.object && !sameActionTarget(action.object, heading)
      ? nameText(action.object)
      : undefined;
  const detail = action.detail ? nameText(action.detail) : undefined;
  return { verb, object, detail };
}

/** Flat uppercase action label when a control only takes one string (buttons, menus, strips). */
export function actionLabel(action: ActionDisplay, heading?: string): string {
  const { verb, object, detail } = actionParts(action, heading);
  return [verb, object, detail].filter(Boolean).join(" ");
}

/** What one does with a named thing or person: "OPEN LINE CRATE", "TALK AISHA".
 * Both verb and name are shown in capitals, keeping units as they are. */
export const actionText = (verb: string, name?: string) =>
  name ? `${nameText(verb)} ${nameText(name)}` : nameText(verb);

const ACTION_GAP = 7;

/** Width of an action drawn with `drawActionText` (bright verb + quieter object/detail). */
export function actionWidth(
  ui: CanvasUI,
  action: ActionDisplay,
  heading?: string,
  size = 15,
  quietSize = Math.max(11, size - 2),
): number {
  const { verb, object, detail } = actionParts(action, heading);
  const tail = [object, detail].filter(Boolean).join(" ");
  const wVerb = textWidth(ui, verb, size, "label");
  return tail
    ? wVerb + ACTION_GAP + textWidth(ui, tail, quietSize, "label")
    : wVerb;
}

/** Draw an action: uppercase verb in primary ink, with optional object/detail clearly quieter beside it. */
export function drawActionText(
  ui: CanvasUI,
  action: ActionDisplay,
  x: number,
  y: number,
  options: {
    readonly heading?: string;
    readonly size?: number;
    readonly quietSize?: number;
    readonly color?: string;
    readonly quietColor?: string;
    readonly width?: number;
  } = {},
): number {
  const size = options.size ?? 15,
    quietSize = options.quietSize ?? Math.max(11, size - 2),
    { verb, object, detail } = actionParts(action, options.heading),
    tail = [object, detail].filter(Boolean).join(" ");
  const maxW = options.width;
  const verbW = drawText(ui, verb, x, y, {
    size,
    color: options.color ?? palette.text,
    width: maxW,
  });
  if (!tail) return verbW;
  const left = maxW === undefined ? undefined : maxW - verbW - ACTION_GAP;
  if (left !== undefined && left <= 8) return verbW;
  const quietY = y + Math.round((size - quietSize) * 0.65);
  const tailW = drawText(ui, tail, x + verbW + ACTION_GAP, quietY, {
    size: quietSize,
    least: Math.max(10, quietSize - 2),
    color: options.quietColor ?? colors.textSecondary,
    width: left,
  });
  return verbW + ACTION_GAP + tailW;
}

export interface TextOptions {
  /** A name as title, label, list entry or tag: capitals, and a little smaller
   * rather than cut. */
  readonly name?: boolean;
  /** Smaller sizes to try, down to this one, before the text is cut. */
  readonly least?: number;
  readonly size?: number;
  readonly color?: string;
  readonly face?: CanvasTypeface;
  /** Extra pixels between letters. Browsers without canvas letter spacing skip it. */
  readonly tracking?: number;
  /** Truncate with an ellipsis past this width. */
  readonly width?: number;
  readonly align?: "left" | "center" | "right";
}

export function textWidth(
  ui: CanvasUI,
  text: string,
  size: number = type.body,
  face: CanvasTypeface = "label",
  spacing = 0,
) {
  const spaced = spacing && "letterSpacing" in ui.ctx ? spacing : 0;
  return (
    ui.measureWidth(canvasFont(size, face), text) +
    spaced * Math.max(0, text.length - 1)
  );
}

export function fitText(
  ui: CanvasUI,
  text: string,
  width: number,
  size: number = type.body,
  face: CanvasTypeface = "label",
  spacing = 0,
) {
  // A wrapped line keeps the space after its last word, which nobody sees.
  text = text.trimEnd();
  if (textWidth(ui, text, size, face, spacing) <= width) return text;
  ui.screen?.cut?.(text);
  if (textWidth(ui, "…", size, face) > width) return "";
  let lo = 0,
    hi = text.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (textWidth(ui, text.slice(0, mid) + "…", size, face, spacing) <= width)
      lo = mid;
    else hi = mid;
  }
  if (lo && /[\uD800-\uDBFF]/.test(text[lo - 1])) lo--;
  return text.slice(0, lo).trimEnd() + "…";
}

/** One line of text with alignment and letter spacing. Returns its width. */
export function drawText(
  ui: CanvasUI,
  words: string,
  x: number,
  y: number,
  options: TextOptions = {},
) {
  const text = options.name ? nameText(words) : words;
  let size = options.size ?? type.body;
  const least =
    options.least ??
    (options.name
      ? Math.min(size, Math.max(11, Math.round(size * 0.75)))
      : wornSkin()?.faces
        ? // Another typeface may run wider: smaller rather than cut.
          Math.min(
            size,
            Math.max(ui.screen?.least ?? 11, Math.round(size * 0.72)),
          )
        : size);
  const face = options.face ?? "label";
  const spacing = options.tracking ?? 0;
  while (
    options.width !== undefined &&
    size > least &&
    textWidth(ui, text, size, face, spacing) > options.width
  )
    size--;
  const shown =
    options.width === undefined
      ? text
      : fitText(ui, text, options.width, size, face, spacing);
  if (!shown) return 0;
  const width = textWidth(ui, shown, size, face, spacing);
  const left =
    options.align === "center"
      ? x - width / 2
      : options.align === "right"
        ? x - width
        : x;
  const c = ui.ctx;
  c.save();
  c.textAlign = "left";
  if (spacing && "letterSpacing" in c) c.letterSpacing = spacing + "px";
  ui.text(
    shown,
    left,
    y,
    size,
    options.color ?? palette.text,
    undefined,
    false,
    face,
  );
  c.restore();
  return width;
}

/** Wrapped lines, with the last kept line truncated. */
export function clampLines(
  ui: CanvasUI,
  text: string,
  width: number,
  lines: number,
  size: number = type.body,
  face: CanvasTypeface = "body",
) {
  const all = text
    .split("\n")
    .flatMap((part) => ui.wrap(part, width, size, face))
    .map((line) => line.trimEnd());
  if (all.length <= lines)
    return {
      lines: all.map((line) => fitText(ui, line, width, size, face)),
      clipped: all.some((line) => textWidth(ui, line, size, face) > width),
    };
  const kept = all.slice(0, lines);
  kept[lines - 1] = fitText(
    ui,
    all.slice(lines - 1).join(" "),
    width,
    size,
    face,
  );
  return { lines: kept, clipped: true };
}

/** A name on up to `lines` lines, in capitals: a little smaller rather than
 * cut. Draw the lines at the size it returns. */
export function nameLines(
  ui: CanvasUI,
  name: string,
  width: number,
  lines: number,
  size: number = type.body,
  face: CanvasTypeface = "label",
) {
  const text = nameText(name),
    least = Math.min(size, Math.max(11, Math.round(size * 0.75)));
  let fit = clampLines(ui, text, width, lines, size, face);
  while (fit.clipped && size > least)
    fit = clampLines(ui, text, width, lines, --size, face);
  return { lines: fit.lines, size };
}

/** Uppercase section title with an optional spaced caption and trailing value.
 * Returns the height used. */
export function drawSectionHeading(
  ui: CanvasUI,
  r: Rect,
  title: string,
  options: {
    readonly caption?: string;
    readonly trailing?: string;
    readonly icon?: KitIcon;
    readonly size?: number;
    readonly tone?: KitTone;
  } = {},
) {
  const size = options.size ?? type.heading;
  const color = toneColor(options.tone ?? "primary");
  let x = r.x;
  if (options.icon) {
    drawIcon(ui, { x, y: r.y, w: size, h: size }, options.icon, { color });
    x += size + 8;
  }
  const trailing = options.trailing
    ? drawText(ui, options.trailing, r.x + r.w, r.y + (size - 14) / 2, {
        size: 14,
        color: palette.muted,
        align: "right",
        width: r.w * 0.45,
      }) + 10
    : 0;
  drawText(ui, title.toUpperCase(), x, r.y, {
    size,
    color,
    tracking: tracking.heading,
    width: Math.max(0, r.x + r.w - trailing - x),
  });
  if (!options.caption) return size + 2;
  drawText(ui, options.caption.toUpperCase(), r.x, r.y + size + 7, {
    size: type.small,
    color: palette.muted,
    tracking: tracking.caption,
    width: r.w,
  });
  return size + 7 + type.small + 2;
}

/** A hairline that fades at its far end, optionally broken by a label. */
export function drawSeparator(
  ui: CanvasUI,
  r: Rect,
  options: { readonly vertical?: boolean; readonly label?: string } = {},
) {
  const c = ui.ctx;
  c.save();
  if (options.vertical) {
    const line = c.createLinearGradient(0, r.y, 0, r.y + r.h);
    line.addColorStop(0, alpha(palette.line, 0));
    line.addColorStop(0.5, alpha(palette.line, 0.8));
    line.addColorStop(1, alpha(palette.line, 0));
    c.fillStyle = line;
    c.fillRect(Math.round(r.x + r.w / 2), r.y, 1, r.h);
    c.restore();
    return;
  }
  const y = Math.round(r.y + r.h / 2);
  let x = r.x;
  if (options.label) {
    const caption = options.label.toUpperCase();
    x +=
      drawText(ui, caption, x, y - 6, {
        size: type.caption,
        color: palette.muted,
        tracking: tracking.caption,
        width: r.w * 0.7,
      }) + 12;
  }
  const line = c.createLinearGradient(x, 0, r.x + r.w, 0);
  line.addColorStop(0, alpha(palette.line, 0.9));
  line.addColorStop(1, alpha(palette.line, 0.2));
  c.fillStyle = line;
  c.fillRect(x, y, Math.max(0, r.x + r.w - x), 1);
  c.restore();
}

/** Text cut to `lines`. When something is hidden, hover or focus shows it all.
 * Returns the height used. */
export function drawTruncatedText(
  ui: CanvasUI,
  id: string,
  r: Rect,
  text: string,
  options: {
    readonly lines?: number;
    readonly size?: number;
    readonly color?: string;
    readonly face?: CanvasTypeface;
  } = {},
) {
  const size = options.size ?? type.body;
  const face = options.face ?? "body";
  const line = size + 6;
  const { lines, clipped } = clampLines(
    ui,
    text,
    r.w,
    options.lines ?? 1,
    size,
    face,
  );
  const height = lines.length * line;
  const active = clipped && (ui.hover === id || ui.focus === id);
  lines.forEach((value, i) =>
    drawText(ui, value, r.x, r.y + i * line, {
      size,
      face,
      color: options.color ?? (active ? palette.text : palette.muted),
    }),
  );
  if (!clipped) return height;
  const target = { x: r.x, y: r.y - 2, w: r.w, h: height + 2 };
  ui.hits.push({ id, label: text, rect: target, action: () => {} });
  if (active) drawTextTip(ui, id + "-tip", target, text);
  return height;
}

/** A passive note beside `anchor`, kept inside the window. */
export function drawTextTip(
  ui: CanvasUI,
  id: string,
  anchor: Rect,
  text: string,
) {
  const limit = Math.max(40, Math.min(300, ui.width - 40));
  const lines = clampLines(ui, text, limit, 12, type.small).lines;
  const w =
    Math.max(...lines.map((l) => textWidth(ui, l, type.small, "body"))) + 24;
  const h = lines.length * 19 + 16;
  const below = anchor.y + anchor.h + 6;
  const rect = {
    x: Math.max(8, Math.min(ui.width - w - 8, anchor.x)),
    y: below + h + 8 <= ui.height ? below : Math.max(8, anchor.y - h - 6),
    w,
    h,
  };
  ui.overlay({
    id,
    rect,
    capture: false,
    dismiss: () => {},
    draw: () => {
      // Too small for panel brackets, which would meet in the middle.
      ui.panels.push(rect);
      const c = ui.ctx;
      c.save();
      chamfer(ui, rect, 5);
      c.fillStyle = uiTheme.surface.panelTop;
      c.fill();
      c.strokeStyle = palette.blue;
      c.lineWidth = 1;
      c.stroke();
      c.restore();
      lines.forEach((l, i) =>
        drawText(ui, l, rect.x + 12, rect.y + 9 + i * 19, {
          size: type.small,
          face: "body",
        }),
      );
    },
  });
}

/** Short spaced capitals with a small mark, for quiet captions over a scene.
 * Returns the height used. */
export function drawCaption(
  ui: CanvasUI,
  r: Rect,
  lines: readonly string[],
  options: {
    readonly tone?: KitTone;
    readonly mark?: KitTone;
    readonly size?: number;
  } = {},
) {
  const size = options.size ?? type.small;
  const step = Math.round(size * 1.5);
  lines.forEach((value, i) =>
    drawText(ui, value.toUpperCase(), r.x, r.y + i * step, {
      size,
      color: toneColor(options.tone ?? "neutral"),
      tracking: tracking.caption,
      width: r.w,
    }),
  );
  if (!options.mark) return lines.length * step;
  const c = ui.ctx;
  c.save();
  c.fillStyle = toneColor(options.mark);
  c.fillRect(r.x, r.y + lines.length * step + 3, 30, 4);
  c.restore();
  return lines.length * step + 8;
}
