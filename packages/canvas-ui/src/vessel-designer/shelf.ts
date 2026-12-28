import { drawIcon, type KitIcon } from "../kit/display/icon";
import { clampLines, drawText, nameText } from "../kit/display/text";
import { drawRowContent } from "../kit/data/list-row";
import { createVirtualList } from "../kit/data/virtual-list";
import { drawSearchBox } from "../kit/forms/text-fields";
import type { Rect } from "../layout";
import { requestImage } from "../service-window";
import { type CanvasUI, palette } from "../toolkit";

/** One kind of thing that can be placed. */
export interface DesignerPart {
  readonly id: string;
  readonly name: string;
  /** "2 × 1 tiles". */
  readonly size?: string;
  /** What it costs. */
  readonly price: string;
  /** Address of its picture. Without one its group's icon stands there. */
  readonly picture?: string;
  /** Why it cannot be taken now, in a few words. */
  readonly off?: string;
  /** What has to come first: pressing the part takes this in the hand, so nobody has to look for it. */
  readonly first?: string;
}
export interface DesignerPartGroup {
  readonly id: string;
  readonly label: string;
  readonly icon: KitIcon;
  /** What has to be known before one takes something from this group. */
  readonly note?: string;
  readonly parts: readonly DesignerPart[];
}
export interface DesignerShelfProps {
  readonly groups: readonly DesignerPartGroup[];
  readonly picked?: string;
  readonly pick: (id: string) => void;
}

type Row =
  | { kind: "group"; group: DesignerPartGroup }
  | { kind: "note"; group: DesignerPartGroup }
  | { kind: "part"; group: DesignerPartGroup; part: DesignerPart };
const rowsOf = (groups: readonly DesignerPartGroup[], find: string): Row[] => {
  const wanted = find.trim().toLowerCase();
  return groups.flatMap((group): Row[] => {
    const parts = group.parts.filter(({ name }) =>
      name.toLowerCase().includes(wanted),
    );
    return parts.length
      ? [
          { kind: "group", group },
          ...(group.note ? [{ kind: "note", group } as const] : []),
          ...parts.map((part) => ({ kind: "part", group, part }) as const),
        ]
      : [];
  });
};
const NOTE = { size: 14, line: 18 },
  SEARCH = 40;

/** Everything one can take, with its picture, its size and what it costs. */
export function createDesignerShelf(ui: CanvasUI) {
  const list = createVirtualList<Row>(ui, "designer-parts", { label: "Parts" });
  let query = "",
    shown: { groups: unknown; query: string; rows: Row[] } | undefined;
  const noteLines = (group: DesignerPartGroup, width: number) =>
    clampLines(ui, group.note!, width - 20, 4, NOTE.size).lines;
  const picture = (part: DesignerPart, icon: KitIcon) => {
    const image =
      part.picture && typeof Image !== "undefined"
        ? requestImage(ui, part.picture)
        : undefined;
    return image?.complete && image.naturalWidth
      ? { image, fit: "contain" as const }
      : (_: CanvasUI, r: Rect, color: string) =>
          drawIcon(
            ui,
            {
              x: r.x + r.w * 0.2,
              y: r.y + r.h * 0.2,
              w: r.w * 0.6,
              h: r.h * 0.6,
            },
            icon,
            { color },
          );
  };
  return {
    draw(r: Rect, p: DesignerShelfProps) {
      drawSearchBox(
        ui,
        "designer-find",
        { x: r.x, y: r.y, w: r.w },
        {
          value: query,
          placeholder: "Find a part",
          change: (next) => {
            query = next;
            ui.invalidate();
          },
        },
      );
      if (shown?.groups !== p.groups || shown.query !== query)
        shown = { groups: p.groups, query, rows: rowsOf(p.groups, query) };
      const { rows } = shown;
      list.draw(
        { x: r.x - 6, y: r.y + SEARCH + 12, w: r.w + 12, h: r.h - SEARCH - 12 },
        {
          items: rows,
          keyOf: (row) =>
            row.kind === "part" ? row.part.id : `${row.kind}:${row.group.id}`,
          labelOf: (row) =>
            row.kind === "part" ? row.part.name : row.group.label,
          isHeading: (row) => row.kind !== "part",
          isDisabled: (row) =>
            row.kind === "part" && !!row.part.off && !row.part.first,
          describe: (row) =>
            row.kind === "part"
              ? {
                  description: [row.part.size, row.part.price, row.part.off]
                    .filter(Boolean)
                    .join(", "),
                }
              : {},
          rowHeight: (row, _i, width) =>
            row.kind === "part"
              ? 56
              : row.kind === "group"
                ? 38
                : noteLines(row.group, width).length * NOTE.line + 10,
          mode: "single",
          selected: new Set(p.picked ? [p.picked] : []),
          activateOnClick: true,
          onActivate: (row) =>
            row.kind === "part" &&
            p.pick((row.part.off && row.part.first) || row.part.id),
          status: rows.length
            ? undefined
            : { kind: "empty", title: "No part has this name" },
          render: (row, at, state) => {
            const { group } = row;
            if (row.kind === "group") {
              drawIcon(
                ui,
                { x: at.x + 10, y: at.y + 11, w: 18, h: 18 },
                group.icon,
                { color: palette.gold },
              );
              drawText(ui, group.label, at.x + 38, at.y + 10, {
                size: 17,
                face: "title",
                width: at.w - 48,
              });
              return;
            }
            if (row.kind === "note") {
              noteLines(group, at.w).forEach((line, i) =>
                drawText(ui, line, at.x + 10, at.y + 2 + i * NOTE.line, {
                  size: NOTE.size,
                  color: palette.muted,
                }),
              );
              return;
            }
            const { part } = row;
            drawRowContent(
              ui,
              `designer-parts:${part.id}`,
              at,
              {
                title: nameText(part.name),
                detail: [part.size, part.off ?? part.price]
                  .filter(Boolean)
                  .join(" · "),
                icon: picture(part, group.icon),
              },
              state,
            );
          },
        },
      );
    },
  };
}
