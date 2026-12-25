import {
  calloutHeight,
  drawCallout,
  type CalloutProps,
} from "../kit/display/card";
import { drawIcon, iconPainter } from "../kit/display/icon";
import { clampLines, drawText, nameText } from "../kit/display/text";
import { drawRowContent } from "../kit/data/list-row";
import { createVirtualList } from "../kit/data/virtual-list";
import { alpha } from "../kit/overlays/parts";
import { createDialog } from "../kit/overlays/dialog";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { drawDesignerPriceLine, type DesignerPriceLine } from "./screen";

type Point = readonly [number, number];
/** One ship, or one hull to begin with. */
export interface ChooserShip {
  readonly id: string;
  readonly name: string;
  /** "S · 13 × 9 m". */
  readonly detail: string;
  /** The hull from above in metres: x to the bow, y to port. */
  readonly outline: readonly Point[];
  /** Why it cannot be taken now, in words for the player. */
  readonly off?: string;
  /** Size, material and what else one wants to know before. */
  readonly facts: readonly DesignerPriceLine[];
  readonly note?: { readonly title: string; readonly detail: string };
  /** On the button: "Work on this ship". */
  readonly accept: string;
}
export interface ChooserGroup {
  readonly id: string;
  readonly label: string;
  readonly note?: string;
  readonly ships: readonly ChooserShip[];
}
export interface ShipChooserProps {
  readonly groups: readonly ChooserGroup[];
  readonly accept: (id: string) => void;
  readonly closed: () => void;
}

/** A hull from above with its bow to the right, as large as fits. */
export function drawHullOutline(
  ui: CanvasUI,
  r: Rect,
  outline: readonly Point[],
  color: string = palette.gold,
) {
  if (outline.length < 3) return;
  const xs = outline.map(([x]) => x),
    ys = outline.map(([, y]) => y),
    [x0, x1] = [Math.min(...xs), Math.max(...xs)],
    [y0, y1] = [Math.min(...ys), Math.max(...ys)],
    k = Math.min(r.w / (x1 - x0), r.h / (y1 - y0)),
    left = r.x + (r.w - (x1 - x0) * k) / 2,
    top = r.y + (r.h - (y1 - y0) * k) / 2,
    c = ui.ctx;
  c.save();
  c.beginPath();
  outline.forEach(([x, y], i) => {
    const [px, py] = [left + (x - x0) * k, top + (y1 - y) * k];
    if (i) c.lineTo(px, py);
    else c.moveTo(px, py);
  });
  c.closePath();
  c.fillStyle = alpha(color, 0.18);
  c.fill();
  c.strokeStyle = color;
  c.lineWidth = r.h > 80 ? 2 : 1.25;
  c.lineJoin = "round";
  c.stroke();
  c.restore();
}

type Row =
  | { readonly heading: ChooserGroup }
  | { readonly text: string; readonly of: string }
  | { readonly ship: ChooserShip };
const NOTE = { size: 14, line: 18 };

