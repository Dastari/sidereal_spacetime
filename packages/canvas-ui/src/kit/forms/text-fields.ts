import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import type { TextKeyboard } from "../../text-input";
import { palette, type CanvasKey, type CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import {
  boxProps,
  fieldControlHeight,
  draftOf,
  drawField,
  drawTextBox,
  fieldTone,
  focusField,
  isEditing,
  memoryOf,
  type BoxAction,
  type FieldProps,
} from "./field";
import { drawFormIcon, type FormIcon } from "./icons";
import {
  applyPattern,
  formatPhone,
  isValue,
  parseCode,
  parseEmail,
  parseHost,
  parseHostPort,
  parsePhone,
  parsePort,
  parseUrl,
  passwordStrength,
  strengthNames,
  suggestEmail,
  type Parsed,
} from "./parse";

type Row = Pick<Rect, "x" | "y" | "w">;
export interface TextFieldProps extends FieldProps {
  readonly value: string;
  readonly change: (value: string) => void;
  readonly submit?: () => void;
  readonly max?: number;
  readonly placeholder?: string;
  readonly icon?: FormIcon;
  readonly prefix?: string;
  readonly unit?: string;
  readonly keyboard?: TextKeyboard;
  /** Show "12 / 40" beside the message. */
  readonly count?: boolean;
  readonly clearable?: boolean;
  readonly actions?: readonly BoxAction[];
}

export function clearAction(
  ui: CanvasUI,
  id: string,
  change: (value: string) => void,
): BoxAction {
  return {
    id: id + "-clear",
    icon: "close",
    label: "Clear",
    // The Escape key or select-all does the same from the keyboard.
    skipTab: true,
    run: () => {
      change("");
      focusField(ui, id);
    },
  };
}
/** Copies, then says on the button itself whether it worked. */
export function copyAction(
  ui: CanvasUI,
  id: string,
  text: string,
  label = "Copy",
): BoxAction {
  const memory = memoryOf(ui);
  const key = id + "-copy";
  const result = memory.copied?.id === key ? memory.copied : undefined;
  return {
    id: key,
    icon: !result ? "copy" : result.ok ? "check" : "alert",
    label: !result ? label : result.ok ? "Copied" : "Could not copy",
    selected: !!result,
    disabled: !text,
    run: () => {
      void ui.copyText(text).then((ok) => {
        const shown = (memory.copied = { id: key, ok });
        ui.invalidate();
        setTimeout(() => {
          if (memory.copied === shown) memory.copied = undefined;
          ui.invalidate();
        }, 1600);
      });
    },
  };
}

/** One line of text. */
export function drawTextField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: TextFieldProps,
) {
  const { value, change, max = 200 } = props;
  const field = {
    ...props,
    counter: props.count ? { value: value.length, max } : props.counter,
  };
  const actions = [
    ...(props.clearable && value && !props.readOnly
      ? [clearAction(ui, id, change)]
      : []),
    ...(props.actions ?? []),
  ];
  return drawField(ui, id, r, field, fieldControlHeight(ui), (box) =>
    drawTextBox(ui, id, box, {
      ...boxProps(props),
      value,
      change,
      max,
      submit: props.submit,
      placeholder: props.placeholder,
      icon: props.icon,
      prefix: props.prefix,
      unit: props.unit,
      keyboard: props.keyboard,
      clearOnEscape: props.clearable,
      actions,
    }),
  );
}

/** Several lines. Grows with its text between `rows` and `maxRows`. */
export function drawTextArea(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: TextFieldProps & { readonly rows?: number; readonly maxRows?: number },
) {
  const { value, change, max = 2000, rows = 3, maxRows = 8 } = props;
  const line = 21;
  const field = {
    ...props,
    counter: props.count ? { value: value.length, max } : props.counter,
  };
  return drawField(ui, id, r, field, rows * line + 16, (box) => {
    const text = ui.textHeight(id, value, box.w - 23, 15, line);
    const h = Math.max(rows, Math.min(maxRows, text / line)) * line + 16;
    drawTextBox(
      ui,
      id,
      { ...box, h },
      {
        ...boxProps(props),
        value,
        change,
        max,
        multiline: true,
        lineHeight: line,
        submit: props.submit,
        placeholder: props.placeholder,
      },
    );
    return h;
  });
}

