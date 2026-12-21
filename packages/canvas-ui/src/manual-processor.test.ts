import { expect, test, vi } from "vitest";
import { drawManualProcessor } from "./manual-processor";
import type { CanvasUI } from "./toolkit";
test("only the two stacks accept manual input and disabled slots are inert", () => {
  const ui = {
    ctx: new Proxy({}, { get: () => () => ({ addColorStop() {} }) }),
    hits: [],
    bar: vi.fn(),
    panel: vi.fn(),
    text: vi.fn(),
  } as unknown as CanvasUI;
  const input = { name: "Ore", quantity: 10, action: vi.fn(), enabled: true },
    output = { ...input, name: "Ingot", quantity: 8, action: vi.fn() };
  const draw = () =>
    drawManualProcessor(
      ui,
      { x: 0, y: 0, w: 340, h: 190 },
      {
        input,
        output,
        title: "Test",
        recipe: "Cast",
        status: "Ready",
        progress: 0.5,
      },
    );
  draw();
  expect(ui.hits.map((h) => h.id)).toEqual([
    "processor-input",
    "processor-output",
  ]);
  ui.hits[1].action?.();
  expect(output.action).toHaveBeenCalledOnce();
  expect(input.action).not.toHaveBeenCalled();
  ui.hits.length = 0;
  output.enabled = false;
  draw();
  expect(ui.hits[1].disabled).toBe(true);
  expect(ui.hits[1].action).toBeUndefined();
});
