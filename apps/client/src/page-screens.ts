/**
 * Pages of the interface on screens in the world (#1775), for this player: which
 * page a terminal or a board carries, how the player's own windows go onto it,
 * and how pointer, keys and controller get there. The orders are those of the
 * windows, so the server checks them as before.
 */
import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import { drawButton, nameText } from "@sidereal/canvas-ui/kit";
import {
  createScreenPage,
  createSheetView,
  jobsRoomPage,
  powerRoomPage,
  type RoomGood,
  type RoomPage,
  screenLook,
  type ScreenPageHost,
  type ScreenSource,
  shopRoomPage,
} from "@sidereal/canvas-ui/screens";
import { jobsAt } from "@sidereal/content/station-jobs";
import { stationThingId } from "@sidereal/content/station-things";
import type { WorldScreen } from "@sidereal/content/world-screens";
import type { PageKind, PageScreenPlace } from "@sidereal/sim/page-screens";
import type { TipBox, TipObject, TipOffer } from "./object-tip";
import { shopPanel } from "./station-shop-service";

/** What a window needs to be a page as well. */
export interface PageOptions {
  jobsOnly?: boolean;
  window: () => void;
  change: () => void;
}
const MARK = "screen|";
/** The panel of a page on a screen: the window's name behind the screen's. */
export const screenPanel = (id: string, page: PageKind, panel: string) =>
  [MARK.slice(0, -1), id, page, panel].join("|");
export function readScreenPanel(panel: string) {
  if (!panel.startsWith(MARK)) return undefined;
  const [, id = "", page, ...rest] = panel.split("|");
  return { id, page: page as PageKind, panel: rest.join("|") };
}

const NAMES: Readonly<Record<PageKind, string>> = {
  shop: "Shop terminal",
  jobs: "Job board",
  power: "Power console",
};
/** A terminal as something to point at and to use with the key. */
export function pageScreenTip(
  place: PageScreenPlace,
  /** From how far it is used now, and why not. */
  at: Pick<TipOffer, "distanceM" | "blocked" | "refusal">,
): TipObject {
  const [x, y, z] = place.at,
    turn = (place.facingDeg * Math.PI) / 180,
    wide = place.widthM / 2,
    hx = Math.abs(Math.cos(turn)) * wide + 0.08,
    hy = Math.abs(Math.sin(turn)) * wide + 0.08,
    box: TipBox = [
      ...([x - hx, y - hy, z - place.heightM / 2] as const),
      ...([x + hx, y + hy, z + place.heightM / 2] as const),
    ];
  return {
    ...{ id: pageScreenThing(place.id), name: NAMES[place.page], box },
    offers: [
      {
        ...{ id: "use-screen", verb: "screen", label: "Use the screen" },
        ...{ reachM: place.reachM, ...at },
        run: {
          kind: "panel",
          panel: screenPanel(
            place.id,
            place.page,
            place.page === "power" ? "ship-systems" : shopPanel(place.about),
          ),
        },
      },
    ],
  };
}
/** The renderer knows it as one of the machines that stand there. */
export const pageScreenThing = (id: string) => stationThingId("machine", id);

/** What everybody in the room sees: only what is public anyway. */
function roomPage(
  { shows }: WorldScreen,
  goods: (shopId: string) => readonly RoomGood[],
): RoomPage {
  if (shows.kind !== "page") return { title: "", icon: "dash" };
  const { page, about = "" } = shows;
  if (page === "power") return powerRoomPage;
  return page === "jobs"
    ? jobsRoomPage(
        jobsAt(about).map(({ kind, pay, patrol }) => ({
          ...{ kind, credits: pay.credits, points: patrol.points },
        })),
      )
    : shopRoomPage(goods(about));
}

/** Of the renderer: the pixel under the pointer, and the page on a glass. */
interface Glasses {
  pageScreenPoint(
    e: { clientX: number; clientY: number },
    id: string,
  ): { x: number; y: number } | undefined;
  pageScreenDrawing(id: string): unknown;
}

/** What can be heard of a screen that this player uses, at the place of the glass. */
export type ScreenSound =
  | "screen-open"
  | "screen-key"
  | "screen-leave"
  /** A text terminal has typed another line of its list. */
  | "screen-line";

export function createPageScreens(options: {
  view(): Glasses | undefined | null;
  leave(): void;
  reducedMotion(): boolean;
  /** What a shop has on its shelves now. */
  goods(shopId: string): readonly RoomGood[];
  heard?(sound: ScreenSound, screenId: string, textTerminal?: boolean): void;
}) {
  let now: { id: string; source: ScreenSource } | undefined;
  /** The old terminals that only show text. */
  const textual = new Set<string>();
  const heard = (sound: ScreenSound, id: string) =>
    options.heard?.(sound, id, textual.has(id));
  const page = () =>
    now &&
    (options.view()?.pageScreenDrawing(now.id) as ScreenPageHost | undefined);
  return {
    /** Read by the renderer in every frame. */
    state: {
      get used() {
        return now?.id;
      },
    },
    drawing({ id, theme }: WorldScreen): ScreenPageHost {
      if (screenLook(theme).text) textual.add(id);
      else textual.delete(id);
      return createScreenPage({
        view: ({ id }) =>
          now?.id === id
            ? createSheetView(now.source, options.leave, () =>
                heard("screen-line", id),
              )
            : undefined,
        room: (screen) => roomPage(screen, options.goods),
        leave: options.leave,
        reducedMotion: options.reducedMotion,
      });
    },
    /** The player uses this screen. What comes back stands where a window would. */
    open(id: string, source: ScreenSource): CanvasServiceView {
      now = { id, source };
      heard("screen-open", id);
      const at = (e: { clientX: number; clientY: number }) =>
        options.view()?.pageScreenPoint(e, id);
      return {
        allowWalking: true,
        draw(ui) {
          const w = 132,
            h = 44;
          ui.through = {
            pointer(kind, e) {
              const spot = kind === "leave" ? undefined : at(e);
              if (kind === "down" && spot && page()?.cursor() === "pointer")
                heard("screen-key", id);
              page()?.input?.(
                kind === "leave" || !spot
                  ? { kind: "leave" }
                  : { kind, x: spot.x, y: spot.y, button: e.button },
              );
            },
            wheel(e, by) {
              const spot = at(e);
              if (spot)
                page()?.input?.({ kind: "wheel", x: spot.x, y: spot.y, by });
            },
            key: (e) => page()?.key(e) ?? false,
            cursor: () => page()?.cursor() ?? "default",
          };
          // On the player's own interface, wherever the glass is.
          drawButton(
            ui,
            "screen-leave",
            nameText("Leave"),
            { x: (ui.width - w) / 2, y: ui.height - h - 4, w, h },
            options.leave,
            { icon: "close", description: "Leave the screen" },
          );
        },
        scroll: () => false,
        close() {
          options.leave();
          return true;
        },
      };
    },
    /** Something on the page is new: no wait for the next look at it. */
    changed: () => page()?.ui?.invalidate(),
    close() {
      if (now) heard("screen-leave", now.id);
      now = undefined;
    },
  };
}
