/** Building a production line in a room of a ship (#699): the pieces, what the
 * plan costs, and why it cannot be built. The room itself is the drawing board,
 * so both panels keep to the edges. It shows what it is given. */
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawInputHint, type InputHint } from "./kit/display/input-hint";
import { clampLines, drawText } from "./kit/display/text";
import { flex, type Rect } from "./layout";
import { drawPanelTitle } from "./machines/parts";
import type { CanvasServiceView } from "./ship-systems";
import { palette, type CanvasUI } from "./toolkit";

export interface BuildTool {
  readonly id: string;
  readonly name: string;
  /** Its price, or what it does. */
  readonly text: string;
  readonly icon: KitIcon;
}
export interface BuildLineState {
  readonly tools: readonly BuildTool[];
  readonly selected: string;
  readonly choose: (id: string) => void;
  /** About the room: what fits into it. */
  readonly note: string;
  /** The plan in words, or what is wrong with it. */
  readonly status: string;
  readonly tone: "ok" | "problem" | "idle";
  /** What it costs and gives back. */
  readonly price: string;
  /** What there is to pay with: carried, and in the crates of the room. */
  readonly metal: string;
  /** More than the player carries. */
  readonly short?: boolean;
  readonly planned: boolean;
  /** Names the plan that is shown. */
  readonly plan: string;
  readonly canBuild: boolean;
  readonly pending: boolean;
  readonly turn: () => void;
  readonly clear: () => void;
  readonly build: () => void;
}

/** Keys that reach the room: turning, taking away and walking. */
const SCENE_KEYS = new Set(
  "KeyR KeyX KeyW KeyA KeyS KeyD ArrowUp ArrowDown ArrowLeft ArrowRight".split(
    " ",
  ),
);
const HINTS: readonly (readonly [InputHint, string])[] = [
  [{ mouse: "left" }, "Place, or drag a belt"],
  ["R", "Turn"],
  ["X", "Take away"],
  ["Esc", "Leave"],
];

/** Where the panels go. On a small screen the pieces lie above the plan. */
export function buildLineLayout(view: Rect, tools: number) {
  const edge = view.w < 600 ? 8 : 16;
  const wide = view.w >= 900 && view.h >= 120 + 58 * tools + 224;
  const barW = Math.min(wide ? 700 : 720, view.w - 2 * edge);
  const stacked = barW < 560;
  const barH = wide ? 106 : stacked ? 196 : 124;
  const bar = {
    x: view.x + view.w - edge - barW,
    y: view.y + view.h - edge - barH,
    w: barW,
    h: barH,
  };
  if (!wide) bar.x = view.x + (view.w - barW) / 2;
  if (wide) {
    const w = 286;
    const panel = {
      x: view.x + view.w - edge - w,
      y: view.y + 30,
      w,
      h: 58 + 22 + 58 * tools + 118,
    };
    const list = Array.from({ length: tools }, (_, i) => ({
      x: panel.x + 14,
      y: panel.y + 80 + 58 * i,
      w: w - 28,
      h: 52,
    }));
    const buttons = flex(
      { x: bar.x + bar.w - 348, y: bar.y + 14, w: 334, h: 42 },
      [1, 1, 1.15],
      8,
    );
    const text = {
      x: bar.x + 18,
      y: bar.y + 14,
      w: bar.w - 348 - 30,
      h: 44,
    };
    return { wide, stacked, panel, bar, list, buttons, text };
  }
  const row = { x: bar.x + 10, y: bar.y + 10, w: bar.w - 20, h: 40 };
  const list = flex(row, Array(tools).fill(1), 6);
  const buttons = flex(
    stacked
      ? { x: row.x, y: bar.y + bar.h - 50, w: row.w, h: 40 }
      : {
          x: bar.x + bar.w - 310,
          y: bar.y + bar.h - 56,
          w: 300,
          h: 42,
        },
    [1, 1, 1.15],
    6,
  );
  const text = {
    x: row.x,
    y: bar.y + 60,
    w: stacked ? row.w : row.w - 312,
    h: stacked ? 78 : 60,
  };
  return { wide, stacked, panel: undefined, bar, list, buttons, text };
}

