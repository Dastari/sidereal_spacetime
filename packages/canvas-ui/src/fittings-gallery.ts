/** Gallery page of the plan for wall buttons and skylights. Nothing here reaches a server. */
import {
  createFittingsWindow,
  type FittingButton,
  type FittingsState,
  type FittingSkylight,
} from "./fittings-window";
import type { KitPage } from "./kit/gallery-page";
import type { MapPoint } from "./kit/data/map-view";
import type { Rect } from "./layout";

const hull: MapPoint[] = [
  [0, 0],
  [12, 0],
  [12, 8],
  [0, 8],
];
export function sampleFittings(changed: () => void) {
  let buttons: readonly FittingButton[] = [
      {
        ...{ id: "galley", name: "Button in Galley", at: [4, 2] },
        ...{ into: [-1, 0], doors: ["galley-hall"] },
      },
      {
        ...{ id: "lock", name: "Button in Airlock", at: [8, 7] },
        ...{ into: [0, -1], doors: [] },
        fixed: "This button belongs to the airlock and stays as it is.",
      },
    ],
    skylights: readonly FittingSkylight[] = [{ id: "roof", box: [1, 4, 3, 7] }],
    count = 0;
  const past: (() => void)[] = [];
  const step = (change: () => void) => {
    const before = [buttons, skylights] as const;
    past.push(() => ([buttons, skylights] = before));
    change();
    changed();
  };
  const spot = ([x, y]: MapPoint): MapPoint => [Math.round(x), Math.round(y)];
  const box = (at: MapPoint, w: number, h: number) => {
    const [x, y] = spot([at[0] - w / 2, at[1] - h / 2]);
    return [x, y, x + w, y + h] as const;
  };
  return {
    read: (): FittingsState => ({
      areas: [
        { id: "hull", loops: [hull], tone: "hull" },
        ...["Galley", "Corridor", "Airlock"].map((name, i) => ({
          ...{ id: `room-${i}`, name },
          loops: [
            [
              [i * 4, 0],
              [i * 4 + 4, 0],
              [i * 4 + 4, 8],
              [i * 4, 8],
            ] as MapPoint[],
          ],
        })),
      ],
      walls: [
        hull,
        [
          [4, 0],
          [4, 8],
        ],
        [
          [8, 0],
          [8, 8],
        ],
      ],
      doors: [
        {
          ...{ id: "galley-hall", name: "Galley and Corridor" },
          ...{ a: [4, 3], b: [4, 4] },
        },
        {
          ...{ id: "hall-lock", name: "Corridor and Airlock" },
          ...{ a: [8, 4], b: [8, 5], refusal: "The airlock works this door" },
        },
      ],
      ...{ buttons, skylights, busy: false, canUndo: !!past.length },
      warning: buttons.some((b) => b.doors.includes("galley-hall"))
        ? {
            title: "Shut from Corridor",
            detail:
              "Nobody in Corridor can open the door between Galley and Corridor. Add a button there.",
          }
        : undefined,
    }),
    actions: {
      close: () => {},
      undo() {
        past.pop()?.();
        changed();
      },
      addButton: (at: MapPoint) =>
        step(() => {
          buttons = [
            ...buttons,
            {
              ...{ id: `new-${++count}`, name: "Button in Corridor" },
              ...{ at: spot(at), into: [1, 0], doors: ["galley-hall"] },
            },
          ];
        }),
      moveButton: (id: string, at: MapPoint) =>
        step(() => {
          buttons = buttons.map((b) =>
            b.id === id ? { ...b, at: spot(at) } : b,
          );
        }),
      buttonDoors: (id: string, doors: string[]) =>
        step(() => {
          buttons = buttons.map((b) => (b.id === id ? { ...b, doors } : b));
        }),
      takeButton: (id: string) =>
        step(() => {
          buttons = buttons.filter((b) => b.id !== id);
        }),
      addSkylight: (at: MapPoint) =>
        step(() => {
          skylights = [
            ...skylights,
            { id: `new-${++count}`, box: box(at, 2, 3) },
          ];
        }),
      moveSkylight: (id: string, at: MapPoint) =>
        step(() => {
          skylights = skylights.map((s) =>
            s.id === id
              ? { id, box: box(at, s.box[2] - s.box[0], s.box[3] - s.box[1]) }
              : s,
          );
        }),
      turnSkylight: (id: string) =>
        step(() => {
          skylights = skylights.map((s) => {
            const [x0, y0, x1, y1] = s.box;
            return s.id === id
              ? { id, box: [x0, y0, x0 + y1 - y0, y0 + x1 - x0] as const }
              : s;
          });
        }),
      takeSkylight: (id: string) =>
        step(() => {
          skylights = skylights.filter((s) => s.id !== id);
        }),
    },
  };
}

const page = (
  id: string,
  title: string,
  options: { page?: "Buttons" | "Skylights"; chosen?: string },
): KitPage => ({
  id,
  title,
  create(ui) {
    let rect: Rect = { x: 0, y: 0, w: 860, h: 560 };
    const { read, actions } = sampleFittings(() => ui.invalidate()),
      view = createFittingsWindow(read, actions, {
        ...options,
        frame: () => rect,
      });
    return ({ area, viewport }) => {
      const h = Math.max(320, Math.min(560, viewport.h - 12));
      rect = { x: area.x, y: area.y, w: Math.min(area.w, 860), h };
      view.draw(ui);
      return h + 16;
    };
  },
});
export const pages: readonly KitPage[] = [
  page("fittings", "Buttons and skylights of a design", { chosen: "galley" }),
  page("fittings-roof", "Skylights of a design", { page: "Skylights" }),
];
