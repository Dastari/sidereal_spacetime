import { drawButton, drawText } from "./kit/display";
import { CanvasUI } from "./toolkit";

export function createTrainingRetry(
  canvas: HTMLCanvasElement,
  retry: () => void,
) {
  const ui = new CanvasUI(canvas, undefined, {
    label: "Training station failed to load. Retry loading.",
  });
  ui.draw = () => {
    const w = Math.min(380, ui.width - 24);
    const x = (ui.width - w) / 2;
    const y = (ui.height - 116) / 2;
    ui.panel({ x, y, w, h: 116 }, true);
    drawText(ui, "The training station did not load", x + 16, y + 18, {
      size: 18,
      width: w - 32,
    });
    drawButton(
      ui,
      "practice-retry",
      "Retry",
      { x: x + 16, y: y + 58, w: w - 32, h: 40 },
      retry,
      { variant: "primary", icon: "refresh" },
    );
  };
  ui.paint();
  return ui;
}
