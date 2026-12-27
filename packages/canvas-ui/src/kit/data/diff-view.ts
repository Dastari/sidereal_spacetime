import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  boxText,
  colors,
  drawDataIcon,
  drawGlyph,
  drawHeading,
  drawItemSurface,
  fontKey,
  hairline,
  textWidth,
  type CollectionStatus,
  type DataIcon,
} from "./paint";
import { createVirtualList } from "./virtual-list";

export interface DiffLine {
  readonly kind: "same" | "add" | "remove";
  readonly text: string;
  /** Line numbers in the earlier and later text. */
  readonly before?: number;
  readonly after?: number;
}

/** Shortest line changes between two texts. */
export function diffLines(
  before: readonly string[],
  after: readonly string[],
): DiffLine[] {
  let head = 0,
    tail = 0;
  while (
    head < before.length &&
    head < after.length &&
    before[head] === after[head]
  )
    head++;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  const a = before.slice(head, before.length - tail),
    b = after.slice(head, after.length - tail);
  const out: DiffLine[] = [];
  const same = (i: number, j: number) =>
    out.push({
      kind: "same",
      text: before[i],
      before: i + 1,
      after: j + 1,
    });
  const remove = (i: number) =>
    out.push({ kind: "remove", text: a[i], before: head + i + 1 });
  const add = (j: number) =>
    out.push({ kind: "add", text: b[j], after: head + j + 1 });
  for (let i = 0; i < head; i++) same(i, i);
  // Past this size a full replacement reads as well, and costs nothing.
  if (a.length * b.length > 4_000_000) {
    a.forEach((_, i) => remove(i));
    b.forEach((_, j) => add(j));
  } else {
    const w = b.length + 1,
      common = new Uint32Array((a.length + 1) * w);
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--)
        common[i * w + j] =
          a[i] === b[j]
            ? common[(i + 1) * w + j + 1] + 1
            : Math.max(common[(i + 1) * w + j], common[i * w + j + 1]);
    let i = 0,
      j = 0;
    while (i < a.length || j < b.length)
      if (i < a.length && j < b.length && a[i] === b[j])
        same(head + i++, head + j++);
      else if (
        j >= b.length ||
        (i < a.length && common[(i + 1) * w + j] >= common[i * w + j + 1])
      )
        remove(i++);
      else add(j++);
  }
  for (let i = 0; i < tail; i++)
    same(before.length - tail + i, after.length - tail + i);
  return out;
}

interface Pair {
  readonly left?: DiffLine;
  readonly right?: DiffLine;
}
const pairs = (lines: readonly DiffLine[]): Pair[] => {
  const out: Pair[] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i].kind === "same") {
      out.push({ left: lines[i], right: lines[i] });
      i++;
      continue;
    }
    const left: DiffLine[] = [],
      right: DiffLine[] = [];
    for (; i < lines.length && lines[i].kind !== "same"; i++)
      (lines[i].kind === "remove" ? left : right).push(lines[i]);
    for (let n = 0; n < Math.max(left.length, right.length); n++)
      out.push({ left: left[n], right: right[n] });
  }
  return out;
};

export interface TextDiffProps {
  /** Pass a new array when it changes. */
  readonly lines: readonly DiffLine[];
  /** Before and after side by side. Falls back to one column when narrow. */
  readonly split?: boolean;
}

