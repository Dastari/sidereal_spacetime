import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import {
  palette,
  type CanvasInputOptions,
  type CanvasKey,
  type CanvasUI,
} from "../../toolkit";
import { canvasFont } from "../../typography";
import { drawFormIcon, type FormIcon } from "./icons";

export type FieldTone = "danger" | "warning" | "success";
type Row = Pick<Rect, "x" | "y" | "w">;

/** Shared by every field. Only `label` is required. */
export interface FieldProps {
  readonly label: string;
  /** Resting text of the message line. Use it when the format is not obvious. */
  readonly hint?: string;
  /** Replaces the hint in place and marks the field invalid. */
  readonly error?: string;
  readonly warning?: string;
  readonly success?: string;
  readonly required?: boolean;
  readonly optional?: boolean;
  readonly counter?: { readonly value: number; readonly max: number };
  /** Short live value at the end of the label row. */
  readonly aside?: string;
  /** `inline` puts the label beside the control when there is room. */
  readonly layout?: "stacked" | "inline" | "bare";
  readonly labelWidth?: number;
  /** Keep the message line free so a message never moves the controls below. */
  readonly reserve?: boolean;
  readonly disabled?: boolean;
  readonly readOnly?: boolean;
  /** Waiting for the server. The value stays visible but cannot change. */
  readonly pending?: boolean;
}

/** Transient state for one canvas: text being typed, which secrets are shown,
 * and held buttons. Accepted values always live with the caller. */
interface FormMemory {
  drafts: Map<string, { text: string; frame: number }>;
  rename?: { id: string; text: string; fresh: boolean; save: () => void };
  capture?: {
    id: string;
    since: number;
    /** Controller buttons count once all of them have been released. */
    armed: boolean;
    timer?: ReturnType<typeof setTimeout>;
  };
  revealed: Set<string>;
  capsLock: boolean;
  copied?: { id: string; ok: boolean };
  scrub?: { id: string; rest: number };
  /** Latest stepping action per field, for a held stepper button. */
  hold?: { id: string; run: () => void; timer: ReturnType<typeof setTimeout> };
  held: boolean;
  /** One shared timer for the slow pending marks. */
  tick?: ReturnType<typeof setTimeout>;
}
const memories = new WeakMap<CanvasUI, FormMemory>();
export function memoryOf(ui: CanvasUI) {
  let memory = memories.get(ui);
  if (!memory)
    memories.set(
      ui,
      (memory = {
        drafts: new Map(),
        revealed: new Set(),
        capsLock: false,
        held: false,
      }),
    );
  return memory;
}

/** The text being typed into a field. When focus has just left it, `left` is
 * that text, once. A field that was not drawn meanwhile starts clean. */
export function draftOf(ui: CanvasUI, id: string, current?: string) {
  const { drafts } = memoryOf(ui);
  const frame = ui.paintMetrics().repaints;
  const draft = drafts.get(id);
  if (isEditing(ui, id)) {
    if (draft) draft.frame = frame;
    else if (current !== undefined) drafts.set(id, { text: current, frame });
    return { text: draft?.text };
  }
  drafts.delete(id);
  return draft && frame - draft.frame <= 1 ? { left: draft.text } : {};
}
export function setDraft(ui: CanvasUI, id: string, text?: string) {
  const { drafts } = memoryOf(ui);
  if (text === undefined) drafts.delete(id);
  else drafts.set(id, { text, frame: ui.paintMetrics().repaints });
}

/** A control under a finger needs at least 44 px. */
export const fieldControlHeight = (ui: CanvasUI) =>
  ui.pointerType === "touch" ? 44 : 36;
export const isEditing = (ui: CanvasUI, id: string) =>
  ui.focus === id || ui.textTarget() === id;
export function focusField(ui: CanvasUI, id: string) {
  ui.focus = id;
  ui.keyboard = true;
  ui.invalidate();
}
export const fieldTone = (props: FieldProps): FieldTone | undefined =>
  props.error
    ? "danger"
    : props.warning
      ? "warning"
      : props.success
        ? "success"
        : undefined;
const messageOf = (props: FieldProps) =>
  props.error || props.warning || props.success || props.hint;

