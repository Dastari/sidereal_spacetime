/** Sample ship, items, pictures and settings shared by the gallery pages. */
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { createDialog, drawSectionTitle } from "./dialog";
import type { ViewerImage } from "./lightbox";
import { alpha, colors, drawIcon, rule, textRight } from "./parts";
import type { SummaryCard } from "./popover";
import { drawTabs, drawVerticalTabs, type NavSection } from "./tabs";

type Shape = readonly (readonly [number, number])[];
const hull: Shape = [
  [0, -10],
  [1.6, -6],
  [2, -1],
  [8, 4],
  [8, 6],
  [2.4, 5],
  [1.8, 8],
  [0, 7.4],
];
/** A plan view of a small ship in lines, so samples need no image files. */
export function drawShip(
  ui: CanvasUI,
  r: Rect,
  options: { grid?: boolean; tone?: string; turn?: number } = {},
) {
  const c = ui.ctx;
  const tone = options.tone ?? colors.primary;
  c.save();
  c.fillStyle = colors.background;
  c.fillRect(r.x, r.y, r.w, r.h);
  if (options.grid !== false) {
    c.strokeStyle = alpha(colors.border, 0.18);
    c.lineWidth = 1;
    c.beginPath();
    const step = Math.max(10, r.h / 10);
    for (let x = r.x + step / 2; x < r.x + r.w; x += step) {
      c.moveTo(x, r.y);
      c.lineTo(x, r.y + r.h);
    }
    for (let y = r.y + step / 2; y < r.y + r.h; y += step) {
      c.moveTo(r.x, y);
      c.lineTo(r.x + r.w, y);
    }
    c.stroke();
  }
  c.translate(r.x + r.w / 2, r.y + r.h / 2);
  c.rotate(options.turn ?? 0);
  const k = Math.min(r.w / 21, r.h / 22);
  const path = (scale: number) => {
    c.beginPath();
    hull.forEach(([x, y], i) =>
      i ? c.lineTo(x * k * scale, y * k * scale) : c.moveTo(0, y * k * scale),
    );
    [...hull]
      .reverse()
      .forEach(([x, y]) => c.lineTo(-x * k * scale, y * k * scale));
    c.closePath();
  };
  path(1);
  c.fillStyle = alpha(tone, 0.13);
  c.fill();
  c.strokeStyle = tone;
  c.lineWidth = Math.max(1, k * 0.16);
  c.shadowColor = tone;
  c.shadowBlur = k * 0.7;
  c.stroke();
  c.shadowBlur = 0;
  path(0.62);
  c.strokeStyle = alpha(tone, 0.45);
  c.stroke();
  c.fillStyle = alpha(colors.warning, 0.85);
  for (const x of [-1.2, 0.5]) c.fillRect(x * k, 7.6 * k, 0.7 * k, 1.5 * k);
  c.fillStyle = alpha(tone, 0.6);
  c.fillRect(-0.5 * k, -5 * k, k, 2.2 * k);
  c.restore();
}

export const fighter: readonly ViewerImage[] = [
  {
    id: "plan",
    title: "Wren, plan",
    detail: "Hull survey, deck 1",
    width: 800,
    height: 600,
    media: { draw: (ui, r) => drawShip(ui, r) },
  },
  {
    id: "port",
    title: "Port damage",
    detail: "Two breached plates",
    width: 800,
    height: 600,
    media: {
      draw: (ui, r) =>
        drawShip(ui, r, { tone: colors.danger, turn: -Math.PI / 2 }),
    },
  },
  {
    id: "dock",
    title: "At berth 4",
    detail: "Orion Crest yard",
    width: 600,
    height: 800,
    media: {
      draw: (ui, r) => drawShip(ui, r, { tone: colors.success, turn: 0.5 }),
    },
  },
];

export const plates = {
  gun(ui: CanvasUI, r: Rect) {
    ui.ctx.fillStyle = colors.background;
    ui.ctx.fillRect(r.x, r.y, r.w, r.h);
    const s = Math.min(r.w, r.h) * 0.7;
    drawIcon(
      ui,
      { x: r.x + (r.w - s) / 2, y: r.y + (r.h - s) / 2, w: s, h: s },
      "guns",
      colors.primary,
    );
  },
  manifest: [
    ["Titanium plate", "64", "160 kg"],
    ["Raw ferrite", "120", "180 kg"],
    ["Cell pack", "3", "6 kg"],
    ["Coolant flask", "8", "16 kg"],
    ["Field medkit", "2", "3 kg"],
    ["Fuel line, 2 m", "11", "22 kg"],
    ["Thruster nozzle", "1", "25 kg"],
  ] as const,
};
export function inventoryRow(
  ui: CanvasUI,
  r: Rect,
  item: string,
  amount: string,
  note: string,
) {
  const wide = r.w > 220;
  ui.text(item, r.x, r.y + 9, 15, colors.text, r.w - (wide ? 130 : 44));
  if (wide) textRight(ui, note, r.x + r.w, r.y + 11, 13, colors.textMuted);
  const end = r.x + r.w - (wide ? 72 : 0);
  textRight(ui, amount, end, r.y + 9, 15, colors.primary);
  rule(ui, r.x, r.y + 35, r.w);
  return 36;
}

