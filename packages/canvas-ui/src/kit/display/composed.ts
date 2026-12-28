import { uiTheme } from "@sidereal/ui/theme";
import { drawGlassMedia, type GlassMediaSource } from "../../glass-media";
import type { Rect } from "../../layout";
import { palette, type CanvasUI, type GridNavigation } from "../../toolkit";
import {
  drawActionTile,
  drawButton,
  labelSize,
  type KitButtonOptions,
} from "./button";
import { drawQuote, drawSurface } from "./card";
import { drawIcon, type KitIcon } from "./icon";
import { row } from "./layout";
import { drawCrewName, drawPortrait } from "./stage";
import {
  alpha,
  chamfer,
  drawCaption,
  drawSectionHeading,
  drawSeparator,
  drawText,
  textWidth,
} from "./text";

const { colors } = uiTheme;

export interface CrewSlot {
  readonly number: number;
  readonly name: string;
  readonly role: string;
  readonly level?: string;
  readonly portrait?: GlassMediaSource;
  readonly disabled?: boolean;
  readonly pending?: boolean;
}
/** Numbered crew member with a portrait. Narrow places stack the name under
 * the portrait; low rows leave the number out. */
export function drawCrewSlot(
  ui: CanvasUI,
  id: string,
  r: Rect,
  slot: CrewSlot,
  selected: boolean,
  action: () => void,
  options: { readonly grid?: GridNavigation; readonly play?: boolean } = {},
) {
  ui.button(id, slot.name, r, action, {
    variant: "secondary",
    selected,
    disabled: slot.disabled,
    pending: slot.pending,
    grid: options.grid,
    description: [`Slot ${slot.number}`, slot.name, slot.role, slot.level]
      .filter(Boolean)
      .join(", "),
    a11y: {
      role: "card",
      label: slot.name,
      description: [slot.role, slot.level].filter(Boolean).join(", "),
      selected,
    },
    content: ({ style, offset }) => {
      const c = ui.ctx;
      const y = r.y + offset;
      const color = slot.disabled ? colors.textMuted : palette.text;
      if (slot.disabled) c.globalAlpha *= 0.6;
      if (r.w < 150) {
        const side = Math.max(0, Math.min(r.w - 14, r.h - 28));
        drawPortrait(
          ui,
          { x: r.x + (r.w - side) / 2, y: y + 6, w: side, h: side },
          slot.portrait,
          slot,
        );
        drawText(ui, slot.name, r.x + r.w / 2, y + r.h - 19, {
          name: true,
          size: 13,
          color,
          align: "center",
          width: r.w - 8,
        });
        return;
      }
      const low = r.h < 72,
        narrow = r.w < 290;
      const pad = low ? 5 : narrow ? 7 : Math.min(12, r.h * 0.13);
      let x = r.x + pad;
      if (!low) {
        const chip = {
          x,
          y: y + pad,
          w: narrow ? 26 : 32,
          h: narrow ? 24 : 30,
        };
        c.save();
        chamfer(ui, chip, 5);
        c.fillStyle = uiTheme.surface.inset;
        c.fill();
        c.strokeStyle = selected ? palette.blue : alpha(palette.muted, 0.7);
        c.stroke();
        c.restore();
        drawText(
          ui,
          String(slot.number).padStart(2, "0"),
          chip.x + chip.w / 2,
          chip.y + (chip.h - 16) / 2,
          {
            size: narrow ? 15 : 17,
            align: "center",
            color: selected ? palette.blue : style.text,
          },
        );
        x += chip.w + (narrow ? 6 : 12);
      }
      const side = r.h - (low ? 8 : 12);
      const face = {
        x,
        y: y + (r.h - side) / 2,
        w: Math.min(side * 1.08, r.w * 0.28),
        h: side,
      };
      drawPortrait(ui, face, slot.portrait, slot);
      x += face.w + (low || narrow ? 9 : 16);
      const play = options.play && r.w > 255;
      const end = r.x + r.w - (play ? 48 : low || narrow ? 8 : 20);
      if (play)
        drawIcon(
          ui,
          { x: r.x + r.w - 40, y: y + (r.h - 28) / 2, w: 28, h: 28 },
          "play",
          { color: palette.blue },
        );
      const size = low ? 16 : narrow ? 18 : 21;
      const sub = low ? 13 : narrow ? 14 : 16;
      const top = y + (r.h - size - sub - 6) / 2;
      const level = slot.level
        ? drawText(ui, slot.level, end, top + size + 6, {
            size: sub,
            align: "right",
            color: palette.muted,
          }) + 8
        : 0;
      drawCrewName(
        ui,
        slot.name,
        { x, y: top - 6, w: end - x, h: size + 12 },
        size,
        "left",
        color,
      );
      drawText(ui, slot.role.toUpperCase(), x, top + size + 6, {
        size: sub,
        color: slot.disabled ? colors.textMuted : palette.blue,
        tracking: 0.6,
        width: end - level - x,
      });
    },
  });
}

