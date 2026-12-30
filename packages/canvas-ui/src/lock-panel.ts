import { builds } from "./later-builds";
import { loadBuilds } from "./control-builds";
import { uiTheme } from "@sidereal/ui/theme";
import { drawCircuit } from "./kit/display/circuit";
import { drawButton } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { alpha, drawText, nameText } from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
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
const groups = [
  ["Access", "Sign in", "Open storage", "Use card", "Use code"],
  ["Bypass", "Bypass", "Automatic", "Cut"],
  ["Cards", "Copy card", "Issue card", "Write card"],
  ["Staff", "Lock", "Unlock", "Repair"],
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
    "Sign out",
  ],
  ["Signal", "Pulse", "Stop"],
];
const labels: Record<string, string> = {
  "Sign in": "Use computer",
  Bypass: "Manual",
};
const icons: Record<string, KitIcon> = {
  "Sign in": "fingerprint",
  "Use card": "key",
  "Use code": "keyboard",
  Bypass: "scan",
  Automatic: "clock",
  Pulse: "bolt",
  Stop: "close",
  "Open storage": "cargo",
  Cut: "repair",
  "Copy card": "key",
  "Issue card": "key",
};
type Options = { phone?: boolean; pending?: boolean; error?: string };
function choices(panel: LockPanel) {
  return groups
    .map(([id, ...actions]) => ({
      id,
      label: id,
      actions: actions.filter((a) => panel.actions.includes(a)),
    }))
    .filter((g) => g.actions.length);
}
const adviceFor = (panel: LockPanel, action: string) =>
  panel.advice?.find((a) => a.action === action);
function viewFor(ui: CanvasUI, p: LockPanel) {
  const view = local(ui, "lock-console", () => ({
    key: "",
    tab: "",
    scroll: scrollState(),
  }));
  const sections = choices(p);
  const key = p.target + "/" + p.actions.join("/");
  if (view.key !== key) {
    view.key = key;
    view.scroll = scrollState();
    const ready = sections.find((g) =>
      g.actions.some((a) => adviceFor(p, a)?.enabled),
    );
    view.tab =
      adviceFor(p, "Bypass")?.enabled && p.actions.includes("Bypass")
        ? "Bypass"
        : (ready?.id ?? sections[0]?.id ?? "");
  }
  return {
    view,
    sections,
    actions: sections.find((g) => g.id === view.tab)?.actions ?? [],
  };
}

