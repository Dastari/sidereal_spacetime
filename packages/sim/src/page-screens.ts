/** Where screens with a page of the interface stand (#1775): a terminal on the
 * counter of every shop, the board of a faction's jobs, and the power page on the
 * desk of a ship. Worked out from the plan, so a new shop has its terminal at once.
 * They show what the window of the same name shows; who may use it, and from how
 * near, is decided by the same rules as at the counter. */
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import {
  JOB_BOARD_REACH_M,
  STATION_JOB_BOARDS,
} from "@sidereal/content/station-job-boards";
import { jobsAt } from "@sidereal/content/station-jobs";
import {
  DESK_REACH_M,
  shopLayout,
} from "@sidereal/content/station-shop-layout";
import {
  STATION_SHOPS,
  type StationShop,
} from "@sidereal/content/station-shops";
import {
  stationGlass,
  deviceGlasses,
  placeGlass,
} from "@sidereal/content/station-screen-glass";
import { stationScreens } from "@sidereal/content/station-screens";
import {
  factionTheme,
  placeTheme,
  type ScreenTheme,
} from "@sidereal/content/world-screens";
import { FIXTURE_REACH_M } from "./station-armoury";
import { POWER_CONSOLE_REACH_M } from "./station-sections";
import { KIOSK_REACH_M } from "./station-map";
import { shipScreens, shipDeskGlasses } from "./ship-cameras";
import { type CompiledStation, wingToStation } from "./station-structure";

export { machineScreens } from "./machine-screens";

export type PageKind =
  | "vitals"
  | "shop"
  | "jobs"
  | "power"
  | "machine"
  | "cameras"
  | "map"
  | "berths"
  | "drones"
  | "scores"
  | "switches";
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
  /** `built`: in a housing that is there already. `panel`: such a one on a wall. */
  mount: "desk" | "wall" | "built" | "panel";
  /** From this near it can be used. 0: it only shows something. */
  reachM: number;
}

const DESK = { widthM: 0.62, heightM: 0.36, leanDeg: 18 };

/** What the till of a shop and its windows wear: the look of its room, else that of the
 * shop, else that of the place. */
export function shopTheme(station: CompiledStation, shop: StationShop) {
  const id = shopLayout(station, shop)?.rooms[0],
    room = id === undefined ? undefined : station.rooms.get(id);
  return (
    room?.screenTheme ??
    factionTheme(shop.faction) ??
    placeTheme(station.plan, room)
  );
}

function shopScreens(station: CompiledStation): PageScreenPlace[] {
  const { plan } = station;
  return STATION_SHOPS.flatMap((shop) => {
    // A kiosk is a screen already, and heavy goods are handed out in person.
    if (shop.planId !== plan.id || shop.closed || shop.service) return [];
    const layout = shopLayout(station, shop),
      desk = layout?.desks.find(({ service }) => service === "shop"),
      counter = layout?.pieces.find(({ id }) => id === desk?.piece),
      wing = plan.wings.find(({ id }) => id === layout?.wing);
    if (!layout || !counter || !wing) return [];
    // A single two-metre till has room for the same pair of small screens.
    if (
      counter.size[0] < 2.4 &&
      !plan.fixtures.some(
        (f) => f.id === counter.id && f.kind === "work-counter",
      )
    )
      return [];
    const [wide, deep, high] = counter.size,
      kiosk = shop.kind === "kiosk",
      room = layout.rooms[0]!,
      theme = shopTheme(station, shop),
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
            (kiosk ? 1.03 : high) + 0.27,
          ],
          facingDeg: (180 - (turn * 180) / Math.PI + 360) % 360,
          ...{ ...DESK, mount: "desk", reachM: DESK_REACH_M },
        };
      },
      // Between the two display boxes on the front ledge.
      end = kiosk ? 0 : wide / 2 - 0.45,
      jobs = jobsAt(shop.id).length > 0;
    return [
      on(`page:${shop.id}`, "shop", end),
      ...(jobs ? [on(`page:${shop.id}:jobs`, "jobs", -end)] : []),
      ...STATION_JOB_BOARDS.filter(
        ({ planId, shopId }) => planId === plan.id && shopId === shop.id,
      ).map(({ room, at, facingDeg, widthM }): PageScreenPlace => ({
        ...{ id: `page:${shop.id}:board`, page: "jobs", about: shop.id },
        ...{ deck: layout.deck, room, theme, at, facingDeg },
        ...{ widthM, heightM: (widthM * 9) / 16, leanDeg: 0 },
        ...{ mount: "wall", reachM: JOB_BOARD_REACH_M },
      })),
    ];
  });
}
/** From so near somebody uses a panel on a wall. */
const PANEL_REACH_M = 2.6;
/** The panels on the walls: each has a page, so none is a dead picture, and a room
 * with many of them does not show one thing on all. What the room is for comes
 * first, the goods of its shop or its berths; then the map, berths and jobs in turn. A new room or station has its pages at once. */
