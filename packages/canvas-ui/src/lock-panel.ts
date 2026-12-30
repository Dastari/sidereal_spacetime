import { drawActionRows, type ActionTipRow } from "./kit/overlays/action-tip";
import { drawFactList, factListHeight } from "./kit/data/facts";
import { builds } from "./later-builds";
import { loadBuilds } from "./control-builds";
import { uiTheme } from "@sidereal/ui/theme";
import { drawCircuit } from "./kit/display/circuit";
import { drawButton } from "./kit/display/button";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { alpha, drawText, nameText } from "./kit/display/text";
import { drawKeypad } from "./screens/keypad";
import { drawTransferSlot } from "./slot-grid";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import type { InventoryState } from "./inventory";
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
  theme?: ScreenTheme;
  faction?: string;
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
  "Sign in": "Use Terminal",
  Bypass: "Bypass",
  Automatic: "Auto bypass",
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
export interface ReaderOptions {
  phone?: boolean;
  interactKey?: string;
  embedded?: boolean;
  pending?: boolean;
  error?: string;
  inventory?: InventoryState;
  submit?: (action: "Use card" | "Use code", input: string) => void;
}
export interface AccessInspection {
  panel: LockPanel;
  options: ReaderOptions;
  choose: (action: string) => void;
}
const adviceFor = (p: LockPanel, action: string) =>
  p.advice?.find((a) => a.action === action);
const keypad = (p: LockPanel) => p.actions.includes("Use code");
const reader = (p: LockPanel) =>
  p.actions.includes("Use card") || p.actions.includes("Remove card");
const methods = (p: LockPanel) =>
  groups.flatMap(([, ...actions]) =>
    actions.filter(
      (a) => a !== "Use card" && a !== "Use code" && p.actions.includes(a),
    ),
  );
const readerHeight = 76;
function drawReader(
  ui: CanvasUI,
  r: Rect,
  p: LockPanel,
  choose: (a: string) => void,
  options: ReaderOptions,
) {
  const { x, w } = r,
    y = r.y + 9,
    inserted = p.actions.includes("Remove card");
  const { inventory, pending, submit } = options;
  const cards =
    inventory?.items.filter(
      (i) =>
        i.definitionId === "key-card" &&
        (i.equipmentSlot ||
          inventory.containers.some(
            (c) => c.id === i.containerId && c.carried,
          )),
    ) ?? [];
  const slot = { x, y, w: 54, h: 54 };
  const insert = (id: string) => {
    if (!inserted && !pending) submit?.("Use card", id);
  };
  const remove = () => {
    if (inserted && !pending) choose("Remove card");
  };
  drawTransferSlot(
    ui,
    slot,
    {
      id: "lock-reader",
      label: inserted ? "Take back key card" : "Insert key card",
      allow: ["key-card"],
      disabled: pending,
      receive: inserted || !submit ? undefined : (stack) => insert(stack.id),
      activate: inserted
        ? remove
        : cards.length === 1
          ? () => insert(cards[0].id)
          : undefined,
    },
    (box) =>
      drawIcon(ui, { x: box.x + 12, y: box.y + 12, w: 30, h: 30 }, "key", {
        color: inserted ? palette.green : palette.muted,
      }),
  );
  const count = Math.min(3, Math.max(1, Math.floor((w - 198) / 53)));
  const width = inserted
    ? 100
    : Math.min(
        cards.length,
        cards.length > count ? Math.max(count, 2) : count,
      ) * 53;
  const lineW = w - 72 - width;
  drawText(ui, inserted ? "Key card" : "Card reader", x + 66, y + 17, {
    size: 16,
    color: inserted ? palette.green : palette.text,
    width: lineW,
    least: 12,
  });
  if (inserted) {
    drawButton(
      ui,
      "lock-remove",
      "Eject",
      { x: x + w - 96, y: y + 3, w: 96, h: 48 },
      remove,
      { build: "flat", variant: "secondary", disabled: pending },
    );
  } else {
    const page = local(ui, "reader-cards", () => ({ offset: 0 }));
    if (page.offset >= cards.length) page.offset = 0;
    const many = cards.length > count,
      limit = many ? Math.max(1, count - 1) : count;
    const shown = cards.slice(page.offset, page.offset + limit);
    const start = x + w - (shown.length + (many ? 1 : 0)) * 53;
    shown.forEach((card, i) => {
      const box = { x: start + 53 * i, y: y + 3, w: 48, h: 48 };
      drawTransferSlot(
        ui,
        box,
        {
          id: "lock-card-" + card.id,
          label: "Key card " + (i + page.offset + 1),
          stack: card,
          draggable: true,
          disabled: pending,
          activate: () => insert(card.id),
        },
        () => {
          drawIcon(ui, { x: box.x + 8, y: box.y + 8, w: 24, h: 24 }, "key", {
            color: palette.blue,
          });
          drawText(ui, String(i + page.offset + 1), box.x + 32, box.y + 27, {
            size: 13,
            color: palette.text,
          });
        },
      );
    });
    if (many)
      drawButton(
        ui,
        "lock-next-card",
        "",
        { x: x + w - 51, y: y + 3, w: 48, h: 48 },
        () => {
          page.offset =
            page.offset + limit >= cards.length ? 0 : page.offset + limit;
          ui.invalidate();
        },
        { icon: "chevron-right", description: "More cards", build: "flat" },
      );
  }
  ui.ctx.fillStyle = alpha(palette.muted, 0.2);
  ui.ctx.fillRect(x, r.y + readerHeight - 1, w, 1);
}