const LABEL = 20,
  MESSAGE = 18,
  MESSAGE_SIZE = 13;

/** Label, control and message line. `draw` paints the control in its box and
 * may return a taller height. Returns the height used. */
export function drawField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: FieldProps,
  height: number,
  draw: (box: Rect) => number | void,
) {
  const inline = props.layout === "inline" && r.w >= 360;
  const bare = props.layout === "bare";
  const labelWidth = inline
    ? (props.labelWidth ?? Math.min(170, r.w * 0.38))
    : 0;
  const active = isEditing(ui, id);
  const quiet = props.disabled;
  const box: Rect = {
    x: r.x + (inline ? labelWidth + 12 : 0),
    y: r.y + (inline || bare ? 0 : LABEL),
    w: Math.max(0, r.w - (inline ? labelWidth + 12 : 0)),
    h: height,
  };
  if (!bare) {
    const tail = props.aside ?? (props.optional ? "Optional" : "");
    const tailWidth = tail
      ? Math.min(r.w * 0.45, ui.measureWidth(canvasFont(13), tail) + 2)
      : 0;
    const width = inline ? labelWidth : r.w - tailWidth - (tail ? 8 : 0);
    const y = inline ? r.y + (height - 14) / 2 : r.y;
    const mark = props.required ? 11 : 0;
    ui.text(
      props.label,
      r.x,
      y,
      14,
      quiet ? uiTheme.colors.textMuted : active ? palette.blue : palette.muted,
      width - mark,
    );
    if (mark)
      ui.text(
        "*",
        r.x +
          Math.min(width - mark, ui.measureWidth(canvasFont(14), props.label)) +
          4,
        y,
        14,
        palette.gold,
      );
    if (tail && !inline)
      ui.text(
        tail,
        r.x + r.w - tailWidth,
        r.y + 1,
        13,
        props.aside ? palette.text : uiTheme.colors.textMuted,
        tailWidth,
      );
  }
  const used = draw(box) ?? height;
  const message = messageOf(props);
  const { counter } = props;
  const reserve = props.reserve ?? !bare;
  let below = 0;
  if (message || counter || reserve) {
    const y = box.y + used + 5;
    const tone = fieldTone(props);
    const color = tone ? uiTheme.colors[tone] : uiTheme.colors.textMuted;
    let right = 0;
    if (counter) {
      const text = `${counter.value} / ${counter.max}`;
      right = ui.measureWidth(canvasFont(MESSAGE_SIZE), text) + 10;
      const full = counter.value >= counter.max;
      ui.text(
        text,
        box.x + box.w - right + 10,
        y,
        MESSAGE_SIZE,
        counter.value > counter.max
          ? palette.red
          : full
            ? palette.gold
            : uiTheme.colors.textMuted,
      );
    }
    let lines = 1;
    if (message) {
      const inset = tone ? 19 : 0;
      if (tone)
        drawFormIcon(
          ui,
          { x: box.x, y: y - 1, w: 14, h: 15 },
          tone === "success" ? "check" : "alert",
          color,
          13,
        );
      const wrapped = ui.wrap(
        message,
        Math.max(20, box.w - right - inset),
        MESSAGE_SIZE,
      );
      lines = wrapped.length;
      wrapped.forEach((line, i) =>
        ui.text(
          line.trimEnd(),
          box.x + inset,
          y + i * MESSAGE_SIZE * 1.2,
          MESSAGE_SIZE,
          color,
          box.w - right - inset,
        ),
      );
    }
    below = 5 + MESSAGE + (lines - 1) * MESSAGE_SIZE * 1.2;
  }
  return box.y - r.y + used + below;
}

export interface BoxAction {
  readonly id: string;
  readonly icon: FormIcon;
  readonly label: string;
  readonly run: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  /** Pressing leaves keyboard focus in the field. */
  readonly keepFocus?: boolean;
  /** Leave the button out of Tab order when a key does the same. */
  readonly skipTab?: boolean;
  /** Repeat while held. */
  readonly repeat?: boolean;
}
export interface TextBoxProps extends Omit<
  CanvasInputOptions,
  "frameless" | "content" | "invalid" | "disabled"
