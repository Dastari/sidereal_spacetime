import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { KitPage } from "./kit/gallery-page";
import { createStationMap } from "./station-map";

/** The station map with a board in the Arrivals hall as "you are here". */
export const stationMapPage: KitPage = {
  id: "station-map",
  title: "Station map",
  create: (ui) => {
    let guiding: string | undefined,
      guidingShip = false;
    const map = createStationMap(
      () => ({
        plan: KEYSTONE_PLAN,
        here: { wing: "main", deck: 2, room: "arrivals", at: [130, 123] },
        guiding,
        guidingShip,
        ownShip: { berth: "N2", name: "Heron", size: [24, 12] },
        questPins: [
          { room: "atrium", name: "Find your feet" },
          { room: "ring", name: "Patrol around the station", ready: true },
          { room: "food", name: "Noodle cook", work: true },
        ],
      }),
      {
        guide: (room, ship) => {
          guiding = room;
          guidingShip = !!ship;
        },
        close: () => {},
      },
    );
    return ({ area, viewport }) => {
      const height = Math.max(460, viewport.h - 20);
      map.drawIn(ui, { ...area, h: height });
      return height;
    };
  },
};
