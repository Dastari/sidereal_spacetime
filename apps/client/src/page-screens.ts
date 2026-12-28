/**
 * Pages of the interface on screens in the world (#1775), for this player: which
 * page a terminal or a board carries, how the player's own windows go onto it,
 * and how pointer, keys and controller get there. The orders are those of the
 * windows, so the server checks them as before.
 */
import type { CanvasServiceView } from "@sidereal/canvas-ui/ship-systems";
import { drawButton, drawIcon, nameText } from "@sidereal/canvas-ui/kit";
import {
  type CanvasUI,
  createScreenPage,
  createSheetView,
  type InputGuest,
  type InputNear,
  jobsRoomPage,
  powerRoomPage,
  type Rect,
  type RoomGood,
  type RoomPage,
  screenLook,
  type ScreenPageHost,
  type ScreenSource,
  shopRoomPage,
} from "@sidereal/canvas-ui/screens";
import { jobsAt } from "@sidereal/content/station-jobs";
import { stationThingId } from "@sidereal/content/station-things";
import {
  SCREEN_FADE_MS,
  type WorldScreen,
} from "@sidereal/content/world-screens";
import type { PageKind, PageScreenPlace } from "@sidereal/sim/page-screens";
import type { TipBox, TipObject, TipOffer } from "./object-tip";
import { shopOfPanel, shopPanel } from "./station-shop-service";

/** Which page a device has on the screen it carries, by what it opens. A new kind of
 * device gets its page here and nowhere else. `panel`: another window than its own. */
