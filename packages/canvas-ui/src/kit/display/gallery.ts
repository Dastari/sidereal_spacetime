import type { ControlVariant } from "@sidereal/ui/theme";
import { grid } from "../../layout";
import { drawSpecimens, type KitPage } from "../gallery-page";

const variants: readonly ControlVariant[] = [
  "primary",
  "secondary",
  "ghost",
  "danger",
  "warning",
  "success",
];

/** Gallery pages for this section. Each component needs a specimen here. */
export const pages: readonly KitPage[] = [
  {
    id: "buttons",
    title: "Buttons",
    create: (ui) => {
      let presses = 0;
      const states = [
        { label: "Rest", options: {} },
        { label: "Selected", options: { selected: true } },
        { label: "Pending", options: { pending: true } },
        { label: "Disabled", options: { disabled: true } },
      ];
      return ({ area }) =>
        drawSpecimens(
          ui,
          area,
          states.map(({ label, options }) => ({
            label: label === "Rest" ? `Rest. Pressed ${presses} times` : label,
            height: 132,
            draw: (r) =>
              grid({ ...r, h: 120 }, 2, 6, 8).forEach((cell, i) =>
                ui.button(
                  `button-${label}-${variants[i]}`,
                  variants[i][0].toUpperCase() + variants[i].slice(1),
                  { ...cell, h: 34 },
                  () => {
                    presses++;
                    ui.invalidate();
                  },
                  { variant: variants[i], ...options },
                ),
              ),
          })),
        );
    },
  },
];
