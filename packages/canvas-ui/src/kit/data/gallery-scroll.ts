import { uiTheme } from "@sidereal/ui/theme";
import { palette } from "../../toolkit";
import { drawSpecimens, type KitPage } from "../gallery-page";
import { createScrollArea } from "./scroll-area";

const log = [
  "Reactor 2 output raised to 86% before the burn window.",
  "Hull breach on deck A, frame 14. Doors 14A and 14B sealed.",
  "Nova replaced the damaged coolant line and restored pressure.",
  "Cargo transfer from Kestrel complete. 214 of 214 units received.",
  "Shield generator restarted after the fuse change.",
];

export const scrollPage: KitPage = {
  id: "scroll-area",
  title: "Scroll area",
  create: (ui) => {
    const text = createScrollArea(ui, "scroll-text", { label: "Ship log" });
    const controls = createScrollArea(ui, "scroll-controls", {
      label: "Deck systems",
    });
    const plan = createScrollArea(ui, "scroll-plan", {
      axis: "both",
      label: "Deck plan",
    });
    const chips = createScrollArea(ui, "scroll-chips", {
      axis: "x",
      label: "Decks",
    });
    let picked = 2,
      deck = 1;
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Text",
            height: 220,
            draw: (r) =>
              text.draw(r, (v) => {
                let y = v.y;
                for (let i = 0; i < 15; i++) {
                  const lines = ui.wrap(log[i % 5], v.w - 12, 14, "body");
                  ui.text(
                    `Day ${212 - i}  ${String(23 - i).padStart(2, "0")}:40`,
                    v.x,
                    y,
                    13,
                    uiTheme.colors.primary,
                  );
                  y += 20;
                  for (const line of lines) {
                    ui.text(
                      line,
                      v.x,
                      y,
                      14,
                      palette.text,
                      undefined,
                      false,
                      "body",
                    );
                    y += 19;
                  }
                  y += 12;
                }
                return y - v.y;
              }),
          },
          {
            label: "Controls",
            height: 220,
            draw: (r) =>
              controls.draw(r, (v) => {
                for (let i = 0; i < 24; i++)
                  ui.button(
                    `scroll-system-${i}`,
                    `Coolant loop ${i + 1}`,
                    { x: v.x, y: v.y + i * 40, w: v.w - 4, h: 34 },
                    () => {
                      picked = i;
                    },
                    { variant: "ghost", selected: picked === i },
                  );
                return 24 * 40 - 6;
              }),
          },
          {
            label: "Both directions",
            height: 220,
            draw: (r) =>
              plan.draw(
                r,
                (v) => {
                  const c = ui.ctx;
                  c.strokeStyle = palette.line;
                  for (let row = 0; row < 12; row++)
                    for (let col = 0; col < 16; col++) {
                      const x = v.x + col * 52,
                        y = v.y + row * 44;
                      c.globalAlpha = (row * 7 + col * 3) % 5 ? 0.35 : 1;
                      c.strokeRect(x + 0.5, y + 0.5, 48, 40);
                      ui.text(
                        `${String.fromCharCode(65 + row)}${col + 1}`,
                        x + 8,
                        y + 12,
                        13,
                        palette.muted,
                      );
                    }
                  c.globalAlpha = 1;
                },
                { w: 16 * 52, h: 12 * 44 },
              ),
          },
          {
            label: "Sideways",
            height: 52,
            draw: (r) =>
              chips.draw(
                r,
                (v) => {
                  for (let i = 0; i < 14; i++)
                    ui.button(
                      `scroll-deck-${i}`,
                      `Deck ${i + 1}`,
                      { x: v.x + i * 88, y: v.y, w: 82, h: 34 },
                      () => {
                        deck = i;
                      },
                      { variant: "ghost", selected: deck === i },
                    );
                },
                { w: 14 * 88 - 6, h: 34 },
              ),
          },
        ],
        280,
      );
  },
};
