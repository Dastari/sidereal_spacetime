import type { Rect } from "../../layout";
import type { CanvasUI, GridNavigation } from "../../toolkit";
import { clamp, targetSize } from "./interaction";
import { boxText, colors, drawGlyph, textWidth, type DataGlyph } from "./paint";
import { pageNumbers } from "./table-model";

export interface PaginationProps {
  /** Counted from 1. */
  readonly page: number;
  readonly pages: number;
  readonly onPage: (page: number) => void;
  /** With `pageSize`, shows which records are on the page. */
  readonly total?: number;
  readonly pageSize?: number;
  readonly noun?: string;
  readonly disabled?: boolean;
  readonly pending?: boolean;
}

/** Page buttons that fold to "3 / 40" when space is short. */
export function drawPagination(
  ui: CanvasUI,
  id: string,
  r: Rect,
  props: PaginationProps,
) {
  const { pages, total, pageSize } = props;
  const page = clamp(props.page, 1, Math.max(1, pages));
  const h = Math.min(r.h, targetSize(ui, 30)),
    size = Math.max(30, h),
    gap = 4,
    y = r.y + (r.h - h) / 2;
  let range = "";
  if (total !== undefined && pageSize)
    range = total
      ? `${((page - 1) * pageSize + 1).toLocaleString("en-AU")}–${Math.min(
          total,
          page * pageSize,
        ).toLocaleString("en-AU")} of ${total.toLocaleString("en-AU")}`
      : "0 of 0";
  const rangeW = range ? textWidth(ui, range, 14) + 16 : 0;
  const cell = Math.max(size, textWidth(ui, String(pages), 14) + 16);
  // The two step buttons are always there; numbers use what is left.
  const slots = Math.min(
    9,
    Math.floor((r.w - rangeW - 2 * (size + gap)) / (cell + gap)),
  );
  const numbers = slots >= 5 ? pageNumbers(page, pages, slots) : undefined;
  const caption = `${page} / ${Math.max(1, pages)}`;
  const middle = numbers
    ? numbers.length * (cell + gap) - gap
    : textWidth(ui, caption, 14) + 20;
  const width = middle + 2 * (size + gap);
  const showRange = range && rangeW + width <= r.w;
  if (showRange)
    boxText(ui, range, { x: r.x, y, w: rangeW, h }, 14, colors.textSecondary);
  let x = showRange ? r.x + r.w - width : r.x + Math.max(0, (r.w - width) / 2);
  const go = (next: number) => {
    const target = clamp(next, 1, Math.max(1, pages));
    if (target !== page && !props.disabled && !props.pending)
      props.onPage(target);
    return true;
  };
  const nav: GridNavigation = {
    hint: "Left and Right change page. Home and End go to the ends",
    enter: () => {
      ui.focus = `${id}-page-${page}`;
      if (!numbers) ui.focus = `${id}-${page < pages ? "next" : "previous"}`;
    },
    key: (code) => {
      const next =
        code === "ArrowLeft"
          ? page - 1
          : code === "ArrowRight"
            ? page + 1
            : code === "Home"
              ? 1
              : code === "End"
                ? pages
                : undefined;
      if (next === undefined) return false;
      go(next);
      if (numbers) ui.focus = `${id}-page-${clamp(next, 1, pages)}`;
      return true;
    },
  };
  const step = (name: string, glyph: DataGlyph, to: number) => {
    const off = to < 1 || to > pages;
    ui.button(
      `${id}-${name.toLowerCase()}`,
      "",
      { x, y, w: size, h },
      () => go(to),
      {
        variant: "ghost",
        disabled: off || props.disabled,
        grid: nav,
        description: `${name} page, ${caption}`,
      },
    );
    ui.onButton(() =>
      drawGlyph(
        ui,
        { x: x + (size - 13) / 2, y: y + (h - 13) / 2, w: 13, h: 13 },
        glyph,
        off || props.disabled ? colors.textMuted : colors.text,
      ),
    );
    x += size + gap;
  };
  step("Previous", "left", page - 1);
  if (numbers)
    for (const n of numbers) {
      const box = { x, y, w: cell, h };
      if (n === undefined)
        boxText(ui, "…", box, 14, colors.textMuted, "center");
      else
        ui.button(`${id}-page-${n}`, String(n), box, () => go(n), {
          variant: "ghost",
          selected: n === page,
          disabled: props.disabled,
          grid: nav,
          a11y: {
            label: `Page ${n}`,
            selected: n === page,
            position: { index: n - 1, total: pages },
          },
        });
      x += cell + gap;
    }
  else {
    boxText(
      ui,
      caption,
      { x, y, w: middle, h },
      14,
      props.pending ? colors.textMuted : colors.text,
      "center",
    );
    x += middle + gap;
  }
  step("Next", "right", page + 1);
}
