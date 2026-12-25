import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CanvasUI } from "../../toolkit";
import { createDeveloperCanvas } from "../../developer/screen";
import { createShipDesignerCanvas } from "../../vessel-designer/screen";
import { kitFixture } from "../test-fixture";
import { createOnScreenKeyboard } from "./on-screen-keyboard";
import { drawTextField } from "./text-fields";

const buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
beforeEach(() => {
  buttons.forEach((b) => (b.pressed = false));
  vi.stubGlobal("KeyboardEvent", function (_: string, init: object) {
    return {
      ...{ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false },
      ...{ repeat: false, isTrusted: false, target: null, ...init },
      ...{ preventDefault() {}, stopImmediatePropagation() {} },
    };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** One field, on the page or in a dialog over it, and a controller. */
function mount(inDialog: boolean) {
  vi.stubGlobal("navigator", {
    getGamepads: () => [
      { connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons },
    ],
  });
  const f = kitFixture(),
    state = { value: "", there: true };
  createOnScreenKeyboard(f.ui).attach();
  const field = (ui: CanvasUI) =>
    drawTextField(
      ui,
      "name",
      { x: 300, y: 80, w: 320 },
      {
        label: "Name",
        value: state.value,
        change: (next) => (state.value = next),
      },
    );
  f.ui.draw = () => {
    f.ui.modal = true;
    if (!state.there) return;
    if (inDialog)
      f.ui.overlay({
        ...{ id: "ask", rect: { x: 280, y: 40, w: 360, h: 160 } },
        ...{ dismiss: () => (state.there = false), initialFocus: "name" },
        draw: () => field(f.ui),
      });
    else field(f.ui);
  };
  f.paint();
  f.ui.focus = "name";
  f.ui.keyboard = true;
  f.paint();
  const press = (...pressed: number[]) => {
    for (const i of pressed) {
      buttons[i]!.pressed = true;
      f.paint();
      buttons[i]!.pressed = false;
      f.paint();
    }
  };
  return { ...f, state, press, open: () => f.has("keyboard-0-0") };
}
const A = 0,
  B = 1,
  X = 2,
  RT = 7,
  MENU = 9,
  RIGHT = 15;

it.each([
  ["on the page", false],
  ["in a dialog", true],
])("types a name with a controller, field %s", (_, inDialog) => {
  const { state, press, open, ui } = mount(inDialog);
  expect(open()).toBe(false);
  press(A);
  expect(open()).toBe(true);
  // It begins in the row of letters, with a capital.
  press(A, RIGHT, A, A, RT, A);
  const typed = state.value;
  expect(typed).toMatch(/^[A-Z][a-z]([a-z]) \1$/);
  press(X);
  expect(state.value).toBe(typed.slice(0, -1));
  press(MENU);
  expect(open()).toBe(false);
  expect(ui.focus).toBe("name");
  expect(state).toEqual({ value: typed.slice(0, -1), there: true });
  // B closes the keyboard only, not the dialog under it.
  press(A, B);
  expect(open()).toBe(false);
  expect(state.there).toBe(true);
});

it("costs nothing while nobody types", () => {
  const { ui, press, advance } = mount(true);
  press(A);
  const before = ui.paintMetrics().repaints;
  for (let i = 0; i < 20; i++) {
    advance(40);
    ui.paint();
  }
  expect(ui.paintMetrics().repaints).toBe(before);
});

it("goes when its field goes", () => {
  const { state, press, open, paint } = mount(false);
  press(A);
  state.there = false;
  paint();
  expect(open()).toBe(false);
});

it("is there in the canvases of developer mode and of the ship builder", () => {
  const { ui } = kitFixture();
  for (const make of [createDeveloperCanvas, createShipDesignerCanvas])
    expect(make(ui.canvas).textKeyboard).toBeDefined();
});
