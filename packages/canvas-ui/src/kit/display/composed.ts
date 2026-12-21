import { uiTheme } from "@sidereal/ui/theme";
import { drawGlassMedia, type GlassMediaSource } from "../../glass-media";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import {
  drawActionTile,
  drawButton,
  labelSize,
  type KitButtonOptions,
} from "./button";
import { drawQuote, drawSurface } from "./card";
import { drawIcon, type KitIcon } from "./icon";
import { row } from "./layout";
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
/** Numbered crew member with a portrait. */
export function drawCrewSlot(
  ui: CanvasUI,
  id: string,
  r: Rect,
  slot: CrewSlot,
  selected: boolean,
  action: () => void,
) {
  const number = String(slot.number).padStart(2, "0");
  ui.button(id, slot.name, r, action, {
    variant: "secondary",
    selected,
    disabled: slot.disabled,
    pending: slot.pending,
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
      const pad = Math.max(8, Math.min(12, r.h * 0.13));
      const chip = { x: r.x + pad, y: y + pad, w: 32, h: 30 };
      c.save();
      chamfer(ui, chip, 5);
      c.fillStyle = uiTheme.surface.inset;
      c.fill();
      c.strokeStyle = selected ? palette.blue : alpha(palette.muted, 0.7);
      c.stroke();
      c.restore();
      drawText(ui, number, chip.x + 16, chip.y + 7, {
        size: 17,
        align: "center",
        color: selected ? palette.blue : style.text,
      });
      const size = r.h - 12;
      const face = {
        x: chip.x + chip.w + 12,
        y: y + 6,
        w: Math.min(size * 1.08, r.w * 0.24),
        h: size,
      };
      drawSurface(ui, face, { kind: "inset", cut: 8 });
      c.save();
      chamfer(ui, face, 8, 1);
      c.clip();
      if (slot.pending)
        ui.spinner(
          {
            x: face.x + face.w / 2 - 12,
            y: face.y + face.h / 2 - 12,
            w: 24,
            h: 24,
          },
          style.rim,
        );
      else if (slot.portrait)
        drawGlassMedia(ui, face, slot.portrait, { disabled: slot.disabled });
      else
        drawIcon(
          ui,
          {
            x: face.x + face.w / 2 - 16,
            y: face.y + face.h / 2 - 16,
            w: 32,
            h: 32,
          },
          "user",
          { color: colors.textMuted },
        );
      c.restore();
      const x = face.x + face.w + 16;
      const end = r.x + r.w - 20;
      const level = slot.level
        ? drawText(ui, slot.level, end, y + r.h - 36, {
            size: 16,
            align: "right",
            color: palette.muted,
          }) + 8
        : 0;
      const top = y + Math.max(10, r.h * 0.2);
      drawText(ui, slot.name, x, top, {
        size: 21,
        color: slot.disabled ? colors.textMuted : palette.text,
        width: end - x,
      });
      drawText(ui, slot.role.toUpperCase(), x, top + 25, {
        size: 16,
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
    readonly detail?: string;
    readonly disabled?: boolean;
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
  drawIcon(ui, { x: r.x + 20, y: r.y + r.h / 2 - 15, w: 30, h: 30 }, "add", {
    color,
  });
  const x = r.x + 70,
    w = r.x + r.w - 14 - x;
  const top = r.y + (r.h - (options.detail ? 36 : 16)) / 2;
  drawText(ui, options.label.toUpperCase(), x, top, {
    size: 16,
    color,
    tracking: 1.6,
    width: w,
  });
  if (options.detail)
    drawText(ui, options.detail, x, top + 22, { size: 14, color, width: w });
  ui.hits.push({
    id,
    rect: r,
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
    ? `${Math.round(vital.value)} / ${Math.round(vital.maximum)}`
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
  drawText(ui, crew.name, x, y, { size: 30, width: w - level });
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
      drawText(ui, item.name, x + 72, y + 25, { size: 16, width: w - 72 });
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