function wallPanels(station: CompiledStation): PageScreenPlace[] {
  const { plan, furnish } = station;
  if (!furnish) return [];
  const shops = new Map<string, string>(),
    /** Glasses that have camera pictures. */
    taken = stationScreens(plan.id),
    jobs = STATION_SHOPS.find(
      ({ id, planId, closed }) =>
        planId === plan.id && !closed && jobsAt(id).length > 0,
    ),
    turns = new Map<string, number>();
  for (const shop of STATION_SHOPS)
    if (shop.planId === plan.id && !shop.closed && !shop.service)
      for (const room of shopLayout(station, shop)?.rooms ?? [])
        shops.set(room, shop.id);
  return stationGlass(plan, furnish)
    .filter(
      ({ piece }) => /^(chart|screen)\./.test(piece) || piece === "kiosk.info",
    )
    .sort(
      (a, b) =>
        Number(a.piece === "kiosk.info") - Number(b.piece === "kiosk.info"),
    )
    .flatMap((glass, i): PageScreenPlace[] => {
      const { deck, room, facingDeg, leanDeg, widthM, heightM } = glass,
        wing = plan.wings.find(
          ({ id }) => id === station.rooms.get(room)?.wing,
        );
      if (!wing) return [];
      const [x, y] = wingToStation(wing, [glass.at[0], glass.at[1]]);
      if (
        taken.some(
          (s) => s.deck === deck && Math.hypot(s.at[0] - x, s.at[1] - y) < 1,
        )
      )
        return [];
      const shop = shops.get(room),
        berths = plan.berths.some(({ kind }) => kind !== "eva"),
        pages: PageKind[] = [
          "map",
          ...(shop ? (["shop"] as const) : []),
          ...(berths ? (["berths"] as const) : []),
          ...(jobs ? (["jobs"] as const) : []),
        ],
        turn = turns.get(room) ?? 0,
        kiosk = glass.piece === "kiosk.info",
        page = kiosk ? "map" : pages[turn % pages.length]!;
      turns.set(room, turn + 1);
      return [
        {
          ...{ id: `panel:${room}:${i}`, page, about: "", deck, room },
          ...(page === "shop" && { about: shop! }),
          ...(page === "jobs" && { about: jobs!.id }),
          at: [x, y, glass.at[2]],
          facingDeg: (facingDeg - wing.angleDeg + 360) % 360,
          ...{ leanDeg, widthM, heightM, mount: kiosk ? "built" : "panel" },
          theme: placeTheme(plan, station.rooms.get(room)),
          // Goods are bought at the counter, and jobs taken there.
          reachM: page === "map" || page === "berths" ? PANEL_REACH_M : 0,
        },
      ];
    });
}
/** A small glass stays on its own piece, even on a raised desk in a
 * rotated wing. A counter only offers its shop where a customer can stand.
 * Unstaffed desks offer public directions or berth availability. */
