/**
 * The People room of developer mode (#876, #877): station posts and shopkeepers
 * on the real station floor plan, matching `attachments/developer-mode/people.webp`.
 * Reuses the exact layout and kit parts of `system.ts` (outliner, map view, panel,
 * property grid, toolbar).
 */
import { createMapView, type MapFrame } from "../kit/data/map-view";
import { createPropertyGrid } from "../kit/data/property-grid";
import type { PropertyGroup } from "../kit/data/property-grid";
import type { CollectionStatus } from "../kit/data/paint";
import { drawStatusMessage } from "../kit/data/paint";
import { pushControl } from "../kit/data/interaction";
import { drawButton } from "../kit/display/button";
import type { KitIcon } from "../kit/display/icon";
import { drawIcon } from "../kit/display/icon";
import { drawPlate } from "../kit/display/hud";
import {
  alpha,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import { drawToolbar, type ToolbarItem } from "../kit/overlays/toolbar";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import {
  createDeveloperOutliner,
  type DeveloperOutlinerProps,
} from "./outliner";
import { drawDeveloperPanel } from "./panel";
import { systemLayout } from "./system";

type Place = { readonly x: number; readonly y: number };
export interface PeopleFloorRoom {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly outline: readonly Place[];
}
export interface PeopleFloorPerson extends Place {
  readonly id: string;
  readonly name: string;
  readonly icon: KitIcon;
  readonly color: string;
  /** Direction they face, radians (0 = +Y, counter-clockwise). */
  readonly facing: number;
  readonly seated?: boolean;
  readonly draggable?: boolean;
  /** What they see and hear for the security of the station: metres, and radians to each side. */
  readonly senses?: {
    readonly seesM: number;
    readonly halfAngle: number;
    readonly hearsM: number;
  };
}
export interface PeopleFloorLink {
  readonly id: string;
  readonly from: Place;
  readonly to: Place;
  readonly color?: string;
}
/** The day of the selected person: the ways as lines, the stops with their numbers. */
export interface PeopleFloorRound {
  readonly ways: readonly (readonly Place[])[];
  readonly stops: readonly (Place & { readonly label: string })[];
  /** Which stop the form is about. */
  readonly at?: number;
  readonly choose?: (stop: number) => void;
}
export interface DeveloperPeopleProps {
  readonly outliner: DeveloperOutlinerProps;
  /** Bottom button in the outliner ("+ New person"), when editing a draft. */
  readonly add?: {
    readonly label: string;
    readonly run: () => void;
    readonly disabled?: boolean;
  };
  readonly tools: readonly ToolbarItem[];
  readonly title: string;
  readonly detail: string;
  readonly floor?: {
    readonly bounds: readonly [number, number, number, number];
    readonly rooms: readonly PeopleFloorRoom[];
    readonly people: readonly PeopleFloorPerson[];
    readonly links?: readonly PeopleFloorLink[];
    readonly round?: PeopleFloorRound;
  };
  readonly status?: CollectionStatus;
  readonly selected?: string;
  readonly select: (id: string | undefined) => void;
  /** Drag a standing post to a new spot on the floor. `done`: pointer released. */
  readonly move?: (id: string, to: Place, done: boolean) => void;
  readonly placing?: {
    readonly label: string;
    readonly put: (at: Place) => void;
  };
  readonly form?: {
    readonly title: string;
    readonly detail: string;
    readonly icon: KitIcon;
    readonly tools: readonly ToolbarItem[];
    readonly groups: readonly PropertyGroup[];
    /** Optional 3D crew portrait drawn at the top of the right panel. */
    readonly portrait?: (r: Rect) => void;
    readonly close: () => void;
  };
}

const BAR = 44;

export function createDeveloperPeople(ui: CanvasUI, id: string) {
  const outliner = createDeveloperOutliner(ui, id + "-list", {
      expanded: ["shops", "guards", "visitors"],
    }),
    grid = createPropertyGrid(ui, id + "-fields", { label: "Values" }),
    view = createMapView(ui, id + "-floor", {
      label: "Station floor plan",
      limits: [0.02, 2],
      margin: 40,
    });
  let last: MapFrame | undefined;

  const drag = (
    frame: MapFrame,
    from: Place,
    move: (to: Place, done: boolean) => void,
  ) => {
    let to = from;
    return {
      drag: (dx: number, dy: number) => {
        const { scale } = frame.camera;
        to = { x: to.x + dx * scale, y: to.y - dy * scale };
        move(to, false);
      },
      drop: () => move(to, true),
      cancel: () => move(from, true),
    };
  };
  let held: { key: string; grip: ReturnType<typeof drag> } | undefined;
  const grip = (
    key: string,
    frame: MapFrame,
    from: Place,
    move: ((to: Place, done: boolean) => void) | undefined,
  ) => {
    if (!move) return {};
    const own = () => {
      if (held?.key !== key) held = { key, grip: drag(frame, from, move) };
      return held.grip;
    };
    return {
      drag: (dx: number, dy: number) => own().drag(dx, dy),
      drop: () => {
        const h = held;
        held = undefined;
        if (h?.key === key) h.grip.drop();
      },
      cancel: () => {
        const h = held;
        held = undefined;
        if (h?.key === key) h.grip.cancel();
      },
    };
  };

  const head = (r: Rect, p: DeveloperPeopleProps) => {
    const bar = { ...r, h: BAR };
    drawPlate(ui, bar, { opacity: 0.95 });
    ui.panels.push(bar);
    const right = bar.x + bar.w - 6;
    const name = Math.min(
      Math.max(textWidth(ui, p.title, 15), textWidth(ui, p.detail, 12)) + 8,
      (right - bar.x) * 0.36,
    );
    drawText(ui, p.title, bar.x + 12, bar.y + 6, { size: 15, width: name });
    drawText(ui, p.detail, bar.x + 12, bar.y + 25, {
      size: 12,
      color: palette.muted,
      width: name,
    });
    const x = bar.x + 12 + name + 8;
    drawToolbar(
      ui,
      id + "-tools",
      { x, y: bar.y + 6, w: Math.max(0, right - x), h: 32 },
      p.tools,
      { frame: false },
    );
    const said = p.placing?.label;
    if (!said) return;
    const text = clampLines(ui, said, r.w - 60, 1, 14).lines[0] ?? "",
      w = textWidth(ui, text, 14) + 44,
      note = { x: r.x + (r.w - w) / 2, y: bar.y + BAR + 16, w, h: 30 };
    drawPlate(ui, note, { opacity: 0.95 });
    drawIcon(ui, { x: note.x + 10, y: note.y + 7, w: 16, h: 16 }, "locate", {
      color: palette.gold,
    });
    drawText(ui, text, note.x + 32, note.y + 7, { size: 14 });
  };

  const drawFloor = (all: Rect, p: DeveloperPeopleProps) => {
    const { floor } = p,
      r = floor ? { ...all, y: all.y + BAR + 8, h: all.h - BAR - 8 } : all;
    if (!floor) {
      drawPlate(ui, r, { opacity: 0.95 });
      if (p.status) drawStatusMessage(ui, id + "-status", r, p.status);
      return;
    }
    const c = ui.ctx;
    last = view.draw(
      r,
      {
        bounds: floor.bounds,
        areas: floor.rooms.map((rm) => ({
          id: `room:${rm.id}`,
          // The name stands in the corner below: people stand in the middle.
          label: rm.name,
          color: rm.color,
          press: false,
          loops: [rm.outline.map(({ x, y }) => [x, y] as const)],
        })),
        lines: [
          ...(floor.round?.ways ?? [])
            .filter((way) => way.length > 1)
            .map((way, i) => ({
              id: `way:${i}`,
              points: way.map(({ x, y }) => [x, y] as const),
              color: "#a987e0",
              width: 2.5,
            })),
          ...(floor.links ?? []).map((link) => ({
            id: link.id,
            points: [
              [link.from.x, link.from.y] as const,
              [link.to.x, link.to.y] as const,
            ],
            color: link.color ?? alpha(palette.gold, 0.85),
            width: 2.5,
          })),
        ],
        marks: [],
      },
      {
        selected: p.selected,
        onSelect: p.select,
        onPlace: ([x, y]) =>
          p.placing ? p.placing.put({ x, y }) : p.select(undefined),
        over: (frame) => {
          const project = ({ x, y }: Place) => {
            const [px, py] = frame.pixel([x, y]);
            return { x: px, y: py };
          };
          for (const { senses, facing, ...eye } of floor.people) {
            if (!senses) continue;
            const at = project(eye),
              px = (m: number) => m / frame.camera.scale,
              // On the screen 0 is to the right and it goes clockwise.
              ahead = -Math.PI / 2 - facing;
            c.save();
            c.beginPath();
            if (senses.halfAngle < Math.PI) c.moveTo(at.x, at.y);
            c.arc(
              at.x,
              at.y,
              px(senses.seesM),
              ahead - senses.halfAngle,
              ahead + senses.halfAngle,
            );
            c.closePath();
            c.fillStyle = alpha(palette.gold, 0.14);
            c.fill();
            c.strokeStyle = alpha(palette.gold, 0.7);
            c.lineWidth = 1;
            c.stroke();
            if (senses.hearsM) {
              c.beginPath();
              c.arc(at.x, at.y, px(senses.hearsM), 0, Math.PI * 2);
              c.setLineDash([5, 5]);
              c.stroke();
            }
            c.restore();
          }
          for (const [i, stop] of (floor.round?.stops ?? []).entries()) {
            const at = project(stop),
              on = i === floor.round!.at,
              key = `${id}-stop-${i}`;
            c.save();
            c.beginPath();
            c.arc(at.x, at.y, 9, 0, Math.PI * 2);
            c.fillStyle = on || ui.hover === key ? palette.gold : "#a987e0";
            c.fill();
            c.restore();
            drawText(ui, stop.label, at.x, at.y - 6, {
              size: 12,
              align: "center",
              color: "#061527",
            });
            if (floor.round?.choose && !p.placing)
              pushControl(ui, {
                id: key,
                label: `Stop ${stop.label}`,
                rect: { x: at.x - 13, y: at.y - 13, w: 26, h: 26 },
                a11y: {
                  role: "button",
                  label: `Stop ${stop.label}`,
                  selected: on,
                },
                action: () => floor.round!.choose!(i),
              });
          }
          /** Every name and body on the floor: no word stands on another. */
          const taken: Rect[] = floor.people.map((person) => {
            const at = project(person);
            return { x: at.x - 12, y: at.y - 12, w: 24, h: 24 };
          });
          const free = (q: Rect) =>
            taken.every(
              (t) =>
                q.x >= t.x + t.w ||
                t.x >= q.x + q.w ||
                q.y >= t.y + t.h ||
                t.y >= q.y + q.h,
            );
          const lit = (person: { id: string }) =>
            person.id === p.selected ||
            ui.hover === `${id}-person-${person.id}`;
          // The chosen one first: its name always finds a place.
          const names = [...floor.people]
            .sort((a, b) => +lit(b) - +lit(a))
            .flatMap((person) => {
              const at = project(person),
                label = nameText(person.name),
                w = textWidth(ui, label, 12) + 4,
                places = [
                  { x: at.x - w / 2, y: at.y + 13 },
                  { x: at.x - w / 2, y: at.y - 27 },
                  { x: at.x + 15, y: at.y - 7 },
                  { x: at.x - 15 - w, y: at.y - 7 },
                ].map((q) => ({ ...q, w, h: 14 })),
                box =
                  places.find(free) ?? (lit(person) ? places[0] : undefined);
              if (!box) return [];
              taken.push(box);
              return [{ label, box, lit: lit(person) }];
            });
          for (const room of floor.rooms) {
            const spots = room.outline.map(project),
              x = Math.min(...spots.map((q) => q.x)) + 7,
              y = Math.min(...spots.map((q) => q.y)) + 5,
              name = nameText(room.name),
              w = textWidth(ui, name, 13);
            if (
              x + w + 4 < Math.max(...spots.map((q) => q.x)) &&
              y + 18 < Math.max(...spots.map((q) => q.y)) &&
              free({ x, y, w, h: 16 })
            )
              drawText(ui, name, x, y, { size: 13, color: palette.muted });
          }
          for (const person of floor.people) {
            const at = project(person),
              key = `${id}-person-${person.id}`,
              on = person.id === p.selected,
              bright = lit(person);
            // Facing indicator (0 = +Y, counter-clockwise => screen (-sin, -cos))
            const dx = -Math.sin(person.facing),
              dy = -Math.cos(person.facing);
            c.save();
            c.beginPath();
            c.moveTo(at.x + dx * 10, at.y + dy * 10);
            c.lineTo(at.x + dx * 19, at.y + dy * 19);
            c.strokeStyle = on ? palette.gold : person.color;
            c.lineWidth = 2;
            c.stroke();

            c.beginPath();
            c.arc(at.x, at.y, 11, 0, Math.PI * 2);
            c.fillStyle = "#061527";
            c.fill();
            c.strokeStyle = bright ? palette.gold : person.color;
            c.lineWidth = on ? 2.2 : 1.5;
            c.stroke();
            c.restore();

            drawIcon(
              ui,
              { x: at.x - 7, y: at.y - 7, w: 14, h: 14 },
              person.icon,
              { color: bright ? palette.gold : person.color },
            );
            if (p.placing) continue;
            pushControl(ui, {
              id: key,
              label: person.name,
              rect: { x: at.x - 13, y: at.y - 13, w: 26, h: 26 },
              a11y: { role: "button", label: person.name, selected: on },
              action: () => p.select(person.id),
              ...grip(
                key,
                frame,
                person,
                on && person.draggable && p.move
                  ? (to, done) => p.move!(person.id, to, done)
                  : undefined,
              ),
              ...(on && person.draggable && p.move
                ? { cursor: "move" as const }
                : {}),
            });
          }
          for (const { label, box, lit } of names)
            drawText(ui, label, box.x + 2, box.y, {
              size: 12,
              color: lit ? palette.text : alpha(palette.text, 0.85),
            });
          if (p.placing) {
            const { x, y } = ui.pointerPosition();
            if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) {
              c.strokeStyle = palette.gold;
              c.lineWidth = 1.5;
              c.beginPath();
              c.arc(x, y, 12, 0, Math.PI * 2);
              c.moveTo(x - 18, y);
              c.lineTo(x + 18, y);
              c.moveTo(x, y - 18);
              c.lineTo(x, y + 18);
              c.stroke();
            }
          }
        },
      },
    );
    head(all, p);
  };

  return {
    outliner,
    fit: view.fit,
    focus(at: Place, reachM = 14) {
      const w = last ? Math.min(last.rect.w, last.rect.h) : 600;
      view.focus([at.x, at.y], (reachM * 2) / Math.max(200, w));
    },
    draw(r: Rect, p: DeveloperPeopleProps) {
      const at = systemLayout(r, !!p.form);
      if (at.outliner) {
        ui.panels.push(at.outliner);
        const listRect = p.add
          ? { ...at.outliner, h: Math.max(120, at.outliner.h - 46) }
          : at.outliner;
        outliner.draw(listRect, p.outliner);
        if (p.add)
          drawButton(
            ui,
            id + "-add",
            p.add.label,
            {
              x: at.outliner.x + 8,
              y: at.outliner.y + at.outliner.h - 38,
              w: at.outliner.w - 16,
              h: 32,
            },
            p.add.run,
            { icon: "add", disabled: p.add.disabled },
          );
      }
      drawFloor(at.map, p);
      if (!at.form || !p.form) return;
      const { title, detail, icon, close, tools, groups, portrait } = p.form,
        body = drawDeveloperPanel(ui, id + "-form", at.form, {
          title,
          detail,
          icon,
          close,
        });
      ui.panels.push(at.form);
      let { y } = body;
      if (portrait && body.h >= 340) {
        const ph = Math.min(180, Math.round(body.h * 0.34));
        portrait({ x: body.x, y, w: body.w, h: ph });
        y += ph + 10;
      }
      if (tools.length) {
        drawToolbar(
          ui,
          id + "-form-tools",
          { x: body.x, y, w: body.w, h: 32 },
          tools,
          { frame: false },
        );
        y += 40;
      }
      grid.draw(
        { x: body.x - 4, y, w: body.w + 8, h: body.y + body.h - y },
        { groups },
      );
    },
  };
}
export type DeveloperPeopleView = ReturnType<typeof createDeveloperPeople>;