const revealAction = (ui: CanvasUI, id: string): BoxAction => {
  const { revealed } = memoryOf(ui);
  const shown = revealed.has(id);
  return {
    id: id + "-reveal",
    icon: shown ? "eye-off" : "eye",
    label: shown ? "Hide" : "Show",
    selected: shown,
    keepFocus: true,
    run: () => {
      if (!revealed.delete(id)) revealed.add(id);
      ui.invalidate();
    },
  };
};
/** Notices Caps Lock from the keys typed into the field. */
const watchCapsLock = (ui: CanvasUI) => (event: CanvasKey) => {
  const memory = memoryOf(ui);
  const on = (
    event as { getModifierState?: (key: string) => boolean }
  ).getModifierState?.("CapsLock");
  if (on !== undefined && on !== memory.capsLock) {
    memory.capsLock = on;
    ui.invalidate();
  }
  return false;
};

/** Bullets with a reveal button, a Caps Lock note and, for a new password, a
 * strength bar. The value is only ever passed to `change`. */
export function drawPasswordField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: TextFieldProps & { readonly strength?: boolean },
) {
  const { value, change, max = 128 } = props;
  const active = isEditing(ui, id);
  const caps = active && memoryOf(ui).capsLock;
  const strength =
    props.strength && value ? passwordStrength(value) : undefined;
  const field: FieldProps = {
    ...props,
    warning: props.warning ?? (caps ? "Caps Lock is on" : undefined),
    hint: strength === undefined ? props.hint : strengthNames[strength],
  };
  return drawField(ui, id, r, field, fieldControlHeight(ui), (box) => {
    drawTextBox(ui, id, box, {
      ...boxProps(field),
      value,
      change,
      max,
      submit: props.submit,
      placeholder: props.placeholder,
      masked: !memoryOf(ui).revealed.has(id),
      key: watchCapsLock(ui),
      actions: [revealAction(ui, id)],
    });
    if (strength === undefined) return;
    const tones = [
      "danger",
      "danger",
      "warning",
      "success",
      "success",
    ] as const;
    const w = (box.w - 24 - 9) / 4;
    for (let i = 0; i < 4; i++) {
      ui.ctx.fillStyle =
        i < Math.max(1, strength)
          ? uiTheme.colors[tones[strength]]
          : uiTheme.colors.raised;
      ui.ctx.fillRect(box.x + 12 + i * (w + 3), box.y + box.h - 4, w, 2);
    }
  });
}

/** Search with a clear button. Escape clears first, then leaves the field. */
export function drawSearchBox(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: Omit<TextFieldProps, "label"> & {
    readonly label?: string;
    /** For example "12 of 340". */
    readonly results?: string;
  },
) {
  const { value, change } = props;
  const field: TextFieldProps = {
    layout: "bare",
    ...props,
    label: props.label ?? "Search",
  };
  return drawField(ui, id, r, field, fieldControlHeight(ui), (box) =>
    drawTextBox(ui, id, box, {
      ...boxProps(field),
      value,
      change,
      max: props.max ?? 80,
      submit: props.submit,
      placeholder: props.placeholder ?? "Search",
      icon: "search",
      unit: value ? props.results : undefined,
      keyboard: "search",
      clearOnEscape: true,
      actions: value ? [clearAction(ui, id, change)] : [],
    }),
  );
}

/** Text that is checked and tidied when focus leaves. While it is being typed
 * the caller holds it as typed, and no error interrupts. */
function drawCheckedField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: TextFieldProps,
  parse: (text: string) => Parsed<string>,
  format: (value: string) => string = (v) => v,
) {
  const active = isEditing(ui, id);
  const { value, change } = props;
  if (draftOf(ui, id, value).left !== undefined) {
    const parsed = parse(value);
    if (value.trim() && isValue(parsed) && parsed.value !== value) {
      change(parsed.value);
      ui.invalidate();
    }
  }
  const parsed = value.trim() ? parse(value) : undefined;
  const error =
    props.error ??
    (!active && parsed && !isValue(parsed) ? parsed.error : undefined);
  return drawTextField(ui, id, r, {
    ...props,
    error,
    value: active || !parsed || !isValue(parsed) ? value : format(parsed.value),
  });
}
export function drawEmailField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: TextFieldProps,
) {
  const suggestion = isEditing(ui, id) ? undefined : suggestEmail(props.value);
  const used = drawCheckedField(
    ui,
    id,
    r,
    {
      keyboard: "email",
      ...props,
      warning: suggestion ? `Did you mean ${suggestion}?` : props.warning,
      actions: suggestion
        ? [
            {
              id: id + "-suggest",
              icon: "check",
              label: `Use ${suggestion}`,
              run: () => props.change(suggestion),
            },
          ]
        : props.actions,
    },
    parseEmail,
  );
  return used;
}
export const drawUrlField = (
  ui: CanvasUI,
  id: string,
  r: Row,
  props: TextFieldProps,
) => drawCheckedField(ui, id, r, { keyboard: "url", ...props }, parseUrl);
export const drawPhoneField = (
  ui: CanvasUI,
  id: string,
  r: Row,
  props: TextFieldProps,
) =>
  drawCheckedField(
    ui,
    id,
    r,
    { keyboard: "tel", ...props },
    parsePhone,
    formatPhone,
  );