const DEVICE_PAGES: Readonly<
  Record<string, Pick<InspectedScreen, "page" | "theme"> & { panel?: string }>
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
/** The page of a nearby thing, and whether the player may use it from here. */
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
    const far =
      offer.distanceM > offer.reachM
        ? "Too far away. Go closer to use it."
        : offer.blocked || offer.refusal
          ? offer.refusal || "It cannot be used from here."
          : undefined;
    if (screen)
      return {
        ...{ id: screen.id, panel: (offer.run as { panel: string }).panel },
        ...{ far, place: undefined },
      };
    const { panel, ...shown } = device!,
      { id, name } = thing!;
    return {
      ...{ id, panel: screenPanel(id, shown.page, panel), far },
      // As large as the panel on its front, for the size of its letters.
      place: {
        ...{ ...shown, id, name, reachM: offer.reachM },
        ...{ widthM: 0.64, heightM: 0.36 },
      } satisfies InspectedScreen,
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
/** What the window about a screen says beside its page. */
export const pageScreenDetails = (
  place: PageScreenPlace,
  from: { x: number; y: number },
) => ({
  placementId: pageScreenThing(place.id),
  ...{ name: NAMES[place.page], category: "Screen", stats: [], actions: [] },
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
          panel: screenPanel(
            place.id,
            place.page,
            place.page === "switches"
              ? "component-control"
              : place.page === "power"
                ? "ship-systems"
                : place.about
                  ? shopPanel(place.about)
                  : place.page,
          ),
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

/** `used`: close before the glass. `here`: from where the player stands. `window`: in
 * the window about it only. */
export type ScreenStand = "used" | "here" | "window";
/** A screen as the window about it shows it. */
export type InspectedScreen = Pick<
  PageScreenPlace,
  "id" | "page" | "about" | "theme" | "widthM" | "heightM" | "reachM"
> & { name?: string };
/** How often it is looked again what stands before a glass. */
const LOOK_MS = 100;
/** Between a glass and the player's own key for leaving. */
const LEAVE_CLEAR = 12;

/** What a screen says to somebody who only looks at it from far. */
function farSource(
  read: () => RoomPage,
  why: string,
  name?: string,
): ScreenSource {
  return {
    sheet() {
      const page = read(),
        now = { ...page, ...page.turns?.[0] };
      return {
        ...{ id: "far", title: name ?? now.title, icon: now.icon, text: why },
        ...(now.picture && {
          picture: (ui, r) => now.picture!(ui, r, 0),
        }),
        ...(now.value && {
          figure: { value: now.value, label: now.word, tone: now.tone },
        }),
        keys: [
          {
            id: "use",
            label: "Use it",
            icon: "lock",
            disabled: true,
            run() {},
          },
        ],
      };
    },
    room: read,
  };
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
    looked = { atMs: -Infinity, x: NaN, y: NaN, clear: false },
    frame: ReturnType<typeof inspected> | undefined;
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
    if (now?.id !== id) return undefined;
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
        now && kind !== "leave"
          ? options.view()?.pageScreenPoint(e, now.id)
          : undefined,
        e,
      ),
    wheel(e, by) {
      const spot = now && options.view()?.pageScreenPoint(e, now.id);
      if (spot) page()?.input?.({ kind: "wheel", ...spot, by });
    },
    cursor: () => page()?.cursor() ?? "default",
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

  /** The page of a screen in the window about it, laid out for that frame. */
  function inspected(place: InspectedScreen, far: string | undefined) {
    const canvas = document.createElement("canvas"),
      g = canvas.getContext("2d")!,
      { about, name = NAMES[place.page] } = place,
      screen: WorldScreen = {
        ...{ deck: 0, room: "", at: [0, 0, 0], facingDeg: 0, leanDeg: 0 },
        ...{ ...place, owner: { kind: "station", id: "" }, pixelsWide: 0 },
        ...{ brightness: 1, shape: "flat", readM: place.reachM },
        shows:
          place.page === "cameras"
            ? { kind: "page-with-feeds", page: "cameras", feeds: [] }
            : { kind: "page", page: place.page, about },
        viewer: "own",
      },
      read = () => roomPage(screen, options);
    const host = createScreenPage({
      view: () =>
        far !== undefined
          ? createSheetView(farSource(read, far, place.name), () => {})
          : viewOf(place.id),
      room: read,
      leave: options.leave,
      reducedMotion: options.reducedMotion,
    });
    let rect: Rect | undefined, on: CanvasUI | undefined;
    const spot = (e: Spot) => {
      const { left, top } = on!.canvas.getBoundingClientRect();
      return {
        x:
          (((e.clientX - left) / on!.scale - rect!.x) / rect!.w) * canvas.width,
        y:
          (((e.clientY - top) / on!.scale - rect!.y) / rect!.h) * canvas.height,
      };
    };
    const input: InputGuest = {
      pointer: (kind, e) => send(host, kind, spot(e), e),
      wheel: (e, by) => void host.input?.({ kind: "wheel", ...spot(e), by }),
      cursor: () => host.cursor(),
    };
    // The inspection window has no glass material. Blend its last canvas
    // over the new one without changing the page that receives input.
    let warned: boolean | undefined,
      fading: { image: HTMLCanvasElement; began: number } | undefined;
    const paint = () => {
      const warning = options.view()?.pageScreenWarning(place.id);
      if (
        warned !== undefined &&
        warned !== !!warning &&
        !options.reducedMotion()
      ) {
        const image = document.createElement("canvas");
        image.width = canvas.width;
        image.height = canvas.height;
        image.getContext("2d")!.drawImage(canvas, 0, 0);
        fading = { image, began: performance.now() };
      }
      warned = !!warning;
      return host.paint(
        g,
        canvas,
        {
          ...screen,
          warning,
          alert: !!warning,
          widthM: canvas.width,
          heightM: canvas.height,
          highPx: rect!.h * on!.scale,
          // Its own page takes the place of the one for everybody once it is there.
          viewer: far !== undefined || now?.id === place.id ? "own" : "nobody",
        },
        performance.now(),
      );
    };
    return {
      key: `${place.id}|${far}`,
      host,
      draw(ui: CanvasUI, r: Rect) {
        [on, rect] = [ui, r];
        const sharp = ui.scale * (globalThis.devicePixelRatio || 1),
          w = Math.round(r.w * sharp),
          h = Math.round(r.h * sharp);
        if (canvas.width !== w || canvas.height !== h)
          [canvas.width, canvas.height] = [w, h];
        paint();
        if (place.page === "cameras") {
          // The live picture is only on the glass itself.
          ui.ctx.fillStyle = "#070c1c";
          ui.ctx.fillRect(r.x, r.y, r.w, r.h);
          const size = r.h * 0.34;
          drawIcon(
            ui,
            {
              ...{ x: r.x + (r.w - size) / 2, y: r.y + (r.h - size) / 2 },
              ...{ w: size, h: size },
            },
            "camera",
            { color: "#2f5c9e" },
          );
        }
        ui.ctx.drawImage(canvas, r.x, r.y, r.w, r.h);
        if (fading) {
          const t = (performance.now() - fading.began) / SCREEN_FADE_MS;
          if (t >= 1) fading = undefined;
          else {
            ui.ctx.save();
            ui.ctx.globalAlpha *= 1 - t;
            ui.ctx.drawImage(fading.image, r.x, r.y, r.w, r.h);
            ui.ctx.restore();
          }
        }
        ui.hits.push({
          ...{ id: "screen-page", label: nameText(name), rect: r },
          ...{ guest: input, surface: true, skipTab: true },
        });
      },
      /** In every frame while the window is there. */
      tick() {
        if (
          on?.hits.some(({ guest }) => guest === input) &&
          (paint() || fading)
        )
          on.invalidatePart(rect!);
      },
    };
  }

  return {
    /** Read by the renderer in every frame. */
    state: {
      busy: new Set<string>(),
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
    open(id: string, source: ScreenSource) {
      now = { id, source };
      display = {
        allowWalking: true,
        glass: true,
        draw(ui) {
          // As easy to find in a large window as in a small one.
          const h = Math.max(44, Math.min(72, ui.height / 15)),
            w = 3 * h;
          foot = (h + 4 + LEAVE_CLEAR) / ui.height;
          ui.through = {
            ...onGlass,
            key: (e) => page()?.key(e) ?? false,
            pad: (command) => page()?.pad(command),
          };
          // On the player's own interface, wherever the glass is.
          drawButton(
            ui,
            "screen-leave",
            nameText("Leave"),
            { x: (ui.width - w) / 2, y: ui.height - h - 4, w, h },
            options.leave,
            {
              ...{ icon: "close", description: "Leave the screen" },
              fontSize: Math.round(h * 0.38),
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
      if (now && how !== stand) {
        if (how === "used") heard("screen-open", now.id);
        if (stand === "used") heard("screen-leave", now.id);
        over = false;
      }
      stand = how;
      return how === "used" ? display : undefined;
    },
    /** The window about a screen has this room for its page. */
    inspect(
      ui: CanvasUI,
      r: Rect,
      place: InspectedScreen,
      /** Why it cannot be used now: its page for everybody is shown, with this. */
      far?: string,
    ) {
      if (frame?.key !== `${place.id}|${far}`) {
        frame?.host.dispose?.();
        frame = inspected(place, far);
      }
      frame.draw(ui, r);
    },
    tick: () => frame?.tick(),
    /** Something on the page is new: no wait for the next look at it. */
    changed() {
      page()?.ui?.invalidate();
      frame?.host.ui?.invalidate();
    },
    close() {
      if (now && stand === "used") heard("screen-leave", now.id);
      now = display = undefined;
      stand = "window";
      over = false;
    },
  };
}
