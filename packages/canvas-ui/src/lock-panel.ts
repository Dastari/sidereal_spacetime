import { drawPlate } from "./kit/display/hud";
import { drawButton } from "./kit/display/button";
import { drawSeparator, drawText, nameText } from "./kit/display/text";
import { local, scrollState, scrollView } from "./kit/overlays/parts";
import { palette, type CanvasUI } from "./toolkit";
import type { Rect } from "./layout";

interface Advice {
  action: string;
  enabled: boolean;
  detail: string;
  requirement: string;
  warning: string;
}
export interface LockPanel {
  target: string;
  label: string;
  status: string;
  actions: readonly string[];
  grade: number;
  advice?: readonly Advice[];
}
const words: Record<string, string> = {
  Bypass: "Manual",
  "Sign in": "Use computer",
};
const sections = [
  ["Access", "Sign in", "Open storage", "Use card", "Use code"],
  ["Bypass", "Bypass", "Automatic"],
  ["Force entry", "Cut"],
  ["Cards", "Copy card"],
  ["Staff", "Issue card", "Lock", "Unlock", "Repair"],
  [
    "Owner",
    "Open",
    "Guests",
    "Crew",
    "Owner",
    "Mark private",
    "Make public",
    "Fit lock",
  ],
  [
    "Controls",
    "Messages",
    "Open doors",
    "Lock doors",
    "Lights off",
    "Cameras off",
    "Write card",
    "Sign out",
  ],
  ["", "Pulse", "Stop"],
];

export const lockStatus = (panel: LockPanel) =>
  (panel.grade ? "Grade " + panel.grade + " · " : "") +
  (panel.status === "Automatic in progress"
    ? "Automatic bypass in progress"
    : panel.status);
export const lockScreen = (panel: LockPanel) =>
  panel.target + "/" + panel.actions.join("/");

/** Measure and paint the same wrapped rows. Only the server's offered actions can
 * produce hits. All missing items and consequences stay in the reading order. */
export function lockRows(
  ui: CanvasUI,
  area: Rect,
  panel: LockPanel,
  choose?: (action: string) => void,
  options: { phone?: boolean; pending?: boolean } = {},
): number {
  const { phone, pending } = options;
  // On a short, wide phone the whole bypass decision fits beside access.
  // Keep each method together with its equipment, cost and risks.
  if (phone && area.w >= 680 && panel.actions.includes("Bypass")) {
    const tools = (action: string) =>
      ["Bypass", "Automatic", "Cut"].includes(action);
    const left = panel.actions.filter((a) => !tools(a));
    if (left.length) {
      const w = (area.w - 24) / 2;
      return Math.max(
        lockRows(
          ui,
          { ...area, w },
          { ...panel, actions: left },
          choose,
          options,
        ),
        lockRows(
          ui,
          { ...area, x: area.x + w + 24, w },
          { ...panel, actions: panel.actions.filter(tools) },
          choose,
          options,
        ),
      );
    }
  }
  const { x, w } = area;
  const size = phone ? 16 : 15,
    line = size + 3;
  const buttonH = phone ? 48 : 36;
  const labelW = Math.min(132, Math.floor(w * 0.41));
  let y = area.y;
  function lines(text: string, width: number) {
    return text
      ? text.split("\n").flatMap((part) => ui.wrap(part, width, size))
      : [];
  }
  function note(text: string, color: string) {
    for (const value of lines(text, w)) {
      if (choose) drawText(ui, value, x, y, { size, color, width: w });
      y += line;
    }
  }
  for (const [heading, ...order] of sections) {
    const actions = order.filter((a) => panel.actions.includes(a));
    if (!actions.length) continue;
    if (heading) {
      if (choose) drawSeparator(ui, { x, y, w, h: 24 }, { label: heading });
      y += 24;
    }
    const bypass = heading === "Bypass";
    const shared = bypass && panel.advice?.find((a) => a.action === actions[0]);
    if (shared && shared.requirement) {
      const [equipment, ...conditions] = shared.requirement.split("\n");
      note(equipment, shared.enabled ? palette.green : palette.text);
      note(conditions.join("\n"), palette.muted);
      y += 3;
      note(shared.warning, palette.gold);
      y += 5;
    }
    for (const action of actions) {
      const advice = panel.advice?.find((a) => a.action === action);
      const enabled = advice?.enabled ?? true;
      const label = words[action] ?? action;
      if (action === "Pulse") {
        note("Press Pulse only on NOW.", palette.text);
        y += 6;
      }
      const detail = advice?.detail ?? "";
      const warning = bypass ? "" : (advice?.warning ?? "");
      const side = !!(detail || warning);
      const width = side ? labelW : w,
        textW = w - width - 10;
      const info = lines(detail, textW),
        risk = lines(warning, textW);
      const textH = (info.length + risk.length) * line;
      const height = Math.max(textH, enabled ? buttonH : phone ? 32 : 24);
      if (choose) {
        if (enabled) {
          drawButton(
            ui,
            "lock-" + panel.target + "-" + action,
            label,
            { x, y: y + (height - buttonH) / 2, w: width, h: buttonH },
            () => choose(action),
            {
              selected: action === "Pulse" && panel.status.startsWith("NOW"),
              disabled: pending,
              variant:
                action === "Sign in" || action === "Open storage"
                  ? "primary"
                  : "secondary",
              fontSize: phone ? 16 : 15,
              description: [label, advice?.requirement, detail, advice?.warning]
                .filter(Boolean)
                .join(". "),
            },
          );
        } else {
          drawText(ui, label, x + 4, y + (height - size) / 2, {
            size,
            color: palette.muted,
            width: width - 4,
          });
        }
        [...info, ...risk].forEach((value, i) =>
          drawText(
            ui,
            value,
            x + width + 10,
            y + (height - textH) / 2 + i * line,
            {
              width: textW,
              size,
              color:
                i >= info.length
                  ? palette.gold
                  : enabled
                    ? palette.text
                    : palette.muted,
            },
          ),
        );
      }
      y += height + (phone ? 7 : 5);
    }
  }
  if (!panel.actions.length && panel.grade)
    note("No controls available", palette.muted);
  return y - area.y;
}

