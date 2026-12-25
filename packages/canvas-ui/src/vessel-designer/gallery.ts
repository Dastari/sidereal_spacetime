/** The ship builder with a made-up ship. Nothing here reaches the game. */
import type { KitPage } from "../kit/gallery-page";
import { drawSpecimens } from "../kit/gallery-page";
import { drawButton } from "../kit/display/button";
import { drawDesignerCamera } from "./camera-row";
import { drawDesignerPiece } from "./piece";
import { drawDesignerWorld, type PlanProjection } from "./overlay";
import { createDesignerReview } from "./review";
import { createDesignerShelf } from "./shelf";

const nothing = () => {};
const SQUARES = Array.from({ length: 24 }, (_, i) => {
  const [x, y] = [i % 6, Math.floor(i / 6)];
  return [x, y, x + 1, y + 1] as const;
});
const builder: KitPage = {
  id: "builder",
  title: "Ship builder",
  create(ui) {
    const review = createDesignerReview(ui);
    const shelf = createDesignerShelf(ui);
    let picked = "bunk";
    let reviewMode: "ready" | "blocked" | "changed" = "ready",
      fits = true;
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
                  ],
                  label: "CREW BUNK SM fits here",
                  ...(fits ? {} : { why: "Crew bunk SM blocks a door" }),
                },
              });
              drawDesignerCamera(ui, r, {
                ...{ nearer: nothing, farther: nothing, whole: nothing },
                ...{ turnLeft: nothing, turnRight: nothing },
                roof: { on: false, toggle: nothing },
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
          { label: "Before paying", height: 132, draw: button },
        ],
        360,
      );
      review.draw({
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