/** Host and port. Pasting "relay.example:4433" into either part fills both. */
export function drawAddressField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: FieldProps & {
    readonly host: string;
    readonly port: string;
    readonly change: (next: { host: string; port: string }) => void;
    readonly submit?: () => void;
  },
) {
  const { host, port, change } = props;
  const editing = isEditing(ui, id) || isEditing(ui, id + "-port");
  const parsedHost = host.trim() ? parseHost(host) : undefined;
  const parsedPort = port.trim() ? parsePort(port) : undefined;
  const error =
    props.error ??
    (editing
      ? undefined
      : parsedHost && !isValue(parsedHost)
        ? parsedHost.error
        : parsedPort && !isValue(parsedPort)
          ? parsedPort.error
          : undefined);
  const field = { ...props, error };
  const paste = (text: string) => {
    const both = /[:/]/.test(text) ? parseHostPort(text) : undefined;
    if (!both || !isValue(both) || both.value.port === undefined) return false;
    change({ host: both.value.host, port: String(both.value.port) });
    return true;
  };
  return drawField(ui, id, r, field, fieldControlHeight(ui), (box) => {
    const w = Math.min(104, box.w * 0.34);
    drawTextBox(
      ui,
      id,
      { ...box, w: box.w - w - 8 },
      {
        ...boxProps(field),
        tone: parsedHost && !isValue(parsedHost) ? fieldTone(field) : undefined,
        label: `${props.label}, host`,
        value: host,
        change: (text) => paste(text) || change({ host: text, port }),
        max: 253,
        keyboard: "url",
        placeholder: "relay.example",
        submit: props.submit,
      },
    );
    drawTextBox(
      ui,
      id + "-port",
      { ...box, x: box.x + box.w - w, w },
      {
        ...boxProps(field),
        tone: parsedPort && !isValue(parsedPort) ? fieldTone(field) : undefined,
        label: `${props.label}, port`,
        value: port,
        change: (text) => paste(text) || change({ host, port: text }),
        max: 253,
        keyboard: "numeric",
        prefix: ":",
        placeholder: "4433",
        submit: props.submit,
      },
    );
  });
}

/** Text held to a pattern: A letter, 9 digit, * either, the rest fixed. */
export function drawPatternField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: TextFieldProps & { readonly pattern: string },
) {
  const { pattern, value } = props;
  const fixed = new Set(Array.from(pattern).filter((c) => !"A9*".includes(c)));
  const ghost = pattern.replace(/[A9*]/g, "·");
  return drawField(ui, id, r, props, fieldControlHeight(ui), (box) => {
    drawTextBox(ui, id, box, {
      ...boxProps(props),
      value,
      change: (text) => props.change(applyPattern(text, pattern)),
      // Room for a pasted code that includes extra separators.
      max: pattern.length * 2,
      face: "number",
      size: 15,
      literal: (c) => fixed.has(c),
      keyboard: /[A*]/.test(pattern) ? "text" : "numeric",
      submit: props.submit,
      actions: props.actions,
    });
    // The rest of the pattern shows how much is still missing.
    const start = box.x + 11 + ui.measureWidth(canvasFont(15, "number"), value);
    if (value.length < pattern.length)
      ui.text(
        ghost.slice(value.length),
        start + (isEditing(ui, id) ? 3 : 0),
        box.y + (box.h - 15) / 2,
        15,
        uiTheme.colors.textMuted,
        box.x + box.w - start - 12,
        false,
        "number",
      );
  });
}

