import { thumbButton } from "./thumb";
import type { KitPage } from "../gallery-page";
import { frame } from "./frame";
export const phonePage: KitPage = {
  id: "phone-frame",
  title: "Phone page",
  create: (ui) => {
    let title = "Inventory";
    return ({ area }) => {
      const h = 300;
      const body = frame(
        ui,
        { id: "sample-phone", title },
        () => {
          title = "Home";
        },
        { ...area, h },
      );
      ui.button("phone-next", "Inventory", { ...body, h: 52 }, () => {
        title = "Inventory";
      });
      thumbButton(
        ui,
        "sample-hold",
        "Swap",
        "guns",
        { x: body.x, y: body.y + 62, w: 68, h: 54 },
        () => {
          title = "Swap";
        },
        {
          hold: () => {
            title = "Choose a weapon";
          },
        },
      );
      return h;
    };
  },
};
