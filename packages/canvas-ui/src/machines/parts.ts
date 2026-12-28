/** Pieces every machine window shares, including the repair fabricator. */
import { themed, uiTheme } from "@sidereal/ui/theme";
import type { Facility } from "@sidereal/content/industry-core";
import { drawGlassMedia, type GlassMediaSource } from "../glass-media";
import { drawStackBadge } from "../inventory-controls";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { drawMeterBar } from "../kit/charts/meters";
import { buttonWidth, drawButton } from "../kit/display/button";
import { drawSurface } from "../kit/display/card";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { controlHeight, inset, place } from "../kit/display/layout";
import {
  alpha,
  chamfer,
  clampLines,
  drawText,
  textWidth,
  toneColor,
  type KitTone,
} from "../kit/display/text";
import { number } from "./status";
import type { MachineItem, MachineService, MachineView } from "./view";

/** Pictures the host has. A missing one falls back to a kit glyph. */
export interface MachineArt {
  readonly machine?: (v: MachineView) => GlassMediaSource | undefined;
  readonly item?: (id: string) => GlassMediaSource | undefined;
}

export const FACILITY_ICONS: Readonly<Record<Facility, KitIcon>> = {
  extractor: "mining",
  smelter: "smelter",
  chemical_refinery: "flask",
  polymer_plant: "layers",
  composite_fabricator: "layers",
  advanced_alloy_forge: "hammer",
  biotech_vat: "flask",
  capital_forge: "hammer",
  drydock: "ship",
  fabricator_sm: "fabricator",
  fabricator_md: "fabricator",
  fabricator_lg: "fabricator",
  recycler: "recycle",
};
export function itemIcon(item: Pick<MachineItem, "id" | "via">): KitIcon {
  if (item.via === "liquid") return "droplet";
  if (item.via === "gas") return "gas-cylinder";
  if (item.via === "gantry") return "crate";
  if (
    /ore$|scrap|crystal|quartz|shale|silica|bauxite|rock|ice$|concentrate|sulfur|salt/.test(
      item.id,
    )
  )
    return "ore";
  if (
    /ingot|cathode|steel|alloy|metal$|bar$|sponge|nickel$|alnico|nichrome|duralumin/.test(
      item.id,
    )
  )
    return "ingot";
  return "package";
}

/** An item's picture, or the glyph of its kind. */
export function drawItemArt(
  ui: CanvasUI,
  r: Rect,
  item: Pick<MachineItem, "id" | "via">,
  art: MachineArt,
  dim = false,
) {
  const media = art.item?.(item.id);
  const c = ui.ctx;
  c.save();
  if (dim) c.globalAlpha *= 0.4;
  if (media) drawGlassMedia(ui, r, media);
  else {
    const size = Math.min(r.w, r.h) * 0.62;
    drawIcon(ui, place(r, size, size), itemIcon(item), {
      color: palette.muted,
    });
  }
  c.restore();
}
export function drawItemTile(
  ui: CanvasUI,
  r: Rect,
  item: Pick<MachineItem, "id" | "via">,
  art: MachineArt,
  options: { readonly count?: number; readonly dim?: boolean } = {},
) {
  drawSurface(ui, r, { kind: "inset", cut: 6 });
  drawItemArt(ui, inset(r, 4), item, art, options.dim);
  drawStackBadge(ui, r, options.count);
}

/** The machine on a faint pool of light, so it stands in the window. */
export function drawMachineArt(
  ui: CanvasUI,
  r: Rect,
  v: MachineView,
  art: MachineArt,
) {
  const c = ui.ctx;
  const live = v.state === "working";
  const x = r.x + r.w / 2,
    y = r.y + r.h * 0.6,
    radius = Math.min(r.w, r.h * 1.5) / 2;
  if (radius < 8) return;
  c.save();
  c.translate(x, y);
  c.scale(1, 0.62);
  const pool = c.createRadialGradient(0, 0, 0, 0, 0, radius);
  pool.addColorStop(0, alpha(uiTheme.colors.glow, live ? 0.3 : 0.15));
  pool.addColorStop(1, alpha(uiTheme.colors.glow, 0));
  c.fillStyle = pool;
  c.beginPath();
  c.arc(0, 0, radius, 0, Math.PI * 2);
  c.fill();
  c.restore();
  const media = art.machine?.(v);
  c.save();
  // Darkened, not see-through: the belts run in under the picture.
  if (v.state === "off" || v.state === "locked")
    c.filter = "brightness(0.5) saturate(0.6)";
  if (media) drawGlassMedia(ui, r, media);
  else {
    const size = Math.min(r.w, r.h) * 0.6;
    drawIcon(ui, place(r, size, size), FACILITY_ICONS[v.facility], {
      color: live ? palette.blue : palette.muted,
    });
  }
  c.restore();
}

