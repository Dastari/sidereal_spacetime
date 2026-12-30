/**
 * Developer mode inside the game (#876). Downloaded when an account that may use it opens it.
 * It draws the running world with the game's own renderer from a camera that follows nobody, and
 * reads what the character does not see through calls the server answers only to such an account.
 */
import {
  holdPointer,
  mountCanvasOverlay,
} from "@sidereal/canvas-ui/canvas-overlay";
import {
  createDeveloperCanvas,
  createDeveloperNameDialog,
  createDeveloperScreen,
  drawDeveloperGhost,
  drawDeveloperMarkers,
  drawScreenEffectsPanel,
  type DeveloperBarProps,
  type DeveloperInspectorPage,
} from "@sidereal/canvas-ui/developer";
import {
  createCommandPalette,
  iconPainter,
  nameText,
  type PaletteCommand,
  type StatusItem,
  type ToolbarItem,
  type TreeItem,
} from "@sidereal/canvas-ui/kit";
import { drawnSize } from "@sidereal/content/body-size";
import { SharedWorldStore } from "@sidereal/net";
import type {
  FreeCamera,
  FreeCameraPose,
  FreeCameraView,
  LooseShow,
  SceneState,
  SpaceBodyState,
} from "@sidereal/render";
import { readDeveloperAnswer } from "@sidereal/sim/developer-rights";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import { prefabIdOfExterior } from "@sidereal/sim/ship-exterior";
import { hasStationPlan } from "@sidereal/sim/station-structure";
import {
  chooseAnchor,
  roomsInSight,
  type Anchor,
  type AnchorVessel,
} from "./anchor";
import type {
  DeveloperKind,
  Found,
  InspectAnswer,
  LeftSafety,
  LookAnswer,
  LookStation,
  SearchAnswer,
  VesselAnswer,
} from "./answers";
import type { Scene } from "@sidereal/scripting/rules";
import { createEconomyRoom } from "./economy";
import { createDefinitionsRoom, type DefinitionCalls } from "./definitions";
import { stationSpot, type StationSpot } from "./spot";
import { createStoriesRoom, isStoryKind, type LiveRuleTrace } from "./stories";
import { gameItemSources } from "./sources";
import type {
  ScreenEffect,
  ScreenEffectName,
} from "@sidereal/content/screen-effects";
import { createDeveloperEditor, type DeveloperEditCalls } from "./editor";
import { createDeveloperFeed } from "./feed";
import { createDeveloperFlight, type FlightKey } from "./flight";
import { createModelsRoom } from "./models";
import { createMusicRoom } from "./music";
import type {
  DeveloperChange,
  DeveloperShops,
} from "@sidereal/sim/developer-change";
import { createPeopleRoom } from "./people";
import {
  distance,
  KIND_ICONS,
  KIND_NAMES,
  nodeId,
  readNodeId,
  worldNodes,
} from "./list";
import { EVERYTHING, inspectorPages } from "./pages";
import { pickPressed, pickSeen, type Seen } from "./pick";
import {
  developerScene,
  keptDeck,
  linesOf,
  stationDecks,
  structureOf,
  stationMiddle,
  vesselInputOf,
  type DeveloperPlace,
  type DeveloperVesselInput,
} from "./scene";
import { createSystemsRoom, type DraftCalls } from "./systems";
import { createVesselsRoom } from "./vessels";

/** The calls of the server, each answered with JSON. */
export interface DeveloperCalls
  extends DeveloperEditCalls, DefinitionCalls, DraftCalls {
  startFireHere?(): Promise<unknown>;
  visitor(on: boolean): Promise<unknown>;
  enter(): Promise<unknown>;
  leave(): Promise<unknown>;
  look(args: {
    systemId: string;
    x: number;
    y: number;
    radiusM: number;
    vesselId: string;
    still: boolean;
  }): Promise<string>;
  search(args: {
    text: string;
    kinds: string;
    within: string;
    limit: number;
  }): Promise<string>;
  vessel(args: { id: string }): Promise<string>;
  inspect(args: { kind: string; id: string; table: string }): Promise<string>;
}
export interface DeveloperHost {
  /** Undefined while the connection is down. */
  readonly calls: () => DeveloperCalls | undefined;
  /** What the server said this account may do. It asks again at every call. */
  readonly rights: () => readonly string[];
  readonly renderer: () =>
    | {
        setFreeCamera(next: FreeCamera | undefined): void;
        showLoosePieces?(next: LooseShow | undefined): void;
        readonly freeCameraView: FreeCameraView;
      }
    | undefined;
  readonly covered: HTMLCanvasElement;
  /** What the game itself would draw now. */
  readonly game: () => SceneState;
  readonly character: () =>
    | {
        readonly id: string;
        readonly floorId: string;
        readonly systemId: string;
      }
    | undefined;
  /** The renderer has built the place that was asked for. */
  readonly built: () => boolean;
  /** Something the renderer draws has changed. `place`: also which vessel it builds. */
  readonly changed: (what: "scene" | "place") => void;
  /** Switches the remote-ships/bodies store shown by the renderer (empty while on the 3D ship bench). */
  readonly showStore?: (store: SharedWorldStore | undefined) => void;
  /** Shows or hides the game HUD overlay (e.g. while testing a draft scene locally in the world). */
  readonly hudVisible?: (visible: boolean) => void;
  /** Runs a local-only draft scene in the real 3D game world and calls `onDone` when finished or skipped. */
  readonly tryScene?: (scene: Scene, onDone: () => void) => void;
  /** Optional live rule traces for the Stories room. */
  readonly traces?: () => readonly LiveRuleTrace[];
  /** Fetches any published station plans referenced by developer look results. */
  readonly syncStationPlans?: (
    stations: readonly { planId: string; planRevision: number }[],
    onLoaded: () => void,
  ) => void;
  /** Tools that open over the game itself. */
  readonly tools?: () => readonly DeveloperTool[];
  readonly closed: (message?: string) => void;
}
export interface DeveloperTool {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly shortcut?: string;
  readonly run: () => void;
}

const LOOK_MS = 100,
  STILL_MS = 5_000,
  INSPECT_MS = 3_000,
  LIST_MS = 1_000,
  ANCHOR_MS = 250;
/** The whole system. The server sends the nearest first when there are too many. */
const EVERYWHERE_M = 1e9;
const KEYS: Readonly<Record<string, FlightKey>> = {
  KeyW: "forward",
  ArrowUp: "forward",
  KeyS: "back",
  ArrowDown: "back",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
  KeyQ: "turnLeft",
  KeyE: "turnRight",
  Equal: "nearer",
  Minus: "farther",
  ShiftLeft: "fast",
  ShiftRight: "fast",
};
const CLOSE_UP: Readonly<Record<DeveloperKind, number>> = {
  ship: 24,
  station: 90,
  person: 5,
  item: 6,
  body: 0,
  rock: 0,
  system: 40_000_000,
};
const DENIED = /Developer access required/i;
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
interface Selection {
  readonly kind: DeveloperKind;
  readonly id: string;
  readonly name: string;
  readonly detail: string;
}

