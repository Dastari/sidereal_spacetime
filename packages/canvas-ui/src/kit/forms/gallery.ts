import { drawSpecimens, type KitPage } from "../gallery-page";
import type { CanvasInputOptions } from "../../toolkit";
import { fieldPages } from "./gallery-fields";
import { formPages } from "./gallery-forms";

/** Gallery pages for this section. Each component needs a specimen here. */
export const pages: readonly KitPage[] = [
  {
    id: "editing",
    title: "Text editing",
    create: (ui) => {
      const values = new Map<string, string>();
      const field = (
        id: string,
        label: string,
        initial: string,
        height: number,
        options: CanvasInputOptions = {},
        max = 400,
      ) => ({
        label,
        height,
        draw: (r: { x: number; y: number; w: number; h: number }) =>
          ui.input(
            `edit-${id}`,
            label,
            values.get(id) ?? initial,
            { ...r, h: height },
            (value) => {
              values.set(id, value);
              ui.invalidate();
            },
            max,
            options,
          ),
      });
      return ({ area }) =>
        drawSpecimens(ui, area, [
          field("line", "Single line", "ISV Morning Shepherd", 40),
          field(
            "long",
            "Longer than the field",
            "Bring the reserve tanks to the outer marker before the convoy leaves",
            40,
          ),
          field("empty", "Empty", "", 40, { placeholder: "Vessel name" }),
          field("masked", "Masked", "harbour-gate", 40, { masked: true }),
          field("read", "Read only", "BX-7741-0093", 40, { readOnly: true }),
          field("bad", "Invalid", "Wr", 40, { invalid: true }),
          field("off", "Disabled", "Docking computer", 40, { disabled: true }),
          field("right", "Right aligned", "14 250", 40, { align: "right" }),
          field(
            "area",
            "Several lines",
            "Approach from the sunward side.\nBay two is reserved for the tender, so hold at 400 m until it clears.",
            118,
            { multiline: true },
          ),
        ]);
    },
  },
  ...fieldPages,
  ...formPages,
];
