import type { EmblemId } from "@sidereal/content/ship-prefab";
import { drawFactionEmblem } from "../faction-emblem";
import { createScrollArea } from "../kit/data/scroll-area";
import { control, isPressed, roving } from "../kit/choices/input";
import { chamfer, colors, fade, focusRing, inset } from "../kit/choices/paint";
import { drawSegmented } from "../kit/choices/toggles";
import {
  clampLines,
  drawSectionHeading,
  drawText,
  nameText,
} from "../kit/display/text";
import { drawTextField } from "../kit/forms/text-fields";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";

/** Colours of a ship: hull, second colour and accent. */
export interface DesignerColours {
  readonly id: string;
  readonly label: string;
  readonly bands: readonly string[];
}
/** How the ship looks (#1493): none of it changes how it flies. */
export interface DesignerLookProps {
  readonly colours: readonly DesignerColours[];
  readonly colour: string;
  readonly setColour: (id: string) => void;
  /** Left out for a ship whose cockpit cannot be exchanged. */
  readonly cockpits?: readonly {
    readonly id: string;
    readonly label: string;
  }[];
  readonly cockpit?: string;
  readonly setCockpit: (id: string) => void;
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly number: string;
  readonly setNumber: (number: string) => void;
  readonly emblems: readonly EmblemId[];
  readonly emblem: EmblemId;
  readonly setEmblem: (emblem: EmblemId) => void;
  /** What it takes, such as how much paint. */
  readonly note?: string;
  readonly disabled?: boolean;
}

const GAP = 8;
interface Tile {
  readonly id: string;
  readonly label: string;
}
/** Large choices of which one is taken; the picture on each is the caller's. */
export function drawTiles<T extends Tile>(
  ui: CanvasUI,
  id: string,
  r: Pick<Rect, "x" | "y" | "w">,
  p: {
    readonly label: string;
    readonly tiles: readonly T[];
    readonly value: string;
    readonly columns: number;
    readonly height: number;
    readonly disabled?: boolean;
    readonly change: (id: string) => void;
    readonly paint: (tile: T, r: Rect) => void;
  },
) {
  const w = (r.w - GAP * (p.columns - 1)) / p.columns,
    items = p.tiles.map((t, i) => ({
      id: `${id}-${t.id}`,
      rect: {
        x: r.x + (i % p.columns) * (w + GAP),
        y: r.y + Math.floor(i / p.columns) * (p.height + GAP),
        ...{ w, h: p.height },
      },
      disabled: p.disabled,
    })),
    grid = roving(ui, items, `${id}-${p.value}`, { hint: "Arrow keys choose" }),
    c = ui.ctx;
  p.tiles.forEach((tile, i) => {
    const { id: itemId, rect } = items[i]!,
      on = tile.id === p.value,
      over = !p.disabled && (ui.hover === itemId || isPressed(ui, itemId));
    c.save();
    chamfer(c, inset(rect, 1), 5);
    c.fillStyle = on ? fade(colors.primary, 0.16) : colors.input;
    c.fill();
    c.clip();
    c.globalAlpha = p.disabled && !on ? 0.45 : 1;
    p.paint(tile, rect);
    c.restore();
    chamfer(c, inset(rect, on ? 0.5 : 1), 5);
    c.lineWidth = on ? 2 : 1;
    c.strokeStyle = on
      ? colors.primary
      : over
        ? colors.text
        : fade(colors.textSecondary, 0.5);
    c.stroke();
    focusRing(ui, itemId, rect, -2);
    control(ui, itemId, rect, {
      disabled: p.disabled,
      grid,
      action: () => !on && p.change(tile.id),
      a11y: {
        role: "option",
        label: `${p.label}: ${tile.label}`,
        selected: on,
        position: { index: i, total: p.tiles.length },
      },
    });
  });
  return Math.ceil(p.tiles.length / p.columns) * (p.height + GAP) - GAP;
}

/** Colours, cockpit and what is painted on the hull. */
export function createDesignerLook(ui: CanvasUI) {
  const area = createScrollArea(ui, "designer-look", { label: "look" });
  return {
    draw(r: Rect, p: DesignerLookProps) {
      area.draw(r, (view) => {
        const { x, w, disabled } = { ...p, x: view.x, w: view.w };
        let y = view.y;
        const heading = (label: string) => {
          drawSectionHeading(ui, { x, y, w, h: 24 }, label);
          y += 34;
        };
        if (p.note) {
          for (const line of clampLines(ui, p.note, w, 3, 14).lines) {
            drawText(ui, line, x, y, { size: 14, color: palette.muted });
            y += 18;
          }
          y += 10;
        }
        heading("Colours");
        y +=
          drawTiles(
            ui,
            "designer-colours",
            { x, y, w },
            {
              ...{ label: "Colours", tiles: p.colours, value: p.colour },
              ...{ columns: 2, height: 58, disabled, change: p.setColour },
              paint: ({ bands, label }, at) => {
                const all = bands.length + 1;
                // The hull has most of the paint.
                bands.forEach((color, i) => {
                  const from = i && (at.w * (i + 1)) / all;
                  ui.ctx.fillStyle = color;
                  ui.ctx.fillRect(at.x + from, at.y, at.w - from, 30);
                });
                drawText(ui, nameText(label), at.x + 8, at.y + 36, {
                  ...{ size: 13, width: at.w - 16 },
                });
              },
            },
          ) + 20;
        if (p.cockpits && p.cockpit) {
          heading("Cockpit");
          drawSegmented(
            ui,
            "designer-cockpit",
            { x, y, w, h: 38 },
            {
              ...{ label: "Cockpit", value: p.cockpit, disabled },
              options: p.cockpits.map(({ id, label }) => ({
                ...{ value: id, label },
              })),
              change: p.setCockpit,
            },
          );
          y += 58;
        }
        heading("On the hull");
        for (const [id, label, value, max, change] of [
          ["designer-name", "Name", p.name, 16, p.setName],
          ["designer-number", "Number", p.number, 10, p.setNumber],
        ] as const)
          y +=
            drawTextField(
              ui,
              id,
              { x, y, w },
              {
                ...{ label, value, max, change, disabled },
                ...{ count: true, clearable: true },
              },
            ) + 12;
        drawText(ui, "Emblem", x, y, { size: 14, color: palette.muted });
        y += 22;
        const label = (id: EmblemId) =>
          id === "none" ? "No emblem" : id[0]!.toUpperCase() + id.slice(1);
        y += drawTiles(
          ui,
          "designer-emblem",
          { x, y, w },
          {
            label: "Emblem",
            tiles: p.emblems.map((id) => ({ id, label: label(id) })),
            ...{
              value: p.emblem,
              columns: Math.max(
                1,
                Math.min(6, Math.floor((w + GAP) / (48 + GAP))),
              ),
              height: 44,
              disabled,
            },
            change: (id) => p.setEmblem(id as EmblemId),
            paint: ({ id }, at) => {
              if (id === "none")
                return drawText(ui, "None", at.x + at.w / 2, at.y + 14, {
                  ...{ size: 13, least: 11, width: at.w - 6, align: "center" },
                });
              const size = Math.min(at.w, at.h) - 12;
              drawFactionEmblem(
                ui,
                {
                  x: at.x + (at.w - size) / 2,
                  y: at.y + (at.h - size) / 2,
                  ...{ w: size, h: size },
                },
                id,
                id === p.emblem ? palette.gold : palette.text,
              );
            },
          },
        );
        return y - view.y + 8;
      });
    },
  };
}
