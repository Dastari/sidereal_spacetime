/** Where screens with a page of the interface stand (#1775): a terminal on the
 * counter of every shop, the board of a faction's jobs, and the power page on the
 * desk of a ship. Worked out from the plan, so a new shop has its terminal at once.
 * They show what the window of the same name shows; who may use it, and from how
 * near, is decided by the same rules as at the counter. */
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { jobsAt } from "@sidereal/content/station-jobs";
import {
  DESK_REACH_M,
  shopLayout,
} from "@sidereal/content/station-shop-layout";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { UNIQUE_FACTIONS } from "@sidereal/content/faction-uniques";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { shipScreens } from "./ship-cameras";
import { type CompiledStation, wingToStation } from "./station-structure";

export type PageKind = "shop" | "jobs" | "power";
export interface PageScreenPlace {
  id: string;
  page: PageKind;
  /** The shop behind it. */
  about: string;
  deck: number;
  room: string;
  /** Middle of the glass, metres of the station or ship; z over the floor. */
  at: readonly [x: number, y: number, z: number];
  facingDeg: number;
  leanDeg: number;
  widthM: number;
  heightM: number;
  theme: ScreenTheme;
  mount: "desk" | "wall" | "built";
  /** From this near it can be used. */
  reachM: number;
}

const DESK = { widthM: 0.62, heightM: 0.36, leanDeg: 18 };
const WALL = { widthM: 2.4, heightM: 1.35, leanDeg: 0 };
/** Boards on a free wall of a faction's office, by plan. */
const JOB_WALLS: Readonly<
  Record<
    string,
    readonly { shop: string; at: [number, number, number]; facingDeg: number }[]
  >
> = {
  keystone: [
    { shop: "orion-quartermaster", at: [166, 75.8, 1.75], facingDeg: 180 },
  ],
};
const themeOf = (faction: string | undefined): ScreenTheme =>
  faction && faction in UNIQUE_FACTIONS ? (faction as ScreenTheme) : "plain";

function shopScreens(station: CompiledStation): PageScreenPlace[] {
  const { plan } = station;
  return STATION_SHOPS.flatMap((shop) => {
    if (shop.planId !== plan.id || shop.closed || shop.kind === "kiosk")
      return [];
    const layout = shopLayout(station, shop),
      desk = layout?.desks.find(({ service }) => service === "shop"),
      counter = layout?.pieces.find(({ id }) => id === desk?.piece),
      wing = plan.wings.find(({ id }) => id === layout?.wing);
    if (!layout || !counter || !wing || counter.size[0] < 2.4) return [];
    const [wide, deep, high] = counter.size,
      room = layout.rooms[0]!,
      theme = themeOf(shop.faction ?? station.rooms.get(room)?.factionId),
      turn = ((counter.rotationDeg + wing.angleDeg) * Math.PI) / 180,
      [sin, cos] = [Math.sin(turn), Math.cos(turn)],
      [x, y] = wingToStation(wing, counter.at),
      // At one end of the counter, so that nobody hides behind it.
      on = (id: string, page: PageKind, along: number): PageScreenPlace => {
        const out = -deep / 2 + 0.24;
        return {
          ...{ id, page, about: shop.id, deck: layout.deck, room, theme },
          at: [
            x + cos * along - sin * out,
            y + sin * along + cos * out,
            high + 0.27,
          ],
          facingDeg: (180 - (turn * 180) / Math.PI + 360) % 360,
          ...{ ...DESK, mount: "desk", reachM: DESK_REACH_M },
        };
      },
      end = wide / 2 - 0.45,
      jobs = jobsAt(shop.id).length > 0;
    return [
      on(`page:${shop.id}`, "shop", end),
      ...(jobs ? [on(`page:${shop.id}:jobs`, "jobs", -end)] : []),
      ...(JOB_WALLS[plan.id] ?? [])
        .filter((board) => jobs && board.shop === shop.id)
        .map(({ at, facingDeg }): PageScreenPlace => ({
          ...{ id: `page:${shop.id}:board`, page: "jobs", about: shop.id },
          ...{ deck: layout.deck, room, theme, at, facingDeg },
          ...{ ...WALL, mount: "wall", reachM: 3 },
        })),
    ];
  });
}
const byStation = new WeakMap<CompiledStation, readonly PageScreenPlace[]>();
export function stationPageScreens(station: CompiledStation) {
  let places = byStation.get(station);
  if (!places) byStation.set(station, (places = shopScreens(station)));
  return places;
}

/** The right glass of the round desk: the power of the ship. */
export const isShipPageScreen = (id: string) => id.endsWith("/starboard");
export const shipPageScreens = (doc: ShipPrefabDocumentV1) =>
  shipScreens(doc)
    .filter(({ id }) => isShipPageScreen(id))
    .map((s): PageScreenPlace => ({
      ...{ id: `page:${s.id}`, page: "power", about: "", deck: s.deck },
      ...{ room: s.room, at: s.at, facingDeg: s.facingDeg },
      ...{ leanDeg: s.leanDeg, widthM: s.widthM, heightM: s.heightM },
      ...{ theme: "plain", mount: "built", reachM: 1.8 },
    }));