export function terminalRows(p: LockPanel, key = "E"): ActionTipRow[] {
  const access = p.actions.includes("Sign in");
  const list = access
    ? ["Sign in", "Hack Terminal", "Bypass Security"]
    : p.actions.filter(
        (a) => !["Use code", "Use card", "Remove card"].includes(a),
      );
  return list
    .filter((a) => p.actions.includes(a))
    .map((id) => {
      const hint = adviceFor(p, id);
      return {
        id,
        key: id === "Sign in" ? key : undefined,
        label:
          id === "Hack Terminal"
            ? "Hack Terminal (Hacking 4)"
            : id === "Bypass Security"
              ? "Bypass Security (-1 Bypass Tool)"
              : (labels[id] ?? id),
        allowed: hint?.enabled ?? !access,
      };
    });
}
function terminalContent(
  ui: CanvasUI,
  r: Rect,
  p: LockPanel,
  options: ReaderOptions,
  choose?: (action: string) => void,
) {
  const facts = [{ label: "Faction", value: p.faction ?? "Unknown" }];
  const rows = terminalRows(p, options.interactKey);
  const row = options.phone || ui.pointerType === "touch" ? 48 : 34,
    gap = 6;
  const h =
    (choose ? drawFactList(ui, r, facts) : factListHeight(ui, r.w, facts)) + 8;
  if (!choose) return h + rows.length * (row + gap) - gap;
  return (
    h +
    drawActionRows(ui, "object-action", { ...r, y: r.y + h }, rows, {
      row,
      gap,
      outline: true,
      pending: options.pending,
      choose,
    })
  );
}

