import { createMapView } from "../data/map-view";
import { thumbButton } from "./thumb";
import type { KitPage } from "../gallery-page";
import { frame } from "./frame";
export const phonePage: KitPage = {
  id: "phone-frame",
  title: "Phone page",
  create: (ui) => {
    const map = createMapView(ui, "sample-map", {
      label: "Pinch to zoom",
      limits: [0.1, 10],
    });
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
      map.draw(
        { x: body.x + 80, y: body.y + 60, w: Math.max(1, body.w - 82), h: 130 },
        { bounds: [-10, -10, 10, 10], here: { at: [0, 0] } },
        { tools: false },
      );
      return h;
    };
  },
};