/** Dashed place for something that does not exist yet. */
export function drawAddSlot(
  ui: CanvasUI,
  id: string,
  r: Rect,
  options: {
    readonly label: string;
    /** Label for a narrow place, where the full one would be cut. */
    readonly short?: string;
    readonly detail?: string;
    readonly disabled?: boolean;
    readonly grid?: GridNavigation;
    readonly action: () => void;
  },
) {
  const active = !options.disabled && (ui.hover === id || ui.focus === id);
  const color = options.disabled
    ? colors.textMuted
    : active
      ? palette.text
      : palette.muted;
  drawSurface(ui, r, { kind: "dashed", cut: 10, active });
  const stacked = r.w < 150,
    low = r.h < 72;
  const mark = stacked || low ? 20 : 30;
  drawIcon(
    ui,
    {
      x: stacked ? r.x + (r.w - mark) / 2 : r.x + (low ? 12 : 20),
      y: stacked ? r.y + r.h * 0.24 : r.y + (r.h - mark) / 2,
      w: mark,
      h: mark,
    },
    "add",
    { color },
  );
  if (stacked)
    drawText(
      ui,
      options.short ?? options.label,
      r.x + r.w / 2,
      r.y + r.h - 21,
      { size: 13, color, align: "center", width: r.w - 6 },
    );
  else {
    const size = low ? 13 : 16;
    const x = r.x + (low ? 42 : 70),
      w = r.x + r.w - (low ? 8 : 14) - x;
    const top = r.y + (r.h - (options.detail ? size * 2 + 4 : size)) / 2;
    drawText(ui, options.label.toUpperCase(), x, top, {
      size,
      color,
      tracking: low ? 0.3 : 1.6,
      width: w,
    });
    if (options.detail)
      drawText(ui, options.detail, x, top + size + 6, {
        size: size - 2,
        color,
        width: w,
      });
  }
  ui.hits.push({
    id,
    rect: r,
    grid: options.grid,
    label: [options.label, options.detail].filter(Boolean).join(". "),
    disabled: options.disabled,
    action: options.action,
  });
}

export interface Vital {
  readonly label: string;
  readonly icon: KitIcon;
  readonly value: number;
  readonly maximum: number;
  readonly color: string;
  /** Unit after the maximum, such as "kg". */
  readonly unit?: string;
  readonly decimals?: number;
}
/** Icon, label, reading and bar. Returns the height used. */
export function drawVital(ui: CanvasUI, r: Rect, vital: Vital) {
  const known = Number.isFinite(vital.value) && vital.maximum > 0;
  drawIcon(ui, { x: r.x, y: r.y + 1, w: 24, h: 24 }, vital.icon, {
    color: vital.color,
  });
  const x = r.x + 36,
    w = r.w - 36;
  const reading = known
    ? [vital.value, vital.maximum]
        .map((n) => n.toFixed(vital.decimals ?? 0))
        .join(" / ") + (vital.unit ? " " + vital.unit : "")
    : "No reading";
  const right = drawText(ui, reading, r.x + r.w, r.y, {
    size: 16,
    align: "right",
    color: known ? palette.text : colors.textMuted,
  });
  drawText(ui, vital.label, x, r.y, {
    size: 16,
    color: palette.muted,
    width: w - right - 8,
  });
  ui.bar(
    { x, y: r.y + 20, w, h: 8 },
    known ? vital.value / vital.maximum : 0,
    vital.color,
  );
  return 28;
}