export interface StripAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: KitIcon;
  readonly disabled?: boolean;
  readonly run: () => void;
  readonly variant?: "primary" | "secondary";
}
export interface StateStripProps {
  readonly icon: KitIcon;
  readonly tone: KitTone;
  readonly title: string;
  readonly text?: string;
  /** Large reading at the end, such as the time left. */
  readonly value?: string;
  readonly progress?: number;
  readonly pending?: boolean;
  readonly action?: StripAction;
}
/** What the machine is doing, or why it stopped and what to do. One place for
 * every state, so nothing moves when the state changes. Returns its height. */
export function drawStateStrip(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: StateStripProps,
  minimum = 68,
) {
  const color = toneColor(p.tone);
  const mark = 24,
    left = r.x + 14 + mark + 12;
  const bh = ui.phone ? 48 : controlHeight(ui, "md");
  const bw = p.action
    ? buttonWidth(ui, p.action.label, { icon: p.action.icon })
    : 0;
  const vw = p.value ? textWidth(ui, p.value, 28) : 0;
  const room = r.x + r.w - 14 - left;
  // A short column puts the button under the words instead of beside them.
  const beside = bw + vw === 0 || room - bw - vw - 14 >= 190;
  const width = beside ? room - (bw || vw ? bw + vw + 14 : 0) : room - vw - 8;
  const title = clampLines(ui, p.title, width, 2, 17, "label").lines;
  const body = p.text ? clampLines(ui, p.text, width, 4, 14).lines : [];
  const words = title.length * 21 + (body.length ? 2 + body.length * 18 : 0);
  const bar = p.progress === undefined ? 0 : 6;
  const below = p.action && !beside ? bh + 8 : 0;
  const h = Math.max(minimum, words + below + bar + 22);
  const box = { ...r, h };
  const c = ui.ctx;
  drawSurface(ui, box, { tone: p.tone, cut: 8 });
  c.save();
  chamfer(ui, box, 8, 1);
  c.fillStyle = alpha(color, 0.09);
  c.fill();
  c.fillStyle = color;
  c.fillRect(r.x, r.y + 9, 3, h - 18);
  c.restore();
  const top = r.y + Math.max(11, (h - bar - words - below) / 2 + 1);
  const iconBox = {
    x: r.x + 14,
    y: beside ? r.y + (h - bar - mark) / 2 : top,
    w: mark,
    h: mark,
  };
  if (p.pending) ui.spinner(iconBox);
  else drawIcon(ui, iconBox, p.icon, { color });
  title.forEach((line, i) =>
    drawText(ui, line, left, top + i * 21, { size: 17 }),
  );
  body.forEach((line, i) =>
    drawText(ui, line, left, top + title.length * 21 + 2 + i * 18, {
      size: 14,
      face: "body",
      color: palette.muted,
    }),
  );
  if (p.value)
    drawText(
      ui,
      p.value,
      r.x + r.w - 14 - (beside && bw ? bw + 14 : 0),
      beside ? r.y + (h - bar - 28) / 2 : top,
      { size: 28, align: "right" },
    );
  if (p.action)
    drawButton(
      ui,
      `${id}-${p.action.id}`,
      p.action.label,
      beside
        ? {
            x: r.x + r.w - 14 - bw,
            y: r.y + (h - bar - bh) / 2,
            w: bw,
            h: bh,
          }
        : { x: left, y: top + words + 8, w: Math.min(bw, room), h: bh },
      p.action.run,
      {
        icon: p.action.icon,
        disabled: p.action.disabled,
        variant: p.action.variant ?? "primary",
      },
    );
  if (bar)
    drawMeterBar(
      ui,
      { x: r.x + 12, y: r.y + h - 9, w: r.w - 24, h: 4 },
      p.progress!,
      color,
    );
  return h;
}

/** Quiet heading of a panel inside a machine window. Returns the height used. */
export function drawPanelTitle(
  ui: CanvasUI,
  r: Rect,
  title: string,
  trailing?: string,
) {
  const used = trailing
    ? drawText(ui, trailing, r.x + r.w, r.y, {
        size: 13,
        color: palette.muted,
        align: "right",
        width: r.w * 0.6,
      }) + 10
    : 0;
  drawText(ui, title.toUpperCase(), r.x, r.y, {
    size: 14,
    color: palette.blue,
    tracking: uiTheme.tracking.caption,
    width: r.w - used,
  });
  return 23;
}

