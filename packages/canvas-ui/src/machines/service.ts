/** The machine window as the game opens it: one machine of a line that runs on
 * the server, and the whole line behind it. It shows what it is given. Without
 * actions there is nothing to press but the views themselves. */
import type { CanvasServiceView } from "../ship-systems";
import type { CanvasUI } from "../toolkit";
import { createWindowManager } from "../window-manager";
import type { LineView } from "./line";
import { createLineOverview, lineWindowSize } from "./line-overview";
import { createMachineWindow, machineWindowSize } from "./machine-window";
import type { MachineArt } from "./parts";
import type { MachineActions } from "./view";

export interface MachineServiceState {
  readonly line: LineView;
  readonly name: string;
  /** The machine the character opened. */
  readonly machine: string;
  /** Which lane of it `actions` are for, and a way to choose another one. */
  readonly lane?: string;
  readonly pickLane?: (laneId: string) => void;
  /** What this person may do with it. */
  readonly actions?: Omit<MachineActions, "showLine">;
}
const TITLE_H = 46;
const EDGE = 12;
/** The compass and the ship's readings stay free above it. */
const TOP = 64;

export function createMachineService(
  read: () => MachineServiceState | undefined,
  onClose: () => void,
  options: {
    readonly art?: (ui: CanvasUI) => MachineArt;
  } = {},
): CanvasServiceView & { close: () => boolean } {
  let manager: ReturnType<typeof createWindowManager> | undefined,
    owner: CanvasUI | undefined,
    window: ReturnType<typeof createMachineWindow>,
    overview: ReturnType<typeof createLineOverview>;
  /** The machine shown; undefined is the whole line. */
  let shown: string | undefined,
    opened = "",
    /** The lane shown of another machine of the line. */
    looked = 0;
  const close = () => {
    if (owner?.phone && shown && window?.back()) return true;
    onClose();
    return true;
  };
  return {
    close,
    allowWalking: true,
    scroll: (delta, x, y) => manager?.scroll(delta, x, y) ?? false,
    draw(ui) {
      const state = read();
      if (!state) {
        close();
        return;
      }
      if (!manager || owner !== ui) {
        manager?.closeContextMenu();
        owner = ui;
        manager = createWindowManager(ui);
        const art = options.art?.(ui);
        window = createMachineWindow(ui, "factory-machine", { art });
        overview = createLineOverview(ui, "factory-line", { art });
      }
      if (opened !== state.machine) shown = opened = state.machine;
      const show = (id: string | undefined) => {
        shown = id;
        looked = 0;
        ui.invalidate();
      };
      const stop = state.line.stops.find(({ id }) => id === shown);
      const machine = stop?.kind === "machine" ? stop : undefined;
      const views = machine?.lanes ?? (machine ? [machine.view] : []);
      const own = shown === state.machine && !!state.pickLane;
      const lane = own
        ? Math.max(
            0,
            views.findIndex(({ id }) => id === state.lane),
          )
        : Math.min(looked, views.length - 1);
      const touch = ui.pointerType === "touch" || ui.width < 540;
      const room = { w: ui.width - 2 * EDGE, h: ui.height - TOP - EDGE };
      const size = machine
        ? machineWindowSize(machine.view, room.w, room.h)
        : lineWindowSize(room.w, room.h);
      const rect = {
        x: EDGE,
        y: TOP,
        w: Math.min(size.w, room.w),
        h: Math.min(size.h + TITLE_H, room.h),
      };
      if (!manager.isOpen("factory")) manager.open("factory", rect);
      manager.draw(
        [
          {
            id: "factory",
            look: "place",
            title: machine?.name ?? state.name,
            rect,
            minimumWidth: 320,
            minimizable: false,
            onClose: close,
            draw: ({ content }) => {
              if (machine)
                window.draw(
                  content,
                  views[lane]!,
                  {
                    // They belong to the machine the character stands at.
                    ...(shown === state.machine && state.actions),
                    showLine: () => show(undefined),
                  },
                  {
                    views,
                    shown: lane,
                    pick: (i) => {
                      if (own) state.pickLane!(views[i]!.id);
                      else looked = i;
                      ui.invalidate();
                    },
                  },
                );
              else overview.draw(content, state.line, { open: show });
              return content.h;
            },
          },
        ],
        { touch },
      );
      ui.wake(100);
    },
  };
}
