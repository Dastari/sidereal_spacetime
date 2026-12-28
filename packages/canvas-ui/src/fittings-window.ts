/**
 * Wall buttons and skylights of a ship design, over a plan of its deck (#2475). A press on the plan
 * says where, the side says what it does. The caller holds the design and checks every step.
 */
import { drawCheckboxGroup, drawSegmented } from "./kit/choices/toggles";
import {
  createMapView,
  type MapArea,
  type MapLine,
  type MapPoint,
} from "./kit/data/map-view";
import { createScrollArea } from "./kit/data/scroll-area";
import {
  drawButton,
  drawCallout,
  drawIcon,
  drawSectionHeading,
  drawText,
} from "./kit/display";
import { alpha } from "./kit/display/text";
import type { Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { palette, type CanvasUI } from "./toolkit";
import { createWindowManager } from "./window-manager";

export interface FittingButton {
  id: string;
  name: string;
  at: MapPoint;
  /** Away from the wall, into the room. */
  into: MapPoint;
  doors: readonly string[];
  /** Why it stays as it is. */
  fixed?: string;
}
export interface FittingDoor {
  id: string;
  /** "Galley and Corridor" */
  name: string;
  a: MapPoint;
  b: MapPoint;
  refusal?: string;
}
export interface FittingSkylight {
  id: string;
  /** West, south, east, north. */
  box: readonly [number, number, number, number];
}
export interface FittingsState {
  areas: readonly MapArea[];
  walls: readonly (readonly MapPoint[])[];
  buttons: readonly FittingButton[];
  doors: readonly FittingDoor[];
  skylights: readonly FittingSkylight[];
  busy: boolean;
  canUndo: boolean;
  refusal?: string;
  /** People could be shut in, or something else to put right. */
  warning?: { title: string; detail: string };
}
export type FittingsPage = "Buttons" | "Skylights";
export interface FittingsActions {
  close(): void;
  undo(): void;
  addButton(at: MapPoint): void;
  moveButton(id: string, at: MapPoint): void;
  buttonDoors(id: string, doors: string[]): void;
  takeButton(id: string): void;
  addSkylight(at: MapPoint): void;
  moveSkylight(id: string, at: MapPoint): void;
  turnSkylight(id: string): void;
  takeSkylight(id: string): void;
}
const ID = "fittings",
  WINDOW = { w: 860, h: 640 },
  SIDE = 270;

export function createFittingsWindow(
  read: () => FittingsState,
  actions: FittingsActions,
  options: {
    frame?: () => Rect;
    /** The part of the screen that the window stays in. */
    bounds?: () => Rect;
    page?: FittingsPage;
    chosen?: string;
  } = {},
): CanvasServiceView & { choose(id: string): void } {
  let page: FittingsPage = options.page ?? "Buttons",
    chosen = options.chosen ?? "",
    /** The next press on the plan sets this down: something new, or the chosen one. */
    placing: "" | "new" | "move" = "";
  const build = (ui: CanvasUI) => ({
    ui,
    manager: createWindowManager(ui),
    side: createScrollArea(ui, "fittings-side", { label: "Details" }),
    map: createMapView(ui, "fittings-map", {
      label: "Plan of the deck",
      limits: [0.005, 1.2],
      margin: 30,
      side: 40,
      markId: (id) => "fittings-on-" + id,
    }),
  });
  let parts: ReturnType<typeof build> | undefined;
  const kit = (ui: CanvasUI) =>
    parts?.ui === ui ? parts : (parts = build(ui));
  const pick = (id: string) => {
    chosen = chosen === id ? "" : id;
    placing = "";
  };
  const put = (at: MapPoint) => {
    const mode = placing;
    placing = "";
    if (page === "Buttons")
      if (mode === "new") actions.addButton(at);
      else if (mode === "move") actions.moveButton(chosen, at);
      else chosen = "";
    else if (mode === "new") actions.addSkylight(at);
    else if (mode === "move") actions.moveSkylight(chosen, at);
    else chosen = "";
  };

  function plan(ui: CanvasUI, r: Rect, state: FittingsState) {
    const button =
        page === "Buttons"
          ? state.buttons.find((b) => b.id === chosen)
          : undefined,
      points = state.areas.flatMap(({ loops }) => loops.flat()),
      range = (i: 0 | 1) => {
        const all = points.map((p) => p[i]);
        return all.length ? [Math.min(...all), Math.max(...all)] : [0, 1];
      },
      [west, east] = range(0) as [number, number],
      [south, north] = range(1) as [number, number],
      worked = new Set(state.buttons.flatMap((b) => b.doors)),
      middle = ({ a, b }: FittingDoor): MapPoint => [
        (a[0] + b[0]) / 2,
        (a[1] + b[1]) / 2,
      ];
    kit(ui).map.draw(
      r,
      {
        bounds: [west, south, east, north],
        grid: 1,
        areas: [
          ...state.areas,
          ...(page === "Skylights"
            ? state.skylights.map(({ id, box: [x0, y0, x1, y1] }): MapArea => ({
                id,
                loops: [
                  [
                    [x0, y0],
                    [x1, y0],
                    [x1, y1],
                    [x0, y1],
                  ],
                ],
                color: palette.blue,
                tone: "open",
                label: "Skylight",
                press: !placing,
              }))
            : []),
        ],
        lines: [
          ...state.walls.map((points, i): MapLine => ({
            id: `wall-${i}`,
            ...{ points, color: alpha(palette.muted, 0.6), width: 3 },
            look: "under",
          })),
          ...state.doors.map((door): MapLine => ({
            id: `door-${door.id}`,
            points: [door.a, door.b],
            color: button?.doors.includes(door.id)
              ? palette.gold
              : worked.has(door.id)
                ? palette.blue
                : palette.green,
            width: 5,
          })),
          ...(button
            ? state.doors
                .filter((d) => button.doors.includes(d.id))
                .map((d): MapLine => ({
                  id: `wire-${d.id}`,
                  points: [button.at, middle(d)],
                  ...{ color: palette.gold, width: 2, dash: [5, 4] },
                }))
            : []),
        ],
        marks:
          page === "Buttons"
            ? state.buttons.map(({ id, name, at, into, fixed }) => ({
                ...{ id, at, push: into, label: name },
                icon: "door-open" as const,
                color: fixed ? alpha(palette.muted, 0.9) : palette.gold,
                size: 22,
                press: true,
              }))
            : [],
      },
      { selected: chosen, onSelect: pick, onPlace: put },
    );
  }

  const text = (
    ui: CanvasUI,
    r: { x: number; y: number; w: number },
    words: string,
    color: string = palette.muted,
  ) => {
    const lines = ui.wrap(words, r.w, 14);
    lines.forEach((line, i) =>
      drawText(ui, line, r.x, r.y + i * 19, { size: 14, color, width: r.w }),
    );
    return lines.length * 19 + 10;
  };
  function details(
    ui: CanvasUI,
    r: { x: number; y: number; w: number },
    state: FittingsState,
  ) {
    let y = r.y;
    const button = state.buttons.find((b) => b.id === chosen),
      skylight = state.skylights.find((s) => s.id === chosen),
      act = (
        id: string,
        label: string,
        run: () => void,
        look: { variant?: "primary" | "secondary" | "danger" } = {},
      ) => {
        drawButton(
          ui,
          "fittings-" + id,
          label,
          { x: r.x, y, w: r.w, h: ui.phone ? 48 : 36 },
          run,
          { fontSize: 14, disabled: state.busy, ...look },
        );
        y += ui.phone ? 56 : 44;
      };
    if (state.refusal)
      y +=
        drawCallout(
          ui,
          "fittings-refusal",
          { ...r, y, h: 0 },
          { tone: "warning", title: state.refusal },
        ) + 10;
    if (placing) {
      drawSectionHeading(
        ui,
        { ...r, y, h: 24 },
        placing === "move"
          ? "Move it"
          : `New ${page.toLowerCase().slice(0, -1)}`,
      );
      y += 32;
      y += text(
        ui,
        { ...r, y },
        page === "Buttons"
          ? "Press a wall, on the side where people stand when they use it."
          : "Press the roof where the middle of the skylight should be.",
        palette.text,
      );
      act("stop", "Stop", () => (placing = ""));
      return y;
    }
    if (page === "Buttons" && button) {
      drawSectionHeading(ui, { ...r, y, h: 24 }, button.name);
      y += 32;
      if (button.fixed) return y + text(ui, { ...r, y }, button.fixed);
      y += text(ui, { ...r, y }, "Opens and shuts:");
      y +=
        drawCheckboxGroup(
          ui,
          "fittings-door",
          { x: r.x, y, w: r.w, h: 0 },
          {
            options: state.doors.map((d) => ({
              ...{ value: d.id, label: d.name },
              ...(d.refusal && { disabled: true, reason: d.refusal }),
            })),
            value: [...button.doors],
            disabled: state.busy,
            change: (doors) => actions.buttonDoors(button.id, doors),
          },
        ) + 12;
      act("move", "Move the button", () => (placing = "move"));
      act("take", "Take it out", () => actions.takeButton(button.id), {
        variant: "danger",
      });
    } else if (page === "Skylights" && skylight) {
      const [x0, y0, x1, y1] = skylight.box,
        size = [x1 - x0, y1 - y0].map((v) => Math.round(v));
      drawSectionHeading(ui, { ...r, y, h: 24 }, "Skylight");
      y += 32;
      y += text(ui, { ...r, y }, `${size[0]} by ${size[1]} metres`);
      act("turn", "Turn it", () => actions.turnSkylight(skylight.id));
      act("move", "Move the skylight", () => (placing = "move"));
      act("take", "Take it out", () => actions.takeSkylight(skylight.id), {
        variant: "danger",
      });
    } else {
      y += text(
        ui,
        { ...r, y },
        page === "Buttons"
          ? "A door with a button stays shut until somebody presses it. All others open for everybody."
          : "A window in the roof, 2 by 3 metres. It only changes how the ship looks.",
      );
      act(
        "add",
        page === "Buttons" ? "Add a button" : "Add a skylight",
        () => (placing = "new"),
        { variant: "primary" },
      );
      y += text(
        ui,
        { ...r, y },
        page === "Buttons"
          ? state.buttons.length
            ? "Press a button on the plan to change it."
            : "This design has no buttons yet."
          : state.skylights.length
            ? "Press a skylight on the plan to change it."
            : "This design has no skylights yet.",
      );
    }
    if (page === "Buttons" && state.warning)
      y +=
        drawCallout(
          ui,
          "fittings-warning",
          { ...r, y, h: 0 },
          { tone: "warning", ...state.warning },
        ) + 10;
    return y;
  }

  return {
    choose(id) {
      chosen = id;
    },
    close() {
      if (!placing && !chosen) return false;
      if (placing) placing = "";
      else chosen = "";
      return true;
    },
    scroll(delta, x, y) {
      if (!parts) return false;
      if (x !== undefined) return parts.manager.scroll(0, x, y);
      parts.side.scrollBy(0, delta);
      return true;
    },
    draw(ui) {
      const state = read(),
        { manager, side } = kit(ui),
        bounds = options.bounds?.(),
        rect = options.frame?.() ?? {
          x: bounds?.x ?? 12,
          y: bounds?.y ?? 64,
          w: WINDOW.w,
          h: Math.min(WINDOW.h, bounds?.h ?? ui.height - 80),
        };
      const known =
        page === "Buttons"
          ? state.buttons.some((b) => b.id === chosen)
          : state.skylights.some((s) => s.id === chosen);
      if (chosen && !known) {
        chosen = "";
        if (placing === "move") placing = "";
      }
      if (!manager.isOpen(ID)) manager.open(ID, rect);
      manager.draw(
        [
          {
            id: ID,
            look: "place",
            title: "Buttons and skylights",
            icon: (ui, r, color) => drawIcon(ui, r, "door-open", { color }),
            rect,
            minimumWidth: 320,
            minimumHeight: 320,
            minimizable: false,
            onClose: actions.close,
            draw: ({ viewport: v }) => {
              drawSegmented(
                ui,
                "fittings-page",
                { x: v.x, y: v.y, w: Math.min(v.w, 320), h: 36 },
                {
                  label: "What to change",
                  options: (["Buttons", "Skylights"] as const).map((value) => ({
                    ...{ value, label: value },
                    count:
                      value === "Buttons"
                        ? state.buttons.length
                        : state.skylights.length,
                  })),
                  value: page,
                  change: (next) => {
                    page = next;
                    chosen = placing = "";
                  },
                },
              );
              const foot = ui.phone ? 56 : 44,
                y = v.y + (ui.phone ? 60 : 46),
                h = v.y + v.h - y - foot,
                wide = v.w >= 600,
                map = wide
                  ? { x: v.x, y, w: v.w - SIDE - 14, h }
                  : { x: v.x, y, w: v.w, h: Math.round(h * 0.52) },
                at = wide
                  ? { x: v.x + v.w - SIDE, y, w: SIDE, h }
                  : { x: v.x, y: y + map.h + 10, w: v.w, h: h - map.h - 10 };
              plan(ui, map, state);
              side.draw(
                at,
                ({ x, y, w }) =>
                  details(ui, { x: x + 2, y, w: w - 8 }, state) - y,
              );
              const w = 130,
                bar = { y: v.y + v.h - foot + 8, w, h: foot - 8 };
              drawButton(
                ui,
                "fittings-undo",
                "Undo",
                { ...bar, x: v.x + v.w - 2 * w - 8 },
                actions.undo,
                { fontSize: 14, disabled: state.busy || !state.canUndo },
              );
              drawButton(
                ui,
                "fittings-done",
                "Done",
                { ...bar, x: v.x + v.w - w },
                actions.close,
                { fontSize: 14 },
              );
            },
          },
        ],
        { bounds },
      );
    },
  };
}
