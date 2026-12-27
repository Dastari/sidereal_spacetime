import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { drawIcon, type KitIcon } from "../display/icon";
import { drawText } from "../display/text";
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
        const d = Math.min(36, r.h - 24),
          x = r.x + r.w / 2,
          y = r.y + (r.h - d - 18) / 2 + offset;
        if (options.picture) options.picture({ x: x - d / 2, y, w: d, h: d });
        else
          drawIcon(ui, { x: x - d / 2, y, w: d, h: d }, icon, {
            color: options.danger ? palette.red : palette.blue,
          });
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
