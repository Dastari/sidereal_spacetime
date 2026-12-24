import {
  buttonWidth,
  drawButton,
  drawIconButton,
} from "../kit/display/button";
import { calloutHeight, drawCallout } from "../kit/display/card";
import { drawPlate } from "../kit/display/hud";
import { drawIcon, iconPainter, type KitIcon } from "../kit/display/icon";
import {
  drawSectionHeading,
  drawSeparator,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import {
  createPropertyGrid,
  type PropertyGroup,
} from "../kit/data/property-grid";
import { createTree } from "../kit/data/tree";
import { drawSegmented } from "../kit/choices/toggles";
import { drawSearchBox } from "../kit/forms/text-fields";
import { drawDeveloperPanel } from "../developer/panel";
import type { Rect } from "../layout";
import { CanvasUI, palette } from "../toolkit";
import { designerLayout, type DesignerSide } from "./layout";
import { drawDesignerWorld, type DesignerWorldProps } from "./overlay";

export interface DesignerStep {
  readonly label: string;
  readonly run: () => void;
}
/** One kind of thing that can be placed. */
export interface DesignerPart {
  readonly id: string;
  readonly name: string;
  /** What it costs, or that it lies in the storage. */
  readonly price: string;
}
export interface DesignerPartGroup {
  readonly id: string;
  readonly label: string;
  readonly icon: KitIcon;
  readonly parts: readonly DesignerPart[];
}
export interface DesignerPriceLine {
  readonly label: string;
  readonly price: string;
}
export interface ShipDesignerProps {
  readonly shipName: string;
  readonly place: string;
  readonly undo?: DesignerStep;
  readonly redo?: DesignerStep;
  readonly leave: () => void;
  readonly shelf: {
    readonly groups: readonly DesignerPartGroup[];
    readonly picked?: string;
    readonly pick: (id: string) => void;
  };
  /** The piece in the ship that is chosen, or the one in the hand. */
  readonly piece?: {
    readonly name: string;
    readonly detail: string;
    /** In the hand: it follows the pointer until it is placed. */
    readonly held?: boolean;
    readonly actions: readonly {
      readonly id: string;
      readonly label: string;
      readonly icon: KitIcon;
      readonly hint?: string;
      readonly danger?: boolean;
      /** Why it cannot be done. */
      readonly blocked?: string;
      readonly run: () => void;
    }[];
  };
  readonly numbers: readonly PropertyGroup[];
  /** What is wrong with the design as it stands. */
  readonly problems: readonly string[];
  readonly prices: readonly DesignerPriceLine[];
  readonly total: string;
  /** Left out while nothing has changed. */
  readonly review?: () => void;
  readonly world?: DesignerWorldProps;
}

/** The builder paints on a canvas of its own, over the ship that is drawn underneath. */
export const createShipDesignerCanvas = (canvas: HTMLCanvasElement) =>
  new CanvasUI(canvas, undefined, { label: "Ship builder", scopedInput: true });

/** Shelf, ship and price around the ship, which stays in the open middle. */
export function createShipDesigner(ui: CanvasUI) {
  const tree = createTree(ui, "designer-parts", { label: "Parts" });
  const grid = createPropertyGrid(ui, "designer-numbers", {
    label: "Numbers of the ship",
  });
  let query = "",
    side: DesignerSide = "parts",
    expanded: ReadonlySet<string> | undefined,
    list: { groups: unknown; query: string; nodes: ShelfNodes } | undefined;

  type ShelfNodes = ReturnType<typeof shelfNodes>;
  const shelfNodes = (groups: readonly DesignerPartGroup[], find: string) => {
    const wanted = find.trim().toLowerCase();
    return groups.flatMap((g) => {
      const parts = g.parts.filter((part) =>
        part.name.toLowerCase().includes(wanted),
      );
      return parts.length
        ? [
            {
              id: `group:${g.id}`,
              label: g.label,
              icon: iconPainter(g.icon),
              children: parts.map((part) => ({
                id: part.id,
                label: nameText(part.name),
                detail: part.price,
              })),
            },
          ]
        : [];
    });
  };
  const shelf = (r: Rect, p: ShipDesignerProps["shelf"]) => {
    if (list?.groups !== p.groups || list.query !== query)
      list = { groups: p.groups, query, nodes: shelfNodes(p.groups, query) };
    const nodes = list.nodes,
      box = 40;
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
    tree.draw(
      { x: r.x - 6, y: r.y + box + 14, w: r.w + 12, h: r.h - box - 14 },
      {
        nodes,
        // A search opens everything it finds.
        expanded: query
          ? new Set(nodes.map(({ id }) => id))
          : (expanded ??= new Set(nodes.map(({ id }) => id))),
        onExpanded: (next) => {
          expanded = next;
          ui.invalidate();
        },
        mode: "single",
        selected: new Set(p.picked ? [p.picked] : []),
        onSelect: (next) => {
          const id = [...next][0];
          if (id && !id.startsWith("group:")) p.pick(id);
        },
        status: nodes.length
          ? undefined
          : { kind: "empty", title: "No part has this name" },
      },
    );
  };

  const LINE = 25;
  const ship = (r: Rect, p: ShipDesignerProps) => {
    const problem = p.problems.length
      ? ({
          tone: "danger",
          title:
            p.problems.length === 1
              ? "This has to be solved first"
              : `${p.problems.length} things have to be solved first`,
          detail: p.problems.slice(0, 2).join(" "),
        } as const)
      : undefined;
    const warn = problem ? calloutHeight(ui, r.w, problem) + 14 : 0,
      button = 48;
    // The end of a long list is on the page before paying.
    const most = Math.max(1, Math.floor((r.h * 0.34) / LINE)),
      lines =
        p.prices.length > most
          ? [
              ...p.prices.slice(0, most - 1),
              { label: `${p.prices.length - most + 1} more`, price: "" },
            ]
          : p.prices;
    const priceH = 36 + Math.max(1, lines.length) * LINE + 48,
      foot = r.y + r.h - button,
      priceY = foot - 14 - priceH;
    grid.draw(
      { x: r.x - 4, y: r.y, w: r.w + 8, h: Math.max(0, priceY - r.y - warn - 10) },
      { groups: p.numbers },
    );
    if (problem)
      drawCallout(
        ui,
        "designer-problem",
        { x: r.x, y: priceY - warn, w: r.w, h: warn },
        problem,
      );
    drawSectionHeading(ui, { x: r.x, y: priceY, w: r.w, h: 24 }, "Changes");
    let y = priceY + 34;
    if (!lines.length)
      drawText(ui, "Nothing changed yet", r.x, y, {
        size: 15,
        color: palette.muted,
      });
    for (const { label, price } of lines) {
      const w = price ? textWidth(ui, price, 15) + 12 : 0;
      drawText(ui, label, r.x, y, { size: 15, width: r.w - w });
      drawText(ui, price, r.x + r.w, y, { size: 15, align: "right" });
      y += LINE;
    }
    y = foot - 14 - 38;
    drawSeparator(ui, { x: r.x, y: y - 8, w: r.w, h: 1 });
    drawText(ui, "To pay", r.x, y + 4, { size: 18, face: "title" });
    drawText(ui, p.total, r.x + r.w, y + 2, {
      size: 21,
      face: "title",
      align: "right",
      color: palette.gold,
    });
    drawButton(
      ui,
      "designer-review",
      "Check and pay",
      { x: r.x, y: foot, w: r.w, h: button },
      () => p.review?.(),
      {
        variant: "primary",
        icon: "receipt",
        disabled: !p.review || !!p.problems.length,
      },
    );
  };

  const bar = (r: Rect, p: ShipDesignerProps) => {
    drawPlate(ui, r, { opacity: 0.96 });
    const h = 38,
      y = r.y + (r.h - h) / 2,
      wide = r.w >= 900;
    drawIcon(ui, { x: 18, y: y + 7, w: 24, h: 24 }, "wrench", {
      color: palette.gold,
    });
    let right = r.x + r.w - 14;
    const leaveW = wide
      ? buttonWidth(ui, "Leave", { icon: "sign-out", hint: "Esc", size: "md" })
      : h;
    right -= leaveW;
    const leave = { x: right, y, w: leaveW, h };
    if (wide)
      drawButton(ui, "designer-leave", "Leave", leave, p.leave, {
        icon: "sign-out",
        hint: "Esc",
      });
    else
      drawIconButton(ui, "designer-leave", "sign-out", "Leave", leave, p.leave);
    right -= 12;
    for (const [id, name, step] of [
      ["redo", "Do again", p.redo],
      ["undo", "Undo", p.undo],
    ] as const) {
      const text = step ? `${name}: ${step.label}` : `Nothing to ${name.toLowerCase()}`,
        w =
          id === "undo" && step && r.w >= 1180
            ? Math.min(320, buttonWidth(ui, text, { icon: id, size: "md" }))
            : h;
      right -= w + 6;
      const at = { x: right, y, w, h };
      if (w > h)
        drawButton(ui, "designer-" + id, text, at, () => step?.run(), {
          icon: id,
        });
      else
        drawIconButton(ui, "designer-" + id, id, text, at, () => step?.run(), {
          disabled: !step,
        });
    }
    drawText(ui, "Ship builder", 54, y - 1, {
      size: 18,
      face: "title",
      width: right - 66,
    });
    drawText(ui, p.place, 54, y + 23, {
      size: 13,
      color: palette.muted,
      width: right - 66,
    });
  };

  /** The chosen piece with what can be done to it, at the foot of the picture. */
  const piece = (
    area: Rect,
    p: NonNullable<ShipDesignerProps["piece"]>,
  ) => {
    const h = 62,
      icons = area.w < 720,
      widths = p.actions.map((a) =>
        icons
          ? 44
          : buttonWidth(ui, a.label, { icon: a.icon, hint: a.hint, size: "md" }),
      ),
      tools = widths.reduce((sum, w) => sum + w + 8, 0),
      name = nameText(p.name),
      w = Math.min(
        area.w,
        Math.max(textWidth(ui, name, 17), textWidth(ui, p.detail, 13)) +
          tools +
          44,
      ),
      r = {
        x: area.x + (area.w - w) / 2,
        y: area.y + area.h - h - 4,
        w,
        h,
      };
    drawPlate(ui, r, {
      opacity: 0.96,
      accent: p.held ? palette.gold : palette.blue,
    });
    const text = w - tools - 34;
    drawText(ui, p.name, r.x + 16, r.y + 12, {
      size: 17,
      width: text,
      name: true,
    });
    drawText(ui, p.detail, r.x + 16, r.y + 36, {
      size: 13,
      color: palette.muted,
      width: text,
    });
    let x = r.x + w - 12 - tools + 8;
    p.actions.forEach((a, i) => {
      const at = { x, y: r.y + 12, w: widths[i]!, h: 38 },
        id = "designer-piece-" + a.id;
      if (icons)
        drawIconButton(ui, id, a.icon, a.blocked ?? a.label, at, a.run, {
          disabled: !!a.blocked,
        });
      else
        drawButton(ui, id, a.label, at, a.run, {
          icon: a.icon,
          hint: a.hint,
          disabled: !!a.blocked,
          reason: a.blocked,
          ...(a.danger ? { variant: "danger" as const } : {}),
        });
      x += widths[i]! + 8;
    });
  };

  return {
    draw(p: ShipDesignerProps) {
      const at = designerLayout(ui.width, ui.height);
      if (p.world)
        drawDesignerWorld(ui, { x: 0, y: 0, w: ui.width, h: ui.height }, p.world);
      if (p.piece) piece(at.world, p.piece);
      const shipPanel = {
        title: nameText(p.shipName),
        detail: p.prices.length ? "" : "as it is now",
        icon: "ship" as const,
      };
      if (at.only) {
        const r = drawDeveloperPanel(ui, "designer-side", at.only, {
          title: side === "parts" ? "Parts" : shipPanel.title,
          icon: side === "parts" ? "grid" : "ship",
        });
        drawSegmented(
          ui,
          "designer-sides",
          { x: r.x, y: r.y, w: r.w, h: 38 },
          {
            label: "Show",
            value: side,
            change: (next: DesignerSide) => {
              side = next;
              ui.invalidate();
            },
            options: [
              { value: "parts", label: "Parts" },
              { value: "ship", label: "Ship and price" },
            ],
          },
        );
        const inner = { ...r, y: r.y + 50, h: r.h - 50 };
        if (side === "parts") shelf(inner, p.shelf);
        else ship(inner, p);
      } else {
        shelf(
          drawDeveloperPanel(ui, "designer-shelf", at.parts!, {
            title: "Parts",
            icon: "grid",
          }),
          p.shelf,
        );
        ship(drawDeveloperPanel(ui, "designer-ship", at.ship!, shipPanel), p);
      }
      bar(at.bar, p);
      return at;
    },
  };
}