export function openDeveloperMode(host: DeveloperHost) {
  const overlay = mountCanvasOverlay(
    "Developer mode. W A S D fly, Q and E turn, the wheel zooms, slash finds anything, F8 goes back to the game.",
    host.covered,
  );
  const ui = createDeveloperCanvas(overlay.canvas);
  const still = () =>
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
    false;
  ui.reducedMotion = still;
  // Stories, music and the economy are windows only: a controller goes through them like through any other.
  ui.padPoints = () =>
    room !== "stories" &&
    room !== "music" &&
    room !== "models" &&
    room !== "economy";
  ui.padEdits = true;
  const renderer = host.renderer()!,
    feed = createDeveloperFeed(),
    benchStore = new SharedWorldStore(),
    flight = createDeveloperFlight(renderer.freeCameraView.pose(), still),
    screen = createDeveloperScreen(ui, {
      expanded: ["group-station", "group-ship"],
    }),
    palette = createCommandPalette(ui, "developer-find"),
    aboard = new Map<string, readonly Found[]>();
  const me = host.character();
  let closed = false,
    tryingScene = false,
    systemId = me?.systemId ?? "",
    look: LookAnswer | undefined,
    still_: Pick<LookAnswer, "bodies" | "rocks" | "lines"> = {},
    systems: readonly Found[] = [],
    lookedAt = -Infinity,
    stillAt = -Infinity,
    looking = false,
    trouble = "";
  let place: DeveloperPlace = me
      ? { kind: "own", id: me.floorId }
      : { kind: "open", x: flight.pose.x, y: flight.pose.y },
    anchor: Anchor | undefined = me && { kind: "vessel", id: me.floorId },
    fetching = "",
    anchoredAt = 0,
    inside = true,
    deck: number | undefined;
  /** Vessels without a stored build. They are drawn from outside only. */
  const hollow = new Set<string>();
  let selected: Selection | undefined,
    selection = 0,
    answer: InspectAnswer | undefined,
    whole: { table?: string; answer?: InspectAnswer } = {},
    pages: DeveloperInspectorPage[] = [],
    inspectTrouble = "",
    inspectedAt = -Infinity;
  let list: { nodes: TreeItem[]; total: number } = { nodes: [], total: 0 },
    listKey = "",
    listedAt = -Infinity;
  /** Which room is open. The world stays the picture behind the others. */
  let room:
    | "world"
    | "vessels"
    | "definitions"
    | "systems"
    | "people"
    | "economy"
    | "music"
    | "models"
    | "stories" = "world";
  let hovered: Seen | undefined,
    seen: Seen[] = [],
    commands: readonly PaletteCommand[] = [],
    searching = false,
    searches = 0;
  /** The full screen effects tried here: strength of each, and whether their sliders are open. */
  let tried: Partial<Record<ScreenEffectName, number>> = {},
    trying = false,
    calmTry = false;
  const effectsTried = (): readonly ScreenEffect[] =>
    Object.entries(tried).map(([name, strength]) => ({
      name: name as ScreenEffectName,
      strength,
    }));
  const tryEffects = (next: typeof tried) => {
    tried = next;
    host.changed("scene");
    ui.invalidate();
  };
  /** Something is picked from a list instead of searched for. */
  let picking = "";

  const close = (why?: string) => {
    if (closed) return;
    // Before the end: what was typed last still goes to the server.
    vesselRoom.close();
    definitions.close();
    maps.close();
    people.close();
    economy.close();
    music.close();
    models.close();
    stories.close();
    closed = true;
    clearInterval(timer);
    clearTimeout(searchTimer);
    window.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("keyup", keyUp, true);
    window.removeEventListener("blur", release);
    renderer.setFreeCamera(undefined);
    ui.dispose();
    overlay.dispose();
    void host
      .calls()
      ?.leave()
      .catch(() => {});
    host.closed(why);
    feed.dispose();
  };
  /** One question to the server. A lost right closes the tool. */
  const ask = async <T>(
    question: (calls: DeveloperCalls) => Promise<string>,
  ): Promise<T | undefined> => {
    const calls = host.calls();
    if (!calls || closed) return undefined;
    try {
      const text = await question(calls);
      return closed ? undefined : readDeveloperAnswer<T>(text);
    } catch (error) {
      if (closed) return undefined;
      if (DENIED.test(message(error))) {
        close("You no longer have access to developer mode.");
        return undefined;
      }
      throw error;
    }
  };

  // ---------------------------------------------------------------- the world
  const vessels = function* (): Generator<AnchorVessel> {
    for (const s of look?.stations ?? [])
      yield { id: s.id, kind: "station", ...stationMiddle(s) };
    for (const s of look?.ships ?? [])
      if (!hollow.has(s.id)) yield { id: s.id, kind: "ship", x: s.x, y: s.y };
  };
  const placeKind = () =>
    place.kind === "open"
      ? undefined
      : look?.stations.some(({ id }) => id === (place as { id: string }).id)
        ? ("station" as const)
        : ("ship" as const);
  const rooms = () => {
    const kind = placeKind();
    return inside && !!kind && roomsInSight(kind, flight.pose.halfExtent);
  };
  const setPlace = (next: DeveloperPlace) => {
    const station =
      next.kind === "open"
        ? undefined
        : look?.stations.find(({ id }) => id === next.id);
    deck = keptDeck(place, next, deck, station);
    place = next;
    // Its machines come with the things that hardly move.
    stillAt = -Infinity;
    aboardNow = "";
    host.changed("place");
  };
  let machines: {
    from?: LookAnswer["lines"];
    place?: DeveloperPlace;
    rows: ReturnType<typeof linesOf>;
  } = { rows: [] };
  /** The same rows for as long as nothing new was read: the renderer goes by that. */
  const machinesHere = () => {
    const from = still_.lines;
    if (machines.from !== from || machines.place !== place)
      machines = { from, place, rows: linesOf(from, place) };
    return machines.rows;
  };
  let aboardNow = "";
  const settleAnchor = async (now: number) => {
    if (!look || fetching || now - anchoredAt < ANCHOR_MS) return;
    anchoredAt = now;
    const next = chooseAnchor(flight.goal, vessels(), anchor);
    if (next === anchor) return;
    if (next.kind === "open") {
      anchor = next;
      return setPlace({ kind: "open", x: next.x, y: next.y });
    }
    const own = host.character();
    if (own?.floorId === next.id && host.game().constructionDeckId) {
      anchor = next;
      return setPlace({ kind: "own", id: next.id });
    }
    if (look.stations.some(({ id }) => id === next.id)) {
      anchor = next;
      return setPlace({ kind: "station", id: next.id });
    }
    fetching = next.id;
    try {
      const got = await ask<VesselAnswer>((c) => c.vessel({ id: next.id }));
      if (got?.ship) {
        anchor = next;
        setPlace({ kind: "ship", id: next.id, ship: got.ship });
      } else if (got) hollow.add(next.id);
    } catch (error) {
      hollow.add(next.id);
      trouble = message(error);
    } finally {
      fetching = "";
    }
  };
  const readWorld = async (now: number) => {
    if (looking || now - lookedAt < LOOK_MS || document.hidden) return;
    looking = true;
    lookedAt = now;
    const slow = now - stillAt >= STILL_MS,
      asked = systemId,
      vesselId = place.kind === "open" ? "" : place.id;
    try {
      const got = await ask<LookAnswer>((c) =>
        c.look({
          systemId: asked,
          ...{ x: flight.pose.x, y: flight.pose.y, radiusM: EVERYWHERE_M },
          vesselId,
          still: slow,
        }),
      );
      if (!got || asked !== systemId) return;
      if (slow) {
        stillAt = now;
        still_ = { bodies: got.bodies, rocks: got.rocks, lines: got.lines };
      }
      const watchedId = place.kind === "station" ? place.id : undefined;
      const prevStation = watchedId
        ? look?.stations.find(({ id }) => id === watchedId)
        : undefined;
      look = got;
      aboardNow = vesselId;
      feed.accept(got, asked);
      trouble = "";
      host.syncStationPlans?.(got.stations, () => {
        if (!closed) host.changed("place");
      });
      const nextStation = watchedId
        ? got.stations.find(({ id }) => id === watchedId)
        : undefined;
      const stationPlanChanged =
        prevStation?.planId !== nextStation?.planId ||
        prevStation?.planRevision !== nextStation?.planRevision;
      host.changed(stationPlanChanged ? "place" : "scene");
    } catch (error) {
      trouble = message(error);
    } finally {
      looking = false;
      ui.invalidate();
    }
  };
  const refreshList = (now: number) => {
    if (!look || now - listedAt < LIST_MS) return;
    listedAt = now;
    const next = worldNodes({ ...look, ...still_ }, systems, aboard),
      key = JSON.stringify(next, (name, value) =>
        name === "icon" ? undefined : value,
      );
    if (key === listKey) return;
    listKey = key;
    list = next;
    ui.invalidate();
  };

  // ---------------------------------------------------------------- selection
  const describe = () => {
    pages = answer
      ? inspectorPages(answer, selected!.kind, selected!.id, {
          ...whole,
          choose: (table) => {
            whole = { table };
            describe();
            void readTable();
          },
        })
      : [];
    ui.invalidate();
  };
  const readTable = async () => {
    const mine = selection,
      { table } = whole;
    if (!selected || !table) return;
    const { kind, id } = selected;
    try {
      const got = await ask<InspectAnswer>((c) =>
        c.inspect({ kind, id, table }),
      );
      if (!got || mine !== selection || whole.table !== table) return;
      whole = { table, answer: got };
      describe();
    } catch (error) {
      inspectTrouble = message(error);
    }
  };
  let inspecting = false;
  const readSelected = async (now: number) => {
    if (!selected || inspecting || now - inspectedAt < INSPECT_MS) return;
    inspecting = true;
    inspectedAt = now;
    const mine = selection,
      { kind, id } = selected;
    try {
      if (answer && screen.inspector.page === EVERYTHING && whole.table)
        return await readTable();
      const got = await ask<InspectAnswer>((c) =>
        c.inspect({ kind, id, table: "" }),
      );
      if (!got || mine !== selection) return;
      answer = got;
      inspectTrouble = "";
      describe();
    } catch (error) {
      if (mine === selection) inspectTrouble = message(error);
    } finally {
      inspecting = false;
      ui.invalidate();
    }
  };
  const select = (next: Selection | undefined) => {
    if (next?.id === selected?.id && next?.kind === selected?.kind) {
      // The same thing, perhaps with another name or design by now.
      if (next) selected = { ...selected, ...next };
      ui.invalidate();
      return;
    }
    selected = next;
    selection++;
    answer = undefined;
    whole = {};
    pages = [];
    inspectTrouble = "";
    inspecting = false;
    inspectedAt = -Infinity;
    if (next) void readSelected(performance.now());
    ui.invalidate();
  };
  /** Where a thing is now, for following it and for going to it. */
  const whereIs = (
    kind: DeveloperKind,
    id: string,
  ): { x: number; y: number; z?: number; radius?: number } | undefined => {
    if (kind === "station") {
      const station = look?.stations.find((s) => s.id === id);
      return station && stationMiddle(station);
    }
    if (place.kind !== "open" && place.id === id && host.built())
      return renderer.freeCameraView.origin();
    if (kind === "ship") return feed.store.sampleShip(id);
    if (kind === "body") {
      const body = still_.bodies?.find((b) => b.id === id);
      if (!body) return;
      const { radius, height } = drawnSize(body);
      return { ...body, radius, z: height };
    }
    if (kind === "rock") {
      const rock = still_.rocks?.find((r) => r.id === id);
      return rock && { ...rock, z: rock.height };
    }
    if (kind === "person") {
      const outside = look?.outside.find((p) => p.id === id);
      return outside ?? seenPeople().find((p) => p.id === id);
    }
    return undefined;
  };
  const seenPeople = () => {
    if (place.kind === "open" || aboardNow !== place.id) return [];
    const base =
      look?.stations.find(({ id }) => id === aboardNow) ??
      look?.ships.find(({ id }) => id === aboardNow);
    if (!base) return [];
    const at = { ...renderer.freeCameraView.origin(), heading: base.heading };
    return (look?.people ?? [])
      .filter((p) => !p.outside)
      .map((p) => {
        const [x, y] = shipToWorld({ vx: 0, vy: 0, omega: 0, ...at }, [
          p.localX,
          p.localY,
        ]);
        return { id: p.id, name: p.name, x, y, z: p.elevation };
      });
  };
  const openSystem = (id: string, x: number, y: number) => {
    if (id === systemId) return;
    systemId = id;
    look = undefined;
    still_ = {};
    stillAt = -Infinity;
    anchor = { kind: "open", x, y };
    setPlace({ kind: "open", x, y });
  };
  const goTo = (f: { kind: DeveloperKind; id: string; at?: Found["at"] }) => {
    openRoom("world");
    if (f.at) openSystem(f.at.systemId, f.at.x, f.at.y);
    const at = whereIs(f.kind, f.id) ?? f.at;
    if (!at) return;
    const radius = "radius" in at ? (at.radius ?? 0) : 0;
    flight.goTo({
      ...{ x: at.x, y: at.y, z: "z" in at ? (at.z ?? 0) : 0 },
      halfExtent:
        f.kind === "station" && radius
          ? radius * 1.25
          : CLOSE_UP[f.kind] || Math.max(20, radius * 2.2),
    });
    anchoredAt = -Infinity;
    ui.invalidate();
  };
  const choose = (f: Found) => {
    select({ kind: f.kind, id: f.id, name: f.name, detail: f.detail });
    goTo(f);
  };
  const nodeOf = (
    id: string,
    nodes: readonly TreeItem[] = list.nodes,
  ): TreeItem | undefined => {
    for (const n of nodes) {
      if (n.id === id) return n;
      const inner: TreeItem | undefined = n.children && nodeOf(id, n.children);
      if (inner) return inner;
    }
    return undefined;
  };
  const selectNode = (node: string) => {
    const at = readNodeId(node);
    if (!at) return;
    const known = nodeOf(node);
    select({
      ...at,
      name: known?.label ?? at.id,
      detail: KIND_NAMES[at.kind][0],
    });
  };
  const findIn = async (kind: DeveloperKind, within: string, text = "") =>
    (
      await ask<SearchAnswer>((c) =>
        c.search({ text, kinds: kind, within, limit: 200 }),
      )
    )?.groups.flatMap((g) => g.found) ?? [];
  const load = async (node: TreeItem) => {
    const at = readNodeId(node.id);
    if (!at) return;
    aboard.set(
      at.id,
      await findIn(at.kind === "person" ? "item" : "person", at.id),
    );
    listedAt = -Infinity;
    refreshList(performance.now());
  };

  // ---------------------------------------------------------------- find
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let savingVisitor = false,
    visitorError = "";
  const setVisitor = async (on: boolean) => {
    const calls = host.calls();
    if (!calls || savingVisitor || look?.visitor === undefined) return;
    savingVisitor = true;
    visitorError = "";
    ui.invalidate();
    try {
      await calls.visitor(on);
      if (look) look = { ...look, visitor: on };
    } catch (error) {
      visitorError = message(error);
    } finally {
      savingVisitor = false;
      lookedAt = -Infinity;
      if (!closed) ui.invalidate();
    }
  };
  const visitorLabel = "Guards treat me as a visitor";
  const always = (): PaletteCommand[] => [
    {
      id: "go-self",
      label: "Go to your character",
      group: "Commands",
      icon: iconPainter("locate"),
      run: goToSelf,
    },
    {
      id: "rooms",
      label: inside ? "Put the roofs on" : "Take the roofs off",
      group: "Commands",
      icon: iconPainter("eye"),
      shortcut: "V",
      run: toggleInside,
    },
    ...(look?.visitor === undefined
      ? []
      : [
          {
            id: "visitor",
            label: visitorLabel + (look.visitor ? " · turn off" : " · turn on"),
            group: "Commands",
            run: () => void setVisitor(!look?.visitor),
          },
        ]),
    ...(editor && host.character() && host.calls()?.startFireHere
      ? [
          {
            id: "start-fire",
            label: "Start a fire here",
            detail: "In the room where your character stands",
            group: "Commands",
            run: () =>
              void host
                .calls()
                ?.startFireHere?.()
                .then(() => close("Fire started"))
                .catch((error) => {
                  trouble = message(error);
                  ui.invalidate();
                }),
          },
        ]
      : []),
    ...(editor?.commands() ?? []),
    ...(definitions.any()
      ? [
          {
            id: "definitions",
            label: "Open the definitions",
            detail: "Items, weapons, machines",
            group: "Commands",
            icon: iconPainter("book"),
            run: () => openRoom("definitions"),
          },
          ...(room === "definitions" ? definitions.commands() : []),
        ]
      : []),
    ...(maps.any()
      ? [
          {
            id: "systems",
            label: "Open the star systems",
            detail: "Planets, asteroid fields, zones",
            group: "Commands",
            icon: iconPainter("galaxy"),
            run: () => openRoom("systems"),
          },
          ...(room === "systems" ? maps.commands() : []),
        ]
      : []),
    ...(people.any()
      ? [
          {
            id: "people",
            label: "Open people",
            detail: "Station posts and staff",
            group: "Commands",
            icon: iconPainter("users"),
            run: () => openRoom("people"),
          },
          ...(room === "people" ? people.commands() : []),
        ]
      : []),
    ...(economy.any()
      ? [
          {
            id: "economy",
            label: "Open the economy",
            detail: "Prices, shelves and supply of goods",
            group: "Commands",
            icon: iconPainter("credits"),
            run: () => openRoom("economy"),
          },
        ]
      : []),
    ...(models.any()
      ? [
          {
            id: "models",
            label: "Open the models",
            detail:
              "Turn any model of the game and see its size and animations",
            group: "Commands",
            icon: iconPainter("container"),
            run: () => openRoom("models"),
          },
          ...(room === "models" ? models.commands() : []),
        ]
      : []),
    ...(music.any()
      ? [
          {
            id: "music",
            label: "Open music",
            detail: "Listen to any piece in the game",
            group: "Commands",
            icon: iconPainter("music"),
            run: () => openRoom("music"),
          },
          ...(room === "music" ? music.commands() : []),
        ]
      : []),
    ...(stories.any()
      ? [
          {
            id: "stories",
            label: "Open the stories",
            detail: "Conversations, quests and reactions",
            group: "Commands",
            icon: iconPainter("chat"),
            run: () => openRoom("stories"),
          },
          ...(room === "stories" ? stories.commands() : []),
        ]
      : []),
    {
      id: "screen-effects",
      label: "Try the screen effects",
      detail: "Night vision, low air, interference and the others",
      group: "Commands",
      icon: iconPainter("eye"),
      run: () => {
        openRoom("world");
        trying = true;
        ui.invalidate();
      },
    },
    ...(host.tools?.() ?? []).map((tool) => ({
      ...tool,
      group: "Test tools",
      run: () => {
        close();
        tool.run();
      },
    })),
    {
      id: "leave",
      label: "Back to the game",
      group: "Commands",
      icon: iconPainter("sign-out"),
      shortcut: "F8",
      run: () => close(),
    },
  ];
  const find = (text: string) => {
    if (picking) return;
    clearTimeout(searchTimer);
    const mine = ++searches;
    if (!text.trim()) {
      searching = false;
      commands = always();
      return;
    }
    searching = true;
    searchTimer = setTimeout(() => {
      void ask<SearchAnswer>((c) =>
        c.search({
          text,
          kinds: "ship,station,person,item,body,rock,system",
          within: "",
          limit: 12,
        }),
      )
        .then((got) => {
          if (!got || mine !== searches) return;
          commands = [
            ...got.groups.flatMap(({ kind, total, found }) =>
              found.map((f) => ({
                id: nodeId(kind, f.id),
                label: nameText(f.name),
                detail: f.detail,
                group:
                  total > found.length
                    ? `${KIND_NAMES[kind][1]} (${found.length} of ${total})`
                    : KIND_NAMES[kind][1],
                icon: iconPainter(KIND_ICONS[kind]),
                matched: true,
                run: () => choose(f),
              })),
            ),
            ...always(),
          ];
        })
        .catch((error) => {
          trouble = message(error);
        })
        .finally(() => {
          if (mine === searches) searching = false;
          ui.invalidate();
        });
    }, 160);
  };
  const openSearch = () => {
    flight.held.clear();
    picking = "";
    find("");
    palette.open();
  };
  const goToSelf = () => {
    const own = host.character();
    if (!own) return;
    void findIn("person", "", own.id)
      .then(([f]) => f && choose(f))
      .catch(() => {});
  };
  function toggleInside() {
    inside = !inside;
    host.changed("scene");
    ui.invalidate();
  }

  // ---------------------------------------------------------------- change
  /** The floor that is on the picture, for putting somebody on it. */
  const openFloor = () => {
    if (place.kind === "open" || !rooms() || !host.built()) return undefined;
    const id = place.id,
      station = look?.stations.find((s) => s.id === id),
      base = station ?? look?.ships.find((s) => s.id === id),
      decks = station && stationDecks(station);
    if (!base) return undefined;
    const at = deck ?? decks?.dock ?? 0;
    return {
      ...{ id, heading: base.heading, deck: at },
      ...renderer.freeCameraView.origin(),
      z: decks
        ? decks.floorM(at)
        : place.kind === "ship"
          ? place.ship.floorM
          : 0.2,
    };
  };
  const pickOne = (placeholder: string, items: readonly PaletteCommand[]) => {
    flight.held.clear();
    picking = placeholder;
    commands = items;
    palette.open();
    ui.invalidate();
  };
  const editor = host.rights().includes("developer.edit")
    ? createDeveloperEditor(ui, {
        ask,
        systemId: () => systemId,
        systems: () => systems,
        openSystem: (id) => {
          const { x, y } = flight.pose;
          openSystem(id, x, y);
          anchoredAt = -Infinity;
          ui.invalidate();
        },
        vessel: (kind, id) => {
          if (kind === "station") {
            const s = look?.stations.find((v) => v.id === id);
            return (
              s && {
                ...{ systemId, x: s.x, y: s.y, heading: s.heading },
                ...{ name: s.name, stage: s.stage, revision: s.revision },
                design: `${s.planId}@${s.planRevision}`,
              }
            );
          }
          const s = look?.ships.find((v) => v.id === id);
          return (
            s && {
              ...{ systemId, x: s.x, y: s.y, heading: s.heading },
              name: s.name || "the ship",
              design: prefabIdOfExterior(s.asset) ?? "",
              revision: s.revision,
            }
          );
        },
        floor: openFloor,
        person: (id) => whereIs("person", id),
        middle: () => ({ x: flight.pose.x, y: flight.pose.y }),
        project: (x, y) => project(x, y, openFloor()?.z ?? 0),
        choose: pickOne,
        openMade: (kind, id) => {
          if (kind === "vessel") return openRoom("vessels", `draft:${id}`);
          if (kind === "station")
            return openRoom("vessels", `station-draft:${id}`);
          if (kind === "people") return openRoom("people", id);
          openRoom(
            isStoryKind(kind) ? "stories" : "definitions",
            `${kind}:${id}`,
          );
        },
        changed: (done) => {
          lookedAt = stillAt = inspectedAt = listedAt = -Infinity;
          definitions.refresh();
          maps.refresh();
          stories.refresh();
          economy.refresh(done);
          people.refresh();
          if (done?.kind === "goods") return;
          if (!done?.id) return;
          hollow.delete(done.id);
          // The rooms on the picture may be other rooms now.
          if (place.kind !== "open" && place.id === done.id) {
            anchor = undefined;
            anchoredAt = -Infinity;
          }
          const id = done.id,
            kind = done.kind as DeveloperKind;
          void findIn(kind, "", id)
            .then(([f]) => {
              if (f) select({ kind, id, name: f.name, detail: f.detail });
              else if (selected?.id === id) select(undefined);
            })
            .catch(() => {});
        },
      })
    : undefined;

  const definitions = createDefinitionsRoom(ui, {
    ask,
    live:
      editor &&
      ((change, title, accept) =>
        void editor.begin(change, title, accept, true)),
    choose: pickOne,
    sources: gameItemSources(),
    storage: localStorage,
  });
  const maps = createSystemsRoom(ui, {
    ask,
    may: () => host.rights().includes("developer.design"),
    live:
      editor &&
      ((change, title, accept) =>
        void editor.begin(change, title, accept, true)),
    choose: pickOne,
    storage: localStorage,
    systemId: () => systemId,
    visit: ({ systemId: id, x, y }) => {
      openSystem(id, x, y);
      flight.goTo({ x, y, z: 0, halfExtent: 90 });
      anchoredAt = -Infinity;
    },
    seen: () => host.changed("scene"),
    things: async (id, { x, y }) => {
      const got = await ask<LookAnswer>((c) =>
        c.look({
          ...{ systemId: id, x, y, radiusM: EVERYWHERE_M },
          ...{ vesselId: "", still: false },
        }),
      );
      return [
        ...(got?.stations ?? []).map((s) => ({
          ...{ id: nodeId("station", s.id), name: nameText(s.name) },
          ...{ x: s.x, y: s.y, icon: KIND_ICONS.station },
        })),
        ...(got?.ships ?? []).map((s) => ({
          ...{ id: nodeId("ship", s.id), name: nameText(s.name || "Ship") },
          ...{ x: s.x, y: s.y, icon: KIND_ICONS.ship },
        })),
      ];
    },
    show: ({ id, at }) => goTo({ kind: "body", id, at }),
  });
  /** What the rooms of designs need to bring a published one into the world. */
  const world = {
    live:
      editor &&
      ((change: DeveloperChange, title: string, accept: string) =>
        void editor.begin(change, title, accept, true)),
    shops: async () =>
      host.rights().includes("developer.edit")
        ? ask<DeveloperShops>((c) => c.shops())
        : undefined,
  };
  const people = createPeopleRoom(ui, {
    ask,
    ...world,
    talks: (id) =>
      stories.of(id).map((story) => ({
        ...story,
        open: () => {
          openRoom("stories");
          story.open();
        },
      })),
    may: () => host.rights().includes("developer.design"),
    choose: pickOne,
    storage: localStorage,
  });
  const vesselRoom = createVesselsRoom(ui, {
    ask,
    ...world,
    addPerson: (planId, room) => openRoom("people", `room:${planId}:${room}`),
    may: () => host.rights().includes("developer.design"),
    calls: () => host.calls(),
    renderer: () => {
      const r = host.renderer();
      return r
        ? {
            setFreeCamera: (next) => r.setFreeCamera(next),
            showLoosePieces: (next) => r.showLoosePieces?.(next),
            get freeCameraView() {
              return r.freeCameraView;
            },
          }
        : undefined;
    },
    covered: host.covered,
    built: host.built,
    changed: host.changed,
    benchStateChanged: (open) => {
      overlay.canvas.style.display = open ? "none" : "";
      host.showStore?.(open ? benchStore : feed.store);
      if (!open && !closed) {
        renderer.setFreeCamera((seconds) => flight.step(seconds));
        ui.invalidate();
      }
    },
    choose: pickOne,
    liveVessels: () => [
      ...(look?.stations ?? []).map((s) => ({
        kind: "station" as const,
        id: s.id,
        name: s.name || s.id,
        detail: `${s.planId} · rev ${s.planRevision}`,
      })),
      ...(look?.ships ?? []).map((s) => ({
        kind: "ship" as const,
        id: s.id,
        name: s.name || "Ship",
        detail: prefabIdOfExterior(s.asset) || s.asset || "Live ship",
      })),
    ],
    storage: localStorage,
  });
  const takeOverDialog = createDeveloperNameDialog(ui, "dev-world-takeover");
  let takeOverTarget:
    | {
        readonly kind: "ship" | "station";
        readonly id: string;
        readonly name: string;
      }
    | undefined;
  let takeOverName = "";
  const beginTakeOver = (s: Selection) => {
    if (s.kind !== "ship" && s.kind !== "station") return;
    takeOverTarget = { kind: s.kind, id: s.id, name: s.name || s.id };
    takeOverName = `${takeOverTarget.name} draft`.slice(0, 48);
    takeOverDialog.open();
    ui.invalidate();
  };
  const economy = createEconomyRoom(ui, {
    ...world,
    may: () => !!editor && host.rights().includes("developer.edit"),
    ask,
    steps: () => editor?.steps(),
  });
  const music = createMusicRoom(ui, {
    may: () => host.rights().includes("developer.inspect"),
  });
  const models = createModelsRoom(ui, {
    may: () => host.rights().includes("developer.inspect"),
  });
  const stories = createStoriesRoom(ui, {
    ask,
    choose: pickOne,
    traces: host.traces,
    tryScene: host.tryScene
      ? (sc, onDone) => {
          if (tryingScene || closed) return;
          tryingScene = true;
          overlay.canvas.style.display = "none";
          overlay.canvas.inert = true;
          if (host.covered) host.covered.inert = false;
          renderer.setFreeCamera(undefined);
          host.showStore?.(undefined);
          host.hudVisible?.(true);
          host.changed("place");
          host.tryScene?.(sc, () => {
            tryingScene = false;
            if (!closed) {
              overlay.canvas.inert = false;
              overlay.canvas.style.display = "";
              if (host.covered) host.covered.inert = true;
              host.hudVisible?.(false);
              host.showStore?.(feed.store);
              renderer.setFreeCamera((seconds) => flight.step(seconds));
              host.changed("place");
              ui.invalidate();
            }
            onDone();
          });
        }
      : undefined,
    still,
    storage: localStorage,
  });
  /** The rooms that have a page of their own in place of the world. */
  const desk = () =>
    room === "vessels"
      ? vesselRoom
      : room === "definitions"
        ? definitions
        : room === "systems"
          ? maps
          : room === "people"
            ? people
            : room === "economy"
              ? economy
              : room === "music"
                ? music
                : room === "models"
                  ? models
                  : room === "stories"
                    ? stories
                    : undefined;
  /** The world is the picture, and the camera flies through it. */
  const flies = () =>
    room === "world" || (room === "systems" && maps.inWorld());
  /** `at`: what to show there, as the room itself names it. */
  const openRoom = (next: string, at?: string) => {
    if (
      (next === room && !at) ||
      (next === "vessels" && !vesselRoom.any()) ||
      (next === "definitions" && !definitions.any()) ||
      (next === "systems" && !maps.any()) ||
      (next === "people" && !people.any()) ||
      (next === "economy" && !economy.any()) ||
      (next === "music" && !music.any()) ||
      (next === "models" && !models.any()) ||
      (next === "stories" && !stories.any())
    )
      return;
    desk()?.rest();
    takeOverDialog.close();
    room = next as typeof room;
    editor?.stop();
    flight.held.clear();
    hover(undefined);
    desk()?.open(at);
    ui.invalidate();
  };

  // ---------------------------------------------------------------- picture
  const project = (x: number, y: number, z = 0, radius = 0) => {
    const at = renderer.freeCameraView.project(x, y, z, radius);
    return (
      at && {
        x: at.x * ui.width,
        y: at.y * ui.height,
        size: (at.size * ui.height) / 2,
      }
    );
  };
  const lookAround = (): Seen[] => {
    const out: Seen[] = [];
    const add = (
      kind: DeveloperKind,
      thing: { id: string; name: string },
      at: { x: number; y: number; z?: number } | undefined,
      radius: number,
    ) => {
      const p = at && project(at.x, at.y, at.z, radius);
      if (p) out.push({ kind, id: thing.id, name: thing.name, ...p });
    };
    if (!look) return out;
    for (const s of look.stations) {
      const middle = stationMiddle(s);
      add("station", s, middle, middle.radius);
    }
    for (const s of look.ships)
      add("ship", { ...s, name: s.name || "Ship" }, whereIs("ship", s.id), 12);
    if (flight.pose.halfExtent < 120)
      for (const p of seenPeople())
        if (rooms()) add("person", p, { ...p, z: p.z + 0.9 }, 0.5);
    for (const p of look.outside) add("person", p, p, 0.6);
    for (const b of still_.bodies ?? []) {
      const drawn = drawnSize(b);
      add("body", b, { ...b, z: drawn.height }, drawn.radius);
    }
    if (flight.pose.halfExtent < 20_000)
      for (const r of still_.rocks ?? [])
        add("rock", { id: r.id, name: "" }, { ...r, z: r.height }, r.radius);
    return out;
  };
  const safetyText = (left: LeftSafety | undefined): StatusItem => {
    const said = (value: string, tone: StatusItem["tone"]) => ({
      id: "left",
      icon: "user" as const,
      label: "Your character",
      value,
      tone,
      priority: 5,
      press: goToSelf,
    });
    if (!left) return said("not in the world", "neutral");
    if (left.safe)
      return said("stands where you left them, protected", "success");
    const wait =
      left.fromMicros && look
        ? Math.ceil(Number(BigInt(left.fromMicros) - BigInt(look.micros)) / 1e6)
        : 0;
    const later = wait > 0 ? ` for ${wait} s more` : "";
    return said(
      {
        moved: "has moved, not protected",
        controls: "sits at the controls, not protected",
        fight: `was in a fight, not protected${later}`,
        settling: `not protected${later}`,
      }[left.why],
      "warning",
    );
  };
  const STILL = { vx: 0, vy: 0, omega: 0 };
  /** What was pressed inside a station, with the roofs off. */
  let spotOn:
    { readonly station: LookStation; readonly spot: StationSpot } | undefined;
  const pointIn = (at: { x: number; y: number } | undefined) => {
    const floor = openFloor(),
      station = look?.stations.find(({ id }) => id === floor?.id),
      plan = station && structureOf(station);
    if (!floor || !station || !plan || !at) return undefined;
    const spot = stationSpot(
      plan,
      floor.deck,
      worldToShip({ ...station, ...STILL }, [at.x, at.y]),
    );
    return spot && { station, spot };
  };
  /** Still the same station, revision and deck as when it was pressed. */
  const spotNow = () => {
    const on = spotOn,
      now = on && look?.stations.find(({ id }) => id === on.station.id);
    return on &&
      now &&
      now.planRevision === on.station.planRevision &&
      selected?.id === now.id &&
      openFloor()?.id === now.id &&
      openFloor()?.deck === on.spot.deck
      ? on
      : undefined;
  };
  const changeSpot = ({ station, spot }: NonNullable<typeof spotOn>) => {
    if (spot.post !== undefined)
      return openRoom("people", `post:${station.planId}:${spot.post}`);
    openRoom("vessels");
    void vesselRoom.workOn({ id: station.id, name: station.name }, spot);
  };
  const drawSpot = () => {
    const on = spotNow();
    if (!on) return;
    const { station, spot } = on,
      z = openFloor()?.z ?? 0,
      points = spot.outline.flatMap((p) => {
        const [x, y] = shipToWorld({ ...station, ...STILL }, p);
        return project(x, y, z) ?? [];
      });
    if (points.length < 3) return;
    const middle = (of: "x" | "y") =>
      points.reduce((sum, p) => sum + p[of], 0) / points.length;
    drawDeveloperGhost(ui, {
      ...{ outlines: [points], at: { x: middle("x"), y: middle("y") } },
      label: nameText(spot.name),
    });
  };
  const tools = (s: Selection): ToolbarItem[] => {
    const station = look?.stations.find(({ id }) => id === s.id),
      decks =
        station && place.kind !== "open" && place.id === s.id
          ? stationDecks(station)
          : undefined;
    const spot = spotNow();
    return [
      ...(spot && (spot.spot.post === undefined ? vesselRoom : people).any()
        ? [
            {
              id: "change-spot",
              label: `Change ${nameText(spot.spot.name)}`,
              // What was pressed is what is wanted: it stays in the strip.
              ...{ text: true, icon: iconPainter("edit"), priority: 10 },
              action: () => changeSpot(spot),
            },
          ]
        : []),
      {
        id: "go",
        label: "Go to",
        icon: iconPainter("target-lock"),
        text: true,
        action: () =>
          void (whereIs(s.kind, s.id)
            ? goTo(s)
            : findIn(s.kind, "", s.id)
                .then(([f]) => f && goTo(f))
                .catch(() => {})),
      },
      ...(vesselRoom.any() && (s.kind === "ship" || s.kind === "station")
        ? [
            {
              id: "take-over-draft",
              label: "Change in the designer",
              ...{ text: true, icon: iconPainter("edit"), priority: 5 },
              action: () => {
                if (s.kind === "ship") return beginTakeOver(s);
                openRoom("vessels");
                void vesselRoom.workOn(s);
              },
            },
          ]
        : []),
      {
        kind: "toggle",
        id: "follow",
        label: "Follow",
        icon: iconPainter("locate"),
        active: flight.following,
        change: (on) => {
          goTo(s);
          flight.follow(on ? () => whereIs(s.kind, s.id) : undefined);
          ui.invalidate();
        },
      },
      {
        kind: "toggle",
        id: "rooms",
        label: "Roofs off",
        ...{ icon: iconPainter("eye"), priority: 4 },
        active: inside,
        change: toggleInside,
      },
      {
        id: "copy",
        label: "Copy the ID",
        icon: iconPainter("copy"),
        action: () => void navigator.clipboard?.writeText(s.id).catch(() => {}),
      },
      ...(decks && decks.decks.length > 1
        ? [
            {
              kind: "group" as const,
              id: "deck",
              label: "Deck",
              value: String(deck ?? decks.dock),
              items: decks.decks.map((n) => ({
                id: String(n),
                label: `Deck ${n}`,
                text: true,
              })),
              change: (n: string) => {
                deck = Number(n);
                flight.goTo({ z: decks.floorM(deck) });
                host.changed("scene");
                ui.invalidate();
              },
            },
          ]
        : []),
      ...(editor?.tools(s) ?? []),
    ];
  };
  const barOf = (): DeveloperBarProps => ({
    workspaces: [
      { id: "world", label: "World", icon: iconPainter("globe") },
      ...(vesselRoom.any()
        ? [
            {
              id: "vessels",
              label: "Vessels",
              icon: iconPainter("ship"),
            },
          ]
        : []),
      ...(definitions.any()
        ? [
            {
              id: "definitions",
              label: "Definitions",
              icon: iconPainter("book"),
            },
          ]
        : []),
      ...(maps.any()
        ? [
            {
              id: "systems",
              label: "Star systems",
              icon: iconPainter("galaxy"),
            },
          ]
        : []),
      ...(people.any()
        ? [
            {
              id: "people",
              label: "People",
              icon: iconPainter("users"),
            },
          ]
        : []),
      ...(economy.any()
        ? [
            {
              id: "economy",
              label: "Economy",
              icon: iconPainter("credits"),
            },
          ]
        : []),
      ...(models.any()
        ? [
            {
              id: "models",
              label: "Models",
              icon: iconPainter("container"),
            },
          ]
        : []),
      ...(music.any()
        ? [
            {
              id: "music",
              label: "Music",
              icon: iconPainter("music"),
            },
          ]
        : []),
      ...(stories.any()
        ? [
            {
              id: "stories",
              label: "Stories",
              icon: iconPainter("chat"),
            },
          ]
        : []),
    ],
    workspace: room,
    openWorkspace: (next) => openRoom(next),
    ...(room === "vessels"
      ? { ...vesselRoom.badge(), history: vesselRoom.steps() }
      : room === "definitions" || room === "stories"
        ? {
            world: { label: "DRAFTS", tone: "warning" },
            access: "Nobody else sees them",
            history: (room === "stories" ? stories : definitions).steps(),
          }
        : room === "systems"
          ? { ...maps.badge(), history: maps.steps() }
          : room === "people"
            ? { ...people.badge(), history: people.steps() }
            : room === "economy"
              ? { ...economy.badge(), history: economy.steps() }
              : room === "music"
                ? { ...music.badge(), history: music.steps() }
                : room === "models"
                  ? { ...models.badge(), history: models.steps() }
                  : {
                      world: { label: "LIVE WORLD", tone: "danger" },
                      access: editor
                        ? "You can look and change"
                        : "You can look, not change",
                      history: editor?.steps(),
                    }),
    search: openSearch,
    leave: () => close(),
  });
  const drawPalette = () =>
    palette.draw({
      commands,
      loading: searching && !picking,
      placeholder:
        picking || "Find a ship, station, person, item, place or command",
      onQuery: find,
    });
  const draw = () => {
    const page = desk();
    if (page) {
      const areas = screen.draw({
        bar: barOf(),
        room: page.draw,
        status: {
          left: page.status(),
          right: [safetyText(look?.left)],
        },
      });
      editor?.drawTop(areas.world);
      return drawPalette();
    }
    seen = lookAround();
    const many = flight.pose.halfExtent > 400;
    drawDeveloperMarkers(
      ui,
      seen.flatMap((s) => {
        const state =
          selected?.id === s.id && selected.kind === s.kind
            ? ("selected" as const)
            : hovered?.id === s.id && hovered.kind === s.kind
              ? ("hovered" as const)
              : undefined;
        const label = s.name
          ? nameText(s.name)
          : state
            ? KIND_NAMES[s.kind][0]
            : "";
        return label && (state || s.kind !== "person" || !many)
          ? [
              {
                id: nodeId(s.kind, s.id),
                label,
                state,
                ...{ x: s.x, y: s.y, size: Math.min(s.size, 400) },
              },
            ]
          : [];
      }),
    );
    drawSpot();
    editor?.drawWorld();
    const { x, y, halfExtent } = flight.pose,
      age = look ? (performance.now() - lookedAt) / 1000 : Infinity;
    const areas = screen.draw({
      bar: barOf(),
      outliner: {
        nodes: list.nodes,
        total: list.total,
        selected: selected && nodeId(selected.kind, selected.id),
        select: selectNode,
        goTo: (node) => {
          selectNode(node);
          if (selected) goTo(selected);
        },
        load,
        preference:
          look?.visitor === undefined
            ? undefined
            : {
                label: visitorLabel,
                on: look.visitor,
                pending: savingVisitor,
                description:
                  visitorError ||
                  (look.visitor
                    ? "Visitor rules apply when you leave"
                    : "Staff access on stations"),
                invalid: !!visitorError,
                change: setVisitor,
              },
        add: editor && {
          label: "Place something new",
          run: editor.placeNew,
        },
        status: look
          ? undefined
          : trouble
            ? {
                kind: "error",
                title: "The world cannot be read",
                detail: trouble,
              }
            : { kind: "loading", label: "Reading the world" },
      },
      inspector: selected && {
        subject: {
          id: selected.id,
          name: selected.name,
          kind:
            selected.detail && selected.detail !== KIND_NAMES[selected.kind][0]
              ? `${KIND_NAMES[selected.kind][0]} · ${selected.detail}`
              : KIND_NAMES[selected.kind][0],
          icon: KIND_ICONS[selected.kind],
        },
        tools: tools(selected),
        pages: pages.length
          ? pages
          : [
              {
                id: "main",
                label: "Main",
                status: inspectTrouble
                  ? {
                      kind: "error",
                      title: "The values cannot be read",
                      detail: inspectTrouble,
                    }
                  : answer
                    ? { kind: "empty", title: "Nothing is stored about this" }
                    : { kind: "loading", label: "Reading the values" },
              },
            ],
        close: () => select(undefined),
      },
      status: {
        left: [
          {
            id: "camera",
            icon: "crosshair",
            label: "Camera",
            value: `${(x / 1000).toFixed(2)}, ${(y / 1000).toFixed(2)} km`,
            priority: 3,
          },
          {
            id: "height",
            label: "View",
            value: `${distance(halfExtent * 2)} high`,
            priority: 2,
          },
          ...(fetching || (place.kind !== "open" && !host.built())
            ? [{ id: "building", label: "Rooms", value: "loading" }]
            : []),
        ],
        right: [
          safetyText(look?.left),
          {
            id: "age",
            label: "Data",
            value: !host.calls()
              ? "no connection"
              : age < 1
                ? "live"
                : age === Infinity
                  ? "loading"
                  : `${age.toFixed(0)} s old`,
            tone: host.calls() && age < 1.5 ? "success" : "warning",
          },
        ],
      },
    });
    editor?.drawTop(areas.world);
    if (trying)
      drawScreenEffectsPanel(ui, "try-effects", areas.world, {
        values: tried,
        calm: calmTry,
        change: (name, strength) => tryEffects({ ...tried, [name]: strength }),
        setCalm: (on) => {
          calmTry = on;
          tryEffects(tried);
        },
        clear: () => tryEffects({}),
        close: () => {
          trying = false;
          tryEffects({});
        },
      });
    takeOverDialog.draw({
      title:
        takeOverTarget?.kind === "station"
          ? "Take over live station as draft"
          : "Take over live ship as draft",
      value: takeOverName,
      max: 48,
      acceptLabel: "Take over",
      change: (v) => {
        takeOverName = v;
        ui.invalidate();
      },
      accept: () => {
        const target = takeOverTarget;
        const chosenName = takeOverName.trim();
        takeOverTarget = undefined;
        if (!target) return;
        openRoom("vessels");
        void vesselRoom.openDraftFromLive(target.kind, target.id, chosenName);
      },
      closed: () => {
        takeOverTarget = undefined;
        ui.invalidate();
      },
    });
    drawPalette();
  };

  // ---------------------------------------------------------------- input
  const release = () => flight.held.clear();
  const keyDown = (e: KeyboardEvent) => {
    // While the shared 3D ship bench or a local scene try-out is open, it owns all keyboard input.
    if (vesselRoom.onBench() || tryingScene) return;
    const typing =
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement;
    // The canvas UI had this key first. What is left must not reach the game below.
    if (!typing) e.stopImmediatePropagation();
    if (e.code === "F8") {
      e.preventDefault();
      return close();
    }
    if (typing || ui.blocked()) return;
    const page = desk();
    if (page) {
      const { undo, redo } = page.steps(),
        next =
          e.code === "KeyY" || (e.code === "KeyZ" && e.shiftKey)
            ? redo
            : e.code === "KeyZ"
              ? undo
              : undefined;
      if ((e.ctrlKey || e.metaKey) && next) next.run();
      else if (e.key === "/") openSearch();
      else if (page === stories && stories.key(e)) {
        // Handled by the real TalkWindow try-out.
      } else if (
        page === vesselRoom &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        vesselRoom.key(e)
      ) {
        // Turn, add and remove on the plan of a station.
      } else if (page !== maps || !maps.key(e)) {
        const key = KEYS[e.code];
        if (!key || !flies() || e.ctrlKey || e.metaKey || e.altKey) return;
        flight.held.add(key);
      }
      return e.preventDefault();
    }
    if (editor && !e.repeat && editor.key(e, selected)) {
      e.preventDefault();
      return flight.held.clear();
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = KEYS[e.code];
    if (key) {
      e.preventDefault();
      flight.held.add(key);
    } else if (e.repeat) return;
    else if (e.key === "/") {
      e.preventDefault();
      openSearch();
    } else if (e.code === "KeyV") toggleInside();
    else if (e.code === "KeyF" && selected) {
      if (flight.following) flight.follow(undefined);
      else {
        const s = selected;
        goTo(s);
        flight.follow(() => whereIs(s.kind, s.id));
      }
    }
  };
  const keyUp = (e: KeyboardEvent) => {
    // The game hears it too: a key that was down when the tool opened has to come up there.
    const key = KEYS[e.code];
    if (key) flight.held.delete(key);
  };
  window.addEventListener("keydown", keyDown, true);
  window.addEventListener("keyup", keyUp, true);
  window.addEventListener("blur", release);

  const canvas = overlay.canvas;
  let press:
    | {
        id: number;
        button: number;
        x: number;
        y: number;
        fromX: number;
        fromY: number;
        moved: boolean;
      }
    | undefined;
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const ground = (x: number, y: number, z = flight.pose.z) =>
    renderer.freeCameraView.ground(x, y, z);
  const spot = (e: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / ui.scale,
      y: (e.clientY - r.top) / ui.scale,
    };
  };
  const hover = (next: Seen | undefined) => {
    if (next?.id === hovered?.id && next?.kind === hovered?.kind) return;
    hovered = next;
    canvas.style.cursor = next ? "pointer" : "";
    ui.invalidate();
  };
  // The canvas UI listens first and keeps every press on a panel for itself.
  canvas.addEventListener("pointerdown", (e) => {
    canvas.focus();
    if (!flies()) return;
    holdPointer(canvas, e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = 0;
    press = {
      ...{ id: e.pointerId, button: e.button, moved: false },
      ...{ x: e.clientX, y: e.clientY, fromX: e.clientX, fromY: e.clientY },
    };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!flies()) return;
    if (pointers.has(e.pointerId))
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()],
        far = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch)
        flight.zoom(pinch / far, ground((a.x + b.x) / 2, (a.y + b.y) / 2));
      pinch = far;
      press = undefined;
      return;
    }
    if (!press || press.id !== e.pointerId) {
      if (room !== "world") return;
      if (editor?.carrying()) {
        const over = ui.pointerBlocked();
        canvas.style.cursor = over ? "" : "crosshair";
        if (!over)
          editor.point(ground(e.clientX, e.clientY, openFloor()?.z), !e.altKey);
        return;
      }
      const at = spot(e);
      return hover(
        ui.pointerBlocked() ? undefined : pickSeen(seen, at.x, at.y),
      );
    }
    if (
      !press.moved &&
      Math.hypot(e.clientX - press.fromX, e.clientY - press.fromY) < 5
    )
      return;
    press.moved = true;
    if (press.button === 0) {
      const from = ground(press.x, press.y),
        to = ground(e.clientX, e.clientY);
      if (from && to) flight.drag(from, to);
    } else
      flight.turn((press.x - e.clientX) * 0.006, (press.y - e.clientY) * 0.004);
    press.x = e.clientX;
    press.y = e.clientY;
  });
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (press?.id === e.pointerId) {
      const { moved, button } = press;
      press = undefined;
      if (
        room === "world" &&
        e.type === "pointerup" &&
        !moved &&
        button === 0
      ) {
        if (editor?.carrying()) {
          editor.point(ground(e.clientX, e.clientY, openFloor()?.z), !e.altKey);
          canvas.style.cursor = "";
          return editor.put();
        }
        const at = spot(e),
          on = pointIn(ground(e.clientX, e.clientY, openFloor()?.z)),
          hit = pickPressed(seen, at.x, at.y, on?.station);
        spotOn = hit?.kind === "station" ? on : undefined;
        select(
          hit && {
            ...hit,
            detail: "",
            name: hit.name || KIND_NAMES[hit.kind][0],
          },
        );
        if (hit) screen.outliner.reveal(nodeId(hit.kind, hit.id));
      }
    }
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("dblclick", () => {
    if (selected && room === "world" && !ui.pointerBlocked()) goTo(selected);
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (!flies()) return;
      const lines = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 400 : 1;
      flight.zoom(
        Math.exp(Math.max(-300, Math.min(300, e.deltaY * lines)) * 0.0016),
        ground(e.clientX, e.clientY),
      );
    },
    { passive: false },
  );

  // ---------------------------------------------------------------- run
  let wasInside = false;
  const tick = () => {
    const now = performance.now();
    void readWorld(now);
    void settleAnchor(now);
    void readSelected(now);
    refreshList(now);
    if (rooms() !== wasInside) {
      wasInside = !wasInside;
      host.changed("scene");
    }
  };
  const begin = async () => {
    const calls = host.calls();
    if (!calls) return;
    try {
      await calls.enter();
      definitions.open();
      stories.open();
      systems = await findIn("system", "");
      if (!systemId) {
        systemId = systems[0]?.id ?? "";
        stillAt = -Infinity;
      }
      listedAt = -Infinity;
    } catch (error) {
      if (DENIED.test(message(error)))
        close("You do not have access to developer mode.");
      else trouble = message(error);
    }
  };
  ui.draw = draw;
  ui.escape = () => {
    canvas.style.cursor = "";
    const page = desk();
    if (page) {
      if (!page.stop()) openRoom("world");
    } else if (!editor?.stop()) select(undefined);
  };
  ui.frameRevision = () => {
    const p = flight.pose;
    return `${p.x}:${p.y}:${p.z}:${p.halfExtent}:${p.alpha}:${p.beta}`;
  };
  renderer.setFreeCamera((seconds) => flight.step(seconds));
  const timer = setInterval(tick, 50);
  void begin().then(tick);
  ui.invalidate();
  return {
    close,
    /** The world list, the camera and the selection stay when the connection comes back. */
    reconnected: () => {
      void begin();
      void editor?.readHistory();
    },
    store: feed.store as SharedWorldStore,
    rocks: (): readonly SpaceBodyState[] =>
      vesselRoom.onBench() ? [] : feed.rocks(),
    /** Undefined: the game's own vessel stays as it is. */
    vessel: (): { key: string; input: DeveloperVesselInput } | undefined => {
      if (tryingScene) return undefined;
      const bench = vesselRoom.benchView();
      if (bench) return bench.vessel();
      const watchedId = place.kind === "station" ? place.id : undefined;
      const watchedStation = watchedId
        ? look?.stations.find(({ id }) => id === watchedId)
        : undefined;
      return place.kind === "own"
        ? undefined
        : {
            key:
              place.kind === "open"
                ? "developer:open"
                : place.kind === "ship"
                  ? `developer:${place.id}:${place.ship.revision}`
                  : `developer:${place.id}:${watchedStation ? `${watchedStation.planId}@${watchedStation.planRevision}:${hasStationPlan(watchedStation.planId, watchedStation.planRevision) ? 1 : 0}` : ""}`,
            input: vesselInputOf(place, look?.stations ?? []),
          };
    },
    /** The vessel that is built in full, so it is not drawn a second time from outside. */
    builtVesselId: () =>
      tryingScene
        ? undefined
        : (vesselRoom.benchView()?.builtVesselId() ??
          (place.kind === "open" ? undefined : place.id)),
    onBench: () => vesselRoom.onBench(),
    tryingScene: () => tryingScene,
    scene: (game: SceneState) => {
      if (tryingScene) return game;
      const bench = vesselRoom.benchView();
      if (bench) return bench.scene(game);
      const scene = {
        ...developerScene(game, place, look, {
          built: host.built(),
          rooms: rooms(),
          deck,
          at: flight.pose,
        }),
        factoryLines: machinesHere(),
        // What the own character feels stays behind; only what is tried here is seen.
        screenEffects: effectsTried,
        screenEffectAmount: 1,
        screenEffectsAtOnce: effectsTried().length > 0,
        reducedFlash: calmTry || game.reducedFlash,
      };
      // Areas of a draft are seen before anybody else has them.
      const spaceRegion = maps.region(systemId);
      return spaceRegion ? { ...scene, spaceRegion } : scene;
    },
    /** For tests and reviews. */
    state: (): {
      place: string;
      selected?: Selection;
      pose: FreeCameraPose;
      seen: readonly Seen[];
    } => ({
      place: place.kind,
      selected,
      pose: { ...flight.pose },
      seen,
    }),
  };
}
export type DeveloperMode = ReturnType<typeof openDeveloperMode>;
