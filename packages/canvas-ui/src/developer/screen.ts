import { drawStatusBar, type StatusItem } from "../kit/display/status";
import { createOnScreenKeyboard } from "../kit/forms/on-screen-keyboard";
import type { Rect } from "../layout";
import { CanvasUI } from "../toolkit";
import { uiTheme } from "@sidereal/ui/theme";
import { DEVELOPER_BAR, drawDeveloperBar, type DeveloperBarProps } from "./bar";
import {
  createDeveloperInspector,
  type DeveloperInspectorProps,
} from "./inspector";
import {
  createDeveloperOutliner,
  type DeveloperOutlinerProps,
} from "./outliner";

export const DEVELOPER_STATUS = 28;

/** The tool paints on a canvas of its own, over the game that goes on underneath. */
export function createDeveloperCanvas(canvas: HTMLCanvasElement) {
  const ui = new CanvasUI(canvas, undefined, {
    label: "Developer mode",
    scopedInput: true,
  });
  createOnScreenKeyboard(ui).attach();
  return ui;
}

/** Where the parts sit. The middle stays free for the world. */
export function developerLayout(
  width: number,
  height: number,
  inspecting: boolean,
) {
  const top = DEVELOPER_BAR,
    bottom = height - DEVELOPER_STATUS,
    gap = width < 900 ? 6 : 12,
    h = Math.max(0, bottom - top - gap * 2);
  const phone = width < 700;
  const wide = width >= 1100;
  const inspector: Rect | undefined = !inspecting
    ? undefined
    : phone
      ? {
          x: gap,
          y: top + gap + h * 0.42,
          w: width - gap * 2,
          h: h * 0.58,
        }
      : {
          x: width - gap - Math.min(420, width * 0.36),
          y: top + gap,
          w: Math.min(420, width * 0.36),
          h,
        };
  // A phone finds things by search; the list needs the whole screen.
  const outliner: Rect | undefined =
    wide || (!phone && !inspecting)
      ? { x: gap, y: top + gap, w: 300, h }
      : undefined;
  const left = outliner ? outliner.x + outliner.w + gap : gap;
  const right = inspector && !phone ? inspector.x - gap : width - gap;
  return {
    bar: { x: 0, y: 0, w: width, h: top },
    status: { x: 0, y: bottom, w: width, h: DEVELOPER_STATUS },
    outliner,
    inspector,
    world: {
      x: left,
      y: top + gap,
      w: Math.max(0, right - left),
      h: inspector && phone ? h * 0.42 - gap : h,
    },
  };
}

export interface DeveloperScreenProps {
  readonly bar: DeveloperBarProps;
  /** A room of its own, in place of the world. */
  readonly room?: (r: Rect) => void;
  /** Left out in a room that covers the world. */
  readonly outliner?: DeveloperOutlinerProps;
  readonly inspector?: DeveloperInspectorProps;
  readonly status: {
    readonly left: readonly StatusItem[];
    readonly right: readonly StatusItem[];
  };
}

/** Bar, world list, inspector and status line around the open world. */
export function createDeveloperScreen(
  ui: CanvasUI,
  options: { readonly expanded?: Iterable<string> } = {},
) {
  const outliner = createDeveloperOutliner(ui, "developer-world", options);
  const inspector = createDeveloperInspector(ui, "developer-inspector");
  return {
    outliner,
    inspector,
    draw(p: DeveloperScreenProps) {
      const at = developerLayout(ui.width, ui.height, !!p.inspector);
      if (p.room) {
        const c = ui.ctx,
          gap = at.world.y - at.bar.h,
          r = {
            x: gap,
            y: at.world.y,
            w: ui.width - gap * 2,
            h: at.status.y - gap - at.world.y,
          };
        ui.panels.push({ x: 0, y: 0, w: ui.width, h: ui.height });
        c.save();
        c.fillStyle = uiTheme.surface.panelBottom;
        c.fillRect(0, at.bar.h, ui.width, ui.height - at.bar.h);
        c.restore();
        p.room(r);
      } else if (at.outliner && p.outliner)
        outliner.draw(at.outliner, p.outliner);
      if (at.inspector && p.inspector)
        inspector.draw(at.inspector, p.inspector);
      ui.panels.push(at.status);
      drawStatusBar(ui, at.status, p.status);
      drawDeveloperBar(ui, at.bar, p.bar);
      return at;
    },
  };
}