const head = 58,
  pad = 12;
export function lockPanelHeight(ui: CanvasUI, panel: LockPanel, w: number) {
  return head + lockRows(ui, { x: 0, y: 0, w: w - pad * 2, h: 0 }, panel) + 9;
}
export function drawLockPanel(
  ui: CanvasUI,
  r: Rect,
  panel: LockPanel,
  choose: (action: string) => void,
) {
  drawPlate(ui, r, { accent: palette.gold });
  if (panel.grade)
    ui.button(
      "lock-close",
      "×",
      { x: r.x + r.w - 46, y: r.y + 8, w: 36, h: 36 },
      () => choose("Dismiss"),
    );
  drawText(ui, nameText(panel.label), r.x + pad, r.y + 10, {
    size: 18,
    width: r.w - 64,
    color: palette.text,
  });
  drawText(ui, lockStatus(panel), r.x + pad, r.y + 32, {
    size: 15,
    width: r.w - 64,
    color: panel.status.startsWith("NOW") ? palette.green : palette.gold,
  });
  const view = local(ui, "lock-rows", () => ({
    key: "",
    scroll: scrollState(),
  }));
  const key = lockScreen(panel);
  if (key !== view.key) {
    view.key = key;
    view.scroll = scrollState();
  }
  scrollView(
    ui,
    "lock-rows",
    { x: r.x + pad, y: r.y + head, w: r.w - pad * 2, h: r.h - head - 9 },
    view.scroll,
    (area) => lockRows(ui, area, panel, choose),
  );
}

export const lockPage: import("./kit/gallery-page").KitPage = {
  id: "locks",
  title: "Locks and security",
  create(ui) {
    const sample: LockPanel = {
      target: "sample",
      label: "Computer",
      grade: 2,
      status: "Locked",
      actions: ["Use card", "Use code", "Bypass", "Automatic", "Sign in"],
      advice: [
        {
          action: "Use card",
          enabled: false,
          detail: "Hold a matching key card",
          requirement: "",
          warning: "",
        },
        {
          action: "Use code",
          enabled: false,
          detail: "Learn today’s code",
          requirement: "",
          warning: "",
        },
        {
          action: "Sign in",
          enabled: true,
          detail: "Staff access",
          requirement: "",
          warning: "",
        },
        {
          action: "Bypass",
          enabled: true,
          detail: "3 pulses · 0.9 s each. Early or missed pulses end work.",
          requirement:
            "Bypass tool held · 24 uses left\nEngineering 0 · No perk required",
          warning: "Permitted · Noise may draw guards.",
        },
        {
          action: "Automatic",
          enabled: true,
          detail: "19.5 s · No pulses",
          requirement: "",
          warning: "",
        },
      ],
    };
    let panel = sample;
    return ({ area }) => {
      const w = Math.min(368, area.w);
      const h = Math.min(area.h, lockPanelHeight(ui, panel, w));
      drawLockPanel(ui, { ...area, w, h }, panel, (action) => {
        if (action === "Bypass")
          panel = {
            ...sample,
            status: "NOW · 1 / 3",
            actions: ["Pulse", "Stop"],
          };
        else if (action === "Sign in")
          panel = {
            ...sample,
            status: "Local controls",
            actions: ["Messages", "Open doors", "Lights off", "Sign out"],
          };
        else if (["Stop", "Sign out", "Dismiss"].includes(action))
          panel = sample;
        else panel = { ...sample, status: action, actions: ["Stop"] };
        ui.invalidate();
      });
      return h;
    };
  },
};
