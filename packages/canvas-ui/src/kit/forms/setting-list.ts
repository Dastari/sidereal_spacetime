/** A page of settings: one thing in each row, its control always in the same column. */
import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawSlider } from "../choices/sliders";
import { drawSegmented, type SegmentedProps } from "../choices/toggles";
import { drawButton, type KitButtonOptions } from "../display/button";
import { drawSectionHeading, drawText } from "../display/text";
import { drawSettingRow } from "./settings";

interface Base {
  readonly id: string;
  readonly label: string;
  readonly note?: string;
  /** Why it cannot be used now. */
  readonly blocked?: string;
  /** Offers the way back while the value is not the usual one. */
  readonly reset?: () => void;
}
export type SettingItem =
  | { readonly kind: "head"; readonly label: string }
  | (Base & {
      readonly kind: "slider";
      readonly value: number;
      readonly min: number;
      readonly max: number;
      readonly step?: number;
      readonly format?: (value: number) => string;
      readonly change: (value: number) => void;
    })
  /** `value` may be none of the options: then none is marked. */
  | (Base & {
      readonly kind: "choice";
      readonly value: string;
      readonly options: SegmentedProps["options"];
      readonly change: (value: string) => void;
    })
  | (Base & {
      readonly kind: "switch";
      readonly on: boolean;
      readonly change: (on: boolean) => void;
    })
  | (Base & {
      readonly kind: "press";
      readonly text: string;
      readonly run: () => void;
      readonly button?: Omit<KitButtonOptions, "fontSize">;
    });

const VALUE = 58;
function control(ui: CanvasUI, box: Rect, item: SettingItem) {
  if (item.kind === "head") return;
  const { id, label } = item,
    disabled = !!item.blocked;
  if (item.kind === "slider") {
    const { value, min, max, step = 1, change } = item,
      h = ui.phone ? 48 : 26,
      said = item.format ?? ((v: number) => Math.round(v) + "%");
    drawSlider(
      ui,
      id,
      { x: box.x, y: box.y + (box.h - h) / 2, w: box.w - VALUE, h },
      {
        label,
        value,
        min,
        max,
        step,
        change,
        disabled,
        format: said,
        bare: true,
      },
    );
    drawText(ui, said(value), box.x + box.w - 4, box.y + box.h / 2 - 8, {
      ...{ size: 15, align: "right" },
      color: disabled ? palette.muted : palette.text,
    });
  } else if (item.kind === "choice") {
    const { value, options, change } = item;
    (ui.phone?.graphicChoices ?? drawSegmented)(ui, id, box, {
      ...{ label, value, options, change, disabled },
    });
  } else if (item.kind === "press") {
    const w = Math.min(180, box.w);
    drawButton(
      ui,
      id,
      item.text,
      { ...box, x: box.x + box.w - w, w },
      item.run,
      {
        ...item.button,
        fontSize: 15,
        disabled: disabled || item.button?.disabled,
      },
    );
  } else {
    const { on, change } = item,
      at = { x: box.x + box.w - 50, y: box.y + (box.h - 20) / 2, w: 42, h: 20 };
    ui.switchTrack(at, {
      ...{ on, disabled, hovered: ui.hover === id },
      tone: uiTheme.colors.primary,
    });
    drawText(ui, on ? "On" : "Off", at.x - 12, at.y + 2, {
      ...{ size: 15, align: "right" },
      color: on && !disabled ? palette.text : palette.muted,
    });
    if (ui.keyboard && ui.focus === id) {
      const c = ui.ctx;
      c.save();
      c.strokeStyle = palette.blue;
      c.lineWidth = 2;
      c.strokeRect(box.x + box.w - 100, box.y + 3, 100, box.h - 6);
      c.restore();
    }
    ui.hits.push({
      ...{ id, label, rect: box, disabled },
      action: () => change(!on),
      a11y: {
        ...{ role: "toggle", label, checked: on, disabled },
        description: item.blocked ?? item.note,
      },
    });
  }
}
/** Returns the height used. */
export function drawSettingList(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  items: readonly SettingItem[],
  { controlWidth = 290 } = {},
) {
  let y = r.y;
  items.forEach((item, i) => {
    if (item.kind === "head") {
      if (i) y += 16;
      y += drawSectionHeading(ui, { ...r, y, h: 18 }, item.label) + 4;
      return;
    }
    const { id, label, note, blocked, reset } = item;
    y += drawSettingRow(
      ui,
      id,
      { ...r, y },
      {
        ...{ label, blocked, reset, controlWidth, description: note },
        control: (box) => control(ui, box, item),
      },
    );
  });
  return y - r.y;
}
