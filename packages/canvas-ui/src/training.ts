import { createDiagnosticsUI } from "./diagnostics";
import { CanvasUI, palette } from "./toolkit";
import type { Rect } from "./layout";

export type TrainingChoice = { label: string; id: string };
type Group = { label: string; items: readonly TrainingChoice[] };
export function trainingGroups(
  items: readonly (TrainingChoice & { group: string })[],
) {
  const groups: Group[] = [];
  for (const key of new Set(items.map((o) => o.group))) {
    const row = items.filter((o) => o.group === key);
    for (let i = 0; i < row.length; i += 8)
      groups.push({
        label: key + (row.length > 8 ? " · " + (1 + i / 8) : ""),
        items: row.slice(i, i + 8),
      });
  }
  return groups;
}
export type TrainingState = {
  kit: readonly TrainingChoice[];
  groups: readonly Group[];
  lanes: readonly string[];
  lane: string;
  rate: number;
  selected: string;
  worn: string;
  combat: boolean;
  crouch: boolean;
  flashlight?: boolean;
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
  | "exit"
  | "use"
  | "reload"
  | "factory-speed"
  | "factory-power"
  | "factory-store"
  | "factory-restart";
type Choose = (action: TrainingAction, value?: string) => void;

export function drawTrainingSelectors(
  ui: CanvasUI,
  r: Rect,
  state: TrainingState,
  choose: Choose,
) {
  const gap = Math.min(38, (r.h + 4) / 7);
  const row = (i: number) => ({ x: r.x, y: r.y + i * gap, w: r.w, h: gap - 5 });
  ui.select(
    "practice-lane",
    "Start point",
    state.lanes,
    state.lane,
    row(0),
    (v) => choose("lane", v),
    { format: (v) => "Start · " + v },
  );
  const half = (r.w - 6) / 2;
  if (state.factory) {
    const { speed, powered, shut } = state.factory;
    ui.select(
      "factory-speed",
      "Factory speed",
      ["0", "1", "2", "4", "8"],
      String(speed),
      row(1),
      (v) => choose("factory-speed", v),
      { format: (v) => (v === "0" ? "Factory paused" : "Speed · " + v + "×") },
    );
    ui.button(
      "factory-power",
      powered ? "Cut power" : "Power on",
      row(2),
      () => choose("factory-power"),
      { selected: !powered },
    );
    ui.button(
      "factory-store",
      shut ? "Open goods store" : "Shut goods store",
      row(3),
      () => choose("factory-store"),
      { selected: shut },
    );
    ui.button("factory-restart", "Start again with empty belts", row(4), () =>
      choose("factory-restart"),
    );
    return;
  }
  ui.select(
    "practice-kit",
    "Held item",
    state.kit.map((i) => i.id),
    state.selected,
    row(1),
    (v) => choose("gear", v),
    { format: (v) => state.kit.find((i) => i.id === v)?.label ?? v },
  );
  const group =
    state.groups.find((g) => g.items.some((o) => o.id === state.worn)) ??
    state.groups[0];
  ui.select(
    "practice-category",
    "Outfit group",
    state.groups.map((g) => g.label),
    group.label,
    row(2),
    (v) => choose("wear", state.groups.find((g) => g.label === v)!.items[0].id),
    { format: (v) => "Outfits · " + v },
  );
  ui.select(
    "practice-outfit",
    "Outfit",
    group.items.map((o) => o.id),
    state.worn,
    row(3),
    (v) => choose("wear", v),
    { format: (v) => group.items.find((o) => o.id === v)?.label ?? v },
  );
  ui.select(
    "practice-speed",
    "Target speed",
    ["0", "0.5", "1", "1.5", "2"],
    String(state.rate),
    row(4),
    (v) => choose("speed", v),
    { format: (v) => (v === "0" ? "Targets paused" : "Targets · " + v + "×") },
  );
  for (const [i, action, label, selected] of [
    [0, "reset", "Reset targets", false],
    [1, "restock", "Restock", false],
    [2, "combat", "V · Combat", state.combat],
    [3, "crouch", "C · Crouch", state.crouch],
  ] as const)
    ui.button(
      "practice-" + action,
      label,
      { ...row(5 + Math.floor(i / 2)), x: r.x + (i % 2) * (half + 6), w: half },
      () => choose(action),
      { selected },
    );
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
    ui.text(
      "Couldn’t load the training station",
      x + 16,
      y + 18,
      18,
      palette.text,
      w - 32,
    );
    ui.button(
      "practice-retry",
      "Retry loading",
      { x: x + 16, y: y + 58, w: w - 32, h: 40 },
      retry,
      { variant: "primary" },
    );
  };
  ui.paint();
  return ui;
}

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
      "Training station. Escape opens practice settings. WASD moves. Shift sprints. E uses a display. F6 focuses controls.",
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
  let open = false;
  const toggle = () => {
    open = !open;
    stop();
    ui.invalidate();
  };
  ui.escape = toggle;
  const drawHud = () => {
    const state = read();
    const w = ui.width,
      h = ui.height;
    const compact = w < 860;
    const pad = 10;
    const right = w - pad;
    const titleWidth = Math.max(10, Math.min(328, w - 158));
    ui.modal = open;
    ui.panel({ x: pad, y: pad, w: titleWidth, h: 60 });
    ui.text(
      state.factory ? "Test factory" : "Training station",
      pad + 12,
      pad + 8,
      19,
      palette.text,
      titleWidth - 24,
    );
    ui.text(
      state.factory
        ? "Test only · Nothing is saved or kept"
        : "Local practice · Unsaved · F3 stats",
      pad + 12,
      pad + 33,
      14,
      palette.blue,
      titleWidth - 24,
    );
    ui.button(
      "practice-menu",
      open ? "Resume" : "Esc · Settings",
      { x: right - 128, y: pad, w: 128, h: 38 },
      toggle,
      { selected: open },
    );
    if (open) {
      const width = Math.min(303, w - 2 * pad);
      const box = {
        x: right - width,
        y: compact ? 76 : 56,
        w: width,
        h: Math.min(356, h - (compact ? 86 : 66)),
      };
      ui.panel(box, true);
      const inner = {
        x: box.x + 11,
        y: box.y + 11,
        w: box.w - 22,
        h: box.h - 22,
      };
      const bottom = inner.y + inner.h - 32;
      const controlsHeight = inner.h - 72;
      drawTrainingSelectors(ui, { ...inner, h: controlsHeight }, state, choose);
      if (state.flashlight !== undefined) {
        ui.button(
          "practice-light",
          "Off-hand flashlight",
          { x: inner.x, y: bottom - 37, w: inner.w, h: 31 },
          () => choose("flashlight"),
          { selected: state.flashlight },
        );
      } else {
        ui.text(
          "Shift sprint   ·   Wheel zoom   ·   E interact",
          inner.x,
          bottom - 26,
          13,
          palette.muted,
          inner.w,
        );
      }
      ui.button(
        "practice-exit",
        "Leave training",
        { x: inner.x, y: inner.y + inner.h - 32, w: inner.w, h: 32 },
        () => choose("exit"),
      );
      return;
    }
    if (!compact && !state.factory && state.targets.length) {
      const x = w / 2 - 89;
      ui.panel({ x, y: pad, w: 178, h: 56 });
      state.targets.forEach((hp, i) => {
        const left = x + 11 + i * 54;
        ui.text(
          "T" + (i + 1) + "  " + hp,
          left,
          pad + 10,
          13,
          palette.text,
          50,
        );
        ui.bar(
          { x: left, y: pad + 33, w: 46, h: 7 },
          hp / 100,
          hp ? palette.blue : palette.red,
        );
      });
    }
    const footer = Math.min(540, w - 2 * pad);
    const x = (w - footer) / 2,
      y = h - 80;
    ui.panel({ x, y, w: footer, h: 70 });
    ui.text(
      state.factory
        ? "Goods store  ·  " + (state.factory.made || "Empty")
        : state.status,
      x + 13,
      y + 10,
      16,
      palette.text,
      footer - 26,
    );
    ui.text(
      state.feedback ||
        (state.factory &&
          "WASD walk · Wheel zoom · Esc factory speed, power and store") ||
        state.nearby ||
        "WASD move · Shift sprint · C crouch · V combat · R reload · E use",
      x + 13,
      y + 37,
      14,
      palette.blue,
      footer - 26,
    );
    if (state.nearby)
      ui.button(
        "practice-use",
        state.nearby,
        { x, y: y - 44, w: footer, h: 36 },
        () => choose("use"),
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
    const width = Math.min(376, ui.width - 16);
    ui.panel({ x: 8, y: 8, w: width, h: 60 });
    ui.text("Wren · Offline test", 20, 14, 18, palette.text, width - 114);
    ui.text(message, 20, 39, 14, palette.blue, width - 114);
    ui.button(
      "profile-exit",
      failed ? "Retry" : "Exit",
      { x: width - 84, y: 20, w: 80, h: 36 },
      failed ? retry : exit,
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
      message = "Couldn’t load the Wren";
      ui.invalidate();
    },
    ready() {
      message = "Fixed deck view · F3 stats";
      panel.toggle();
    },
    dispose() {
      panel.dispose();
      ui.dispose();
    },
  };
}