function content(
  ui: CanvasUI,
  r: Rect,
  p: LockPanel,
  actions: string[],
  options: Options,
  choose?: (action: string) => void,
) {
  const { x, w } = r,
    { phone, pending, error } = options;
  let y = r.y + 10;
  const height = phone ? 48 : 36;
  const size = phone ? 16 : 15;
  const c = ui.ctx;
  function note(value: string, color: string, icon?: KitIcon) {
    if (!value) return;
    const inset = icon ? 25 : 0;
    if (choose && icon)
      drawIcon(ui, { x, y: y + 1, w: 17, h: 17 }, icon, { color });
    for (const line of ui.wrap(value, w - inset, size, "body")) {
      if (choose)
        drawText(ui, line, x + inset, y, {
          size,
          color,
          width: w - inset,
          face: "body",
        });
      y += size + 5;
    }
    y += 4;
  }
  if (error) note(error, palette.red, "warning");
  const shared = actions.includes("Bypass")
    ? adviceFor(p, "Bypass")
    : actions.includes("Automatic")
      ? adviceFor(p, "Automatic")
      : undefined;
  if (shared) {
    const requirements = shared.requirement.split("\n");
    for (const line of requirements) {
      // Present the training explanation on demand with the method's accessible description.
      if (line === "Training speeds work, widens pulses and cuts noise.")
        continue;
      const skill = line.includes("Engineering");
      note(
        line,
        skill || line.startsWith("Stay close")
          ? palette.muted
          : shared.enabled
            ? palette.green
            : palette.text,
        skill ? "gear" : line.startsWith("Stay close") ? "bolt" : "key",
      );
    }
    if (shared.warning)
      note(
        shared.warning,
        shared.warning.includes("Illegal") ? palette.red : palette.gold,
        "warning",
      );
    y += 4;
  }
  if (actions.includes("Pulse")) {
    note("Press on NOW. Early or missed pulses fail.", palette.text);
    y += 6;
  }
  for (const action of actions) {
    const a = adviceFor(p, action),
      enabled = a?.enabled ?? true;
    const label = labels[action] ?? action;
    const detail = a?.detail ?? "";
    const warning =
      shared && ["Bypass", "Automatic"].includes(action)
        ? ""
        : (a?.warning ?? "");
    const hasInfo = !!(detail || warning);
    const buttonW = hasInfo ? Math.min(148, Math.floor(w * 0.41)) : w;
    const tw = w - buttonW - 14;
    const lines = (s: string) => (s ? ui.wrap(s, tw, size, "body") : []);
    const info = lines(detail),
      risk = lines(warning);
    const textH = (info.length + risk.length) * (size + 4);
    const h = Math.max(height, textH);
    const primary = ["Pulse", "Bypass", "Sign in", "Open storage"].includes(
      action,
    );
    const tone =
      action === "Pulse" && p.status.startsWith("NOW")
        ? palette.green
        : palette.blue;
    if (choose) {
      const rect = { x, y: y + (h - height) / 2, w: buttonW, h: height };
      if (enabled) {
        drawButton(
          ui,
          "lock-" + p.target + "-" + action,
          label,
          rect,
          () => choose(action),
          {
            icon: icons[action],
            disabled: pending,
            shape: "square",
            build: primary ? "fill" : "flat",
            variant:
              action === "Stop"
                ? "ghost"
                : tone === palette.green
                  ? "success"
                  : primary
                    ? "primary"
                    : "secondary",
            fontSize: size,
            description: [label, a?.requirement, detail, a?.warning]
              .filter(Boolean)
              .join(". "),
          },
        );
      } else {
        drawIcon(ui, { x: x + 4, y: y + h / 2 - 8, w: 16, h: 16 }, "lock", {
          color: palette.muted,
        });
        drawText(ui, label, x + 28, y + (h - size) / 2, {
          size,
          width: buttonW - 28,
          least: 12,
          color: palette.muted,
        });
      }
      [...info, ...risk].forEach((line, i) =>
        drawText(
          ui,
          line,
          x + buttonW + 14,
          y + (h - textH) / 2 + i * (size + 4),
          {
            width: tw,
            size,
            face: "body",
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
    y += h + 8;
    if (choose && action !== actions.at(-1)) {
      c.fillStyle = alpha(palette.muted, 0.16);
      c.fillRect(x, y, w, 1);
    }
    y += 8;
  }
  if (!p.actions.length && p.grade)
    note("No controls available", palette.muted);
  return y - r.y;
}
export function lockPanelHeight(ui: CanvasUI, p: LockPanel, w: number) {
  if (!p.grade) return 50 + ui.wrap(p.status, w - 40, 15, "body").length * 19;
  const { sections } = viewFor(ui, p);
  return (
    66 +
    146 +
    (sections.length > 1 ? 44 : 0) +
    Math.max(
      45,
      ...sections.map((g) =>
        content(ui, { x: 0, y: 0, w: w - 40, h: 0 }, p, g.actions, {}),
      ),
    ) +
    12
  );
}

export function drawLockPanel(
  ui: CanvasUI,
  r: Rect,
  p: LockPanel,
  choose: (action: string) => void,
  options: Options = {},
) {
  if (!builds.control) loadBuilds();
  const { view, sections, actions } = viewFor(ui, p);
  const { phone } = options;
  const c = ui.ctx,
    bounds = phone ? { x: 0, y: 0, w: ui.width, h: ui.height } : r;
  ui.panels.push(bounds);
  c.save();
  c.beginPath();
  c.rect(bounds.x, bounds.y, bounds.w, bounds.h);
  c.clip();
  c.fillStyle = alpha(uiTheme.colors.background, 0.975);
  c.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);
  const pad = phone ? 0 : Math.min(20, r.w * 0.05);
  const x = r.x + pad,
    w = r.w - pad * 2;
  const pulse = /^(NOW|Wait) · (\d+) \/ (\d+)$/.exec(p.status);
  const good =
    pulse?.[1] === "NOW" ||
    ["Released", "Ready to open", "Local controls", "Unlocked"].includes(
      p.status,
    );
  const tone = !p.grade ? palette.red : good ? palette.green : palette.gold;
  if (!phone) {
    c.fillStyle = alpha(palette.blue, 0.34);
    c.fillRect(r.x, r.y, r.w, 1);
    c.fillStyle = palette.blue;
    c.fillRect(r.x, r.y, Math.min(64, r.w), 2);
  }
  const head = 62;
  const status = pulse
    ? "Pulse " + pulse[2] + " / " + pulse[3]
    : p.status === "Automatic in progress"
      ? "Automatic bypass in progress"
      : p.status;
  drawText(ui, nameText(p.label), x, r.y + 9, {
    size: 21,
    tracking: 1.4,
    width: w - 50,
    color: palette.text,
    least: 14,
  });
  if (!p.grade) {
    ui.wrap(p.status, w, 15, "body").forEach((line, i) =>
      drawText(ui, line, x, r.y + 36 + i * 19, {
        size: 15,
        face: "body",
        color: tone,
        width: w,
      }),
    );
    c.restore();
    return;
  }
  drawText(
    ui,
    "GRADE " +
      String(p.grade).padStart(2, "0") +
      "   /   " +
      status.toUpperCase(),
    x,
    r.y + 36,
    { size: 13, tracking: 1, width: w - 46, color: tone, least: 11 },
  );
  drawButton(
    ui,
    phone ? "access-close" : "lock-close",
    "",
    { x: x + w - 44, y: r.y + 6, w: 44, h: 48 },
    () => choose("Dismiss"),
    { icon: "close", variant: "ghost", build: "flat", description: "Close" },
  );
  const split = w >= 640 && r.h < 500;
  const tabsH = sections.length > 1 ? (phone ? 48 : 44) : 0;
  const left = split ? Math.floor(w * 0.36) : 0;

  const instrument = split
    ? Math.min(204, r.h - head)
    : Math.max(
        0,
        Math.min(
          phone ? 204 : 146,
          r.h - head - tabsH - (actions.includes("Pulse") ? 162 : 120),
        ),
      );
  const bx = x + left,
    bw = w - left;
  if (instrument >= 36)
    drawCircuit(
      ui,
      { x, y: r.y + head, w: split ? left - 18 : w, h: instrument },
      {
        icon: good ? "unlock" : p.actions.includes("Stop") ? "clock" : "lock",
        tone,
        phase: pulse?.[1].toUpperCase(),
        step: pulse ? Number(pulse[2]) : undefined,
        total: pulse ? Number(pulse[3]) : undefined,
      },
    );
  const by = r.y + head + (split ? 0 : instrument);
  if (tabsH)
    drawTabs(
      ui,
      "lock-tab",
      { x: bx, y: by, w: bw, h: tabsH },
      {
        items: sections,
        value: view.tab,
        change: (id) => {
          view.tab = id;
          view.scroll = scrollState();
          ui.invalidate();
        },
      },
    );
  const body = { x: bx, y: by + tabsH, w: bw, h: r.y + r.h - by - tabsH - 6 };
  scrollView(ui, "lock-rows", body, view.scroll, (area) =>
    content(ui, area, p, actions, options, choose),
  );
  c.restore();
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
      const w = Math.min(504, area.w);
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