/** A value to read and copy, never to change. */
export function drawCopyField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: FieldProps & {
    readonly value: string;
    /** Copied instead of the shown value. */
    readonly copy?: string;
    /** Hidden until revealed, for access tokens and recovery codes. */
    readonly secret?: boolean;
    readonly face?: "label" | "number";
  },
) {
  const masked = props.secret && !memoryOf(ui).revealed.has(id);
  return drawField(ui, id, r, props, fieldControlHeight(ui), (box) =>
    drawTextBox(ui, id, box, {
      ...boxProps(props),
      readOnly: true,
      value: props.value,
      change: () => {},
      max: props.value.length,
      face: props.face ?? "number",
      size: 14,
      masked,
      actions: [
        ...(props.secret ? [revealAction(ui, id)] : []),
        copyAction(ui, id, props.copy ?? props.value, `Copy ${props.label}`),
      ],
    }),
  );
}
/** A token that starts hidden. Copying works without showing it. */
export const drawSecretField = (
  ui: CanvasUI,
  id: string,
  r: Row,
  props: Omit<Parameters<typeof drawCopyField>[3], "secret">,
) => drawCopyField(ui, id, r, { ...props, secret: true });

/** One box per character. Typing, pasting and deleting work across the boxes. */
export function drawCodeField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: FieldProps & {
    readonly value: string;
    readonly change: (value: string) => void;
    readonly length?: number;
    readonly letters?: boolean;
    /** Runs once the last box is filled. */
    readonly complete?: (value: string) => void;
    readonly masked?: boolean;
  },
) {
  const { value, length = 6, letters } = props;
  const height = ui.pointerType === "touch" ? 52 : 46;
  return drawField(ui, id, r, props, height, (box) => {
    // Six and eight character codes read best in two halves.
    const split = length % 2 === 0 && length >= 6 ? length / 2 : 0;
    const gap = 6,
      middle = split ? 16 : gap;
    const w = Math.min(
      46,
      (box.w - gap * (length - 1) - (split ? middle - gap : 0)) / length,
    );
    const cell = (i: number): Rect => ({
      ...box,
      x: box.x + i * (w + gap) + (split && i >= split ? middle - gap : 0),
      w,
    });
    const active = isEditing(ui, id);
    const blocked = props.disabled || props.pending;
    const change = (text: string) => {
      const next = parseCode(text, length, letters);
      props.change(next);
      // Typing over a filled box moves on to replace the next one.
      const at = ui.textSelection(id)?.end ?? next.length;
      if (at < next.length) ui.selectText(id, at, at + 1);
      if (next.length === length && next !== value) props.complete?.(next);
    };
    const key = (e: CanvasKey) => {
      const at = ui.textSelection(id)?.start ?? value.length;
      // Boxes hold one character each, so arrows move whole boxes and typing
      // replaces the one under the caret.
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const to = Math.max(
          0,
          Math.min(value.length, at + (e.key === "ArrowLeft" ? -1 : 1)),
        );
        ui.selectText(id, to, Math.min(value.length, to + 1));
        return true;
      }
      return false;
    };
    ui.input(
      id,
      props.label,
      value,
      { ...box, w: cell(length - 1).x + w - box.x },
      change,
      length * 4,
      {
        frameless: true,
        content: { ...box, w: 0 },
        disabled: blocked,
        readOnly: props.readOnly,
        keyboard: letters ? "text" : "numeric",
        masked: props.masked,
        invalid: !!props.error,
        key,
        a11y: {
          label: props.label,
          valueText: `${value.length} of ${length} entered`,
          description: boxProps(props).description,
        },
      },
    );
    const range = active ? ui.textSelection(id) : undefined;
    for (let i = 0; i < length; i++) {
      const b = cell(i);
      const here =
        !!range &&
        (i === Math.min(range.start, length - 1) ||
          (i >= range.start && i < range.end));
      ui.fieldFrame(b, {
        focused: here,
        hovered: ui.hover === `${id}-box-${i}`,
        disabled: blocked,
        tone: fieldTone(props),
      });
      const c = ui.ctx;
      const character = value[i];
      if (character) {
        c.save();
        c.textAlign = "center";
        ui.text(
          props.masked ? "•" : character,
          b.x + b.w / 2,
          b.y + (b.h - 22) / 2,
          22,
          blocked ? uiTheme.colors.textMuted : palette.text,
          undefined,
          false,
          "number",
        );
        c.restore();
      } else if (here) {
        c.fillStyle = palette.blue;
        c.fillRect(b.x + b.w / 2 - 1, b.y + 12, 2, b.h - 24);
      }
      if (split && i === split - 1) {
        c.fillStyle = palette.line;
        c.fillRect(b.x + b.w + (middle - 8) / 2, b.y + b.h / 2 - 1, 8, 2);
      }
      ui.hits.push({
        id: `${id}-box-${i}`,
        label: `${props.label}, character ${i + 1}`,
        rect: b,
        skipTab: true,
        keepFocus: true,
        disabled: blocked,
        press: () => {
          focusField(ui, id);
          const at = Math.min(i, value.length);
          ui.selectText(id, at, Math.min(value.length, at + 1));
        },
        action: () => {},
      });
    }
  });
}

