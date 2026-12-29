import { it, expect, vi } from "vitest";
import type { CanvasUI } from "../../toolkit";
import { drawHologram } from "./hologram";
it("registers projected actions with the same bounds, label and disabled state as their focus target", () => {
  // No canvas here: a figure under the pointer must not get a box drawn around it.
  const ui = { hits: [], hover: "crew" } as unknown as CanvasUI,
    run = vi.fn();
  const rect = { x: 22, y: 51, w: 107, h: 202 };
  drawHologram(ui, "crew", rect, "Choose Nova", run);
  drawHologram(ui, "busy", rect, "Entering", run, { disabled: true });
  expect(ui.hits[0]).toMatchObject({ rect, label: "Choose Nova" });
  expect(ui.hits[1].disabled).toBe(true);
  ui.hits[0].action?.();
  expect(run).toHaveBeenCalledOnce();
});
