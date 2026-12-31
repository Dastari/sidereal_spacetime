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
  type InputGuest,
  type InputNear,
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
import { NO_BROKEN_SCREENS } from "@sidereal/sim/broken-screens";
import type { PageKind, PageScreenPlace } from "@sidereal/sim/page-screens";
import type { TipBox, TipObject, TipOffer } from "./object-tip";
import { shopOfPanel, shopPanel } from "./station-shop-service";

/** Which page a device has on the screen it carries, by what it opens. A new kind of
 * device gets its page here and nowhere else. `panel`: another window than its own. */
const DEVICE_PAGES: Readonly<
  Record<string, Pick<PageScreenPlace, "page" | "theme"> & { panel?: string }>
> = {
  /** Smelters and every other machine of a line. */
  "fixture drones": { page: "drones", theme: "plain" },
  "fixture machine": { page: "machine", theme: "plain" },
  /** The consoles of the own ship. */
  "object component-control": {
    ...{ page: "power", theme: "plain", panel: "ship-systems" },
  },
  /** A kiosk, or a counter nobody stands behind. */
  "shop shop": { page: "shop", theme: "market" },
};
function deviceOffer(offer: TipOffer) {
  const { run } = offer,
    shop = run.kind === "panel" ? shopOfPanel(run.panel)?.shopId : undefined,
    [what, about, panel] =
      run.kind === "fixture"
        ? [`fixture ${run.action.service}`, run.action.id, run.action.service]
        : run.kind === "object"
          ? [`object ${run.action}`, "", ""]
          : shop && run.kind === "panel"
            ? [`shop ${offer.id}`, shop, run.panel]
            : [],
    found = what ? DEVICE_PAGES[what] : undefined;
  if (
    run.kind === "fixture" &&
    run.action.service === "drones" &&
    run.action.label === "Damage board"
  )
    return {
      about: run.action.id,
      page: "scores" as const,
      theme: "plain" as const,
      panel: "drones",
    };
  return found && { about: about!, ...found, panel: found.panel ?? panel! };
}
/** The page of a nearby thing, keeping external reach separate from in-device blocks. */
export function readPageThing(thing: TipObject | undefined) {
  // A device can offer its full window as well. Its physical glass has
  // priority for inspection, preserving that glass's shape and theme.
  const offers = thing?.offers ?? [],
    glass = offers.find(
      (o) => o.run.kind === "panel" && readScreenPanel(o.run.panel),
    );
  for (const offer of glass ? [glass] : offers) {
    const screen =
        offer.run.kind === "panel"
          ? readScreenPanel(offer.run.panel)
          : undefined,
      device = screen ? undefined : deviceOffer(offer);
    if (!screen && !device) continue;
    const outOfReach = offer.distanceM > offer.reachM,
      blocked =
        offer.blocked || offer.refusal
          ? offer.refusal || "It cannot be used from here."
          : undefined,
      usable = !outOfReach && !blocked;
    if (screen)
      return {
        id: screen.id,
        panel: (offer.run as { panel: string }).panel,
        usable,
        outOfReach,
        blocked,
      };
    const { panel, ...shown } = device!,
      { id } = thing!;
    return {
      id,
      panel: screenPanel(id, shown.page, panel),
      usable,
      outOfReach,
      blocked,
    };
  }
  return undefined;
}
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
  vitals: "Bedside monitor",
  shop: "Shop terminal",
  jobs: "Job board",
  power: "Power console",
  machine: "Machine",
  drones: "Drone console",
  scores: "Damage board",
  switches: "Station power",
  cameras: "Camera screen",
  map: "Map screen",
  berths: "Berths screen",
};
export const screenTitleOf = (page: PageKind) => NAMES[page];

/** Encodes the service panel id that opens a physical glass directly. */
export const screenPanelFor = (place: PageScreenPlace) =>
  screenPanel(
    place.id,
    place.page,
    place.page === "switches"
      ? "component-control"
      : place.page === "power"
        ? "ship-systems"
        : place.about
          ? shopPanel(place.about)
          : place.page,
  );

/** Groups multiple interactive glasses mounted on the same console body. */
export function consoleGroupOf(id: string): string | undefined {
  const bare = id.startsWith("page:") ? id.slice(5) : id;
  if (bare.startsWith("desk:")) return undefined;
  const slash = bare.indexOf("/");
  if (slash > 0) return `ship:${bare.slice(0, slash)}`;
  if (bare.startsWith("console:"))
    return bare.endsWith(":map") ? bare.slice(0, -4) : bare;
  const device = /^(device:[^:]+:\d+):\d+$/.exec(bare);
  if (device) return device[1];
  return undefined;
}

