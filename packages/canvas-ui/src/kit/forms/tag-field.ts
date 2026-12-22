import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasKey, type CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import {
  boxProps,
  chamfer,
  fieldControlHeight,
  draftOf,
  drawBoxAction,
  drawField,
  fieldTone,
  focusField,
  isEditing,
  setDraft,
  type FieldProps,
} from "./field";
import { splitTags } from "./parse";
import {
  createSuggestions,
  matchSuggestions,
  type Suggestion,
} from "./suggestions";

export interface TagFieldProps extends FieldProps {
  readonly value: readonly string[];
  readonly change: (value: string[]) => void;
  readonly suggestions?: readonly Suggestion[];
  /** Only accept suggested values. */
  readonly closed?: boolean;
  readonly max?: number;
  readonly placeholder?: string;
  /** Tidy a value before it is added, for example to lower case. */
  readonly normalise?: (value: string) => string;
}

/** Short values as chips. Enter, comma or leaving adds the text; Backspace in
 * an empty box removes the last chip; a pasted list becomes several chips. */
export function createTagField(ui: CanvasUI, id: string) {
  const list = createSuggestions(ui, id);
  let notice = "";
  return {
    draw(r: Pick<Rect, "x" | "y" | "w">, props: TagFieldProps) {
      const { value, max = Infinity, normalise = (v: string) => v } = props;
      const locked = !!(props.disabled || props.readOnly || props.pending);
      const add = (texts: readonly string[]) => {
        const next = [...value];
        notice = "";
        for (const raw of texts) {
          let tag = normalise(raw.trim());
          if (props.closed) {
            const known = props.suggestions?.find(
              (s) => s.label.toLowerCase() === tag.toLowerCase(),
            );
            if (!known) {
              notice = `${tag} is not in the list`;
              continue;
            }
            tag = known.label;
          }
          if (!tag) continue;
          if (next.some((t) => t.toLowerCase() === tag.toLowerCase()))
            notice = `${tag} is already added`;
          else if (next.length >= max) notice = `No more than ${max}`;
          else next.push(tag);
        }
        if (next.length !== value.length) props.change(next);
        ui.invalidate();
      };
      const remove = (index: number) => {
        notice = "";
        props.change(value.filter((_, i) => i !== index));
        focusField(ui, id);
      };
      const draft = draftOf(ui, id);
      if (draft.left?.trim() && !locked && !props.closed) add([draft.left]);
      const text = draft.text ?? "";
      const key = (e: CanvasKey) => {
        if (list.key(e)) return true;
        if (e.key === "Backspace" && !text && value.length) {
          remove(value.length - 1);
          return true;
        }
        if (e.key === "Enter" && text.trim()) {
          add([text]);
          setDraft(ui, id);
          return true;
        }
        return false;
      };
      const field: FieldProps = {
        ...props,
        warning: props.warning ?? (notice || undefined),
        counter:
          props.counter ??
          (Number.isFinite(max) ? { value: value.length, max } : undefined),
      };
      const chip = ui.pointerType === "touch" ? 34 : 24;
      const base = fieldControlHeight(ui);
      return drawField(ui, id, r, field, base, (box) => {
        const pad = 6,
          gap = 6;
        const places: Rect[] = [];
        let x = box.x + pad,
          y = box.y + (base - chip) / 2;
        const wrap = (w: number) => {
          if (x > box.x + pad && x + w > box.x + box.w - pad) {
            x = box.x + pad;
            y += chip + gap;
          }
        };
        for (const tag of value) {
          const close = locked ? 0 : chip;
          const w = Math.min(
            box.w - pad * 2,
            ui.measureWidth(canvasFont(14), tag) + 18 + close,
          );
          wrap(w);
          places.push({ x, y, w, h: chip });
          x += w + gap;
        }
        const wanted = Math.min(
          box.w - pad * 2,
          Math.max(64, ui.measureWidth(canvasFont(15), text) + 24),
        );
        wrap(wanted);
        const entry: Rect = {
          x: x + 5,
          y,
          w: box.x + box.w - pad - x - 5,
          h: chip,
        };
        const h = y + chip + (base - chip) / 2 - box.y;
        const full: Rect = { ...box, h };
        const paint = () => {
          ui.fieldFrame(full, {
            focused: isEditing(ui, id),
            hovered: ui.hover === id,
            disabled: props.disabled,
            readOnly: props.readOnly,
            tone: fieldTone(field),
          });
          ui.input(
            id,
            props.label,
            text,
            full,
            (next) => {
              notice = "";
              if (/[,;]/.test(next)) {
                const parts = splitTags(next);
                // Text after the last separator is still being typed.
                const rest = /[,;]\s*$/.test(next) ? "" : (parts.pop() ?? "");
                add(parts);
                setDraft(ui, id, rest);
              } else setDraft(ui, id, next);
              ui.invalidate();
            },
            400,
            {
              frameless: true,
              content: entry,
              size: 15,
              disabled: props.disabled,
              readOnly: props.readOnly || props.pending,
              placeholder: value.length ? undefined : props.placeholder,
              accept: (t) => t.replace(/[\r\n\t]+/g, ","),
              key,
              a11y: {
                label: props.label,
                valueText: value.length ? value.join(", ") : "None",
                description: boxProps(field).description,
              },
            },
          );
          value.forEach((tag, i) => paintChip(places[i], tag, i));
        };
        const paintChip = (b: Rect, tag: string, i: number) => {
          const c = ui.ctx;
          chamfer(c, b, 5);
          c.fillStyle = uiTheme.colors.raised;
          c.fill();
          c.strokeStyle = palette.line;
          c.lineWidth = 1;
          c.stroke();
          const close = locked ? 0 : chip;
          ui.text(
            tag,
            b.x + 9,
            b.y + (b.h - 14) / 2,
            14,
            props.disabled ? uiTheme.colors.textMuted : palette.text,
            b.w - close - 12,
          );
          if (close)
            drawBoxAction(
              ui,
              { x: b.x + b.w - close, y: b.y, w: close, h: b.h },
              {
                id: `${id}-remove-${i}`,
                icon: "close",
                label: `Remove ${tag}`,
                run: () => remove(i),
              },
            );
        };
        paint();
        if (isEditing(ui, id) && !locked && props.suggestions && text.trim()) {
          const left = props.suggestions.filter(
            (s) => !value.includes(s.label),
          );
          list.draw({
            field: id,
            rect: full,
            redraw: paint,
            query: text,
            items: matchSuggestions(left, text),
            empty: props.closed ? `Nothing matches ${text.trim()}` : undefined,
            pick: (item) => {
              add([item.label]);
              setDraft(ui, id);
            },
          });
        }
        return h;
      });
    },
  };
}
