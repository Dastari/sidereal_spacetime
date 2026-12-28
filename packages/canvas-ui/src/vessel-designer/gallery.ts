/** The ship builder with a made-up ship. Nothing here reaches the game. */
import type { EmblemId } from "@sidereal/content/ship-prefab";
import type { KitPage } from "../kit/gallery-page";
import { drawSpecimens } from "../kit/gallery-page";
import { createPropertyGrid } from "../kit/data/property-grid";
import { drawButton } from "../kit/display/button";
import { drawDesignerCamera } from "./camera-row";
import { drawDesignerPiece } from "./piece";
import { drawDesignerWorld, type PlanProjection } from "./overlay";
import { drawDesignerChecklist } from "./checklist";
import { createDesignerLook } from "./look";
import { createDesignerModules } from "./modules";
import { createShipChooser, type ChooserGroup } from "./chooser";
import { createDesignerReview } from "./review";
import { createDesignerShelf } from "./shelf";

const nothing = () => {};
const MIDDLE = [
  [-1, 2],
  [7, 2],
] as const;
const TWIN = { rect: [4, 1, 6, 2], z: [0, 1.2] } as const;
const SQUARES = Array.from({ length: 24 }, (_, i) => {
  const [x, y] = [i % 6, Math.floor(i / 6)];
  return [x, y, x + 1, y + 1] as const;
});
const HULL = [
  ...([
    [0, 1],
    [2, 0],
    [9, 0],
    [12, 2],
  ] as const),
  ...([
    [12, 4],
    [9, 6],
    [2, 6],
    [0, 5],
  ] as const),
] as const;
const SHIPS: readonly ChooserGroup[] = [
  {
    ...{ id: "here", label: "At this station" },
    ships: [
      {
        ...{ id: "mine", name: "First ship", detail: "Size S · 12 × 6 m" },
        ...{ outline: HULL, accept: "Work on this ship" },
        facts: [{ label: "Rooms", price: "6" }],
      },
    ],
  },
  {
    ...{ id: "new", label: "New ship, plan M" },
    note: "Up to 30 × 18 m. You begin with the bare hull and may change its shape.",
    ships: [
      {
        ...{ id: "hull", name: "Freighter hull", detail: "24 × 11 m" },
        ...{ outline: HULL, accept: "Begin with this hull" },
        off: "You need the hull plan M. The Ship Hall shows how to earn it",
        facts: [
          { label: "Hull plan", price: "M, up to 30 × 18 m" },
          { label: "Material for the bare hull", price: "1450 kg material" },
        ],
      },
    ],
  },
];
const fact = (id: string, label: string, value: string, better = false) => ({
  ...{ id, label, value, kind: "fact" as const },
  ...(better && { tone: "success" as const }),
});
const NUMBERS = [
  {
    ...{ id: "shield", title: "What protects it" },
    fields: [
      fact("shield", "Shield", "2.5 per m² → 5.1 per m²", true),
      fact("edge", "Storm, edge", "Stands"),
      fact("heart", "Storm, heart", "30 s → 4 min", true),
    ],
  },
  {
    ...{ id: "more-shield", title: "One more generator M" },
    fields: [
      fact("shield", "Shield", "7.6 per m²"),
      fact("edge", "Storm, edge", "Stands"),
      fact("heart", "Storm, heart", "Stands"),
    ],
  },
];
const builder: KitPage = {
  id: "builder",
  title: "Ship builder",
  create(ui) {
    const review = createDesignerReview(ui);
    const shelf = createDesignerShelf(ui);
    const chooser = createShipChooser(ui);
    const look = createDesignerLook(ui);
    const modules = createDesignerModules(ui);
    const numbers = createPropertyGrid(ui, "sample-numbers", {
      label: "Numbers of the ship",
    });
    let nose = "long";
    let worn = {
      ...{ colour: "first", cockpit: "canopy", name: "FIRST SHIP" },
      ...{ number: "7", emblem: "leaf" as EmblemId },
    };
    let picked = "bunk";
    let shortOfControls = true;
    let reviewMode: "ready" | "blocked" | "changed" = "ready",
      fits = true,
      both = true;
    const button = (r: Parameters<typeof drawButton>[3]) =>
      [
        { label: "Check before paying", run: () => (reviewMode = "ready") },
        { label: "Price changed", run: () => (reviewMode = "changed") },
        { label: "The yard cannot start", run: () => (reviewMode = "blocked") },
      ].forEach(({ label, run }, i) =>
        drawButton(
          ui,
          `sample-check-${i}`,
          label,
          { ...r, y: r.y + i * 44, w: Math.min(260, r.w), h: 36 },
          () => {
            run();
            review.open();
          },
        ),
      );
    return ({ area }) => {
      const used = drawSpecimens(
        ui,
        area,
        [
          {
            label: "The numbers beside a ship",
            height: 294,
            draw: (r) =>
              numbers.draw(
                { ...r, w: Math.min(r.w, 352) },
                { groups: NUMBERS },
              ),
          },
          {
            label: "A piece in the hand",
            height: 300,
            wide: true,
            draw: (r) => {
              const project: PlanProjection = (x, y, z) => ({
                x: r.x + r.w / 2 + (x - 3) * 46 - y * 14,
                y: r.y + 210 - y * 34 - z * 38,
              });
              drawDesignerWorld(ui, r, {
                project,
                plan: {
                  ...{ rect: [-1, -1, 7, 5], label: "PLAN S: 8 × 6 m" },
                  ...{ crossed: !fits, solid: [], solidM: 0 },
                },
                ...(both ? { middle: MIDDLE } : {}),
                floors: SQUARES,
                selected: { rect: [0, 2, 1, 4], z: [0, 1.4] },
                from: { rect: [1, 0, 3, 1], z: [0, 1] },
                places: [
                  {
                    rect: [4, 0, 6, 1],
                    z: [0, 1.2],
                    polygon: [
                      [4, 0],
                      [6, 0],
                      [4, 1],
                    ],
                  },
                ],
                held: {
                  boxes: [
                    {
                      rect: [4, 2, 6, 3],
                      z: [0, 1.2],
                      front: { rect: [4, 1.4, 6, 2], toward: [0, 1] },
                    },
                    ...(both ? [TWIN] : []),
                  ],
                  label: "CREW BUNK SM fits here",
                  ...(fits ? {} : { why: "Crew bunk SM blocks a door" }),
                },
              });
              drawDesignerCamera(ui, r, {
                ...{ nearer: nothing, farther: nothing, whole: nothing },
                ...{ turnLeft: nothing, turnRight: nothing },
                roof: { on: false, toggle: nothing },
                floor: nothing,
                sides: {
                  on: both,
                  toggle: () => {
                    both = !both;
                    ui.invalidate();
                  },
                },
              });
              drawDesignerPiece(ui, r, {
                name: "Crew bunk SM",
                detail: "Click where it should stand",
                held: true,
                actions: [
                  {
                    id: "turn",
                    label: fits
                      ? "Show one that does not fit"
                      : "Show one that fits",
                    icon: "rotate-cw",
                    run: () => {
                      fits = !fits;
                      ui.invalidate();
                    },
                  },
                ],
              });
            },
          },
          {
            label: "A chosen piece",
            height: 80,
            wide: true,
            draw: (r) => {
              // As in the builder: on a controller these show their buttons.
              ui.padEdits = true;
              drawDesignerPiece(ui, r, {
                name: "Cargo hatch",
                detail: "On the hull",
                actions: [
                  {
                    ...{ id: "move", icon: "move", label: "Move", hint: "M" },
                    run: nothing,
                  },
                  {
                    ...{
                      id: "swap",
                      icon: "refresh",
                      label: "Swap",
                      hint: "X",
                    },
                    run: nothing,
                  },
                  {
                    ...{
                      id: "out",
                      icon: "remove",
                      label: "Take out",
                      hint: "Delete",
                    },
                    danger: true,
                    run: nothing,
                  },
                ],
              });
            },
          },
          {
            label: "The parts",
            height: 330,
            draw: (r) =>
              shelf.draw(r, {
                picked,
                pick: (id) => {
                  picked = id;
                  ui.invalidate();
                },
                groups: [
                  {
                    id: "machines",
                    label: "Machines",
                    icon: "reactor",
                    parts: [
                      {
                        id: "bunk",
                        name: "Crew bunk SM",
                        size: "2 × 1 tiles",
                        price: "1,030 cr",
                      },
                      {
                        id: "core",
                        name: "Computer core SM",
                        size: "1 × 1 tile",
                        price: "4,500 cr",
                        off: "Sold out, more in 2 h 10 min",
                      },
                    ],
                  },
                  {
                    id: "outside",
                    label: "Outside",
                    icon: "thruster",
                    note: "For now an outside part can only take the place of one of the same kind and size.",
                    parts: [
                      {
                        id: "drive",
                        name: "Ion drive SM",
                        size: "1 × 1 tile",
                        price: "2,400 cr",
                      },
                    ],
                  },
                ],
              }),
          },
          {
            label: "Colours, cockpit and lettering",
            height: 560,
            draw: (r) => {
              const take = (part: Partial<typeof worn>) => {
                worn = { ...worn, ...part };
                ui.invalidate();
              };
              look.draw(r, {
                ...worn,
                note: "Only the look. New colours take 30 kg of hull paint.",
                colours: [
                  {
                    ...{ id: "first", label: "First colours" },
                    bands: ["#31415c", "#c3c9d2", "#e2a23a"],
                  },
                  {
                    ...{ id: "second", label: "Second colours" },
                    bands: ["#8c2f2a", "#3b3b40", "#e8c14a"],
                  },
                ],
                setColour: (colour) => take({ colour }),
                cockpits: ["Canopy", "Dome", "Upright"].map((label) => ({
                  ...{ id: label.toLowerCase(), label },
                })),
                setCockpit: (cockpit) => take({ cockpit }),
                setName: (name) => take({ name: name.toUpperCase() }),
                setNumber: (number) => take({ number }),
                emblems: ["planet", "gear", "leaf", "sun", "helix", "none"],
                setEmblem: (emblem) => take({ emblem }),
              });
            },
          },
          {
            label: "Whole parts of a ship",
            height: 260,
            draw: (r) =>
              modules.draw(r, {
                groups: [
                  {
                    ...{ id: "nose", label: "Nose", value: nose },
                    options: [
                      { id: "long", label: "Long point", tip: 10 },
                      { id: "blunt", label: "Blunt", tip: 8.5 },
                    ].map(({ id, label, tip }) => ({
                      ...{ id, label },
                      shapes: [
                        {
                          points: [
                            ...([
                              [0, -1],
                              [8, -1],
                              [8, 1],
                              [0, 1],
                            ] as const),
                          ],
                        },
                        {
                          strong: true,
                          points: [
                            ...([
                              [8, -1],
                              [tip, 0],
                              [8, 1],
                            ] as const),
                          ],
                        },
                      ],
                    })),
                  },
                ],
                choose: (_, id) => {
                  nose = id;
                  ui.invalidate();
                },
              }),
          },
          { label: "Before paying", height: 132, draw: button },
          {
            label: "What a new ship still needs",
            height: 220,
            draw: (r) =>
              void drawDesignerChecklist(ui, r, {
                title: "Before the drones can begin",
                items: ["Bridge", "Airlock", "Reactor", "Engine", "Air"].map(
                  (label, i) => ({ id: label, label, done: !i }),
                ),
                next: "Next: put an airlock at a straight side of the hull.",
              }),
          },
          {
            label: "Which ship",
            height: 60,
            draw: (r) =>
              drawButton(
                ui,
                "sample-ships",
                "Choose a ship",
                { ...r, w: Math.min(260, r.w), h: 36 },
                () => chooser.open("hull"),
              ),
          },
        ],
        360,
      );
      chooser.draw({ groups: SHIPS, accept: nothing, closed: nothing });
      review.draw({
        warning: shortOfControls
          ? {
              tone: "warning",
              title: "9 of 8 controls in use",
              detail:
                "Some parts will stay without control. One core costs 800 cr.",
              action: {
                label: "Add a Computer core SM",
                run: () => {
                  shortOfControls = false;
                  ui.invalidate();
                },
              },
            }
          : undefined,
        changes: [
          {
            id: "in",
            group: "Goes in",
            label: "CREW BUNK SM",
            after: "CABIN",
          },
          {
            id: "out",
            group: "Comes out",
            label: "WALL LOCKER",
            before: "CABIN",
            after: "Your storage",
          },
        ],
        prices: [
          {
            ...{ label: "CREW BUNK SM", price: "600 cr" },
            detail: "Sold ready-made: Ship Hall",
          },
        ],
        total: "600 cr",
        purse: "12,450 cr",
        note: {
          title: "What comes out is still yours",
          detail: "It waits in your storage.",
        },
        lost: {
          title: "This is lost",
          detail:
            "120 L of fuel. The tanks and batteries of the new design cannot hold more.",
        },
        ...(reviewMode === "blocked"
          ? { blocked: "Somebody is aboard the ship." }
          : reviewMode === "changed"
            ? {
                changed: {
                  title: "The price has changed",
                  detail:
                    "It was 600 cr when this page opened, and is now 750 cr. Click again to pay the new price.",
                },
                acceptLabel: "Accept new price",
              }
            : {}),
        accept: review.close,
        closed: nothing,
      });
      return used;
    };
  },
};
export const pages: readonly KitPage[] = [builder];