/** Changed lines of a log, script or contract. */
export function createTextDiff(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const list = createVirtualList<Pair>(ui, id, options);
  let cache: { lines: unknown; split: boolean; rows: Pair[] } | undefined;
  const side = (
    line: DiffLine | undefined,
    number: number | undefined,
    r: Rect,
  ) => {
    const c = ui.ctx;
    if (!line) {
      c.fillStyle = alpha(colors.input, 0.5);
      c.fillRect(r.x, r.y, r.w, r.h);
      return;
    }
    const tone =
      line.kind === "add"
        ? colors.success
        : line.kind === "remove"
          ? colors.danger
          : undefined;
    if (tone) {
      c.fillStyle = alpha(tone, 0.13);
      c.fillRect(r.x, r.y, r.w, r.h);
    }
    const nw = r.w >= 260 ? 34 : 0;
    if (nw && number !== undefined)
      boxText(
        ui,
        String(number),
        { ...r, w: nw - 4 },
        12,
        colors.textMuted,
        "end",
        "number",
      );
    if (tone)
      boxText(
        ui,
        line.kind === "add" ? "+" : "−",
        { x: r.x + nw + 4, y: r.y, w: 12, h: r.h },
        14,
        tone,
        "center",
        "number",
      );
    boxText(
      ui,
      line.text,
      { x: r.x + nw + 20, y: r.y, w: r.w - nw - 24, h: r.h },
      13,
      line.kind === "same" ? colors.textSecondary : colors.text,
      "start",
      "number",
    );
  };
  return {
    area: list.area,
    reveal: list.reveal,
    draw(r: Rect, p: TextDiffProps) {
      const split = !!p.split && r.w >= 520;
      if (cache?.lines !== p.lines || cache.split !== split)
        cache = {
          lines: p.lines,
          split,
          rows: split ? pairs(p.lines) : p.lines.map((left) => ({ left })),
        };
      const spoken = (line?: DiffLine) =>
        line
          ? `${line.kind === "add" ? "Added: " : line.kind === "remove" ? "Removed: " : ""}${line.text}`
          : "";
      list.draw(r, {
        items: cache.rows,
        rowHeight: 22,
        keyOf: (_row, i) => String(i),
        labelOf: ({ left, right }) => (left ?? right)!.text,
        hint: "Up and Down read the lines",
        describe: ({ left, right }) => ({
          role: "region",
          label:
            !right || left === right
              ? spoken(left)
              : [spoken(left), spoken(right)].filter(Boolean).join(". "),
        }),
        status: p.lines.length
          ? undefined
          : { kind: "empty", title: "No changes" },
        render: ({ left, right }, at, state) => {
          if (split) {
            const w = at.w / 2;
            side(left, left?.before, { ...at, w: w - 1 });
            side(right, right?.after, { ...at, x: at.x + w + 1, w: w - 1 });
            ui.ctx.fillStyle = alpha(colors.border, 0.5);
            ui.ctx.fillRect(at.x + w - 0.5, at.y, 1, at.h);
          } else side(left, left?.after ?? left?.before, at);
          if (state.focused) drawItemSurface(ui, at, { focused: true });
        },
      });
    },
  };
}

export interface ChangeItem {
  readonly id: string;
  readonly label: string;
  /** Items are listed under this heading, in the order given. */
  readonly group?: string;
  readonly icon?: DataIcon;
  /** Missing before means added; missing after means removed. Without both the label says it all. */
  readonly before?: string;
  readonly after?: string;
  readonly delta?: string;
  /** Whether the change helps. Leave out when neither. */
  readonly better?: boolean;
  /** Why this change cannot be made. */
  readonly problem?: string;
}
export interface ChangeListProps {
  readonly changes: readonly ChangeItem[];
  readonly selected?: string;
  readonly onSelect?: (id: string) => void;
  readonly status?: CollectionStatus;
}
type ChangeRow = { readonly heading: string } | { readonly item: ChangeItem };