function devicePages(station: CompiledStation): PageScreenPlace[] {
  const { plan, furnish } = station;
  if (!furnish) return [];
  const counters = STATION_SHOPS.flatMap((shop) => {
    if (
      shop.planId !== plan.id ||
      shop.closed ||
      shop.service ||
      shop.kind === "kiosk"
    )
      return [];
    const layout = shopLayout(station, shop);
    return layout ? [{ layout, shop }] : [];
  });
  return plan.rooms.flatMap((room) => {
    const wing = plan.wings.find((w) => w.id === room.wing);
    if (!wing) return [];
    const theme = placeTheme(plan, room);
    return (furnish.rooms[room.id] ?? []).flatMap(
      ([piece, x, y, z, turn], index) =>
        deviceGlasses(piece, [x, y, z], turn).map(
          (g, slot): PageScreenPlace => {
            const [a, b, h] = g.at,
              [east, north] = wingToStation(wing, [a, b]);
            const counter =
              piece === "top.monitor" ||
              piece === "top.terminal" ||
              piece === "island"
                ? counters.find(
                    ({ layout }) =>
                      layout.rooms.includes(room.id) &&
                      (piece === "island" ||
                        layout.desks.some(
                          (d) =>
                            d.service === "shop" &&
                            Math.hypot(d.at[0] - a, d.at[1] - b) <=
                              DESK_REACH_M,
                        )),
                  )
                : undefined;
            const page = counter
              ? "shop"
              : piece === "monitor.medical" || piece === "headwall.medical.2"
                ? "vitals"
                : ((piece === "console.desk.2" && slot === 0) ||
                      piece === "top.tablet") &&
                    plan.berths.some((b) => b.kind !== "eva")
                  ? "berths"
                  : "map";
            return {
              ...g,
              at: [east, north, h],
              facingDeg: (g.facingDeg - wing.angleDeg + 360) % 360,
              id: `device:${room.id}:${index}:${slot}`,
              deck: room.deck,
              room: room.id,
              mount: "built",
              page,
              about: counter?.shop.id ?? "",
              theme:
                room.screenTheme ??
                (page === "vitals"
                  ? "medical"
                  : (factionTheme(counter?.shop.faction) ?? theme)),
              // Public stock display only. Shop actions stay at the sales counter.
              reachM:
                piece === "island" && counter
                  ? 0
                  : counter
                    ? DESK_REACH_M
                    : FIXTURE_REACH_M,
            };
          },
        ),
    );
  });
}
/** The drone desk brings its own slanted glass. A power desk has two panes,
 * one for the switches and one for directions. Neither broadcasts the operator's data. */