/** Which ship one works on: one that lies here, or the bare hull of a new one. */
export function createShipChooser(ui: CanvasUI) {
  const id = "designer-ships",
    dialog = createDialog(ui, id),
    list = createVirtualList<Row>(ui, id + "-list", { label: "Ships" });
  let chosen: string | undefined,
    from: readonly ChooserGroup[] | undefined,
    rows: Row[] = [];
  const noteLines = (text: string, w: number) =>
    clampLines(ui, text, w - 20, 4, NOTE.size).lines;

  const about = (r: Rect, ship: ChooserShip) => {
    const picture = Math.min(190, Math.round(r.w * 0.52));
    drawHullOutline(
      ui,
      { x: r.x + 12, y: r.y + 8, w: r.w - 24, h: picture - 16 },
      ship.outline,
      ship.off ? palette.muted : palette.gold,
    );
    let y = r.y + picture + 6;
    drawText(ui, nameText(ship.name), r.x, y, {
      ...{ size: 21, face: "title", width: r.w },
    });
    y += 34;
    for (const line of ship.facts)
      y += drawDesignerPriceLine(ui, { x: r.x, y, w: r.w }, line);
    y += 8;
    const say = (name: string, message: CalloutProps) => {
      const h = calloutHeight(ui, r.w, message);
      drawCallout(ui, `${id}-${name}`, { x: r.x, y, w: r.w, h }, message);
      y += h + 12;
    };
    if (ship.off)
      say("off", { tone: "warning", title: "Not now", detail: ship.off });
    if (ship.note) say("note", { tone: "primary", ...ship.note });
    return y - r.y;
  };
  return {
    isOpen: dialog.isOpen,
    /** With this ship chosen first. */
    open(first?: string) {
      chosen = first;
      dialog.open();
    },
    close: dialog.close,
    draw(p: ShipChooserProps) {
      if (from !== p.groups) {
        from = p.groups;
        rows = p.groups.flatMap((group): Row[] => [
          { heading: group },
          ...(group.note ? [{ text: group.note, of: group.id }] : []),
          ...group.ships.map((ship) => ({ ship })),
        ]);
      }
      const all = p.groups.flatMap(({ ships }) => ships),
        ship =
          all.find((s) => s.id === chosen) ?? all.find((s) => !s.off) ?? all[0];
      dialog.draw({
        title: "Which ship?",
        subtitle: "Work on one of your ships, or begin a new one.",
        icon: iconPainter("ship"),
        size: "xl",
        height: 660,
        initialFocus: id + "-list",
        onClose: p.closed,
        actions: [
          { id: "cancel", label: "Close", action: () => {} },
          {
            id: "take",
            label: ship?.accept ?? "Work on this ship",
            variant: "primary",
            disabled: !ship || !!ship.off,
            action: () => ship && p.accept(ship.id),
          },
        ],
        draw(r) {
          const split = r.w >= 700,
            side = split ? 330 : r.w,
            listW = split ? r.w - side - 24 : r.w,
            listH = split ? Math.max(r.h, 420) : 300;
          list.draw(
            { x: r.x, y: r.y, w: listW, h: listH },
            {
              items: rows,
              keyOf: (row) =>
                "ship" in row
                  ? row.ship.id
                  : "heading" in row
                    ? `group:${row.heading.id}`
                    : `note:${row.of}`,
              labelOf: (row) =>
                "ship" in row
                  ? row.ship.name
                  : "heading" in row
                    ? row.heading.label
                    : row.text,
              isHeading: (row) => !("ship" in row),
              describe: (row) =>
                "ship" in row
                  ? {
                      description: [row.ship.detail, row.ship.off]
                        .filter(Boolean)
                        .join(", "),
                    }
                  : {},
              rowHeight: (row, _i, w) =>
                "ship" in row
                  ? 62
                  : "heading" in row
                    ? 38
                    : noteLines(row.text, w).length * NOTE.line + 10,
              mode: "single",
              selected: new Set(ship ? [ship.id] : []),
              activateOnClick: true,
              onSelect: (keys) => {
                const [key] = keys;
                if (key) chosen = key;
                ui.invalidate();
              },
              onActivate: (row) => {
                if ("ship" in row) chosen = row.ship.id;
                ui.invalidate();
              },
              render: (row, at, state) => {
                if ("heading" in row) {
                  drawIcon(
                    ui,
                    { x: at.x + 8, y: at.y + 11, w: 18, h: 18 },
                    "ship",
                    { color: palette.gold },
                  );
                  drawText(ui, row.heading.label, at.x + 36, at.y + 10, {
                    ...{ size: 17, face: "title", width: at.w - 46 },
                  });
                  return;
                }
                if ("text" in row) {
                  noteLines(row.text, at.w).forEach((line, i) =>
                    drawText(ui, line, at.x + 10, at.y + 2 + i * NOTE.line, {
                      ...{ size: NOTE.size, color: palette.muted },
                    }),
                  );
                  return;
                }
                const { name, detail, outline, off } = row.ship;
                drawRowContent(
                  ui,
                  `${id}:${row.ship.id}`,
                  at,
                  {
                    title: nameText(name),
                    detail: off ? `${detail} · ${off}` : detail,
                    icon: (_: CanvasUI, box: Rect) =>
                      drawHullOutline(
                        ui,
                        box,
                        outline,
                        off ? palette.muted : palette.gold,
                      ),
                  },
                  state,
                );
              },
            },
          );
          if (!ship) return listH;
          const h = about(
            split
              ? { x: r.x + r.w - side, y: r.y, w: side, h: r.h }
              : { x: r.x, y: r.y + listH + 14, w: side, h: r.h },
            ship,
          );
          return split ? Math.max(listH, h) : listH + 14 + h;
        },
      });
    },
  };
}