export interface CrewDetails {
  readonly name: string;
  readonly level?: string;
  readonly quote?: string;
  readonly facts: readonly {
    readonly icon: KitIcon;
    readonly label: string;
    readonly value: string;
  }[];
  readonly vitals: readonly Vital[];
  readonly loadout: readonly {
    readonly slot: string;
    readonly name: string;
    readonly detail?: string;
    readonly icon: KitIcon;
    readonly media?: GlassMediaSource;
  }[];
  readonly equipment: readonly {
    readonly id: string;
    readonly name: string;
    readonly icon: KitIcon;
    readonly media?: GlassMediaSource;
  }[];
  readonly footer?: string;
}
/** Everything about the selected crew member. Returns the height it needs, so
 * a caller with less room can place it in a scroll region. */
export function drawCrewDetails(
  ui: CanvasUI,
  id: string,
  r: Rect,
  crew: CrewDetails,
  inspect: (item: string) => void,
) {
  const pad = 22;
  const x = r.x + pad,
    w = r.w - pad * 2;
  let y = r.y + 16;
  const divider = () => {
    drawSeparator(ui, { x, y, w, h: 1 });
    y += 14;
  };
  const level = crew.level
    ? drawText(ui, crew.level, x + w, y + 7, {
        size: 19,
        align: "right",
        color: palette.muted,
      }) + 10
    : 0;
  drawText(ui, crew.name, x, y, { name: true, size: 30, width: w - level });
  y += 40;
  if (crew.quote)
    y += drawQuote(ui, { x, y, w, h: 0 }, crew.quote, { lines: 2 }) + 8;
  divider();
  const cells = row(
    { x, y, w, h: 44 },
    crew.facts.map(() => ({ grow: 1 })),
    16,
  );
  crew.facts.forEach((fact, i) => {
    const cell = cells[i];
    if (i)
      drawSeparator(
        ui,
        { x: cell.x - 9, y: cell.y, w: 2, h: 44 },
        { vertical: true },
      );
    drawIcon(ui, { x: cell.x, y: cell.y + 5, w: 34, h: 34 }, fact.icon, {
      color: palette.muted,
    });
    const room = cell.w - 44;
    drawText(ui, fact.label, cell.x + 44, cell.y + 3, {
      size: 14,
      color: palette.muted,
      width: room,
    });
    drawText(ui, fact.value.toUpperCase(), cell.x + 44, cell.y + 22, {
      size: 16,
      color: palette.blue,
      width: room,
    });
  });
  y += 60;
  for (const vital of crew.vitals)
    y += drawVital(ui, { x, y, w, h: 28 }, vital) + 8;
  y += 6;
  divider();
  if (crew.loadout.length) {
    y += drawSectionHeading(ui, { x, y, w, h: 20 }, "Loadout") + 4;
    for (const item of crew.loadout) {
      drawText(ui, item.slot, x, y, {
        size: 15,
        color: palette.muted,
        width: w,
      });
      const box = { x, y: y + 20, w: 58, h: 46 };
      drawSurface(ui, box, { kind: "inset", cut: 7 });
      if (item.media) drawGlassMedia(ui, box, item.media, { padding: 4 });
      else
        drawIcon(ui, { x: box.x + 14, y: box.y + 8, w: 30, h: 30 }, item.icon, {
          color: palette.text,
        });
      drawText(ui, item.name, x + 72, y + 25, {
        name: true,
        size: 16,
        width: w - 72,
      });
      if (item.detail)
        drawText(ui, item.detail, x + 72, y + 46, {
          size: 14,
          color: palette.muted,
          width: w - 72,
        });
      y += 74;
    }
    divider();
  }
  if (crew.equipment.length) {
    y += drawSectionHeading(ui, { x, y, w, h: 20 }, "Equipment & perks") + 6;
    const columns = Math.min(crew.equipment.length, w >= 300 ? 4 : 2);
    const gap = 8,
      cell = (w - gap * (columns - 1)) / columns;
    crew.equipment.forEach((item, i) =>
      drawActionTile(
        ui,
        `${id}-${item.id}`,
        {
          x: x + (i % columns) * (cell + gap),
          y: y + Math.floor(i / columns) * 94,
          w: cell,
          h: 86,
        },
        {
          label: item.name,
          icon: item.icon,
          media: item.media,
          layout: "tile",
          action: () => inspect(item.id),
        },
      ),
    );
    y += Math.ceil(crew.equipment.length / columns) * 94;
  }
  if (crew.footer) {
    divider();
    y += drawQuote(ui, { x, y, w, h: 0 }, crew.footer, { align: "center" }) + 4;
  }
  return y + 10 - r.y;
}

