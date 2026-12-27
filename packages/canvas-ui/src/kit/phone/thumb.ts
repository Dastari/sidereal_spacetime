import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { drawIcon, type KitIcon } from "../display/icon";
import { drawText, nameLines } from "../display/text";
import { palette } from "../../toolkit";

const consumed = new WeakMap<CanvasUI, string>();
export function thumbButton(
  ui: CanvasUI,
  id: string,
  label: string,
  icon: KitIcon,
  r: Rect,
  act: () => void,
  options: {
    hold?: () => void;
    picture?: (r: Rect) => void;
    danger?: boolean;
    selected?: boolean;
    pressed?: boolean;
    /** A name stands on two lines rather than cut. */
    name?: boolean;
  } = {},
) {
  ui.button(
    id,
    label,
    r,
    () => {
      if (consumed.get(ui) === id) {
        consumed.delete(ui);
        return;
      }
      act();
    },
    {
      variant: options.danger ? "danger" : "secondary",
      selected: options.selected,
      pressed: options.pressed,
      content: ({ offset }) => {
        const said = options.name
            ? nameLines(ui, label, r.w - 6, r.h >= 66 ? 2 : 1, 15)
            : undefined,
          words = said ? said.lines.length * (said.size + 1) + 2 : 18,
          d = Math.min(36, r.h - words - 6),
          x = r.x + r.w / 2,
          y = r.y + (r.h - d - words) / 2 + offset;
        if (options.picture) options.picture({ x: x - d / 2, y, w: d, h: d });
        else
          drawIcon(ui, { x: x - d / 2, y, w: d, h: d }, icon, {
            color: options.danger ? palette.red : palette.blue,
          });
        if (said) {
          said.lines.forEach((line, i) =>
            drawText(ui, line, x, y + d + 1 + i * (said.size + 1), {
              size: said.size,
              align: "center",
            }),
          );
          return;
        }
        drawText(ui, label, x, y + d + 1, {
          size: 15,
          least: 11,
          width: r.w - 4,
          align: "center",
          color: palette.text,
        });
      },
    },
  );
  const hit = ui.hits.at(-1);
  if (!options.hold || hit?.id !== id) return;
  let timer: ReturnType<typeof setTimeout>;
  hit.press = () => {
    consumed.delete(ui);
    timer = setTimeout(() => {
      if (ui.hits.some((h) => h.id === id)) {
        consumed.set(ui, id);
        options.hold?.();
        ui.invalidate();
      }
    }, 380);
  };
  hit.drag = hit.cancel = () => clearTimeout(timer);
  hit.context = options.hold;
}
