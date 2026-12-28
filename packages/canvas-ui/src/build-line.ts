/** Building a production line in a room of a ship (#699): the pieces, what the
 * plan costs, and why it cannot be built. The room itself is the drawing board,
 * so both panels keep to the edges. It shows what it is given. */
import { createSelect } from "./kit/choices/select";
import { drawSegmented } from "./kit/choices/toggles";
import { drawStepper } from "./glass-controls";
import { drawGlassMedia } from "./glass-media";
import { requestImage } from "./service-window";
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawInputHint, type InputHint } from "./kit/display/input-hint";
import { clampLines, drawText, nameLines, textWidth } from "./kit/display/text";
import { flex, type Rect } from "./layout";
import { drawPanelTitle } from "./machines/parts";
import type { CanvasServiceView } from "./ship-systems";
import { palette, type CanvasUI } from "./toolkit";

export interface BuildTool {
  readonly id: string;
  readonly group?: string;
  readonly family?: string;
  readonly picture?: string;
  readonly detail?: string;
  readonly hint?: string;
  readonly name: string;
  /** Its name where there is little room. */
  readonly short?: string;
  /** Its price, or what it does. */
  readonly text: string;
  /** Abbreviation for the narrow buttons only. Keep the full bill in the selection and tooltip. */
  readonly compactPrice?: string;
  readonly icon: KitIcon;
}
interface OrderChoice {
  options: readonly { value: string; label: string }[];
  value: string;
  change: (id: string) => void;
}
interface CraneOrder {
  crane: OrderChoice;
  from: OrderChoice;
  to: OrderChoice;
  keep: number;
  setKeep: (n: number) => void;
  on: boolean;
  setOn: (on: boolean) => void;
  canPause: boolean;
  disabled: boolean;
  canApply: boolean;
  apply: () => void;
}
export interface BuildLineState {
  readonly order?: CraneOrder;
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
  /** A belt is drawn from where it began to the pointer now. */
  readonly laying?: () => boolean;
  /** The level on which belts are laid, and the next one. */
  readonly level: {
    readonly name: string;
    readonly short?: string;
    readonly text: string;
    readonly next: () => void;
  };
  readonly turn: () => void;
  readonly clear: () => void;
  readonly build: () => void;
}

/** Keys that reach the room: turning, levels, taking away and walking. */
const SCENE_KEYS = new Set(
  "KeyR KeyF KeyX KeyW KeyA KeyS KeyD ArrowUp ArrowDown ArrowLeft ArrowRight".split(
    " ",
  ),
);
const HINTS: readonly (readonly [InputHint, string])[] = [
  [{ mouse: "left" }, "Place, or drag a belt"],
  ["R", "Turn"],
  ["F", "Level"],
  ["X", "Take away"],
  ["Esc", "Leave"],
];
/** On a controller a belt stays in the hand after the first press. */
const PAD_LAYING: typeof HINTS = [
  [{ pad: "ls" }, "Move the end"],
  [{ pad: "a" }, "Put it down"],
  ["F", "Level"],
  [{ pad: "b" }, "Stop"],
];

/** Where the panels go. On a small screen the pieces lie above the plan. The last
 * place of `list` is for the level. */
