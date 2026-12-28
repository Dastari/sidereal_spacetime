import type { ControlBuild, PanelForm } from "@sidereal/ui/theme";
import { grid } from "../../layout";
import { drawSpecimens } from "../gallery-page";
import { drawButton, type KitButtonOptions } from "./button";
import { page } from "./gallery-samples";
import { drawText } from "./text";

const BUILDS: Record<ControlBuild, string> = {
  outline: "Outline: the look of the game",
  fill: "Fill: a block without an edge",
  plate: "Plate: light, with dark letters",
  flat: "Flat: letters and a line",
  typed: "Typed: words between brackets",
};
const STATES: readonly (KitButtonOptions & { label: string })[] = [
  { label: "Rest" },
  { label: "Main", variant: "primary" },
  { label: "Row", part: "row" },
  { label: "Chosen", selected: true },
  { label: "Off", disabled: true },
  { label: "Wait", pending: true },
  { label: "Danger", variant: "danger" },
  { label: "Warning", variant: "warning" },
  { label: "Focus", focused: true },
];
const FORMS: Record<PanelForm, string> = {
  frame: "Frame",
  fill: "Ground",
  ticks: "Corner ticks",
  line: "A line on top",
  open: "Nothing",
};
/** Every build in every state, and every form of a panel. Hover and press are
 * those of the pointer. */
export const builds = page(
  "builds",
  "Builds of controls",
  (ui) =>
    ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          ...(Object.keys(BUILDS) as ControlBuild[]).map((build) => ({
            ...{ label: BUILDS[build], height: 190 },
            draw: (r: Parameters<typeof grid>[0]) =>
              grid({ ...r, h: 180 }, 3, 9, 8).forEach((cell, i) => {
                const { label, ...state } = STATES[i]!;
                drawButton(
                  ui,
                  `build-${build}-${label}`,
                  label,
                  cell,
                  () => {},
                  {
                    ...state,
                    build,
                  },
                );
              }),
          })),
          ...(Object.keys(FORMS) as PanelForm[]).map((form) => ({
            ...{ label: `Panel: ${FORMS[form]}`, height: 90 },
            draw: (r: Parameters<typeof grid>[0]) => {
              ui.panel({ ...r, h: 84 }, false, undefined, form);
              drawText(ui, "What stands in it", r.x + 14, r.y + 32);
            },
          })),
        ],
        340,
      ),
);