/** Reachable glasses belonging to the same multi-glass console as `id`. */
export function consoleSiblings(
  places: readonly PageScreenPlace[],
  id: string,
): readonly PageScreenPlace[] {
  const group = consoleGroupOf(id);
  if (!group) return [];
  const list = places.filter(
    (place) => place.reachM > 0 && consoleGroupOf(place.id) === group,
  );
  return list.length > 1 ? list : [];
}

/** Next (or previous) sibling glass on the same multi-glass console. */
export function nextConsoleGlass(
  places: readonly PageScreenPlace[],
  id: string,
  step = 1,
): PageScreenPlace | undefined {
  const siblings = consoleSiblings(places, id);
  if (siblings.length < 2) return undefined;
  const at = siblings.findIndex((place) => place.id === id);
  if (at < 0) return siblings[0];
  return siblings[(at + step + siblings.length) % siblings.length];
}

/** Nearest reachable glass that the character is looking toward (keyboard without mouse aim). */
export function nearestLookedGlass(
  places: readonly PageScreenPlace[],
  at: { x: number; y: number },
  facing: number,
  usable: (place: PageScreenPlace) => boolean,
): PageScreenPlace | undefined {
  const fx = Math.sin(facing),
    fy = Math.cos(facing);
  let best: { place: PageScreenPlace; score: number } | undefined;
  for (const place of places) {
    if (!(place.reachM > 0) || !usable(place)) continue;
    const dx = place.at[0] - at.x,
      dy = place.at[1] - at.y,
      d = Math.hypot(dx, dy);
    if (d > place.reachM) continue;
    const way = (place.facingDeg * Math.PI) / 180;
    // Standing behind the glass does not count.
    if (d > 0.05 && -dx * Math.sin(way) - dy * Math.cos(way) < -0.1) continue;
    const look = d > 0.05 ? (dx * fx + dy * fy) / d : 1;
    if (look < 0.15) continue;
    const score = d - look * 0.45;
    if (!best || score < best.score) best = { place, score };
  }
  return best?.place;
}

/** What the window about a screen says: plain identity and distance, never a nested screen. */
export const pageScreenDetails = (
  place: PageScreenPlace,
  from: { x: number; y: number },
) => ({
  placementId: pageScreenThing(place.id),
  ...{ name: NAMES[place.page], category: "Screen", stats: [], actions: [] },
  noPicture: true,
  distance: Math.hypot(place.at[0] - from.x, place.at[1] - from.y),
});
/** A terminal as something to point at and to use with the key. */
export function pageScreenTip(
  place: PageScreenPlace,
  /** From how far it is used now, and why not. */
  at: Pick<TipOffer, "distanceM" | "blocked" | "refusal">,
): TipObject {
  const [x, y, z] = place.at,
    turn = (place.facingDeg * Math.PI) / 180,
    wide = place.widthM / 2,
    lean = (place.leanDeg * Math.PI) / 180,
    deep = (Math.sin(lean) * place.heightM) / 2,
    high = Math.max(0.025, (Math.cos(lean) * place.heightM) / 2),
    hx =
      Math.abs(Math.cos(turn)) * wide + Math.abs(Math.sin(turn)) * deep + 0.08,
    hy =
      Math.abs(Math.sin(turn)) * wide + Math.abs(Math.cos(turn)) * deep + 0.08,
    box: TipBox = [
      ...([x - hx, y - hy, z - high] as const),
      ...([x + hx, y + hy, z + high] as const),
    ];
  return {
    ...{ id: pageScreenThing(place.id), name: NAMES[place.page], box },
    // Its frame lights up under the pointer from across the room as well.
    farOff: at.distanceM > place.reachM,
    offers: [
      {
        ...{ id: "use-screen", verb: "screen", label: "Use the screen" },
        ...{ reachM: place.reachM, ...at },
        run: {
          kind: "panel",
          panel: screenPanelFor(place),
        },
      },
    ],
  };
}
/** Machines with a glass of their own: their window first, then the page on the glass. */
export const withGlasses = (
  machines: readonly TipObject[],
  places: readonly PageScreenPlace[],
  at: (place: PageScreenPlace) => Parameters<typeof pageScreenTip>[1],
) =>
  machines.map((machine) => {
    const glass = places.find(({ id }) => id === machine.id);
    return glass
      ? {
          ...machine,
          offers: [
            ...machine.offers,
            ...pageScreenTip(glass, at(glass)).offers,
          ],
        }
      : machine;
  });
/** The renderer knows it as one of the machines that stand there. */
export const pageScreenThing = (id: string) => stationThingId("machine", id);