export function buildLineLayout(
  view: Rect,
  tools: number,
  grouped = false,
  machines = false,
  twoRows = false,
) {
  const extra = (twoRows ? 102 : grouped ? 42 : 0) + (machines ? 78 : 0);
  const edge = view.w < 600 ? 8 : 16;
  const places = tools + (machines ? 0 : 1);
  const singlePitch = Math.min(58, Math.floor((view.h - 360 - extra) / places));
  const cols = view.w >= 900 && (grouped || singlePitch < 44) ? 2 : 1;
  const wideRows = Math.ceil(places / cols);
  const pitchIn = (h: number) =>
    Math.min(58, Math.floor((h - extra) / wideRows));
  let pitch = pitchIn(view.h - 360);
  // Where the pieces do not fit above the bar, the bar goes beside them: over the middle
  // of the screen it would hide the very room in which one builds.
  const panelW = cols === 2 ? 372 : 286,
    besideW = view.w - panelW - 3 * edge,
    beside = pitch < 44 && besideW >= 560 && pitchIn(view.h - 244) >= 40;
  if (beside) pitch = pitchIn(view.h - 244);
  const wide = beside || (view.w >= 900 && pitch >= 44);
  const barW = Math.min(wide ? 700 : 720, beside ? besideW : view.w - 2 * edge);
  const stacked = barW < 560;
  // Names need room for a word: as many rows as that takes, up to half the screen.
  const most = Math.floor((view.h / 2 - (stacked ? 158 : 78)) / 46);
  const rows = Math.max(
    Math.ceil(places / Math.max(1, Math.floor((barW - 14) / 46))),
    Math.min(most, Math.ceil(places / Math.floor((barW - 14) / 84))),
  );
  const barH = wide ? 106 : (stacked ? 158 : 78) + 46 * rows + extra;
  const bar = {
    x: view.x + view.w - edge - barW,
    y: view.y + view.h - edge - barH,
    w: barW,
    h: barH,
  };
  if (!wide) bar.x = view.x + (view.w - barW) / 2;
  if (wide) {
    const w = panelW;
    if (beside) bar.x -= w + edge;
    const panel = {
      x: view.x + view.w - edge - w,
      y: view.y + 30,
      w,
      h: 58 + 22 + pitch * wideRows + 118 + extra,
    };
    const gap = 8;
    const colW = (w - 28 - (cols - 1) * gap) / cols;
    const list = Array.from({ length: places }, (_, i) => ({
      x: panel.x + 14 + (i % cols) * (colW + gap),
      y: panel.y + 80 + extra + pitch * Math.floor(i / cols),
      w: colW,
      h: pitch - 6,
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
  const row = { x: bar.x + 10, y: bar.y + 10 + extra, w: bar.w - 20, h: 40 };
  const across = Math.ceil(places / rows);
  const list = Array.from({ length: rows }, (_, i) =>
    flex({ ...row, y: row.y + 46 * i }, Array(across).fill(1), 6),
  )
    .flat()
    .slice(0, places);
  const buttons = flex(
    stacked
      ? { x: row.x, y: bar.y + bar.h - 50, w: row.w, h: 40 }
      : {
          x: bar.x + bar.w - 340,
          y: bar.y + bar.h - 56,
          w: 330,
          h: 42,
        },
    [1, 1.05, 1.05],
    6,
  );
  const text = {
    x: row.x,
    y: bar.y + 14 + extra + 46 * rows,
    w: stacked ? row.w : row.w - 342,
    h: stacked ? 86 : 60,
  };
  return { wide, stacked, panel: undefined, bar, list, buttons, text };
}

function orderFields(ui: CanvasUI) {
  return {
    ui,
    crane: createSelect(ui, "job-crane"),
    from: createSelect(ui, "job-from"),
    to: createSelect(ui, "job-to"),
  };
}

function drawGroups(
  ui: CanvasUI,
  row: Rect,
  state: BuildLineState,
  read: () => BuildLineState,
  groups: (string | undefined)[],
  tool?: BuildTool,
) {
  const split = groups.length > 4;
  const sizes = ["Small", "Medium", "Large", "XL"];
  const rows = split
    ? [
        groups.filter((g) => !sizes.includes(g ?? "")),
        groups.filter((g) => sizes.includes(g ?? "")),
      ]
    : [groups];
  rows.forEach((groupRow, j) => {
    const tabs = flex(
      { ...row, y: row.y + j * 50, h: split ? 46 : 36 },
      groupRow.map(() => 1),
      4,
    );
    groupRow.forEach((group, i) => {
      const choices = state.tools.filter((t) => t.group === group);
      const choice =
        choices.find((t) => t.family === tool?.family) ?? choices[0]!;
      const name = group ?? "Line",
        r = tabs[i]!,
        selected = group === tool?.group;
      const icon =
        group === "High"
          ? "crane"
          : group === "Job"
            ? "route"
            : group
              ? choice.icon
              : "grid";
      ui.button(
        "build-group-" + name,
        name,
        r,
        () => {
          const now = read();
          if (!now.pending && !selected) now.choose(choice.id);
        },
        {
          variant: "secondary",
          selected,
          disabled: state.pending,
          description: name,
          content: ({ offset }) => {
            const x = r.x + r.w / 2,
              y = r.y + offset;
            if (split)
              drawIcon(ui, { x: x - 10, y: y + 4, w: 20, h: 20 }, icon, {
                color: selected ? palette.text : palette.blue,
              });
            drawText(ui, name, x, y + (split ? 25 : 9), {
              align: "center",
              size: 13,
              least: 10,
              width: r.w - 4,
              color: selected ? palette.text : palette.muted,
            });
          },
        },
      );
    });
  });
}

function drawOrder(
  ui: CanvasUI,
  view: Rect,
  state: BuildLineState,
  read: () => BuildLineState,
  close: () => void,
  groups: (string | undefined)[],
  tool: BuildTool,
  fields: ReturnType<typeof orderFields>,
) {
  const job = state.order!,
    pending = state.pending;
  const wide = view.w >= 900,
    compact = view.h < 474;
  const w = Math.min(view.w - 16, 392),
    pitch = compact ? Math.min(39, Math.floor((view.h - 192) / 5)) : 50;
  const h = 58 + 102 + 32 + pitch * 5 + (compact ? 0 : 24);
  const frame = {
    x: view.x + view.w - w - (wide ? 16 : 8),
    y: view.y + (wide ? Math.min(30, view.h - h) : Math.max(0, view.h - h - 8)),
    w,
    h,
  };
  ui.windowFrame("build-line", "Crane job", frame, true, () => {}, close, {
    draggable: false,
    closeDisabled: pending,
  });
  const row = { x: frame.x + 14, y: frame.y + 56, w: w - 28, h: pitch - 6 };
  drawGroups(ui, row, state, read, groups, tool);
  row.y += 102;
  const color =
    state.tone === "problem"
      ? palette.gold
      : state.tone === "ok"
        ? palette.green
        : palette.blue;
  drawIcon(
    ui,
    { ...row, w: 20, h: 20 },
    state.tone === "problem" ? "warning" : "info",
    { color },
  );
  drawText(
    ui,
    pending ? "Sending order…" : state.status,
    row.x + 26,
    row.y + 1,
    { size: 15, least: 10, width: row.w - 26, color },
  );
  row.y += 30;
  const disabled = pending || job.disabled;
  const field = (text: string, color = palette.muted) => {
    drawText(ui, text, row.x, row.y + row.h / 2 - 8, { size: 13, color });
    const r = { ...row, x: row.x + 62, w: row.w - 62 };
    row.y += pitch;
    return r;
  };
  fields.crane.draw(field("CRANE"), {
    ...job.crane,
    label: "Crane",
    placeholder: "No crane here",
    disabled: pending || !job.crane.options.length,
  });
  fields.from.draw(field("FROM", palette.blue), {
    ...job.from,
    label: "From",
    placeholder: "Choose a container",
    disabled: disabled || !job.from.options.length,
  });
  fields.to.draw(field("TO", palette.gold), {
    ...job.to,
    label: "To",
    placeholder: !job.from.value
      ? "Choose a pickup first"
      : job.to.options.length
        ? "Container or machine input"
        : "No matching destination",
    disabled: disabled || !job.from.value || !job.to.options.length,
  });
  drawStepper(
    ui,
    "job-keep",
    field("KEEP"),
    job.keep,
    0,
    4294967295,
    job.setKeep,
    {
      label: "Keep at pickup",
      disabled,
      input: {
        value: String(job.keep),
        maxLength: 10,
        change: (v) => {
          if (/^\d*$/.test(v)) job.setKeep(Math.min(4294967295, Number(v)));
        },
      },
    },
  );
  if (!compact) {
    drawText(
      ui,
      "Leave this many of each product at pickup",
      row.x,
      row.y + 1,
      { size: 13, least: 11, width: row.w, color: palette.muted },
    );
    row.y += 24;
  }
  const [mode, apply] = flex(row, [1.55, 1], 8);
  drawSegmented(ui, "job-mode", mode!, {
    label: "Crane state",
    value: job.on ? "on" : "paused",
    change: (value) => job.setOn(value === "on"),
    options: [
      { value: "on", label: "On" },
      { value: "paused", label: "Paused", disabled: !job.canPause },
    ],
    disabled,
  });
  drawButton(ui, "job-apply", "Apply", apply!, job.apply, {
    variant: "primary",
    pending,
    disabled: disabled || !job.canApply,
  });
}

export function drawBuildLine(
  ui: CanvasUI,
  read: () => BuildLineState,
  close: () => void,
  view: Rect,
  fields?: ReturnType<typeof orderFields>,
) {
  const state = read();
  const { pending } = state;
  const tool = state.tools.find((t) => t.id === state.selected);
  const groups = [...new Set(state.tools.map((t) => t.group))];
  if (state.order && tool)
    return drawOrder(
      ui,
      view,
      state,
      read,
      close,
      groups,
      tool,
      fields ?? orderFields(ui),
    );
  const grouped = groups.length > 1;
  const tools = state.tools.filter((t) => t.group === tool?.group);
  const machines = !!tool?.group;
  const { wide, stacked, panel, bar, list, buttons, text } = buildLineLayout(
    view,
    tools.length,
    grouped,
    machines,
    groups.length > 4,
  );
  if (panel) {
    ui.windowFrame("build-line", "Build a line", panel, true, () => {}, close, {
      draggable: false,
      closeDisabled: pending,
    });
    drawPanelTitle(
      ui,
      { x: panel.x + 16, y: panel.y + 57, w: panel.w - 32, h: 0 },
      tool?.group === "High"
        ? "Cranes and walks"
        : machines
          ? "Machines"
          : "Pieces",
    );
    let y = list.at(-1)!.y + list.at(-1)!.h + 10;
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
  const picture = (source: string | undefined, rect: Rect) => {
    if (!source) return false;
    const image = requestImage(ui, source);
    if (!image.complete || !image.naturalWidth) return false;
    drawGlassMedia(ui, rect, { image });
    return true;
  };
  if (grouped) {
    const frame = panel ?? bar;
    const pad = panel ? 14 : 10;
    const row = {
      x: frame.x + pad,
      y: frame.y + (panel ? 80 : 10),
      w: frame.w - pad * 2,
      h: 36,
    };
    drawGroups(ui, row, state, read, groups, tool);
    if (tool?.group) {
      const y = row.y + (groups.length > 4 ? 102 : 42);
      picture(tool.picture, { x: row.x, y, w: 56, h: 56 });
      const width = row.w - 62;
      const lines = [tool.name, tool.detail, tool.text, tool.hint];
      lines.forEach((line, i) => {
        if (line)
          drawText(ui, line, i === 3 ? row.x : row.x + 62, y + i * 18 + 2, {
            size: i === 0 ? 14 : 13,
            least: 10,
            width: i === 3 ? row.w : width,
            name: i === 0,
            color:
              i === 0 ? palette.text : i === 1 ? palette.blue : palette.muted,
          });
      });
    }
  }
  const { level } = state;
  const entries = [
    ...tools.map((tool) => ({
      ...tool,
      button: "build-tool-" + tool.id,
      selected: tool.id === state.selected,
      press: (now: BuildLineState) => now.choose(tool.id),
    })),
    ...(machines
      ? []
      : [
          {
            ...level,
            picture: undefined,
            compactPrice: undefined,
            detail: undefined,
            hint: undefined,
            icon: "layers" as const,
            button: "build-level",
            selected: false,
            press: (now: BuildLineState) => now.level.next(),
          },
        ]),
  ];
  entries.forEach(
    (
      {
        button,
        name,
        short,
        text,
        compactPrice,
        icon,
        selected,
        press,
        picture: src,
        detail,
        hint,
      },
      i,
    ) => {
      const r = list[i]!;
      const run = () => {
        const now = read();
        if (!now.pending) press(now);
      };
      ui.button(button, name, r, run, {
        variant: "secondary",
        selected,
        disabled: pending,
        description: [name, text, detail, hint].filter(Boolean).join(". "),
        content: ({ offset }) => {
          const y = r.y + offset;
          const color = selected ? palette.text : palette.muted;
          if (!wide) {
            if (
              src &&
              r.w < 100 &&
              picture(src, { x: r.x + (r.w - 36) / 2, y: y + 2, w: 36, h: 36 })
            )
              return;
            const withIcon = r.w >= 96;
            if (
              withIcon &&
              !picture(src, { x: r.x + 3, y: y + 5, w: 30, h: 30 })
            )
              drawIcon(
                ui,
                { x: r.x + 9, y: y + r.h / 2 - 9, w: 18, h: 18 },
                icon,
                { color },
              );
            const w = r.w - (withIcon ? 39 : 10);
            const { lines, size } = nameLines(ui, short ?? name, w, 2, 13);
            lines.forEach((line, i) =>
              drawText(
                ui,
                line,
                r.x + (withIcon ? 33 : 5),
                y + r.h / 2 - 8 + (i - (lines.length - 1) / 2) * 14,
                { size, width: w },
              ),
            );
            return;
          }
          const middle = y + r.h / 2;
          const compact = r.w < 210;
          const iconSize = compact ? 20 : 26;
          const iconX = r.x + (compact ? 9 : 13);
          const textX = r.x + (compact ? 36 : 54);
          if (!picture(src, { x: r.x + 3, y: middle - 16, w: 32, h: 32 }))
            drawIcon(
              ui,
              { x: iconX, y: middle - iconSize / 2, w: iconSize, h: iconSize },
              icon,
              { color },
            );
          drawText(ui, compact ? (short ?? name) : name, textX, middle - 16, {
            name: true,
            size: compact ? 14 : 16,
            least: 11,
            width: r.x + r.w - textX - 8,
          });
          drawText(ui, compactPrice ?? text, textX, middle + 3, {
            size: compact ? 11 : 13,
            color: palette.muted,
            width: r.x + r.w - textX - 8,
          });
        },
      });
    },
  );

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
  const words = pending ? "Building…" : state.status;
  const room = text.w - 32;
  // Two smaller lines where one is too long, and three without the price.
  const one = textWidth(ui, words, 14, "label") <= room;
  const two = clampLines(ui, words, room, 2, 14, "label");
  const said = two.clipped ? clampLines(ui, words, room, 3, 13, "label") : two;
  if (one)
    drawText(ui, words, text.x + 32, text.y, {
      size: 18,
      least: 13,
      width: room,
    });
  else
    said.lines.forEach((line, i) =>
      drawText(ui, line, text.x + 32, text.y - 2 + i * 16, {
        size: two.clipped ? 13 : 14,
      }),
    );
  // Without the list of prices beside it, the bar says what the chosen piece costs.
  const cost = tool && `${tool.name}: ${tool.text}`;
  const { note } = state;
  if (one || !two.clipped)
    drawText(
      ui,
      wide ? state.price : state.price || cost || note,
      text.x + 32,
      text.y + (one ? 24 : 31),
      {
        size: one ? 14 : 13,
        least: 11,
        color: state.short ? palette.gold : palette.muted,
        width: room,
      },
    );
  // On a phone what the room has left finds a line of its own.
  const left = stacked && one && !state.price && !!cost && !!note;
  if (left)
    drawText(ui, note, text.x + 32, text.y + 42, {
      size: 12,
      least: 11,
      color: palette.muted,
      width: room,
    });
  if (!wide)
    clampLines(ui, state.metal, room, stacked && one ? 2 : 1, 12).lines.forEach(
      (line, i) =>
        drawText(
          ui,
          line,
          text.x + 32,
          text.y + (left ? 59 : one ? 44 : 47) + i * (left ? 14 : 16),
          { size: 12, color: palette.muted },
        ),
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
      // The word is worth more than its picture where both do not fit.
      icon: clear!.w >= 100 ? "undo" : undefined,
      disabled: pending || (wide && !state.planned),
      description: `${wide || state.planned ? "Clear" : "Leave"}. Take the whole plan back. Nothing is built yet.`,
    },
  );
  drawButton(ui, "build-commit", "Build", build!, press("build"), {
    variant: "primary",
    icon: "check",
    pending,
    disabled: pending || !state.canBuild,
    description: [state.status, state.price, state.metal]
      .filter(Boolean)
      .map((text) => text.replace(/\.$/, "") + ".")
      .join(" "),
  });
  if (!wide) return;
  let x = bar.x + 18;
  const hints =
    ui.inputModality === "gamepad" && state.laying?.() ? PAD_LAYING : HINTS;
  for (const [key, label] of hints) {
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
  let fields: ReturnType<typeof orderFields> | undefined;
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
      ui.sceneDraws = read().laying;
      if (ui.phone) return ui.phone.buildPage(ui, read, close);
      // The entry canvas can give way to the game canvas while this view stays open.
      if (fields?.ui !== ui) fields = orderFields(ui);
      drawBuildLine(
        ui,
        read,
        close,
        {
          x: 0,
          y: 0,
          w: ui.width,
          h: ui.height,
        },
        fields,
      );
    },
  };
}