export const shipCard: SummaryCard = {
  title: "Wren",
  subtitle: "Light scout, 14 m",
  badge: "Yours",
  media: { draw: (ui, r) => drawShip(ui, r) },
  meters: [
    { label: "Hull", value: 312, max: 400, color: colors.success },
    { label: "Shield", value: 90, max: 220 },
    { label: "Fuel", value: 38, max: 50, unit: "t", color: colors.warning },
  ],
  rows: [
    { label: "Crew", value: "2 of 3" },
    { label: "Cargo", value: "412 / 600 kg" },
  ],
};

const sections: readonly NavSection[] = [
  {
    title: "Game",
    items: [
      { id: "display", label: "Display", icon: "maximise" },
      { id: "sound", label: "Sound", icon: "play" },
      { id: "controls", label: "Controls", icon: "gear", count: 2 },
    ],
  },
  {
    title: "Player",
    items: [
      { id: "account", label: "Account", icon: "lock" },
      { id: "alerts", label: "Alerts", icon: "warning", marker: "unsaved" },
    ],
  },
];

/** A complete settings dialog: vertical tabs that turn into a tab strip on a
 * phone, changes to keep or drop, and a fixed size between sections. */
export function createSettings(ui: CanvasUI, id: string) {
  const dialog = createDialog(ui, id);
  const fresh = () => ({
    scale: 0.5,
    glow: true,
    shake: false,
    names: true,
    master: 0.8,
    engines: 0.55,
    voices: 0.7,
    invert: false,
    hold: true,
    low: true,
    docking: false,
  });
  let saved = fresh(),
    now = fresh(),
    section = "display";
  type Flag = {
    [K in keyof typeof now]: (typeof now)[K] extends boolean ? K : never;
  }[keyof typeof now];
  type Level = Exclude<keyof typeof now, Flag>;
  const flag = (r: Rect, key: Flag, label: string) => {
    ui.toggle(
      `${id}-${key}`,
      label,
      now[key],
      { ...r, h: 38 },
      (v) => (now = { ...now, [key]: v }),
    );
    return 46;
  };
  const level = (r: Rect, key: Level, label: string) => {
    ui.slider(
      `${id}-${key}`,
      label,
      now[key],
      { ...r, h: 48 },
      (v) => (now = { ...now, [key]: v }),
    );
    return 60;
  };
  return {
    open: dialog.open,
    isOpen: dialog.isOpen,
    draw() {
      const changed = JSON.stringify(now) !== JSON.stringify(saved);
      dialog.draw({
        size: "lg",
        height: 520,
        flush: true,
        title: "Settings",
        icon: "gear",
        unsaved: changed && "Your changes to the settings are not saved.",
        onClose: () => (now = saved),
        actions: [
          {
            id: "reset",
            label: "Defaults",
            variant: "ghost",
            leading: true,
            stay: true,
            action: () => (now = fresh()),
          },
          {
            id: "save",
            label: "Save",
            disabled: !changed,
            stay: true,
            action: () => (saved = now),
          },
        ],
        draw: (r) => {
          const small = r.w < 480;
          const side = small ? 0 : 190;
          if (small)
            drawTabs(
              ui,
              `${id}-tab`,
              { x: r.x + 10, y: r.y + 4, w: r.w - 20, h: 40 },
              {
                items: sections.flatMap((s) => s.items),
                value: section,
                change: (v) => (section = v),
              },
            );
          else {
            drawVerticalTabs(
              ui,
              `${id}-tab`,
              { x: r.x + 10, y: r.y + 10, w: side - 10, h: r.h - 20 },
              {
                sections,
                value: section,
                change: (v) => (section = v),
              },
            );
            ui.ctx.fillStyle = alpha(colors.border, 0.5);
            ui.ctx.fillRect(r.x + side + 10, r.y + 8, 1, r.h - 16);
          }
          const body = {
            x: r.x + (small ? 16 : side + 30),
            y: r.y + (small ? 60 : 16),
            w: r.w - (small ? 32 : side + 50),
            h: 40,
          };
          let y = body.y;
          const row = () => ({ ...body, y });
          const title = (text: string) => {
            drawSectionTitle(ui, text, { ...body, y, h: 22 });
            y += 36;
          };
          if (section === "display") {
            title("Interface");
            y += level(row(), "scale", "Size");
            y += flag(row(), "glow", "Glow on active controls");
            y += flag(row(), "names", "Names above crew");
            y += 18;
            title("Camera");
            y += flag(row(), "shake", "Shake on impact");
          } else if (section === "sound") {
            title("Volume");
            y += level(row(), "master", "Everything");
            y += level(row(), "engines", "Engines");
            y += level(row(), "voices", "Voices");
          } else if (section === "controls") {
            title("Flight");
            y += flag(row(), "invert", "Invert pitch");
            y += flag(row(), "hold", "Hold to boost");
          } else if (section === "alerts") {
            title("Tell me when");
            y += flag(row(), "low", "Oxygen or fuel is low");
            y += flag(row(), "docking", "A ship docks nearby");
          } else {
            title("Account");
            ui.text(
              "Signed in with Dastari",
              body.x,
              y,
              15,
              colors.text,
              body.w,
            );
            ui.button(
              `${id}-out`,
              "Sign out",
              { ...body, y: y + 30, w: 130, h: 36 },
              () => {},
              { variant: "danger" },
            );
          }
          return r.h;
        },
      });
    },
  };
}
