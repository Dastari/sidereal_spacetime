import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { kitFixture } from "../test-fixture";

/** Draw one component on every paint, with interface keys active. */
export function mount(
  create: (ui: CanvasUI) => (r: Rect) => void,
  { w = 300, h = 200, screenW = 960, screenH = 640, x = 20, y = 20 } = {},
) {
  const f = kitFixture(screenW, screenH);
  const draw = create(f.ui);
  f.ui.modal = true;
  f.ui.draw = () => draw({ x, y, w, h });
  f.paint();
  return {
    ...f,
    focus(id: string) {
      f.ui.focus = id;
      f.ui.keyboard = true;
      f.paint();
    },
    touch(name: string) {
      const { x, y, w, h } = f.find(name).rect;
      const extra = { pointerType: "touch" };
      f.pointer("pointerdown", x + w / 2, y + h / 2, extra);
      f.pointer("pointerup", x + w / 2, y + h / 2, extra);
      f.paint();
    },
  };
}