> {
  readonly label: string;
  readonly value: string;
  readonly change: (value: string) => void;
  readonly max?: number;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  readonly tone?: FieldTone;
  readonly icon?: FormIcon;
  readonly prefix?: string;
  readonly unit?: string;
  readonly actions?: readonly BoxAction[];
  readonly description?: string;
  /** Extra room at the start, painted by the caller. */
  readonly lead?: number;
}

/** The kit's cut-corner outline, for parts smaller than a control. */
export function chamfer(c: CanvasUI["ctx"], r: Rect, cut: number) {
  const { x, y } = r,
    right = x + r.w,
    bottom = y + r.h;
  c.beginPath();
  c.moveTo(x + cut, y + 0.5);
  c.lineTo(right - cut, y + 0.5);
  c.lineTo(right - 0.5, y + cut);
  c.lineTo(right - 0.5, bottom - cut);
  c.lineTo(right - cut, bottom - 0.5);
  c.lineTo(x + cut, bottom - 0.5);
  c.lineTo(x + 0.5, bottom - cut);
  c.lineTo(x + 0.5, y + cut);
  c.closePath();
}

/** A small control inside a field: no frame at rest, clear hover and focus. */
export function drawBoxAction(ui: CanvasUI, r: Rect, action: BoxAction) {
  const { id, disabled } = action;
  const hovered = ui.hover === id && !disabled;
  const c = ui.ctx;
  if (hovered || action.selected || ui.focus === id) {
    c.fillStyle = uiTheme.colors.raised;
    c.fillRect(r.x + 2, r.y + 4, r.w - 4, r.h - 8);
  }
  if (ui.focus === id) {
    c.strokeStyle = palette.blue;
    c.lineWidth = 1.5;
    c.strokeRect(r.x + 2.5, r.y + 4.5, r.w - 5, r.h - 9);
  }
  if (action.selected) {
    c.fillStyle = palette.blue;
    c.fillRect(r.x + 7, r.y + r.h - 6, r.w - 14, 1.5);
  }
  c.save();
  if (disabled) c.globalAlpha = 0.4;
  drawFormIcon(
    ui,
    r,
    action.icon,
    disabled
      ? uiTheme.colors.textMuted
      : hovered || action.selected
        ? palette.text
        : palette.blue,
  );
  c.restore();
  ui.hits.push({
    id,
    label: action.label,
    rect: r,
    disabled,
    keepFocus: action.keepFocus,
    skipTab: action.skipTab,
    ...(action.repeat
      ? holdable(ui, id, action.run)
      : { action: () => action.run() }),
  });
}

/** Run once on a tap, then again and again while the press lasts. Each repaint
 * hands over the newest callback, so a held button never uses an old value. */
export function holdable(ui: CanvasUI, id: string, run: () => void) {
  const memory = memoryOf(ui);
  if (memory.hold?.id === id) memory.hold.run = run;
  const stop = () => {
    if (memory.hold) clearTimeout(memory.hold.timer);
    memory.hold = undefined;
  };
  const again = (delay: number) =>
    setTimeout(() => {
      const { hold } = memory;
      // The control may have been removed or disabled while it was held.
      if (!hold || !ui.hits.some((h) => h.id === id && !h.disabled))
        return stop();
      memory.held = true;
      hold.run();
      ui.invalidate();
      hold.timer = again(70);
    }, delay);
  return {
    press: () => {
      stop();
      memory.held = false;
      memory.hold = { id, run, timer: again(420) };
    },
    cancel: stop,
    action: () => {
      if (!memory.held) run();
      memory.held = false;
    },
  };
}