function consoles({
  plan,
  rooms,
  furnish,
}: CompiledStation): PageScreenPlace[] {
  const glasses = furnish
    ? stationGlass(plan, furnish).filter((g) => g.piece === "console.drone")
    : [];
  return plan.fixtures.flatMap((f): PageScreenPlace[] => {
    const drone = f.kind === "drone-console";
    if (!drone && f.kind !== "power-console") return [];
    const wing = plan.wings.find((w) => w.id === f.wing);
    if (!wing) return [];
    const panes = drone
      ? glasses
          .filter(
            (g) =>
              g.room === f.room &&
              Math.hypot(g.at[0] - f.at[0], g.at[1] - f.at[1]) < 1,
          )
          .slice(0, 1)
      : deviceGlasses(
          "console.desk.2",
          [...f.at, f.raisedM ?? 0],
          f.rotationDeg,
        );
    return panes.map((glass, slot): PageScreenPlace => {
      const [x, y] = wingToStation(wing, [glass.at[0], glass.at[1]]);
      return {
        id: "console:" + f.id + (slot ? ":map" : ""),
        room: f.room,
        deck: f.deck,
        about: "",
        page: drone ? "drones" : slot ? "map" : "switches",
        theme: placeTheme(plan, rooms.get(f.room)),
        mount: "built",
        reachM: drone ? FIXTURE_REACH_M : POWER_CONSOLE_REACH_M,
        at: [x, y, glass.at[2]],
        facingDeg: (glass.facingDeg - wing.angleDeg + 360) % 360,
        widthM: glass.widthM,
        heightM: glass.heightM,
        leanDeg: glass.leanDeg,
      };
    });
  });
}
/** The same kiosk is supplied as loose furniture and as a plan fixture. */
function kioskPages({ plan, rooms }: CompiledStation): PageScreenPlace[] {
  return plan.fixtures.flatMap((f): PageScreenPlace[] => {
    if (f.kind !== "map-kiosk") return [];
    const wing = plan.wings.find((w) => w.id === f.wing);
    if (!wing) return [];
    const glass = placeGlass("kiosk.info", f.at, f.rotationDeg)!;
    const [x, y] = wingToStation(wing, [glass.at[0], glass.at[1]]);
    return [
      {
        ...glass,
        id: `kiosk:${f.id}`,
        room: f.room,
        deck: f.deck,
        at: [x, y, glass.at[2] + (f.raisedM ?? 0)],
        facingDeg: (glass.facingDeg - wing.angleDeg + 360) % 360,
        page: "map",
        about: "",
        reachM: KIOSK_REACH_M,
        mount: "built",
        theme: placeTheme(plan, rooms.get(f.room)),
      },
    ];
  });
}
/** Panels with camera pictures: their page lies over the picture (#1761). */
const cameraPanels = (station: CompiledStation): PageScreenPlace[] =>
  stationScreens(station.plan.id).flatMap((screen) => {
    const { id, page, deck, room, at, facingDeg, leanDeg } = screen,
      { widthM, heightM, theme } = screen;
    // Even a board without controls needs a layer for warnings.
    return [
      {
        ...{
          id,
          page: "cameras",
          about: "",
          deck,
          room,
          at,
          facingDeg,
          leanDeg,
        },
        ...{ widthM, heightM, theme, mount: "panel" },
        reachM: page ? PANEL_REACH_M : 0,
      },
    ];
  });
const byStation = new WeakMap<CompiledStation, readonly PageScreenPlace[]>();
export function stationPageScreens(station: CompiledStation) {
  let places = byStation.get(station);
  if (!places) {
    const devices = devicePages(station);
    places = [
      // Where the counter has a terminal of its own there is no second one in it.
      ...shopScreens(station).filter(
        ({ mount, room, at }) =>
          mount !== "desk" ||
          !devices.some(
            (d) =>
              d.room === room &&
              d.reachM > 0 &&
              Math.hypot(d.at[0] - at[0], d.at[1] - at[1]) < 0.4,
          ),
      ),
      ...wallPanels(station),
      ...kioskPages(station),
      ...consoles(station),
      ...devices,
      ...cameraPanels(station),
    ];
    byStation.set(station, places);
  }
  return places;
}

/** The glass of the desk to starboard: the power of the ship. */
export const isShipPageScreen = (id: string) => id.endsWith("/side");
export const shipPageScreens = (doc: ShipPrefabDocumentV1) => [
  ...shipDeskGlasses(doc),
  ...shipScreens(doc).flatMap((s): PageScreenPlace[] => {
    const wall = !!s.page;
    if (!wall && !isShipPageScreen(s.id)) return [];
    return [
      {
        ...{ id: wall ? s.id : `page:${s.id}`, page: s.page ?? "power" },
        ...{ about: "", deck: s.deck, room: s.room, at: s.at },
        ...{ facingDeg: s.facingDeg, leanDeg: s.leanDeg },
        ...{ widthM: s.widthM, heightM: s.heightM, theme: s.theme },
        // On a wall: a panel with the cameras that its owner has wired to it.
        mount: wall ? "panel" : "built",
        reachM: wall ? PANEL_REACH_M : 1.8,
      },
    ];
  }),
];