/** How much of what is needed is here, with a tick or a warning beside it. */
export function drawHave(
  ui: CanvasUI,
  right: number,
  y: number,
  have: number,
  need: number,
  options: {
    readonly size?: number;
    /** Do not warn about a shortage. */
    readonly calm?: boolean;
    /** Start here instead of ending at `right`. */
    readonly left?: number;
  } = {},
) {
  const size = options.size ?? 14;
  const enough = have >= need;
  const warn = !enough && !options.calm;
  const text = `${number(have)} / ${number(need)}`;
  const width = textWidth(ui, text, size);
  const mark = size + 5;
  const x = options.left ?? right - mark - width;
  drawText(ui, text, x, y, {
    size,
    color: warn ? uiTheme.colors.warning : palette.text,
  });
  // The space for the mark stays, so numbers line up in a column.
  if (enough || warn)
    drawIcon(
      ui,
      { x: x + width + 5, y: y + 1, w: size, h: size },
      enough ? "check" : "warning",
      { color: enough ? uiTheme.colors.success : uiTheme.colors.warning },
    );
  return width + mark;
}

const SERVICE = themed(
  () =>
    ({
      power: { label: "Power", icon: "bolt", color: uiTheme.colors.energy },
      cooling: {
        label: "Cooling",
        icon: "snowflake",
        color: uiTheme.colors.primary,
      },
      fuel: { label: "Fuel", icon: "flame", color: uiTheme.colors.warning },
    }) as const,
);
export const SERVICE_ROW = 31;
/** One supply in a small space: what it is, the need, and a bar for the supply. */
export function drawServiceCell(ui: CanvasUI, r: Rect, s: MachineService) {
  const look = SERVICE[s.kind];
  const cut = s.connected === false;
  const short = cut || (s.gotKw !== undefined && s.gotKw < s.needKw);
  const color = short ? uiTheme.colors.danger : look.color;
  drawIcon(ui, { x: r.x, y: r.y + 1, w: 16, h: 16 }, look.icon, { color });
  const text = cut
    ? "None"
    : short
      ? `${Math.floor(s.gotKw!)} / ${s.needKw}`
      : `${s.needKw} kW`;
  drawText(ui, text, r.x + 20, r.y, {
    size: 14,
    color: short ? color : palette.text,
    width: r.w - 20,
  });
  if (cut || s.gotKw !== undefined)
    drawMeterBar(
      ui,
      { x: r.x, y: r.y + 23, w: r.w, h: 4 },
      cut ? 0 : s.gotKw! / s.needKw,
      color,
    );
}
/** Need against supply. Without a reading it states only the need. */
export function drawServiceRow(ui: CanvasUI, r: Rect, s: MachineService) {
  const look = SERVICE[s.kind];
  const cut = s.connected === false;
  const short = cut || (s.gotKw !== undefined && s.gotKw < s.needKw);
  const tone = short ? uiTheme.colors.danger : look.color;
  drawIcon(ui, { x: r.x, y: r.y + 3, w: 18, h: 18 }, look.icon, {
    color: tone,
  });
  const text = cut
    ? s.aboard
      ? `No ship ${s.kind}`
      : "Not connected"
    : s.gotKw === undefined
      ? `Needs ${s.needKw} kW`
      : `${Math.floor(Math.min(s.gotKw, s.needKw))} / ${s.needKw} kW`;
  const x = r.x + 27;
  const used = drawText(ui, text, r.x + r.w - (short ? 20 : 0), r.y + 1, {
    size: 14,
    align: "right",
    color: short ? tone : palette.text,
  });
  if (short)
    drawIcon(ui, { x: r.x + r.w - 15, y: r.y + 2, w: 15, h: 15 }, "warning", {
      color: tone,
    });
  drawText(ui, look.label, x, r.y + 1, {
    size: 14,
    color: palette.muted,
    width: Math.max(0, r.x + r.w - used - 28 - x),
  });
  if (cut || s.gotKw !== undefined)
    drawMeterBar(
      ui,
      { x, y: r.y + 21, w: r.x + r.w - x, h: 4 },
      cut ? 0 : s.gotKw! / s.needKw,
      tone,
    );
}