export function drawBuildLine(
  ui: CanvasUI,
  read: () => BuildLineState,
  close: () => void,
  view: Rect,
) {
  const state = read();
  const { tools, pending } = state;
  const { wide, stacked, panel, bar, list, buttons, text } = buildLineLayout(
    view,
    tools.length,
  );
  if (panel) {
    ui.windowFrame("build-line", "Build a line", panel, true, () => {}, close, {
      draggable: false,
      closeDisabled: pending,
    });
    drawPanelTitle(
      ui,
      { x: panel.x + 16, y: panel.y + 57, w: panel.w - 32, h: 0 },
      "Pieces",
    );
    let y = list.at(-1)!.y + 62;
    for (const [text, most, color] of [
      [state.metal, 3, palette.text],
      [state.note, 3, palette.muted],
    ] as const) {
      const { lines } = clampLines(ui, text, panel.w - 32, most, 13);
      for (const line of lines) {
        drawText(ui, line, panel.x + 16, y, { size: 13, color });
        y += 17;
      }
      y += 4;
    }
  }
  drawPlate(ui, bar, { opacity: 0.94 });
  tools.forEach((tool, i) => {
    const r = list[i]!;
    const selected = tool.id === state.selected;
    const choose = () => {
      const now = read();
      if (!now.pending) now.choose(tool.id);
    };
    ui.button("build-tool-" + tool.id, tool.name, r, choose, {
      variant: "secondary",
      selected,
      disabled: pending,
      description: `${tool.name}. ${tool.text}`,
      content: ({ offset }) => {
        const y = r.y + offset;
        const color = selected ? palette.text : palette.muted;
        if (!wide) {
          const icon = r.w >= 96;
          if (icon)
            drawIcon(
              ui,
              { x: r.x + 9, y: y + r.h / 2 - 9, w: 18, h: 18 },
              tool.icon,
              {
                color,
              },
            );
          drawText(ui, tool.name, r.x + (icon ? 33 : 6), y + r.h / 2 - 8, {
            name: true,
            size: 14,
            least: 10,
            width: r.w - (icon ? 39 : 12),
          });
          return;
        }
        drawIcon(ui, { x: r.x + 13, y: y + 13, w: 26, h: 26 }, tool.icon, {
          color,
        });
        drawText(ui, tool.name, r.x + 54, y + 8, { name: true, size: 16 });
        drawText(ui, tool.text, r.x + 54, y + 29, {
          size: 13,
          color: palette.muted,
          width: r.w - 64,
        });
      },
    });
  });

  const problem = state.tone === "problem";
  const color = problem
    ? palette.gold
    : state.tone === "ok"
      ? palette.green
      : palette.blue;
  const mark: KitIcon = problem
    ? "warning"
    : state.tone === "ok"
      ? "check"
      : "info";
  drawIcon(ui, { x: text.x, y: text.y + 4, w: 22, h: 22 }, mark, { color });
  drawText(ui, pending ? "Building…" : state.status, text.x + 32, text.y, {
    size: 18,
    least: 13,
    width: text.w - 32,
  });
  drawText(
    ui,
    wide ? state.price : state.price || state.note,
    text.x + 32,
    text.y + 24,
    {
      size: 14,
      least: 11,
      color: state.short ? palette.gold : palette.muted,
      width: text.w - 32,
    },
  );
  if (!wide)
    clampLines(ui, state.metal, text.w - 32, stacked ? 2 : 1, 12).lines.forEach(
      (line, i) =>
        drawText(ui, line, text.x + 32, text.y + 44 + i * 16, {
          size: 12,
          color: palette.muted,
        }),
    );
  const [turn, clear, build] = buttons;
  const press = (what: "turn" | "clear" | "build") => () => {
    const now = read();
    if (now.pending) return;
    // Never pay for a plan that changed since it was drawn.
    if (what === "build" && (!now.canBuild || now.plan !== state.plan)) return;
    now[what]();
  };
  drawButton(ui, "build-turn", "Turn", turn!, press("turn"), {
    variant: "ghost",
    icon: "rotate-cw",
    disabled: pending,
  });
  drawButton(
    ui,
    "build-clear",
    wide || state.planned ? "Clear" : "Leave",
    clear!,
    wide || state.planned ? press("clear") : close,
    {
      icon: "undo",
      disabled: pending || (wide && !state.planned),
      description: "Take the whole plan back. Nothing is built yet.",
    },
  );
  drawButton(ui, "build-commit", "Build", build!, press("build"), {
    variant: "primary",
    icon: "check",
    pending,
    disabled: pending || !state.canBuild,
    description: `${state.status.replace(/\.$/, "")}. ${state.price}. ${state.metal}`,
  });
  if (!wide) return;
  let x = bar.x + 18;
  for (const [key, label] of HINTS) {
    x += drawInputHint(ui, x, bar.y + 72, key) + 7;
    x +=
      drawText(ui, label, x, bar.y + 76, { size: 14, color: palette.muted }) +
      20;
  }
}

export function createBuildLineView(
  read: () => BuildLineState,
  onClose: () => void,
): CanvasServiceView & { close: () => boolean } {
  const close = () => {
    if (!read().pending) onClose();
    return true;
  };
  return {
    close,
    allowWalking: true,
    scroll: () => false,
    draw(ui) {
      // The game's own shortcuts rest; the room takes the pointer and these keys.
      ui.modal = true;
      ui.allowScenePointer = true;
      ui.sceneKeyCodes = SCENE_KEYS;
      drawBuildLine(ui, read, close, {
        x: 0,
        y: 0,
        w: ui.width,
        h: ui.height,
      });
    },
  };
}