/** Whoever has no right to its cameras. */
const NO_CAMERAS: RoomPage = {
  ...{ title: "Cameras", icon: "camera", closed: true },
};
/** What everybody in the room sees: only what is public anyway. */
function roomPage(
  { id, shows }: WorldScreen,
  { goods, own }: Pick<PageScreenOptions, "goods" | "own">,
): RoomPage {
  if (shows.kind === "page-with-feeds")
    return own?.(id, shows.page)?.room() ?? NO_CAMERAS;
  if (shows.kind !== "page") return { title: "", icon: "dash" };
  const { page, about = "" } = shows;
  const panel = own?.(id, page);
  if (panel) return panel.room();
  if (page === "drones" || page === "scores")
    return { title: "Arena", icon: "drone" };
  if (page === "power" || page === "switches") return powerRoomPage;
  if (page === "machine") return { title: NAMES.machine, icon: "smelter" };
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
  pageScreenPoint(e: Spot, id: string): { x: number; y: number } | undefined;
  pageScreenDrawing(id: string): unknown;
  pageScreenWarning(id: string): WorldScreen["warning"];
  pageScreenHigh(id: string): number;
  shipObjectAt(e: Spot): string | undefined;
}
type Spot = { clientX: number; clientY: number };

/** What can be heard of a screen that this player uses, at the place of the glass. */
export type ScreenSound =
  | "screen-open"
  | "screen-key"
  | "screen-leave"
  /** A text terminal has typed another line of its list. */
  | "screen-line";

/** `used`: close before the glass. `here`: from where the player stands. `window`: not active. */
export type ScreenStand = "used" | "here" | "window";
/** How often it is looked again what stands before a glass. */
const LOOK_MS = 100;
/** Between a glass and the player's own key for leaving. */
const LEAVE_CLEAR = 12;

export interface ScreenSwitcher {
  readonly label: string;
  run(): void;
  step?(by: number): void;
}