function content(
  ui: CanvasUI,
  r: Rect,
  p: LockPanel,
  actions: string[],
  options: ReaderOptions,
  choose?: (action: string) => void,
) {
  if (p.label === "Terminal") return terminalContent(ui, r, p, options, choose);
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
  const warning = adviceFor(p, "Use code")?.warning;
  if (warning) note(warning, palette.gold, "warning");
  const shared = actions.includes("Bypass")
    ? adviceFor(p, "Bypass")
    : actions.includes("Automatic")
      ? adviceFor(p, "Automatic")
      : undefined;
  function bypassNotes(shared: Advice) {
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
    if (shared && action === shared.action) bypassNotes(shared);
    const a = adviceFor(p, action),
      enabled = a?.enabled ?? true;
    const label = labels[action] ?? action;
    const detail = a?.detail ?? "";
    const riskText =
      shared && ["Bypass", "Automatic"].includes(action)
        ? ""
        : (a?.warning ?? "");
    const hasInfo = !!(detail || riskText);
    const buttonW = hasInfo ? Math.min(148, Math.floor(w * 0.41)) : w;
    const tw = w - buttonW - 14;
    const lines = (s: string) => (s ? ui.wrap(s, tw, size, "body") : []);
    const info = lines(detail),
      risk = lines(riskText);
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
const glassHeight = (p: LockPanel) =>
  keypad(p) ? 246 : p.actions.includes("Stop") ? 146 : 0;
export function lockPanelHeight(ui: CanvasUI, p: LockPanel, w: number) {
  if (!p.grade) return 50 + ui.wrap(p.status, w - 40, 15, "body").length * 19;
  return (
    (p.label === "Terminal" && keypad(p) ? 28 : 74) +
    glassHeight(p) +
    (reader(p) ? readerHeight : 0) +
    content(ui, { x: 0, y: 0, w: w - 40, h: 0 }, p, methods(p), {})
  );
}

export function drawLockPanel(
  ui: CanvasUI,
  r: Rect,
  p: LockPanel,
  choose: (action: string) => void,
  options: ReaderOptions = {},
) {
  if (!builds.control) loadBuilds();
  const view = local(ui, "lock-console", () => ({
    key: "",
    scroll: scrollState(),
    input: { digits: "" },
  }));
  const key =
    p.target +
    "/" +
    p.actions.join("/") +
    "/" +
    (adviceFor(p, "Use code")?.detail ?? "");
  if (view.key !== key) {
    view.key = key;
    view.input = { digits: "" };
    view.scroll = scrollState();
  }
  const actions = methods(p);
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
  const pad = phone || options.embedded ? 0 : Math.min(20, r.w * 0.05);
  const x = r.x + pad,
    w = r.w - pad * 2;
  const pulse = /^(NOW|Wait) · (\d+) \/ (\d+)$/.exec(p.status);
  const good =
    pulse?.[1] === "NOW" ||
    ["Released", "Ready to open", "Local controls", "Unlocked"].includes(
      p.status,
    );
  const tone = !p.grade ? palette.red : good ? palette.green : palette.gold;
  if (!phone && !options.embedded) {
    c.fillStyle = alpha(palette.blue, 0.34);
    c.fillRect(r.x, r.y, r.w, 1);
    c.fillStyle = palette.blue;
    c.fillRect(r.x, r.y, Math.min(64, r.w), 2);
  }
  const head = options.embedded ? (keypad(p) ? 0 : 32) : keypad(p) ? 54 : 62;
  const status = pulse
    ? "Pulse " + pulse[2] + " / " + pulse[3]
    : p.status === "Automatic in progress"
      ? "Automatic bypass in progress"
      : p.status;
  if (!options.embedded)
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
  if (!keypad(p))
    drawText(
      ui,
      "GRADE " +
        String(p.grade).padStart(2, "0") +
        "   /   " +
        status.toUpperCase(),
      x,
      r.y + (options.embedded ? 7 : 36),
      { size: 13, tracking: 1, width: w - 46, color: tone, least: 11 },
    );
  if (!options.embedded)
    drawButton(
      ui,
      phone ? "access-close" : "lock-close",
      "",
      { x: x + w - 44, y: r.y + 6, w: 44, h: 48 },
      () => choose("Dismiss"),
      { icon: "close", variant: "ghost", build: "flat", description: "Close" },
    );
  const split = w >= 640 && r.h < 520 && glassHeight(p) > 0;
  const left = split ? Math.floor(w * 0.485) : 0;
  const preview = (box: Rect) => {
    if (keypad(p)) {
      drawKeypad(ui, box, "lock-key", view.input, {
        grade: p.grade,
        status: p.status,
        theme: p.theme ?? "plain",
        pending: options.pending,
        hint: adviceFor(p, "Use code")?.enabled
          ? adviceFor(p, "Use code")?.detail
          : undefined,
        submit: (digits) => options.submit?.("Use code", digits),
      });
    } else if (p.actions.includes("Stop")) {
      drawCircuit(ui, box, {
        icon: "clock",
        tone,
        phase: pulse?.[1].toUpperCase(),
        step: pulse ? Number(pulse[2]) : undefined,
        total: pulse ? Number(pulse[3]) : undefined,
      });
    }
  };
  const start = r.y + head;
  const height = Math.max(1, r.h - head - 6);
  if (split)
    preview({ x, y: start, w: left - 14, h: Math.min(height, glassHeight(p)) });
  scrollView(
    ui,
    "lock-rows",
    { x: x + left, y: start, w: w - left, h: height },
    view.scroll,
    (area) => {
      let used = 0;
      if (!split && glassHeight(p)) {
        used = keypad(p)
          ? glassHeight(p)
          : Math.max(0, Math.min(glassHeight(p), height - 116));
        if (used > 35) preview({ ...area, h: used });
      }
      if (reader(p)) {
        drawReader(ui, { ...area, y: area.y + used }, p, choose, options);
        used += readerHeight;
      }
      return (
        used +
        content(ui, { ...area, y: area.y + used }, p, actions, options, choose)
      );
    },
  );
  c.restore();
}

export const lockPage: import("./kit/gallery-page").KitPage = {
  id: "locks",
  title: "Locks and security",
  create(ui) {
    const sample: LockPanel = {
      target: "sample",
      label: "Terminal",
      faction: "Riftjack",
      grade: 2,
      theme: "riftjack",
      status: "Locked",
      actions: [
        "Use card",
        "Use code",
        "Sign in",
        "Hack Terminal",
        "Bypass Security",
      ],
      advice: [
        {
          action: "Use code",
          enabled: true,
          detail: "038529",
          warning: "",
          requirement: "",
        },
      ],
    };
    let panel = sample;
    const inventory: InventoryState = {
      items: [
        {
          id: "sample-card",
          definitionId: "key-card",
          equipmentSlot: "hand",
          containerId: "",
          x: 0,
          y: 0,
          rotated: false,
        },
      ],
      containers: [],
      hotbar: [],
      carriedMassKg: 0,
      carryLimitKg: 20,
      revision: "1",
    };
    const accept = (action: string, input: string) => {
      if (action === "Use code" && input !== "038529") return;
      panel = {
        ...sample,
        advice: [
          {
            action: "Sign in",
            enabled: true,
            detail: "",
            warning: "",
            requirement: "",
          },
        ],
        status: "Ready to sign in",
        actions:
          action === "Use card"
            ? ["Remove card", "Sign in"]
            : ["Sign in", "Dismiss"],
      };
      ui.invalidate();
    };
    return ({ area }) => {
      const w = Math.min(504, area.w);
      const h = Math.min(area.h, lockPanelHeight(ui, panel, w));
      drawLockPanel(
        ui,
        { ...area, w, h },
        panel,
        (action) => {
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
          else if (
            ["Stop", "Sign out", "Dismiss", "Remove card"].includes(action)
          )
            panel = sample;
          else panel = { ...sample, status: action, actions: ["Stop"] };
          ui.invalidate();
        },
        { inventory, submit: accept },
      );
      return h;
    };
  },
};
