import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  isPressed,
  ownsKeyboard,
  isEnter,
  isSpace,
  pushControl,
  targetSize,
} from "./interaction";
import {
  badgeWidth,
  boxText,
  colors,
  drawBadge,
  drawCheck,
  drawGlyphButton,
  drawIconTile,
  drawItemSurface,
  drawLevel,
  drawSpinner,
  hairline,
  textWidth,
  toneColor,
  type DataBadge,
  type DataGlyph,
  type DataIcon,
  type DataTone,
  type ItemState,
} from "./paint";

export interface RowAction {
  readonly id: string;
  readonly glyph: DataGlyph;
  readonly label: string;
  readonly tone?: DataTone;
  readonly disabled?: boolean;
  readonly run: () => void;
}
export interface ListRowContent {
  readonly title: string;
  readonly detail?: string;
  /** Short value at the end of the row. */
  readonly meta?: string;
  readonly metaDetail?: string;
  readonly icon?: DataIcon;
  readonly iconTone?: DataTone;
  readonly badge?: DataBadge;
  readonly tone?: DataTone;
  /** Shows a check box in place of the icon's leading space. */
  readonly check?: boolean | "mixed";
  /** Level under the text, 0 to 1. */
  readonly level?: number;
  readonly levelTone?: DataTone;
  readonly actions?: readonly RowAction[];
  /** Frame every row instead of dividing them with a line. */
  readonly card?: boolean;
}

/** Paint a row's content. `id` prefixes its action buttons, so the row stays
 * highlighted while the pointer is on one. Used directly by virtual lists. */
export function drawRowContent(
  ui: CanvasUI,
  id: string,
  r: Rect,
  row: ListRowContent,
  state: ItemState = {},
) {
  drawItemSurface(ui, r, state, {
    ...{ card: row.card, tone: row.tone },
    content: (inner) => {
      // Every other build has a line or a ground of its own.
      if (
        !row.card &&
        !state.selected &&
        (uiTheme.build.row === "outline" || uiTheme.build.row === "fill")
      )
        hairline(ui, r.x, r.y + r.h - 1, r.w);
      drawOnRow(ui, id, inner, row, state);
    },
  });
}
function drawOnRow(
  ui: CanvasUI,
  id: string,
  r: Rect,
  row: ListRowContent,
  state: ItemState,
) {
  const off = !!state.disabled;
  const text = off ? colors.textMuted : colors.text;
  let x = r.x + 10,
    right = r.x + r.w - 8;
  if (row.check !== undefined) {
    drawCheck(ui, { x, y: r.y, w: 18, h: r.h }, row.check, state);
    x += 27;
  }
  if (row.icon) {
    const size = Math.min(r.h - 10, 40);
    drawIconTile(
      ui,
      { x, y: r.y + (r.h - size) / 2, w: size, h: size },
      row.icon,
      toneColor(row.iconTone ?? "primary"),
      off,
    );
    x += size + 10;
  }
  const actions = row.actions ?? [];
  if (actions.length) {
    const size = targetSize(ui, 28),
      width = actions.length * size;
    // The space is always kept, so nothing moves when they appear.
    if (right - width - x > 60) {
      right -= width;
      actions.forEach((action, i) =>
        drawGlyphButton(
          ui,
          `${id}/${action.id}`,
          action.glyph,
          `${action.label}, ${row.title}`,
          {
            x: right + i * size,
            y: r.y + (r.h - Math.min(size, r.h - 4)) / 2,
            w: size - 2,
            h: Math.min(size, r.h - 4),
          },
          action.run,
          { disabled: action.disabled || off, tone: action.tone },
        ),
      );
      right -= 6;
    }
  }
  if (state.pending) {
    drawSpinner(ui, right - 18, r.y + (r.h - 16) / 2);
    right -= 26;
  }
  const two = !!row.detail || row.level !== undefined;
  const lineY = two ? r.y + Math.max(4, (r.h - 36) / 2) : r.y;
  const lineH = two ? 19 : r.h;
  if (row.meta) {
    const available = Math.max(0, right - x);
    const w = Math.min(
      available * 0.45,
      Math.max(
        textWidth(ui, row.meta, 14),
        row.metaDetail ? textWidth(ui, row.metaDetail, 12) : 0,
      ) + 2,
    );
    const box = { x: right - w, y: lineY, w, h: lineH };
    boxText(ui, row.meta, box, 14, off ? colors.textMuted : colors.text, "end");
    if (row.metaDetail && two)
      boxText(
        ui,
        row.metaDetail,
        { ...box, y: lineY + 18, h: 17 },
        12,
        colors.textMuted,
        "end",
      );
    right -= w + 10;
  }
  if (row.badge) {
    const w = Math.min(badgeWidth(ui, row.badge), (right - x) * 0.5);
    if (w >= 30) {
      drawBadge(ui, right - w, r.y + (r.h - 19) / 2, row.badge, {
        max: w,
        disabled: off,
      });
      right -= w + 9;
    }
  }
  const w = Math.max(0, right - x);
  boxText(ui, row.title, { x, y: lineY, w, h: lineH }, 15, text);
  if (row.level !== undefined) {
    const y = lineY + (row.detail ? 34 : 25);
    if (row.detail)
      boxText(
        ui,
        row.detail,
        { x, y: lineY + 17, w, h: 16 },
        13,
        off ? colors.textMuted : colors.textSecondary,
      );
    drawLevel(ui, { x, y, w, h: 4 }, row.level, row.levelTone);
  } else if (row.detail)
    boxText(
      ui,
      row.detail,
      { x, y: lineY + 18, w, h: 17 },
      13,
      off ? colors.textMuted : colors.textSecondary,
    );
}

export interface ListRowProps extends ListRowContent {
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  readonly onPress?: () => void;
  readonly onContext?: (at: Rect) => void;
}
/** A single row outside a virtual list. */
export function drawListRow(
  ui: CanvasUI,
  id: string,
  r: Rect,
  row: ListRowProps,
) {
  const live = !row.disabled && !row.pending;
  if (row.onPress || row.onContext)
    pushControl(ui, {
      id,
      label: row.title,
      rect: r,
      disabled: !live,
      a11y: {
        role: "option",
        label: row.title,
        description: [row.detail, row.badge?.label, row.meta]
          .filter(Boolean)
          .join(", "),
        selected: row.selected,
        disabled: row.disabled,
        pending: row.pending,
      },
      action: row.onPress,
      context: row.onContext && ((e) => row.onContext!({ ...e, w: 0, h: 0 })),
      key: (e) => {
        if (!ownsKeyboard(ui) || !(isEnter(e) || isSpace(e))) return false;
        if (!e.repeat) row.onPress?.();
        return true;
      },
    });
  drawRowContent(ui, id, r, row, {
    selected: row.selected,
    disabled: row.disabled,
    pending: row.pending,
    hovered:
      live &&
      !!row.onPress &&
      (ui.hover === id || ui.hover.startsWith(`${id}/`)),
    pressed: live && isPressed(ui, id),
    focused: ui.focus === id && ui.keyboard,
  });
}
