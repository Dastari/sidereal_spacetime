import { drawStepper } from "../../glass-controls";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { targetHeight } from "./input";
import { colors, line } from "./paint";
import { drawSlider, sliderHeight } from "./sliders";

export interface QuantityPickerProps {
  readonly label: string;
  readonly value: number;
  readonly change: (value: number) => void;
  readonly min?: number;
  /** The stack, free space or money allows no more than this. */
  readonly max: number;
  /** What sets the limit, for example "12 free slots". */
  readonly limit?: string;
  readonly unit?: string;
  readonly disabled?: boolean;
}
/** The amount behind "Half": rounded up, so half of one is still one. */
export const halfOf = (min: number, max: number) =>
  Math.max(min, Math.ceil(max / 2));
/** How many of a stack to move, split, buy or make. Returns the height used. */
export function createQuantityPicker(ui: CanvasUI, id: string) {
  // An empty or partial entry stays visible until it is a permitted amount.
  let draft: string | undefined;
  return {
    draw(r: Rect, p: QuantityPickerProps) {
      const min = Math.min(p.min ?? 1, p.max);
      const h = targetHeight(ui, 36);
      const empty = p.max < 1;
      const disabled = p.disabled || empty;
      if (ui.focus !== id) draft = undefined;
      const set = (value: number) => {
        draft = undefined;
        const next = Math.max(min, Math.min(p.max, Math.round(value)));
        if (next !== p.value) p.change(next);
        ui.invalidate();
      };
      line(ui, p.label, { ...r, w: r.w * 0.5, h: 18 });
      line(
        ui,
        empty
          ? (p.limit ?? "None available")
          : `of ${p.max.toLocaleString("en-AU")}${p.unit ? "\u2009" + p.unit : ""}${p.limit ? "  ·  " + p.limit : ""}`,
        { x: r.x + r.w * 0.5, y: r.y, w: r.w * 0.5, h: 18 },
        {
          size: 13,
          align: "right",
          color: empty ? colors.warning : colors.textSecondary,
        },
      );
      let y = r.y + 23;
      drawStepper(
        ui,
        id,
        { x: r.x, y, w: r.w, h },
        draft === undefined ? p.value : Number(draft) || 0,
        min,
        p.max,
        set,
        {
          label: p.label,
          disabled,
          input: {
            value: draft ?? String(p.value),
            maxLength: String(p.max).length + 1,
            change: (text) => {
              const digits = text.replace(/\D/g, "");
              const n = Number(digits);
              if (digits && n >= min && n <= p.max) {
                draft = undefined;
                if (n !== p.value) p.change(n);
              } else draft = digits;
              ui.invalidate();
            },
          },
        },
      );
      y += h + 6;
      if (draft !== undefined && draft !== "" && Number(draft) > p.max)
        line(
          ui,
          `The most is ${p.max.toLocaleString("en-AU")}`,
          { x: r.x, y: y - 3, w: r.w, h: 16 },
          { size: 12, face: "body", color: colors.danger },
        );
      y += 12;
      const slider = {
        label: p.label,
        bare: true,
        value: p.value,
        min,
        max: Math.max(min, p.max),
        step: 1,
        fineStep: 1,
        disabled: disabled || p.max <= min,
        change: set,
      };
      drawSlider(ui, id + "-slider", { x: r.x, y, w: r.w, h: 0 }, slider);
      y += sliderHeight(ui, slider) + 6;
      const presets = [
        ["min", "Min", min],
        ["half", "Half", halfOf(min, p.max)],
        ["all", "All", p.max],
      ] as const;
      const w = (r.w - 12) / 3;
      const bh = targetHeight(ui, 30);
      presets.forEach(([key, text, value], i) =>
        ui.button(
          `${id}-${key}`,
          text,
          { x: r.x + i * (w + 6), y, w, h: bh },
          () => set(value),
          {
            variant: "secondary",
            disabled,
            selected: !disabled && p.value === value,
            description: `${p.label}: ${text.toLowerCase()}, ${value}`,
          },
        ),
      );
      return y + bh - r.y;
    },
  };
}