export interface PageScreenOptions {
  view(): Glasses | undefined | null;
  leave(): void;
  reducedMotion(): boolean;
  /** What a shop has on its shelves now. */
  goods(shopId: string): readonly RoomGood[];
  /** The page of a panel that is no window of the player's. */
  own?(screenId: string, page: string): ScreenSource | undefined;
  heard?(sound: ScreenSound, screenId: string, textTerminal?: boolean): void;
}
export function createPageScreens(options: PageScreenOptions) {
  /** One page with one state, on the glass and in the window about it. */
  let now: { id: string; source: ScreenSource } | undefined,
    stand: ScreenStand = "window",
    display: CanvasServiceView | undefined,
    over = false,
    /** Of the view, for the player's own key for leaving below the glass. */
    foot = 0,
    looked = { atMs: -Infinity, x: NaN, y: NaN, clear: false };
  /** What each page was told last of the pointer. */
  const sent = new WeakMap<ScreenPageHost, string>();
  /** The old terminals that only show text. */
  const textual = new Set<string>();
  const heard = (sound: ScreenSound, id: string) =>
    options.heard?.(sound, id, textual.has(id));
  const page = () =>
    now &&
    (options.view()?.pageScreenDrawing(now.id) as ScreenPageHost | undefined);
  function viewOf(id: string) {
    if (now?.id !== id || stand === "window") return undefined;
    let last = now.source;
    // After a new connection the page goes on with the new facts.
    const source = () => (last = now?.id === id ? now.source : last);
    return createSheetView(
      {
        sheet: () => source().sheet(),
        back: () => source().back?.() ?? false,
        room: () => source().room(),
        wake: () => source().wake?.(),
      },
      options.leave,
      () => heard("screen-line", id),
    );
  }

  /** The pointer goes to a page. A move that changes nothing is not sent again. */
  function send(
    host: ScreenPageHost | undefined,
    kind: "move" | "down" | "up" | "leave",
    spot: { x: number; y: number } | undefined,
    event: { button: number; pointerType?: string; pointerId?: number },
  ) {
    if (!host) return;
    const { button, pointerType, pointerId } = event;
    const key =
      kind === "leave" || !spot
        ? "leave"
        : kind === "move" && `${spot.x}:${spot.y}`;
    if (key && key === sent.get(host)) return;
    sent.set(host, key || "");
    if (kind === "down" && now && host.cursor() === "pointer")
      heard("screen-key", now.id);
    host.input?.(
      kind === "leave" || !spot
        ? { kind: "leave" }
        : { kind, ...spot, button, pointerType, pointerId },
    );
  }
  const onGlass: InputGuest = {
    pointer: (kind, e) =>
      send(
        page(),
        kind,
        now && stand !== "window" && kind !== "leave"
          ? options.view()?.pageScreenPoint(e, now.id)
          : undefined,
        e,
      ),
    wheel(e, by) {
      if (!now || stand === "window") return;
      const spot = options.view()?.pageScreenPoint(e, now.id);
      if (spot) page()?.input?.({ kind: "wheel", ...spot, by });
    },
    cursor: () =>
      stand === "window" ? "default" : (page()?.cursor() ?? "default"),
  };
  const near: InputNear = {
    ...onGlass,
    at: (e) => (over = pointedAt(e)),
  };
  function pointedAt(e: Spot) {
    const view = options.view(),
      ui = page()?.ui;
    if (!now || stand !== "here" || !view || !ui) return false;
    const spot = view.pageScreenPoint(e, now.id);
    if (
      !spot ||
      Math.min(spot.x, spot.y) < 0 ||
      spot.x > ui.width * ui.scale ||
      spot.y > ui.height * ui.scale
    )
      return false;
    // Somebody may stand before it.
    const { clientX: x, clientY: y } = e,
      atMs = performance.now();
    if (x !== looked.x || y !== looked.y || atMs - looked.atMs > LOOK_MS)
      looked = {
        ...{ atMs, x, y },
        clear: view.shipObjectAt(e) === pageScreenThing(now.id),
      };
    return looked.clear;
  }

  return {
    /** Read by the renderer in every frame. */
    state: {
      busy: new Set<string>(),
      broken: NO_BROKEN_SCREENS,
      machines: [] as readonly PageScreenPlace[],
      get used() {
        return stand === "used" ? now?.id : undefined;
      },
      get foot() {
        return foot;
      },
      get live() {
        return now && stand === "here"
          ? { id: now.id, highPx: options.view()?.pageScreenHigh(now.id) ?? 0 }
          : undefined;
      },
    },
    near,
    /** The pointer is on the page of a glass near by. */
    pointed: () => over,
    drawing({ id, theme }: WorldScreen): ScreenPageHost {
      if (screenLook(theme).text) textual.add(id);
      else textual.delete(id);
      return createScreenPage({
        view: () => viewOf(id),
        room: (screen) => roomPage(screen, options),
        leave: options.leave,
        reducedMotion: options.reducedMotion,
      });
    },
    /** The page of this screen is there now, wherever it is shown. */
    open(id: string, source: ScreenSource, switcher?: ScreenSwitcher) {
      now = { id, source };
      display = {
        allowWalking: true,
        glass: true,
        draw(ui) {
          // As easy to find in a large window as in a small one, and responsive on phone widths.
          const h = Math.max(44, Math.min(72, ui.height / 15)),
            gap = 10,
            maxRow = Math.max(160, ui.width - 16),
            fontSize = Math.round(h * 0.36);
          foot = (h + 4 + LEAVE_CLEAR) / ui.height;
          ui.through = {
            ...onGlass,
            key(e) {
              if (page()?.key(e)) return true;
              if (
                switcher &&
                !e.repeat &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey
              ) {
                if (e.code === "KeyX" || e.code === "BracketRight") {
                  switcher.run();
                  return true;
                }
                if (e.code === "BracketLeft") {
                  if (switcher.step) switcher.step(-1);
                  else switcher.run();
                  return true;
                }
              }
              return false;
            },
            pad: (command) => page()?.pad(command),
          };
          const y = ui.height - h - 4;
          if (!switcher) {
            const w = Math.min(3 * h, maxRow);
            drawButton(
              ui,
              "screen-leave",
              nameText("Leave"),
              { x: (ui.width - w) / 2, y, w, h },
              options.leave,
              {
                ...{ icon: "close", description: "Leave the screen" },
                fontSize,
              },
            );
            return;
          }
          const leaveW = Math.min(2.6 * h, Math.floor((maxRow - gap) * 0.44)),
            switchW = Math.min(3.4 * h, maxRow - gap - leaveW),
            x0 = (ui.width - (leaveW + gap + switchW)) / 2;
          drawButton(
            ui,
            "screen-leave",
            nameText("Leave"),
            { x: x0, y, w: leaveW, h },
            options.leave,
            {
              ...{ icon: "close", description: "Leave the screen" },
              fontSize,
            },
          );
          drawButton(
            ui,
            "screen-switch",
            nameText(switcher.label),
            { x: x0 + leaveW + gap, y, w: switchW, h },
            switcher.run,
            {
              ...{
                icon: "chevron-right",
                description: `Switch to ${switcher.label}`,
              },
              fontSize: Math.min(fontSize, 16),
            },
          );
        },
        scroll: () => false,
        close() {
          options.leave();
          return true;
        },
      };
    },
    /** Where the player uses it. What comes back stands where a window would. */
    stand(how: ScreenStand): CanvasServiceView | undefined {
      const changed = how !== stand;
      if (now && changed) {
        if (how === "used") heard("screen-open", now.id);
        if (stand === "used") heard("screen-leave", now.id);
        over = false;
      }
      stand = how;
      if (now && changed) page()?.ui?.invalidate();
      return how === "used" ? display : undefined;
    },
    /** Something on the page is new: no wait for the next look at it. */
    changed() {
      page()?.ui?.invalidate();
    },
    close() {
      if (now && stand === "used") heard("screen-leave", now.id);
      now = display = undefined;
      stand = "window";
      over = false;
    },
  };
}
