import { drawIconButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";

export interface DesignerCameraProps {
  readonly nearer: () => void;
  readonly farther: () => void;
  readonly turnLeft: () => void;
  readonly turnRight: () => void;
  readonly whole: () => void;
  /** The ship from outside, with its roof and what stands on it. */
  readonly roof?: { readonly on: boolean; readonly toggle: () => void };
  /** The pipes and cables under the floor. */
  readonly floor?: () => void;
  /** What is built on one side is built on the other side too. */
  readonly sides?: { readonly on: boolean; readonly toggle: () => void };
}
export const cameraRowHeight = (ui: CanvasUI) =>
  (ui.pointerType === "touch" ? 44 : 36) + 12;

/** The camera for people who do not know the keys, in the upper corner of the picture. */
export function drawDesignerCamera(
  ui: CanvasUI,
  area: Rect,
  p: DesignerCameraProps,
) {
  const tall = cameraRowHeight(ui) - 12,
    row = [
      ["left", "rotate-cw", "Turn the ship left", "Q", p.turnLeft],
      ["right", "rotate-ccw", "Turn the ship right", "E", p.turnRight],
      ["farther", "zoom-out", "Farther", "Wheel", p.farther],
      ["nearer", "zoom-in", "Nearer", "Wheel", p.nearer],
      ["whole", "ship", "The whole ship", "F", p.whole],
      ...(p.roof
        ? ([
            [
              ...["roof", "layers"],
              ...[p.roof.on ? "Look inside" : "Show the roof", "C"],
              p.roof.toggle,
            ],
          ] as const)
        : []),
      ...(p.floor
        ? ([["floor", "route", "Under the floor", "U", p.floor]] as const)
        : []),
      ...(p.sides
        ? ([
            [
              ...["sides", "arrow-left-right"],
              ...[
                p.sides.on ? "Build on one side" : "Build on both sides",
                "B",
              ],
              p.sides.toggle,
            ],
          ] as const)
        : []),
    ] as const,
    // All of them stay in the picture on an upright phone.
    gap = row.length * (tall + 4) + 8 > area.w ? 2 : 4,
    size = Math.min(tall, Math.floor((area.w - 12 + gap) / row.length) - gap),
    w = row.length * (size + gap) - gap + 12,
    r = { x: area.x + area.w - w, y: area.y, w, h: tall + 12 };
  drawPlate(ui, r, { opacity: 0.92 });
  row.forEach(([id, icon, label, key, run], i) =>
    drawIconButton(
      ui,
      "designer-camera-" + id,
      icon,
      `${label} (${key})`,
      { x: r.x + 6 + i * (size + gap), y: r.y + 6, w: size, h: tall },
      run,
      id === "sides" && p.sides?.on ? { variant: "primary" } : undefined,
    ),
  );
  return r;
}