/** The framed text control: icon or prefix, text, unit, then actions. */
export function drawTextBox(
  ui: CanvasUI,
  id: string,
  r: Rect,
  props: TextBoxProps,
) {
  const { actions = [], disabled, pending } = props;
  const touch = ui.pointerType === "touch";
  const active = isEditing(ui, id);
  const slot = touch ? 40 : 30;
  ui.fieldFrame(r, {
    focused: active,
    hovered: ui.hover === id || actions.some((a) => a.id === ui.hover),
    disabled,
    readOnly: props.readOnly,
    tone: props.tone,
  });
  const c = ui.ctx;
  const quiet = uiTheme.colors.textMuted;
  let left = r.x + 11 + (props.lead ?? 0),
    right = r.x + r.w - (actions.length ? 4 : 10);
  const row = props.multiline ? Math.min(r.h, 34) : r.h;
  if (props.icon) {
    drawFormIcon(
      ui,
      { x: left, y: r.y, w: 16, h: row },
      props.icon,
      disabled ? quiet : active ? palette.blue : palette.muted,
    );
    left += 24;
  }
  if (props.prefix) {
    const w = Math.min(r.w / 3, ui.measureWidth(canvasFont(14), props.prefix));
    ui.text(
      props.prefix,
      left,
      r.y + (row - 14) / 2,
      14,
      disabled ? quiet : palette.blue,
      w + 1,
    );
    left += w + 8;
  }
  const boxes: [Rect, BoxAction][] = [];
  for (const action of [...actions].reverse()) {
    right -= slot;
    boxes.push([{ x: right, y: r.y, w: slot, h: row }, action]);
  }
  if (pending) {
    right -= 20;
    drawPending(ui, { x: right, y: r.y, w: 16, h: row });
  }
  if (props.unit) {
    const w = Math.min(r.w / 3, ui.measureWidth(canvasFont(14), props.unit));
    right -= w + (actions.length ? 6 : 0);
    ui.text(
      props.unit,
      right,
      r.y + (row - 14) / 2,
      14,
      disabled ? quiet : palette.muted,
      w + 1,
    );
    right -= 8;
  }
  if (actions.length && !props.multiline) {
    c.fillStyle = palette.line;
    c.globalAlpha = 0.45;
    c.fillRect(boxes.at(-1)![0].x - 1, r.y + 8, 1, r.h - 16);
    c.globalAlpha = 1;
  }
  const {
    label,
    value,
    change,
    max = 200,
    tone,
    actions: _,
    icon: __,
    prefix: ___,
    unit: ____,
    description,
    lead: _____,
    ...options
  } = props;
  ui.input(id, label, value, r, change, max, {
    ...options,
    frameless: true,
    disabled: disabled,
    readOnly: options.readOnly || pending,
    invalid: tone === "danger",
    content: {
      x: left,
      y: r.y + (options.multiline ? 8 : 0),
      w: Math.max(0, right - left - 2),
      h: r.h - (options.multiline ? 16 : 0),
    },
    a11y: { label, description, disabled, pending, ...options.a11y },
  });
  // After the text, so a press on a button wins over placing the caret.
  for (const [rect, action] of boxes)
    drawBoxAction(ui, rect, {
      ...action,
      disabled: action.disabled || disabled || pending,
    });
}

/** Three marks that fill in turn. Still, but complete, with reduced motion. */
export function drawPending(ui: CanvasUI, r: Rect) {
  const reduced =
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
    false;
  const step = reduced ? 3 : Math.floor(performance.now() / 260) % 4;
  const c = ui.ctx;
  c.save();
  c.fillStyle = palette.blue;
  for (let i = 0; i < 3; i++) {
    c.globalAlpha = i < step ? 1 : 0.28;
    c.fillRect(r.x + i * 6, r.y + r.h / 2 - 2, 4, 4);
  }
  c.restore();
  if (!reduced) {
    const memory = memoryOf(ui);
    memory.tick ??= setTimeout(() => {
      memory.tick = undefined;
      ui.invalidate();
    }, 260);
  }
}

/** Spoken after the label by a screen reader. */
export function describeField(props: FieldProps) {
  return [props.required && "Required", messageOf(props)]
    .filter(Boolean)
    .join(". ");
}
/** The box options every field derives from its own props. */
export const boxProps = (props: FieldProps) => ({
  label: props.label,
  tone: fieldTone(props),
  disabled: props.disabled,
  readOnly: props.readOnly,
  pending: props.pending,
  description: describeField(props) || undefined,
});
export type KeyHook = (event: CanvasKey) => boolean;
