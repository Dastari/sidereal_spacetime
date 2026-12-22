import { createDiagnosticsUI } from "./diagnostics";
import { drawMeterBar } from "./kit/charts";
import { createCombobox, createSelect } from "./kit/choices/select";
import {
  choiceRowHeight,
  drawSegmented,
  drawSwitch,
} from "./kit/choices/toggles";
import { createScrollArea } from "./kit/data/scroll-area";
import {
  drawButton,
  drawHintRow,
  drawIconButton,
  drawPlate,
  drawText,
  iconPainter,
} from "./kit/display";
import { CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

export type TrainingChoice = { label: string; id: string };
/** `group` is a heading in the list. Searching finds the group name too. */
export type TrainingOutfit = TrainingChoice & { group: string };
export type TrainingState = {
  kit: readonly TrainingChoice[];
  outfits: readonly TrainingOutfit[];
  lanes: readonly string[];
  lane: string;
  rate: number;
  selected: string;
  worn: string;
  combat: boolean;
  crouch: boolean;
  /** Left out for an item that cannot be held with a light. */
  flashlight?: boolean;
  /** Whether the visor is open. Left out for a helmet without a visor. */
  visor?: boolean;
  feedback: string;
  status: string;
  nearby: string;
  targets: readonly number[];
  /** Set while the visitor stands in the test factory. */
  factory?: {
    speed: number;
    powered: boolean;
    shut: boolean;
    /** Finished goods, ready to show. */
    made: string;
  };
};
export type TrainingAction =
  | "lane"
  | "gear"
  | "wear"
  | "speed"
  | "reset"
  | "restock"
  | "combat"
  | "crouch"
  | "flashlight"
  | "visor"
  | "exit"
  | "use"
  | "reload"
  | "factory-speed"
  | "factory-power"
  | "factory-store"
  | "factory-restart";
type Choose = (action: TrainingAction, value?: string) => void;

const LABEL = 20;
const FIELD = 36;
const FACTORY_SPEEDS = ["0", "1", "2", "4", "8"];
const TARGET_SPEEDS = ["0", "0.5", "1", "1.5", "2"];
const pace = (value: string) => ({
  value,
  label: value === "0" ? "Off" : value + "×",
});

/** The practice settings. They change this visit only. */
export function createTrainingSettings(ui: CanvasUI, choose: Choose) {
  const lane = createSelect(ui, "practice-lane");
  const gear = createCombobox(ui, "practice-kit");
  const outfit = createCombobox(ui, "practice-outfit");
  // The list is searched on every key, so it is only built for a new wardrobe.
  let built: { from: TrainingState["outfits"]; options: Option[] } | undefined;
  type Option = {
    value: string;
    label: string;
    group: string;
    keywords: string;
  };
  const wardrobe = (outfits: TrainingState["outfits"]) =>
    (built?.from === outfits
      ? built
      : (built = {
          from: outfits,
          options: outfits.map((o) => ({
            value: o.id,
            label: o.label,
            group: o.group,
            keywords: o.group,
          })),
        })
    ).options;

  /** Returns the height used. */
  return (r: { x: number; y: number; w: number }, state: TrainingState) => {
    let y = r.y;
    const field = (label: string, draw: (at: Field) => void) => {
      drawText(ui, label, r.x, y, {
        size: 14,
        color: palette.muted,
        width: r.w,
      });
      const h = ui.pointerType === "touch" ? 44 : FIELD;
      draw({ x: r.x, y: y + LABEL, w: r.w, h });
      y += LABEL + h + 12;
    };
    type Field = { x: number; y: number; w: number; h: number };
    const row = (
      action: TrainingAction,
      id: string,
      label: string,
      on: boolean,
      reason?: string,
    ) => {
      const p = {
        label,
        on,
        disabled: !!reason,
        reason,
        change: () => choose(action),
      };
      drawSwitch(ui, id, { x: r.x - 8, y, w: r.w + 16, h: 0 }, p);
      y += choiceRowHeight(ui, p) + 2;
    };
    const pair = (buttons: readonly [TrainingAction, string, string][]) => {
      const w = (r.w - 8 * (buttons.length - 1)) / buttons.length;
      const h = ui.pointerType === "touch" ? 44 : FIELD;
      buttons.forEach(([action, id, label], i) =>
        drawButton(
          ui,
          id,
          label,
          { x: r.x + i * (w + 8), y, w, h },
          () => choose(action),
          { fontSize: 15 },
        ),
      );
      y += h + 14;
    };
    field("Place", (at) =>
      lane.draw(at, {
        label: "Place",
        options: state.lanes.map((value) => ({ value, label: value })),
        value: state.lane,
        change: (v) => choose("lane", v),
      }),
    );
    if (state.factory) {
      const { speed, powered, shut } = state.factory;
      field("Factory speed", (at) =>
        drawSegmented(ui, "factory-speed", at, {
          label: "Factory speed",
          options: FACTORY_SPEEDS.map(pace),
          value: String(speed),
          change: (v) => choose("factory-speed", v),
        }),
      );
      row("factory-power", "factory-power", "Power", powered);
      row("factory-store", "factory-store", "Goods store open", !shut);
      y += 10;
      pair([["factory-restart", "factory-restart", "Empty the belts"]]);
      return y - r.y;
    }
    field("Outfit", (at) =>
      outfit.draw(at, {
        label: "Outfit",
        placeholder: "Search outfits",
        options: wardrobe(state.outfits),
        value: state.worn,
        change: (v) => choose("wear", v),
      }),
    );
    field("Held item", (at) =>
      gear.draw(at, {
        label: "Held item",
        placeholder: "Search items",
        options: state.kit.map((i) => ({ value: i.id, label: i.label })),
        value: state.selected,
        change: (v) => choose("gear", v),
      }),
    );
    row("combat", "practice-combat", "Weapon raised", state.combat);
    row("crouch", "practice-crouch", "Crouch", state.crouch);
    row(
      "visor",
      "practice-visor",
      "Visor open",
      !!state.visor,
      state.visor === undefined ? "This outfit has no visor." : undefined,
    );
    if (state.flashlight !== undefined)
      row(
        "flashlight",
        "practice-light",
        "Flashlight in the other hand",
        state.flashlight,
      );
    y += 10;
    field("Target speed", (at) =>
      drawSegmented(ui, "practice-speed", at, {
        label: "Target speed",
        options: TARGET_SPEEDS.map(pace),
        value: String(state.rate),
        change: (v) => choose("speed", v),
      }),
    );
    pair([
      ["reset", "practice-reset", "Reset targets"],
      ["restock", "practice-restock", "Restock"],
    ]);
    return y - r.y;
  };
}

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

const WINDOW = "practice";
const hints = [
  { hint: ["W", "A", "S", "D"], label: "Move" },
  { hint: "Shift", label: "Sprint" },
  { hint: "C", label: "Crouch" },
  { hint: "V", label: "Weapon" },
  { hint: "R", label: "Reload" },
  { hint: "H", label: "Visor" },
];
export function createTrainingHud(
  canvas: HTMLCanvasElement,
  read: () => TrainingState,
  choose: Choose,
  stop: () => void,
  source: () =>
    | Pick<
        import("@sidereal/render/training-station").TrainingStation,
        "getDiagnostics" | "frameCapture"
      >
    | undefined,
) {
  const ui = new CanvasUI(canvas, undefined, {
    label:
      "Training station. Escape opens practice settings. WASD moves. Shift sprints. E uses a display. H moves the visor. F6 focuses controls.",
  });
  const diagnostics = createDiagnosticsUI(
    ui,
    (enabled) => source()?.getDiagnostics(enabled),
    {
      metricsOnly: true,
      get capture() {
        return source()?.frameCapture;
      },
    },
  );
  const manager = createWindowManager(ui);
  const page = createScrollArea(ui, "practice-page", { label: "settings" });
  const settings = createTrainingSettings(ui, choose);
  let open = false;
  const toggle = () => {
    open = !open;
    if (!open) manager.close(WINDOW);
    stop();
    ui.invalidate();
  };
  ui.escape = toggle;

  function drawSettings(state: TrainingState) {
    const w = Math.min(340, ui.width - 20);
    const rect = {
      x: ui.width - w - 10,
      y: ui.height < 480 ? 6 : 62,
      w,
      h: Math.min(660, ui.height - (ui.height < 480 ? 12 : 72)),
    };
    if (!manager.isOpen(WINDOW)) manager.open(WINDOW, rect);
    manager.draw([
      {
        id: WINDOW,
        title: "Practice settings",
        icon: iconPainter("settings"),
        rect,
        minimumWidth: 280,
        minimumHeight: 240,
        minimizable: false,
        onClose: () => {
          if (open) toggle();
        },
        draw: ({ viewport: v }) => {
          const foot = 46;
          page.draw(
            { ...v, h: v.h - foot },
            (view) =>
              settings({ x: view.x + 2, y: view.y, w: view.w - 10 }, state) + 4,
          );
          drawButton(
            ui,
            "practice-exit",
            "Leave training",
            { x: v.x, y: v.y + v.h - 36, w: v.w, h: 36 },
            () => choose("exit"),
            { icon: "sign-out", fontSize: 15 },
          );
        },
      },
    ]);
  }
  function drawTargets(state: TrainingState, x: number, y: number) {
    const each = 62,
      w = 20 + state.targets.length * each - 8;
    const left = x - w / 2;
    drawPlate(ui, { x: left, y, w, h: 48 }, { passive: true });
    state.targets.forEach((hp, i) => {
      const at = left + 10 + i * each;
      drawText(ui, `T${i + 1}`, at, y + 9, { size: 13, color: palette.muted });
      drawText(ui, String(hp), at + each - 8, y + 9, {
        size: 14,
        align: "right",
      });
      drawMeterBar(
        ui,
        { x: at, y: y + 31, w: each - 8, h: 6 },
        hp / 100,
        hp > 50 ? palette.blue : hp ? palette.gold : palette.red,
      );
    });
  }
  const drawHud = () => {
    const state = read();
    const w = ui.width,
      h = ui.height,
      pad = 10;
    ui.modal = open;
    const small = w < 620;
    const title = { x: pad, y: pad, w: Math.min(300, w - 74), h: 54 };
    drawPlate(ui, title);
    drawText(
      ui,
      state.factory ? "Test factory" : "Training station",
      title.x + 14,
      title.y + 8,
      { size: 18, width: title.w - 28 },
    );
    drawText(
      ui,
      "Practice only. Nothing is saved.",
      title.x + 14,
      title.y + 31,
      {
        size: 13,
        color: palette.muted,
        width: title.w - 28,
      },
    );
    if (small)
      drawIconButton(
        ui,
        "practice-menu",
        "settings",
        "Practice settings, Escape",
        { x: w - pad - 44, y: pad, w: 44, h: 44 },
        toggle,
        { variant: "secondary" },
      );
    else
      drawButton(
        ui,
        "practice-menu",
        "Settings",
        { x: w - pad - 128, y: pad, w: 128, h: 40 },
        toggle,
        { icon: "settings", fontSize: 15, selected: open },
      );
    if (open) return drawSettings(state);
    if (!state.factory && state.targets.length) {
      // Beside the name when there is room, under it when there is not.
      if (w >= 860) drawTargets(state, w / 2, pad);
      else if (h >= 480) drawTargets(state, w / 2, pad + title.h + 8);
    }
    const plate = { w: Math.min(620, w - 2 * pad), h: 66 };
    const x = (w - plate.w) / 2,
      y = h - plate.h - pad;
    drawPlate(ui, { x, y, ...plate });
    drawText(
      ui,
      state.factory
        ? "Goods store  ·  " + (state.factory.made || "Empty")
        : state.status,
      x + 14,
      y + 10,
      { size: 16, width: plate.w - 28 },
    );
    if (state.feedback)
      drawText(ui, state.feedback, x + 14, y + 37, {
        size: 14,
        color: palette.blue,
        width: plate.w - 28,
      });
    else
      drawHintRow(
        ui,
        { x: x + 14, y: y + 34, w: plate.w - 28, h: 24 },
        state.factory ? hints.slice(0, 2) : hints,
        { size: 20 },
      );
    if (state.nearby)
      drawButton(
        ui,
        "practice-use",
        state.nearby,
        { x: x + plate.w / 2 - 150, y: y - 48, w: 300, h: 40 },
        () => choose("use"),
        { fontSize: 15 },
      );
  };
  ui.draw = () => {
    drawHud();
    if (!open) diagnostics.draw();
  };
  ui.paint();
  return Object.assign(ui, { diagnostics });
}

type ProfileWorld = Pick<
  Awaited<ReturnType<typeof import("@sidereal/render").createWorld>>,
  | "getDiagnostics"
  | "frameCapture"
  | "toggleDebugFeature"
  | "resetDebugFeatures"
  | "setRenderQuality"
>;
export function createWrenProfileHud(
  canvas: HTMLCanvasElement,
  source: () => ProfileWorld | undefined,
  exit: () => void,
  retry: () => void,
) {
  const ui = new CanvasUI(canvas, undefined, {
    label: "Wren performance test. F3 toggles diagnostics.",
  });
  let message = "Loading ship…",
    failed = false;
  const panel = createDiagnosticsUI(
    ui,
    (enabled) => source()?.getDiagnostics(enabled),
    {
      get capture() {
        return source()?.frameCapture;
      },
      toggle: (key) => source()?.toggleDebugFeature(key),
      reset: () => source()?.resetDebugFeatures(),
      quality: (patch) => source()?.setRenderQuality(patch),
    },
  );
  ui.shortcut = (code) => {
    if (code !== "F3" || !source()) return false;
    panel.toggle();
    return true;
  };
  ui.scroll = (delta, x, y) => panel.scroll(delta, x, y);
  ui.draw = () => {
    const width = Math.min(396, ui.width - 16);
    drawPlate(ui, { x: 8, y: 8, w: width, h: 58 });
    drawText(ui, "Wren · Offline test", 22, 16, {
      size: 18,
      width: width - 120,
    });
    drawText(ui, message, 22, 40, {
      size: 13,
      color: failed ? palette.red : palette.muted,
      width: width - 120,
    });
    drawButton(
      ui,
      "profile-exit",
      failed ? "Retry" : "Exit",
      { x: width - 86, y: 19, w: 80, h: 36 },
      failed ? retry : exit,
      { fontSize: 15 },
    );
    panel.draw();
  };
  ui.paint();
  return {
    status(text: string) {
      message = text;
      ui.invalidate();
    },
    failed() {
      failed = true;
      message = "The Wren did not load";
      ui.invalidate();
    },
    ready() {
      message = "Fixed deck view. F3 shows the readings.";
      panel.toggle();
    },
    dispose() {
      panel.dispose();
      ui.dispose();
    },
  };
}