/** Before and after values with their difference, such as a ship refit. */
export function createChangeList(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const list = createVirtualList<ChangeRow>(ui, id, options);
  let cache:
    { changes: unknown; rows: ChangeRow[]; deltaW: number } | undefined;
  return {
    area: list.area,
    reveal: list.reveal,
    focus: list.focus,
    draw(r: Rect, p: ChangeListProps) {
      if (cache?.changes !== p.changes) {
        const rows: ChangeRow[] = [];
        let group: string | undefined,
          deltaW = 0;
        for (const item of p.changes) {
          if (item.group && item.group !== group)
            rows.push({ heading: (group = item.group) });
          rows.push({ item });
          if (item.delta)
            deltaW = Math.max(deltaW, textWidth(ui, item.delta, 14));
        }
        cache = { changes: p.changes, rows, deltaW: Math.min(90, deltaW + 22) };
      }
      const narrow = r.w < 460;
      const kind = (i: ChangeItem) =>
        i.before === undefined && i.after === undefined
          ? "said"
          : i.before === undefined
            ? "add"
            : i.after === undefined
              ? "remove"
              : i.before === i.after
                ? "same"
                : "change";
      list.draw(r, {
        items: cache.rows,
        layoutKey: `${narrow}${fontKey(ui)}`,
        rowHeight: (row) =>
          "heading" in row
            ? 32
            : (narrow && kind(row.item) !== "said" ? 50 : 34) +
              (row.item.problem ? 18 : 0),
        keyOf: (row) =>
          "heading" in row ? `heading-${row.heading}` : row.item.id,
        labelOf: (row) => ("heading" in row ? row.heading : row.item.label),
        isHeading: (row) => "heading" in row,
        stickyHeadings: true,
        mode: p.onSelect ? "single" : "none",
        selected: p.selected === undefined ? undefined : new Set([p.selected]),
        onSelect: p.onSelect && ((_next, key) => p.onSelect!(key)),
        hint: "Up and Down move through the changes",
        describe: (row) =>
          "heading" in row
            ? {}
            : {
                valueText:
                  kind(row.item) === "said"
                    ? ""
                    : kind(row.item) === "add"
                      ? `added ${row.item.after}`
                      : kind(row.item) === "remove"
                        ? `removed ${row.item.before}`
                        : `${row.item.before} to ${row.item.after}`,
                description: [
                  row.item.delta,
                  row.item.better === undefined
                    ? ""
                    : row.item.better
                      ? "Better"
                      : "Worse",
                  row.item.problem,
                ]
                  .filter(Boolean)
                  .join(". "),
              },
        status:
          p.status ??
          (p.changes.length
            ? undefined
            : { kind: "empty", title: "No changes" }),
        render: (row, at, state) => {
          if ("heading" in row) {
            drawHeading(ui, row.heading, at.x + 6, at.y + 10, at.w - 12, 13);
            return;
          }
          const { item } = row,
            c = ui.ctx,
            what = kind(item),
            narrow = r.w < 460 && what !== "said";
          const sign =
            what === "add"
              ? colors.success
              : what === "remove"
                ? colors.danger
                : undefined;
          if (sign) {
            c.fillStyle = alpha(sign, 0.1);
            c.fillRect(at.x, at.y, at.w, at.h - 1);
          }
          drawItemSurface(ui, at, state);
          if (!state.selected) hairline(ui, at.x, at.y + at.h - 1, at.w);
          const h = item.problem ? at.h - 18 : at.h;
          let x = at.x + 8;
          // Added and removed also differ by their sign.
          if (sign)
            drawGlyph(
              ui,
              { x, y: at.y, w: 12, h: narrow ? 26 : h },
              what === "add" ? "plus" : "minus",
              sign,
            );
          else if (item.icon)
            drawDataIcon(
              ui,
              { x: x - 1, y: at.y + (narrow ? 6 : (h - 15) / 2), w: 15, h: 15 },
              item.icon,
            );
          x += 21;
          const right = at.x + at.w - 8;
          const deltaW = item.delta
            ? cache!.deltaW
            : narrow
              ? 0
              : cache!.deltaW;
          const tone =
            item.better === undefined
              ? colors.textSecondary
              : item.better
                ? colors.success
                : colors.danger;
          if (item.delta) {
            const line = narrow ? { y: at.y + 2, h: 24 } : { y: at.y, h };
            boxText(
              ui,
              item.delta,
              { x: right - deltaW, w: deltaW, ...line },
              14,
              tone,
              "end",
            );
            if (item.better !== undefined)
              drawGlyph(
                ui,
                {
                  x: right - textWidth(ui, item.delta, 14) - 17,
                  w: 11,
                  ...line,
                },
                item.better ? "check" : "warning",
                tone,
              );
          }
          const labelW = narrow
            ? right - deltaW - x - 20
            : what === "said"
              ? right - x
              : // Kept close together, so a wide row still reads across.
                Math.min(260, (right - deltaW - x) * 0.4);
          boxText(
            ui,
            item.label,
            { x, y: narrow ? at.y + 2 : at.y, w: labelW, h: narrow ? 24 : h },
            15,
          );
          if (what !== "said") {
            const vx = narrow ? x : x + labelW + 10,
              vw = narrow ? right - x : Math.min(460, right - deltaW - vx - 24),
              vy = narrow ? at.y + 25 : at.y,
              vh = narrow ? 18 : h;
            const dash = "—";
            const bw = narrow
              ? Math.min(vw * 0.45, textWidth(ui, item.before ?? dash, 14) + 1)
              : (vw - 26) / 2;
            boxText(
              ui,
              item.before ?? dash,
              { x: vx, y: vy, w: bw, h: vh },
              14,
              colors.textMuted,
              narrow ? "start" : "end",
            );
            drawGlyph(
              ui,
              { x: vx + bw + 7, y: vy, w: 11, h: vh },
              "right",
              what === "same" ? colors.textMuted : colors.primary,
            );
            boxText(
              ui,
              item.after ?? "Removed",
              { x: vx + bw + 26, y: vy, w: vw - bw - 26, h: vh },
              14,
              item.after === undefined
                ? colors.danger
                : what === "same"
                  ? colors.textSecondary
                  : colors.text,
            );
          }
          if (item.problem) {
            drawGlyph(
              ui,
              { x, y: at.y + h - 3, w: 12, h: 16 },
              "warning",
              colors.danger,
            );
            boxText(
              ui,
              item.problem,
              { x: x + 17, y: at.y + h - 3, w: right - x - 17, h: 16 },
              13,
              colors.danger,
            );
          }
        },
      });
    },
  };
}
