/** Three directions for the system menu and the way to the windows (#3039), drawn with the kit
 * over the game interface. Sheets for a choice, no part of the game. */
import { drawTabs } from "../../packages/canvas-ui/src/kit/overlays/tabs";
import { drawVerticalTabs } from "../../packages/canvas-ui/src/kit/overlays/tabs";
import { drawSegmented } from "../../packages/canvas-ui/src/kit/choices/toggles";
import { drawSlider } from "../../packages/canvas-ui/src/kit/choices/sliders";
import {
  drawButton,
  drawIcon,
  drawIconButton,
  drawSectionHeading,
  drawText,
  iconPainter,
  type KitIcon,
} from "../../packages/canvas-ui/src/kit/display";
import {
  alpha,
  textWidth,
} from "../../packages/canvas-ui/src/kit/display/text";
import { drawInputHint } from "../../packages/canvas-ui/src/kit/display/input-hint";
import { onPicture } from "../../packages/canvas-ui/src/kit/display/hud";
import { drawSettingRow } from "../../packages/canvas-ui/src/kit/forms/settings";
import {
  thumbSign,
  thumbButton,
} from "../../packages/canvas-ui/src/kit/phone/thumb";
import { frame } from "../../packages/canvas-ui/src/kit/phone/frame";
import type { Rect } from "../../packages/canvas-ui/src/layout";
import { palette, type CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { uiTheme } from "@sidereal/ui/theme";

type Page =
  "Display" | "Graphics" | "Sound" | "Controls" | "Comfort" | "Account";
export interface Sheet {
  way: "A" | "B" | "C" | "";
  /** What is open: nothing, the settings, the ring, or a page of the book. */
  open: "" | "settings" | "ring" | "quests";
  page: Page;
  helm: boolean;
  pad: boolean;
  /** The settings belong to the player; "place" shows them in the colours of a faction. */
  dress: "own" | "place";
}
const PAGES: readonly [Page, KitIcon][] = [
  ["Display", "eye"],
  ["Graphics", "sliders"],
  ["Sound", "volume"],
  ["Controls", "keyboard"],
  ["Comfort", "user"],
  ["Account", "key"],
];
/** Every window, with its key and its button, in the order of use. */
const WINDOWS: readonly {
  id: string;
  label: string;
  icon: KitIcon;
  key: string;
  note: string;
  text?: string;
}[] = [
  {
    id: "quests",
    label: "Quests",
    icon: "task-list",
    key: "J",
    note: "What you took on, and what is next.",
    text: "1 ready",
  },
  {
    id: "map",
    label: "Map",
    icon: "star-map",
    key: "M",
    note: "The station you are on, or the system.",
  },
  {
    id: "inventory",
    label: "Inventory",
    icon: "backpack",
    key: "I",
    note: "What you carry.",
  },
  {
    id: "character",
    label: "Character",
    icon: "user",
    key: "U",
    note: "Gear, suit, wallet and looks.",
  },
  {
    id: "skills",
    label: "Skills",
    icon: "star",
    key: "K",
    note: "Level 8. Seven points to spend.",
    text: "+7",
  },
  {
    id: "ship",
    label: "Ship",
    icon: "ship",
    key: "Y",
    note: "Systems, cargo, crew and resupply.",
  },
  {
    id: "factions",
    label: "Factions",
    icon: "flag",
    key: "F",
    note: "Who is friend and who is at war.",
  },
];
const nothing = () => {};

interface Row {
  readonly head?: string;
  readonly label?: string;
  readonly note?: string;
  readonly slider?: [value: number, min: number, max: number];
  readonly choice?: [value: string, ...options: string[]];
  readonly on?: boolean;
  readonly press?: string;
  readonly key?: string;
  readonly changed?: boolean;
}
const ROWS: Record<Page, readonly Row[]> = {
  Display: [
    { head: "Picture" },
    { label: "Brightness", slider: [100, 50, 150] },
    { label: "Contrast", slider: [100, 50, 150] },
    { label: "Colour strength", slider: [115, 0, 200], changed: true },
    {
      label: "Frame limit",
      note: "Lower keeps the device cool.",
      choice: ["No limit", "No limit", "60", "90", "120"],
    },
    { head: "Interface" },
    {
      label: "Interface size",
      choice: ["100%", "75%", "100%", "125%", "150%"],
    },
    {
      label: "Window colours",
      note: "From the ship or station.",
      on: true,
    },
    { head: "In the world" },
    { label: "Loot labels", note: "Names over things on the floor.", on: true },
    {
      label: "Station chatter",
      note: "Remarks from people around you.",
      on: true,
    },
    {
      label: "Ideas and goals",
      note: "What to do next when you follow no quest.",
      on: true,
    },
  ],
  Graphics: [
    {
      label: "Quality",
      note: "Now 58 frames a second.",
      choice: ["High", "Low", "Medium", "High", "Ultra"],
    },
    {
      label: "Not sure?",
      note: "A short test picks one.",
      press: "Find the best",
    },
    { head: "Sharpness" },
    {
      label: "Resolution",
      note: "The world, not the words.",
      choice: ["100%", "50%", "75%", "100%", "150%"],
    },
    { label: "Smooth edges", choice: ["Full", "Off", "Simple", "Full"] },
    { head: "Light" },
    { label: "Shadows", choice: ["Full", "Off", "Low", "Medium", "Full"] },
    {
      label: "Lamps",
      note: "Lights that shine on what is near them.",
      choice: ["Many", "Few", "Some", "Many"],
    },
    { label: "Glow", on: true },
    { head: "Detail" },
    { label: "Fog and sky", choice: ["Full", "Simple", "Medium", "Full"] },
    {
      label: "Ships and stations",
      note: "How far away small parts are drawn.",
      choice: ["100%", "50%", "75%", "100%", "150%"],
    },
    { label: "People in full detail", choice: ["12", "4", "8", "12", "16"] },
    { label: "Screens and cameras", choice: ["Live", "Still", "Slow", "Live"] },
    { label: "Sparks and exhaust", on: true },
  ],
  Sound: [
    { label: "Sound", on: true },
    { label: "Everything", slider: [75, 0, 100] },
    { head: "Mix" },
    { label: "Music", slider: [85, 0, 100] },
    { label: "Engines and places", slider: [60, 0, 100] },
    {
      label: "Effects",
      note: "Steps, doors, tools and weapons.",
      slider: [95, 0, 100],
    },
    { label: "Buttons and notices", slider: [80, 0, 100] },
  ],
  Controls: [
    { label: "Show", choice: ["Keyboard", "Keyboard", "Gamepad", "Touch"] },
    {
      label: "Camera",
      note: "Back to the first zoom and angle.",
      press: "Reset camera",
    },
    { head: "Windows" },
    ...WINDOWS.map(({ label, key }) => ({ label, key })),
    { head: "On foot" },
    { label: "Use", key: "E" },
    { label: "Sprint", key: "Shift" },
    { label: "Weapon up or down", key: "V" },
  ],
  Comfort: [
    { head: "Movement and light" },
    { label: "Reduced motion", note: "The interface stands still.", on: false },
    {
      label: "Fewer flashes and shaking",
      note: "Lights stay on instead of flashing. The picture does not sway.",
      on: false,
    },
    {
      label: "Screen effects",
      note: "Frost, haze and interference over the picture.",
      slider: [100, 0, 100],
    },
    { head: "Hearing" },
    { label: "Ringing after blasts", on: true },
  ],
  Account: [
    { head: "Signed in as Rhea" },
    {
      label: "Character",
      note: "Back to your characters.",
      press: "Change character",
    },
    {
      label: "Move a character",
      note: "To another account.",
      press: "Transfer",
    },
    { label: "Leave", press: "Sign out" },
  ],
};
/** One thing in each row, its control always in the same column. */
function drawRows(ui: CanvasUI, r: Rect, rows: readonly Row[], wide: number) {
  let y = r.y;
  rows.forEach((row, i) => {
    if (row.head) {
      if (i) y += 16;
      y += drawSectionHeading(ui, { x: r.x, y, w: r.w, h: 18 }, row.head) + 4;
      return;
    }
    const id = "m88-" + row.label,
      label = row.label!;
    y += drawSettingRow(
      ui,
      id,
      { x: r.x, y, w: r.w },
      {
        label,
        description: row.note,
        reset: row.changed ? nothing : undefined,
        controlWidth: wide,
        control: (box) => {
          if (row.slider) {
            const [value, min, max] = row.slider;
            drawSlider(
              ui,
              id,
              {
                ...box,
                y: box.y + (box.h - (ui.phone ? 48 : 26)) / 2,
                w: box.w - 58,
              },
              {
                ...{
                  label,
                  value,
                  min,
                  max,
                  step: 1,
                  bare: true,
                  change: nothing,
                },
              },
            );
            drawText(
              ui,
              value + "%",
              box.x + box.w - 4,
              box.y + box.h / 2 - 8,
              { size: 15, align: "right" },
            );
          } else if (row.choice) {
            const [value, ...options] = row.choice;
            (ui.phone?.graphicChoices ?? drawSegmented)(ui, id, box, {
              ...{ label, value, change: nothing },
              options: options.map((o) => ({ value: o, label: o })),
            });
          } else if (row.press)
            drawButton(
              ui,
              id,
              row.press,
              { ...box, x: box.x + box.w - 180, w: 180 },
              nothing,
            );
          else if (row.key) {
            drawInputHint(
              ui,
              box.x + box.w - (row.key.length > 1 ? 114 : 96),
              box.y + (box.h - 24) / 2,
              row.key,
              { size: 24 },
            );
            drawText(ui, "Change", box.x + box.w - 4, box.y + box.h / 2 - 7, {
              size: 14,
              align: "right",
              color: palette.muted,
            });
          } else {
            const at = {
              x: box.x + box.w - 50,
              y: box.y + (box.h - 20) / 2,
              w: 42,
              h: 20,
            };
            ui.switchTrack(at, {
              on: !!row.on,
              tone: uiTheme.colors.primary,
              disabled: false,
              hovered: ui.hover === id,
            });
            drawText(ui, row.on ? "On" : "Off", at.x - 12, at.y + 2, {
              size: 15,
              align: "right",
              color: row.on ? palette.text : palette.muted,
            });
            ui.hits.push({ id, label, rect: box, action: nothing });
          }
        },
      },
    );
  });
  return y - r.y;
}
export function createMenuSheets(
  ui: CanvasUI,
  log: { paint(ui: CanvasUI, r: Rect): void },
) {
  const s: Sheet = {
    way: "",
    open: "",
    page: "Display",
    helm: false,
    pad: false,
    dress: "own",
  };
  /** Takes away what the game painted there, and its hits. */
  const wipe = (r: Rect) => {
    ui.ctx.clearRect(r.x, r.y, r.w, r.h);
    ui.hits = ui.hits.filter(
      (h) =>
        h.rect.x + h.rect.w < r.x ||
        h.rect.x > r.x + r.w ||
        h.rect.y + h.rect.h < r.y ||
        h.rect.y > r.y + r.h,
    );
  };
  const sheet = (r: Rect) => {
    const c = ui.ctx;
    ui.panels.push(r);
    c.fillStyle = alpha(
      uiTheme.panel.window || uiTheme.surface.raised,
      uiTheme.surface.windowOpacity,
    );
    c.fillRect(r.x, r.y, r.w, r.h);
  };
  const footer = (r: Rect) =>
    drawButton(
      ui,
      "m88-reset",
      "Reset " + s.page.toLowerCase(),
      { x: r.x, y: r.y, w: 190, h: 38 },
      nothing,
      { icon: "rotate-ccw", fontSize: 15 },
    );
  function sideSheet() {
    const w = Math.min(660, ui.width - 40),
      r = { x: ui.width - w, y: 0, w, h: ui.height },
      x = r.x + 28,
      room = w - 56;
    wipe(r);
    ui.dress(s.dress, () => {
      sheet(r);
      drawText(ui, "SETTINGS", x, 24, { size: 24, name: true });
      drawIconButton(
        ui,
        "m88-close",
        "close",
        "Close",
        { x: r.x + r.w - 58, y: 16, w: 40, h: 40 },
        nothing,
        { variant: "ghost" } as never,
      );
      drawTabs(ui, "m88", { x, y: 66, w: room, h: 40 }, {
        items: PAGES.map(([id]) => ({ id, label: id })),
        value: s.page,
        change: nothing,
      } as never);
      drawRows(ui, { x, y: 126, w: room, h: 0 }, ROWS[s.page], 290);
      if (s.page !== "Account") footer({ x, y: r.h - 58, w: room, h: 38 });
    });
  }
  /** B: the picture stays empty. A key that is held opens all windows round the middle. */
  function ring() {
    const cx = ui.width / 2,
      cy = ui.height / 2,
      c = ui.ctx,
      all = [
        ...WINDOWS,
        {
          id: "menu",
          label: "Settings",
          icon: "settings" as KitIcon,
          key: "Esc",
          note: "",
        },
      ],
      out = Math.min(236, ui.height * 0.42),
      into = out * 0.46,
      turn = (Math.PI * 2) / all.length;
    c.fillStyle = alpha(uiTheme.surface.scrim, 0.35);
    c.fillRect(0, 0, ui.width, ui.height);
    all.forEach((w, i) => {
      const mid = -Math.PI / 2 + i * turn,
        lit = i === 0;
      c.beginPath();
      c.arc(cx, cy, out, mid - turn / 2 + 0.018, mid + turn / 2 - 0.018);
      c.arc(cx, cy, into, mid + turn / 2 - 0.036, mid - turn / 2 + 0.036, true);
      c.closePath();
      c.fillStyle = lit
        ? alpha(palette.blue, 0.92)
        : alpha(uiTheme.surface.panelTop, 0.9);
      c.fill();
      const x = cx + Math.cos(mid) * (out + into) * 0.5,
        y = cy + Math.sin(mid) * (out + into) * 0.5,
        ink = lit ? uiTheme.surface.panelBottom : palette.text;
      drawIcon(ui, { x: x - 14, y: y - 32, w: 28, h: 28 }, w.icon, {
        color: lit ? ink : palette.blue,
      });
      drawText(ui, w.label, x, y + 1, {
        size: 15,
        align: "center",
        color: ink,
      });
      drawText(ui, w.key, x, y + 20, {
        size: 13,
        align: "center",
        color: lit ? ink : palette.muted,
      });
    });
    c.beginPath();
    c.arc(cx, cy, into - 8, 0, Math.PI * 2);
    c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.94);
    c.fill();
    drawText(ui, "QUESTS", cx, cy - 26, {
      size: 20,
      name: true,
      align: "center",
    });
    drawText(ui, "3 taken", cx, cy + 0, {
      size: 14,
      align: "center",
      color: palette.muted,
    });
    drawText(ui, "1 ready", cx, cy + 20, {
      size: 14,
      align: "center",
      color: palette.green,
    });
  }
  function columns() {
    const w = Math.min(1120, ui.width - 40),
      h = Math.min(760, ui.height - 40),
      r = { x: (ui.width - w) / 2, y: (ui.height - h) / 2, w, h },
      side = 190,
      tip = 250;
    ui.dress(s.dress, () => {
      sheet(r);
      drawText(ui, "SETTINGS", r.x + 28, r.y + 22, { size: 24, name: true });
      drawIconButton(
        ui,
        "m88-close",
        "close",
        "Close",
        { x: r.x + r.w - 54, y: r.y + 14, w: 40, h: 40 },
        nothing,
        { variant: "ghost" } as never,
      );
      drawVerticalTabs(
        ui,
        "m88",
        { x: r.x + 20, y: r.y + 70, w: side, h: 0 },
        {
          sections: [
            {
              items: PAGES.map(([id, icon]) => ({
                id,
                label: id,
                icon: iconPainter(icon),
              })),
            },
          ],
          value: s.page,
          change: nothing,
        },
      );
      const body = {
        x: r.x + 20 + side + 28,
        y: r.y + 70,
        w: w - side - tip - 100,
        h: 0,
      };
      drawRows(
        ui,
        body,
        ROWS[s.page].map((row) => ({ ...row, note: undefined })),
        280,
      );
      const x = body.x + body.w + 32;
      ui.ctx.fillStyle = alpha(uiTheme.surface.inset, 0.8);
      ui.ctx.fillRect(x, r.y + 70, r.x + r.w - 20 - x, h - 148);
      const chosen = ROWS[s.page].find((row) => row.changed || row.note)!;
      drawText(ui, chosen.label!, x + 16, r.y + 86, { size: 17 });
      ui.paragraph(
        s.page === "Display"
          ? "How strong colours are. 0% is grey. At 100% the game looks as it was made."
          : (chosen.note ?? ""),
        { x: x + 16, y: r.y + 114, w: r.x + r.w - 36 - x - 16, h: 200 },
        14,
      );
      footer({ x: body.x, y: r.y + h - 56, w: 200, h: 38 });
    });
  }
  /** C: the windows are pages of one book, with the settings as the last. */
  function book() {
    const w = Math.min(1500, ui.width - 80),
      y = 56,
      // The hotbar stays free.
      h = Math.min(880, ui.height - 136 - y),
      r = { x: (ui.width - w) / 2, y, w, h },
      all = [
        ...WINDOWS,
        {
          id: "settings",
          label: "Settings",
          icon: "settings" as KitIcon,
          key: "Esc",
          note: "",
        },
      ],
      each = (w - 150) / all.length;
    ui.dress(s.dress, () => {
      sheet(r);
      const c = ui.ctx;
      c.fillStyle = uiTheme.surface.inset;
      c.fillRect(r.x, r.y, r.w, 56);
      all.forEach((p, i) => {
        const box = { x: r.x + 46 + i * each, y: r.y, w: each, h: 56 },
          on = p.id === (s.open === "settings" ? "settings" : "quests"),
          words = textWidth(ui, p.label, 16),
          x = box.x + (each - words - 28 - 24) / 2;
        if (on) {
          c.fillStyle = alpha(
            uiTheme.panel.window || uiTheme.surface.raised,
            0.95,
          );
          c.fillRect(box.x, box.y, box.w, box.h);
          c.fillStyle = palette.blue;
          c.fillRect(box.x, box.y, box.w, 4);
        }
        drawIcon(ui, { x, y: r.y + 19, w: 20, h: 20 }, p.icon, {
          color: on ? palette.blue : palette.muted,
        });
        drawText(ui, p.label, x + 28, r.y + 20, {
          size: 16,
          color: on ? palette.text : palette.muted,
        });
        drawText(ui, p.key, x + 28 + words + 8, r.y + 23, {
          size: 12,
          color: palette.muted,
        });
        ui.hits.push({
          id: "book-" + p.id,
          label: p.label,
          rect: box,
          action: nothing,
        });
      });
      drawInputHint(
        ui,
        r.x + 12,
        r.y + 17,
        (s.pad ? { pad: "lb" } : "Q") as never,
        { size: 22 },
      );
      drawInputHint(
        ui,
        r.x + 50 + all.length * each,
        r.y + 17,
        (s.pad ? { pad: "rb" } : "E") as never,
        { size: 22 },
      );
      drawIconButton(
        ui,
        "m88-close",
        "close",
        "Close",
        { x: r.x + r.w - 48, y: r.y + 8, w: 40, h: 40 },
        nothing,
        { variant: "ghost" } as never,
      );
      const body = { x: r.x + 28, y: r.y + 76, w: w - 56, h: h - 96 };
      if (s.open === "quests") return log.paint(ui, body);
      drawTabs(
        ui,
        "m88",
        { x: body.x, y: body.y, w: Math.min(body.w, 760), h: 40 },
        {
          items: PAGES.map(([id]) => ({ id, label: id })),
          value: s.page,
          change: nothing,
        } as never,
      );
      // Two columns, broken where a group begins.
      const rows = ROWS[s.page],
        heads = rows.flatMap((row, i) => (row.head && i ? [i] : [])),
        cut = heads.find((i) => i >= rows.length / 2 - 1) ?? rows.length,
        half = (body.w - 60) / 2;
      drawRows(
        ui,
        { x: body.x, y: body.y + 62, w: half, h: 0 },
        rows.slice(0, cut),
        290,
      );
      drawRows(
        ui,
        { x: body.x + half + 60, y: body.y + 62, w: half, h: 0 },
        rows.slice(cut),
        290,
      );
      footer({ x: body.x, y: body.y + body.h - 38, w: 200, h: 38 });
    });
  }
  /** The phone: the same windows, reached with a thumb. */
  function phone() {
    const right = ui.width - 48;
    if (s.open === "settings") {
      const tall = ui.height > ui.width;
      ui.hits = [];
      ui.ctx.clearRect(0, 0, ui.width, ui.height);
      ui.dress(s.dress, () => {
        const r = frame(ui, { id: "m88", title: "Settings" } as never, nothing);
        const side = tall ? 0 : 164;
        PAGES.forEach(([id, icon], i) => {
          const w = tall ? (r.w - 10) / 3 : side,
            box = tall
              ? {
                  x: r.x + (i % 3) * (w + 5),
                  y: r.y + Math.floor(i / 3) * 53,
                  w,
                  h: 48,
                }
              : { x: r.x, y: r.y + i * 47, w, h: 44 };
          drawButton(ui, "m88-tab-" + id, id, box, nothing, {
            icon,
            align: "start",
            selected: id === s.page,
            fontSize: 16,
          } as never);
        });
        const at = {
          x: r.x + (tall ? 0 : side + 24),
          y: r.y + (tall ? 118 : 0),
          w: r.w - (tall ? 0 : side + 24),
          h: r.h,
        };
        ui.ctx.save();
        ui.ctx.beginPath();
        ui.ctx.rect(at.x, at.y, at.w, ui.height - at.y - 8);
        ui.ctx.clip();
        drawRows(ui, at, ROWS[s.page], 250);
        ui.ctx.restore();
      });
      return;
    }
    if (s.open === "ring") {
      // B: the thumb rests on Menu and slides to a window.
      const cx = right - 26,
        cy = 40,
        c = ui.ctx;
      ui.hits = [];
      c.clearRect(0, 0, ui.width, ui.height);
      c.fillStyle = alpha(uiTheme.surface.scrim, 0.45);
      c.fillRect(0, 0, ui.width, ui.height);
      const all = [
        ...WINDOWS,
        { id: "settings", label: "Settings", icon: "settings" as KitIcon },
      ];
      onPicture(ui, undefined, () => {
        all.forEach((w, i) => {
          const near = i < 3,
            turn = near
              ? Math.PI - (i * Math.PI) / 4
              : Math.PI - ((i - 3) * Math.PI) / 8,
            far = near ? 122 : 236;
          thumbButton(
            ui,
            "arc-" + w.id,
            w.label,
            w.icon,
            {
              x: cx + Math.cos(turn) * far - 30,
              y: cy + Math.sin(turn) * far - 26,
              w: 60,
              h: 66,
            },
            nothing,
            { selected: i === 0 },
          );
        });
        thumbSign(
          ui,
          "menu",
          "menu",
          "Menu",
          { x: cx - 24, y: cy - 24, w: 48, h: 48 },
          nothing,
        );
      });
      return;
    }
    if (s.open === "quests") {
      // C: the windows stand down the side, the settings last.
      ui.hits = [];
      ui.ctx.clearRect(0, 0, ui.width, ui.height);
      ui.dress(s.dress, () => {
        const r = frame(ui, { id: "m88", title: "Quests" } as never, nothing, {
            x: 72,
            y: 0,
            w: ui.width - 72,
            h: ui.height,
          }),
          all = [
            ...WINDOWS,
            { id: "settings", label: "Settings", icon: "settings" as KitIcon },
          ],
          each = (ui.height - 12) / all.length,
          c = ui.ctx;
        c.fillStyle = uiTheme.surface.inset;
        c.fillRect(0, 0, 84, ui.height);
        all.forEach((w, i) => {
          const y = 6 + i * each;
          if (!i) {
            c.fillStyle = alpha(palette.blue, 0.24);
            c.fillRect(0, y, 84, each);
            c.fillStyle = palette.blue;
            c.fillRect(80, y, 4, each);
          }
          drawIcon(
            ui,
            { x: 44, y: y + (each - 24) / 2, w: 24, h: 24 },
            w.icon,
            { color: i ? palette.muted : palette.blue },
          );
          ui.hits.push({
            id: "rail-" + w.id,
            label: w.label,
            rect: { x: 0, y, w: 84, h: each },
            action: nothing,
          });
        });
        log.paint(ui, r);
      });
      return;
    }
    // A: Quests beside Map and Menu.
    if (s.way === "A") {
      const map = ui.hits.find((h) => h.id === "map")?.rect;
      if (map)
        onPicture(ui, undefined, () => {
          const at = { ...map, x: map.x - 58 };
          wipe(at);
          thumbSign(ui, "quests", "task-list", "Quests", at, nothing);
          // One can be handed in.
          ui.ctx.fillStyle = palette.green;
          ui.ctx.beginPath();
          ui.ctx.arc(at.x + 40, at.y + 8, 6, 0, Math.PI * 2);
          ui.ctx.fill();
        });
    }
  }
  const draw = ui.draw;
  ui.draw = () => {
    draw();
    if (!s.way) return;
    if (ui.phone) return phone();
    if (s.way === "A") {
      if (s.open === "settings") sideSheet();
      return;
    }
    if (s.way === "B") {
      if (s.open === "ring") ring();
      if (s.open === "settings") columns();
    } else if (s.open) book();
  };
  return {
    state: s,
    set: (patch: Partial<Sheet>) => {
      Object.assign(s, patch);
      ui.invalidate();
    },
  };
}