/** A name shown as text. A click, Enter or F2 edits it in place. Enter or
 * leaving saves; Escape restores. */
export function drawInlineEdit(
  ui: CanvasUI,
  id: string,
  r: Rect,
  props: {
    readonly label: string;
    readonly value: string;
    readonly commit: (value: string) => void;
    readonly validate?: (value: string) => string | undefined;
    readonly max?: number;
    readonly size?: number;
    readonly disabled?: boolean;
    readonly pending?: boolean;
    readonly placeholder?: string;
  },
) {
  const memory = memoryOf(ui);
  const { value, size = 18 } = props;
  let editing = memory.rename?.id === id ? memory.rename : undefined;
  const finish = (save: boolean) => {
    const text = memory.rename?.text.trim() ?? value;
    memory.rename = undefined;
    if (save && text !== value && !props.validate?.(text)) props.commit(text);
    ui.invalidate();
  };
  if (editing && !isEditing(ui, id)) {
    finish(true);
    editing = undefined;
  }
  if (editing && !props.pending) {
    const error = props.validate?.(editing.text.trim());
    drawTextBox(ui, id, r, {
      label: props.label,
      description: error ?? "Enter saves. Escape cancels",
      value: editing.text,
      change: (text) => {
        if (memory.rename) memory.rename.text = text;
        ui.invalidate();
      },
      max: props.max ?? 48,
      size: Math.min(size, r.h - 12),
      tone: error ? "danger" : undefined,
      key: (e) => {
        if (e.key === "Escape") finish(false);
        else if (e.key === "Enter") {
          if (error) return true;
          finish(true);
        } else return false;
        // Focus stays on the name, now shown as text again.
        focusField(ui, id);
        return true;
      },
      actions: [
        {
          id: id + "-save",
          icon: "check",
          label: "Save",
          disabled: !!error,
          run: () => {
            finish(true);
            focusField(ui, id);
          },
        },
      ],
    });
    if (editing.fresh) {
      editing.fresh = false;
      ui.selectText(id, 0, editing.text.length);
    }
    return;
  }
  const hovered = ui.hover === id && !props.disabled;
  const focused = ui.focus === id;
  if (hovered || focused) ui.fieldFrame(r, { focused, hovered });
  const width = ui.measureWidth(canvasFont(size), value || "");
  ui.text(
    value || (props.placeholder ?? "Unnamed"),
    r.x + 11,
    r.y + (r.h - size) / 2,
    size,
    props.disabled || !value ? uiTheme.colors.textMuted : palette.text,
    r.w - 44,
  );
  if (!props.disabled)
    drawFormIcon(
      ui,
      {
        x: Math.min(r.x + 18 + width, r.x + r.w - 28),
        y: r.y,
        w: 18,
        h: r.h,
      },
      "edit",
      hovered || focused ? palette.blue : uiTheme.colors.textMuted,
      14,
    );
  const start = () => {
    // Another name may still be open: this press moved focus away from it.
    memory.rename?.save();
    memory.rename = {
      id,
      text: value,
      fresh: true,
      save: () => finish(true),
    };
    focusField(ui, id);
  };
  ui.hits.push({
    id,
    label: `${props.label}, ${value}. Rename`,
    rect: r,
    disabled: props.disabled || props.pending,
    action: start,
    key: (e) => {
      if (e.key !== "F2") return false;
      start();
      return true;
    },
  });
}