export interface FooterAction extends Pick<
  KitButtonOptions,
  "disabled" | "pending" | "hint" | "variant" | "reason"
> {
  readonly id: string;
  readonly label: string;
  readonly icon: KitIcon;
  readonly primary?: boolean;
  readonly action: () => void;
}
/** Screen-wide action bar. Wraps to two columns and drops the prompt when
 * narrow. Returns the height used, growing upward from `bottom`. */
export function drawActionFooter(
  ui: CanvasUI,
  area: { readonly x: number; readonly w: number; readonly bottom: number },
  actions: readonly FooterAction[],
  options: { readonly prompt?: readonly string[] } = {},
) {
  const wide = area.w >= 900;
  const pad = wide ? 40 : 12;
  const gap = wide ? 26 : 8;
  const h = wide ? 54 : 46;
  const columns = wide ? actions.length : Math.min(2, actions.length);
  const rows = Math.ceil(actions.length / Math.max(1, columns));
  const height = rows * (h + 8) - 8 + (wide ? 30 : 20);
  const top = area.bottom - height;
  const c = ui.ctx;
  c.save();
  const fill = c.createLinearGradient(0, top, 0, area.bottom);
  fill.addColorStop(0, alpha(uiTheme.surface.panel, 0.93));
  fill.addColorStop(1, alpha(uiTheme.surface.panelBottom, 0.97));
  c.fillStyle = fill;
  c.fillRect(area.x, top, area.w, height);
  c.fillStyle = palette.line;
  c.fillRect(area.x, top, area.w, 1);
  c.fillStyle = alpha(palette.line, 0.6);
  c.fillRect(area.x, area.bottom - 1, area.w, 1);
  c.restore();
  ui.panels.push({ x: area.x, y: top, w: area.w, h: height });
  let left = area.x + pad;
  if (wide && options.prompt?.length) {
    const w = Math.max(
      ...options.prompt.map((line) =>
        textWidth(ui, line.toUpperCase(), 14, "label", 2),
      ),
    );
    drawCaption(
      ui,
      {
        x: left,
        y: top + (height - options.prompt.length * 21 - 8) / 2,
        w: w + 4,
        h: 0,
      },
      options.prompt,
      { size: 14, mark: "primary" },
    );
    // Actions start at the same place whatever the prompt says.
    left += Math.max(w + 40, area.w * 0.26);
  }
  const cell =
    (area.x + area.w - pad - left - gap * (columns - 1)) / Math.max(1, columns);
  // The longest label sets the size, so the row reads as one set.
  let fontSize = labelSize(h);
  const mark = Math.min(26, h * 0.46);
  while (
    fontSize > 13 &&
    actions.some(
      (item) =>
        textWidth(ui, item.label.toUpperCase(), fontSize, "label", 1) >
        cell - mark - 36,
    )
  )
    fontSize--;
  actions.forEach((item, i) =>
    drawButton(
      ui,
      item.id,
      item.label,
      {
        x: left + (i % columns) * (cell + gap),
        y: top + (wide ? 15 : 10) + Math.floor(i / columns) * (h + 8),
        w: cell,
        h,
      },
      item.action,
      {
        ...item,
        variant: item.variant ?? (item.primary ? "primary" : "secondary"),
        uppercase: true,
        fontSize,
        align: "spread",
      },
    ),
  );
  return height;
}
