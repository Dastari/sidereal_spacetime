import { drawButton } from "../kit/display/button";
import { drawText } from "../kit/display/text";
import { local } from "../kit/overlays/parts";
import type { SegmentedProps } from "../kit/choices/toggles";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";

/** Only expand one group of expensive options at a time. */
export function qualitySection(ui: CanvasUI, group: string, r: Rect) {
  const nav = local(ui, "quality-section", () => ({ open: "" }));
  const expanded = nav.open === group;
  drawButton(
    ui,
    "graphics-section-" + group,
    group,
    r,
    () => {
      nav.open = expanded ? "" : group;
      ui.invalidate();
    },
    {
      align: "start",
      selected: expanded,
      trailingIcon: expanded ? "chevron-up" : "chevron-down",
      fontSize: 17,
    },
  );
  return expanded;
}

/** Wide options such as antialiasing modes keep their full labels. */
export function graphicChoices<T extends string>(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: SegmentedProps<T>,
) {
  const w = (r.w + 8) / p.options.length - 8;
  if (w >= 86) {
    p.options.forEach((o, i) =>
      drawButton(
        ui,
        id + "-" + o.value,
        o.label,
        { ...r, w, x: r.x + i * (w + 8) },
        () => p.change(o.value),
        {
          selected: p.value === o.value,
          disabled: p.disabled || o.disabled,
          fontSize: 15,
        },
      ),
    );
    return;
  }
  const i = p.options.findIndex((o) => o.value === p.value);
  const current = p.options[i];
  const step = (direction: number) => {
    const next = p.options[i + direction];
    drawButton(
      ui,
      id + (direction < 0 ? "-previous" : "-next"),
      direction < 0 ? "−" : "+",
      { x: direction < 0 ? r.x : r.x + r.w - 48, y: r.y, w: 48, h: 48 },
      () => {
        if (next) p.change(next.value);
      },
      {
        disabled: p.disabled || !next || next.disabled,
        description: next ? p.label + " · " + next.label : p.label,
        fontSize: 21,
      },
    );
  };
  step(-1);
  step(1);
  drawText(ui, current?.label ?? p.value, r.x + r.w / 2, r.y + 14, {
    size: 17,
    align: "center",
    width: r.w - 112,
  });
}
