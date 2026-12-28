/**
 * The People room of developer mode (#876, #877): everybody of a station on its real floor plan.
 * A draft changes posts and who stands behind the counters: name from the sourced lists, look,
 * manner and place; and the patrols of drones: how many, which, where and how they go round. Publishing writes the next revision of the station plan and touches no station;
 * bringing it to one is a change of the world of its own, like the stock and the opening of shops, and
 * the patrol ships.
 */
import { createCrewFigure } from "@sidereal/canvas-ui/crew-figure";
import {
  createDeveloperNameDialog,
  createDeveloperPeople,
  createDeveloperReview,
  type DeveloperBarProps,
  type PeopleFloorLink,
  type PeopleFloorPerson,
  type PeopleFloorRoom,
  type PeopleFloorRound,
} from "@sidereal/canvas-ui/developer";
import {
  createToasts,
  iconPainter,
  nameText,
  type PaletteCommand,
  type PropertyGroup,
  type StatusItem,
  type ToolbarItem,
  type TreeItem,
} from "@sidereal/canvas-ui/kit";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  NPC_MANNERS,
  NPC_REACTIONS,
  npcId,
  npcIn,
  PEOPLE_FIRST_NAMES,
  PEOPLE_LAST_NAMES,
  type NpcManner,
  type NpcReaction,
} from "@sidereal/content/npcs";
import {
  STATION_PLANS,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import type {
  StationKeeper,
  StationPost,
} from "@sidereal/content/station-posts";
import type { VisitorStop } from "@sidereal/content/station-rounds";
import type { NpcLook } from "@sidereal/content/station-shop-keepers";
import type { WatchBeat } from "@sidereal/content/station-watch";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import { PUMP_ID, stationPump } from "@sidereal/content/service-depots";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { STATION_OUTFITS } from "@sidereal/content/station-wardrobe";
import type {
  DeveloperChange,
  DeveloperShops,
} from "@sidereal/sim/developer-change";
import {
  liveDraftId,
  type DraftChange,
  type DraftDetail,
  type DraftList,
} from "@sidereal/sim/developer-draft";
import {
  editPeopleDocument,
  PEOPLE_BODY_TYPES,
  PEOPLE_CLOTHES,
  PEOPLE_HAIR_COLOURS,
  PEOPLE_HAIR_STYLES,
  PEOPLE_TRADES,
  PEOPLE_WATCH,
  peopleCommands,
  peopleDifference,
  peopleForPlan,
  peopleProblems,
  ROUND_LIMITS,
  type PeopleCommand,
  type StationPeopleDocument,
} from "@sidereal/sim/people-draft";
import { DRONES, DRONE_TYPES, type DroneType } from "@sidereal/sim/drones";
import { stationPostPlace } from "@sidereal/sim/station-posts";
import {
  searchRoundWays,
  stopStand,
  walkableNear,
} from "@sidereal/sim/station-round-ways";
import { allStationSeats, stationSeat } from "@sidereal/sim/station-seats";
import {
  DEVELOPER_STATION_REVISION_BASE,
  formatStationRevision,
} from "@sidereal/sim/station-draft";
import {
  furnishOf,
  hostedStation,
  stationStructure,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { roundMinutes } from "@sidereal/sim/station-visitors";
import {
  BEAT_LIMITS,
  beatBlocked,
  beatName,
  firstRound,
} from "@sidereal/sim/watch-beats";
import { bringStation, stationsBehind } from "./bring-station";
import {
  browserFiles,
  wasClosed,
  type DraftCalls,
  type SystemFiles,
} from "./systems";

type Ui = Parameters<typeof createDeveloperPeople>[0];
type Rect = { x: number; y: number; w: number; h: number };
type Place = { readonly x: number; readonly y: number };
type Doc = StationPeopleDocument;
/** What a talk window needs of a story: see the Stories room. */
export interface PersonTalk {
  readonly kind: string;
  readonly id: string;
  readonly name: string;
  readonly own: boolean;
  readonly open: () => void;
}

export interface PeopleHost {
  readonly ask: <T>(
    question: (calls: DraftCalls) => Promise<string>,
  ) => Promise<T | undefined>;
  readonly may: () => boolean;
  /** Tries a change of the world out and asks; undefined without the right to change it. */
  readonly live?: (change: DeveloperChange, title: string, ok: string) => void;
  /** What the shops of the stations have now. */
  readonly shops?: () => Promise<DeveloperShops | undefined>;
  /** Conversations, quests and scenes with this person. */
  readonly talks?: (personId: string) => readonly PersonTalk[];
  readonly choose: (
    placeholder: string,
    items: readonly PaletteCommand[],
  ) => void;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly files?: SystemFiles;
}

const KEPT = "sidereal.developer.people.v1";
const compiledCache = new Map<string, CompiledStation>();
/** The newest published layout as soon as it was read, until then the one that ships. */
function stationOf(planId: string): CompiledStation | undefined {
  let c = compiledCache.get(planId);
  if (!c) {
    const plan = STATION_PLANS.find((p) => p.id === planId);
    if (!plan) return undefined;
    c = stationStructure(plan.id, plan.revision);
    if (c) compiledCache.set(planId, c);
  }
  return c;
}
function useLayout(plan: StationPlan) {
  const station = hostedStation(
    {
      stationId: "developer:people",
      planId: plan.id,
      planRevision: plan.revision,
    },
    () => ({ plan, furnish: furnishOf(plan) }),
  );
  if (station) compiledCache.set(plan.id, station);
}
const words = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^(SenderError|Error): /,
    "",
  );
const CLOTHES_LABELS: Readonly<Record<string, string>> = {
  "wardrobe-study-clothing-civilian": "Any visitor",
  "wardrobe-study-clothing-civilian_f": "Any visitor, dressed up",
  "wardrobe-study-clothing-engineer": "Any technician",
  "wardrobe-study-clothing-mechanic": "Any dock hand",
  "wardrobe-study-clothing-scientist": "Any medic",
  "wardrobe-study-clothing-security": "Any guard",
  ...Object.fromEntries(
    Object.entries(STATION_OUTFITS).map(([id, { label }]) => [id, label]),
  ),
};
const HAIR_LABELS: Readonly<Record<string, string>> = {
  "hair.crop": "Crop",
  "hair.bun": "Bun",
  "hair.short_side": "Short side",
  "hair.short_bob": "Short bob",
  "hair.tousled": "Tousled",
  "hair.high_ponytail": "High ponytail",
};
const HAIR_COLOUR_LABELS: Readonly<Record<string, string>> = {
  "#1F1B1E": "Black",
  "#302329": "Dark espresso",
  "#5A3A28": "Chestnut",
  "#743A2A": "Auburn",
  "#8A8D93": "Silver grey",
};
type Labels = Readonly<Record<string, string>>;
const TALK_LABELS: Labels = {
  dialogue: "Conversation",
  quest: "Quest",
  scene: "Scene",
};
const TRADE_LABELS: Readonly<Record<StationPost["trade"], string>> = {
  watch: "Guard / Watch",
  dock: "Dock staff",
  visitor: "Visitor",
};

const postNode = (id: string) => `post:${id}`;
const shopNode = (id: string) => `shop:${id}`;
const readPostNode = (node: string | undefined) =>
  node?.startsWith("post:") ? node.slice(5) : undefined;
const readShopNode = (node: string | undefined) =>
  node?.startsWith("shop:") ? node.slice(5) : undefined;

const beatNode = (id: string) => `beat:${id}`;
const readBeatNode = (node: string | undefined) =>
  node?.startsWith("beat:") ? node.slice(5) : undefined;
const PATROL_NODE = "patrol-ships";
const PATROL_LABELS: Labels = {
  coming: "On the way to help",
  warning: "Warns a pirate",
  attack: "Fights a pirate",
  home: "Flies home",
  beaten: "Beaten",
};

const toFigureArgs = (look: NpcLook) => {
  const items = Object.entries(look.equippedComponents).map(
    ([slot, definitionId]) => ({
      id: `npc-${slot}`,
      definitionId,
      equipmentSlot: slot,
    }),
  ) as unknown as Parameters<ReturnType<typeof createCrewFigure>["draw"]>[1];
  const cosmetics: Parameters<ReturnType<typeof createCrewFigure>["draw"]>[2] =
    {
      presets: ["crew"],
      selected: () => "crew",
      select: () => {},
      appearance: () => look,
    };
  return { items, cosmetics };
};

function floorRooms(
  station: CompiledStation,
  deck: number,
): { rooms: PeopleFloorRoom[]; bounds: [number, number, number, number] } {
  const districtColor = new Map(
    station.plan.districts.map((d) => [d.id, d.color]),
  );
  const rooms: PeopleFloorRoom[] = [];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const room of station.plan.rooms) {
    if (room.deck !== deck || room.kind === "void") continue;
    const wing = station.plan.wings.find((w) => w.id === room.wing);
    if (!wing) continue;
    const [x0, y0, x1, y1] = room.rect;
    const corners = [
      wingToStation(wing, [x0, y0]),
      wingToStation(wing, [x1, y0]),
      wingToStation(wing, [x1, y1]),
      wingToStation(wing, [x0, y1]),
    ];
    for (const [x, y] of corners) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    rooms.push({
      id: room.id,
      name: room.name,
      color: districtColor.get(room.district) ?? "#6ca6cb",
      outline: corners.map(([x, y]) => ({ x, y })),
    });
  }
  if (!rooms.length) return { rooms, bounds: [0, 0, 100, 100] };
  return { rooms, bounds: [minX - 6, minY - 6, maxX + 6, maxY + 6] };
}

function shopSpot(
  station: CompiledStation,
  place: { room: string } | { fixture: string },
) {
  if ("fixture" in place) {
    const fix = station.plan.fixtures.find((f) => f.id === place.fixture);
    const room = fix && station.plan.rooms.find((r) => r.id === fix.room);
    const wing = room && station.plan.wings.find((w) => w.id === room.wing);
    if (!fix || !room || !wing) return undefined;
    const [x, y] = wingToStation(wing, fix.at);
    return { deck: room.deck, x, y, roomName: room.name };
  }
  const room = station.plan.rooms.find((r) => r.id === place.room);
  const wing = room && station.plan.wings.find((w) => w.id === room.wing);
  if (!room || !wing) return undefined;
  const [x0, y0, x1, y1] = room.rect;
  const [x, y] = wingToStation(wing, [(x0 + x1) / 2, (y0 + y1) / 2]);
  return { deck: room.deck, x, y, roomName: room.name };
}
const shopPlaceLabel = (place: { room: string } | { fixture: string }) =>
  "room" in place ? place.room : place.fixture;

export function createPeopleRoom(ui: Ui, host: PeopleHost) {
  const view = createDeveloperPeople(ui, "developer-people"),
    naming = createDeveloperNameDialog(ui, "developer-people-name"),
    review = createDeveloperReview(ui, "developer-people-publish"),
    toasts = createToasts(ui, "developer-people-toast"),
    figure = createCrewFigure(ui, "developer-people-figure"),
    files = host.files ?? browserFiles("Station people");
  let list: DraftList | undefined,
    open: DraftDetail<Doc> | undefined,
    live: DraftDetail<Doc> | undefined,
    trouble = "",
    selected: string | undefined,
    preview: Doc | undefined,
    placing = false,
    /** The next click on the floor is a place of the round of the selected person. */
    pointing: "stop" | "move-stop" | "door" | "patrol" | undefined,
    /** Which stop of the round the form is about. */
    stopAt = 0,
    publishing = false,
    /** What the shops have, and which station and shelf are looked at. */
    shops: DeveloperShops | undefined,
    shopsAt: string | undefined,
    shelfAt = "",
    deck = 2,
    renaming: string | undefined,
    readings = 0,
    waiting = 0,
    closed = false,
    fitted = false;
  const doc = () => preview ?? open?.document;
  const isLive = () => !!open && open.revision === "0";
  const draft = () => (open && !isLive() ? open : undefined);
  const say = (title: string, error?: unknown) => {
    toasts.push({
      ...{ id: "said", title, duration: error ? 9000 : 4000 },
      ...(error
        ? { detail: words(error), tone: "danger", icon: "warning" }
        : { tone: "success", icon: "check" }),
    });
    ui.invalidate();
  };

  const readList = async () => {
    const got = await host.ask<DraftList>((c) =>
      c.draftList({ kind: "people" }),
    );
    if (got) list = got;
  };
  const readOne = (id: string) =>
    host.ask<DraftDetail<Doc>>((c) => c.draft({ id }));

  const show = async (id: string) => {
    const mine = ++readings,
      other = id !== open?.id;
    try {
      const got = await readOne(id);
      if (!got || mine !== readings || closed) return;
      if (!list || other) await readList();
      const planId = got.document.planId,
        design = list?.designs.find((d) => d.id === planId),
        known = !!design;
      if (other && design?.designId) await readLayout(design.designId);
      const now =
        got.revision === "0"
          ? got
          : known
            ? await readOne(liveDraftId("people", planId))
            : undefined;
      if (mine !== readings || closed) return;
      open = got;
      live = now;
      preview = undefined;
      trouble = "";
      if (other) {
        selected = undefined;
        placing = false;
        fitted = false;
        const st = stationOf(planId);
        const decks = st ? [...st.decks.keys()].sort((a, b) => a - b) : [2];
        if (!decks.includes(deck)) deck = decks[decks.length - 1] ?? 2;
      }
      try {
        if (isLive()) host.storage?.removeItem(KEPT);
        else host.storage?.setItem(KEPT, id);
      } catch {
        // Optional session restore only.
      }
    } catch (error) {
      if (mine !== readings) return;
      if (open) say("The people list cannot be read", error);
      else trouble = words(error);
    }
    ui.invalidate();
  };

  /** Everything is ready to put somebody into a room; the next press on the floor does it. */
  const addIn = async (planId: string, id: string) => {
    const room = stationOf(planId)?.rooms.get(id);
    if (!room) {
      toasts.push({
        ...{ id: "said", duration: 9000, tone: "warning", icon: "info" },
        title: "People cannot stand in this room yet",
        detail: "Publish the layout first. Then the room is here too",
      });
      return ui.invalidate();
    }
    if (!draft()) await draftOfLive();
    const [x0, x1, y0, y1] = [0, 1].flatMap((i) => {
      const all = room.polygon.map((p) => p[i]!);
      return [Math.min(...all), Math.max(...all)];
    }) as [number, number, number, number];
    deck = room.deck;
    view.focus({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, 12);
    placing = !!draft();
    ui.invalidate();
  };
  const start = async () => {
    await readList();
    if (closed || !list) return;
    let kept: string | null = null;
    try {
      kept = host.storage?.getItem(KEPT) ?? null;
    } catch {
      kept = null;
    }
    const existing =
      kept && list.drafts.find((d) => d.id === kept && !d.dropped);
    if (existing) return void show(existing.id);
    const first = list.designs[0];
    if (first) return void show(liveDraftId("people", first.id));
    trouble = "No station plans are available";
    ui.invalidate();
  };

  /** Everybody stands in the layout that was published last. */
  const readLayout = async (design: string) => {
    if (!design.startsWith("bp:")) return;
    try {
      const got = await host.ask<DraftDetail<StationPlan>>((c) =>
        c.draft({ id: liveDraftId("station", design) }),
      );
      if (got) useLayout(got.document);
    } catch (error) {
      say(
        "The newest layout cannot be read. This is the one of the game",
        error,
      );
    }
  };
  const readShops = async () => {
    try {
      const got = await host.shops?.();
      if (got) shops = got;
    } catch {
      // Without the right to change the world there is nothing to show.
      shops = undefined;
    }
    ui.invalidate();
  };

  let queue = Promise.resolve();
  let skip = 0;
  const send = (
    draftId: string,
    change: DraftChange<Doc, PeopleCommand>,
    failed: string,
  ): Promise<boolean> => {
    const seq = skip;
    let resolve!: (ok: boolean) => void;
    const done = new Promise<boolean>((r) => (resolve = r));
    queue = queue.then(async () => {
      if (closed || seq !== skip) return resolve(false);
      waiting++;
      ui.invalidate();
      try {
        const expectedRevision =
          change.do === "open" ? 0n : BigInt(open?.revision ?? "0");
        await host.ask<unknown>(async (c) => {
          await c.draftChange({
            draftId,
            operationId: `dev-${crypto.randomUUID()}`,
            expectedRevision,
            changeJson: JSON.stringify(change),
          });
          return "null";
        });
        if (
          change.do !== "open" &&
          change.do !== "drop" &&
          open?.id === draftId
        ) {
          const fresh = await readOne(draftId);
          if (fresh && open?.id === draftId) open = fresh;
        }
        resolve(true);
      } catch (error) {
        skip++;
        say(failed, error);
        if (open?.id === draftId && change.do !== "open") void show(draftId);
        resolve(false);
      } finally {
        waiting--;
        ui.invalidate();
      }
    });
    return done;
  };

  const edit = (run: (d: Doc) => void): boolean => {
    const now = draft();
    if (!now) return false;
    const after = JSON.parse(JSON.stringify(now.document)) as Doc;
    run(after);
    const commands = peopleCommands(now.document, after);
    if (!commands.length) return true;
    try {
      const { document } = editPeopleDocument(
        now.document,
        commands,
        stationOf(now.document.planId),
      );
      preview = undefined;
      open = { ...now, document };
    } catch (error) {
      say("That is not possible", error);
      return false;
    }
    void send(now.id, { do: "edit", commands }, "The step was not saved");
    return true;
  };

  const newDraft = async (
    from: { design: string } | { document: Doc },
    name: string,
  ) => {
    const id = crypto.randomUUID();
    if (
      await send(
        id,
        { do: "open", kind: "people", name, ...from },
        "There is no draft",
      )
    )
      await show(id);
  };
  const draftOfLive = async () => {
    if (!open) return;
    const { name } = open.document,
      n = (list?.drafts ?? []).filter((d) => d.name.startsWith(name)).length;
    await newDraft(
      { design: open.document.planId },
      `${name}, draft ${n + 1}`.slice(-40),
    );
  };
  const readFile = async () => {
    let text: string | undefined;
    try {
      text = await files.pick();
    } catch (error) {
      if (!wasClosed(error)) say("The file was not opened", error);
      return;
    }
    if (text === undefined || closed) return;
    try {
      const document = JSON.parse(text) as Doc;
      await newDraft(
        { document },
        `${String(document.name).slice(0, 28)} from file`,
      );
    } catch (error) {
      say("This file is not a station people list", error);
    }
  };
  const drop = () => {
    const now = draft();
    if (!now) return;
    const { id, document } = now;
    void send(id, { do: "drop" }, "The draft is still there").then((ok) => {
      if (!ok) return;
      toasts.push({
        id: "said",
        title: `${now.name} is removed`,
        icon: iconPainter("trash"),
        action: {
          label: "Bring it back",
          run: () => void bring(id, BigInt(now.revision) + 1n),
        },
      });
      void readList().then(() => show(liveDraftId("people", document.planId)));
    });
  };
  const bring = async (id: string, from: bigint) => {
    try {
      await host.ask<unknown>(async (c) => {
        await c.draftChange({
          draftId: id,
          operationId: `dev-${crypto.randomUUID()}`,
          expectedRevision: from,
          changeJson: JSON.stringify({ do: "bring" }),
        });
        return "null";
      });
      await show(id);
    } catch (error) {
      say("The draft was not brought back", error);
    }
  };

  const chooseDraft = () => {
    if (!list) return;
    void readList().catch(() => {});
    const icon = iconPainter("users");
    host.choose("Which people list? A station, or a draft", [
      ...list.drafts
        .filter((d) => !d.dropped)
        .map((d) => ({
          id: d.id,
          label: nameText(d.name),
          group: "Drafts",
          detail: d.by && `Last changed by ${d.by}`,
          icon,
          run: () => void show(d.id),
        })),
      ...list.designs.map((d) => ({
        id: `live-${d.id}`,
        label: nameText(d.name),
        group: "Stations",
        detail: d.detail,
        icon,
        run: () => void show(liveDraftId("people", d.id)),
      })),
      {
        id: "file",
        label: "Read a people list from a file",
        group: "Files",
        icon: iconPainter("upload"),
        run: () => void readFile(),
      },
      ...list.drafts
        .filter((d) => d.dropped)
        .map((d) => ({
          id: d.id,
          label: `Bring back ${d.name}`,
          group: "Removed",
          icon: iconPainter("undo"),
          run: () => void bring(d.id, BigInt(d.revision)),
        })),
    ]);
  };

  const select = (node: string | undefined) => {
    if (
      node &&
      node !== PATROL_NODE &&
      !readPostNode(node) &&
      !readShopNode(node) &&
      !readBeatNode(node)
    )
      return;
    if (node !== selected) {
      pointing = undefined;
      stopAt = 0;
    }
    selected = node;
    const d = doc(),
      st = d && stationOf(d.planId);
    if (d && st && node) {
      const pid = readPostNode(node);
      if (pid) {
        const post = d.posts.find((p) => p.id === pid);
        const placed = post && stationPostPlace(st, post);
        if (placed) deck = placed.deck;
      } else if (readBeatNode(node)) {
        deck = beatOf(d, node)?.deck ?? deck;
      } else {
        const sid = readShopNode(node);
        const shop = STATION_SHOPS.find((s) => s.id === sid);
        const at = shop && shopSpot(st, shop.place);
        if (at) deck = at.deck;
      }
    }
    ui.invalidate();
  };

  const focus = (node: string) => {
    const d = doc(),
      st = d && stationOf(d.planId);
    if (!d || !st) return view.fit();
    const beat = beatOf(d, node);
    if (beat) {
      const corners = cornersOf(st, beat),
        middle = (of: (p: Place) => number) =>
          (Math.min(...corners.map(of)) + Math.max(...corners.map(of))) / 2;
      deck = beat.deck;
      if (corners.length)
        view.focus({ x: middle((p) => p.x), y: middle((p) => p.y) }, 14);
      return;
    }
    const pid = readPostNode(node);
    if (pid) {
      const post = d.posts.find((p) => p.id === pid);
      const placed = post && stationPostPlace(st, post);
      if (placed) {
        deck = placed.deck;
        view.focus(placed, 12);
      }
      return;
    }
    const sid = readShopNode(node);
    const shop = STATION_SHOPS.find((s) => s.id === sid);
    const at = shop && shopSpot(st, shop.place);
    if (at) {
      deck = at.deck;
      view.focus(at, 14);
    }
  };

  const putNew = (at: Place) => {
    const d = draft()?.document;
    if (!d) return;
    const id = `post-${crypto.randomUUID().slice(0, 8)}`;
    const next: StationPost = {
      id,
      planId: d.planId,
      trade: "watch",
      role: "New guard",
      bodyType: "female",
      manner: "brisk",
      hair: ["hair.short_bob", "#5A3A28"],
      clothes: "wardrobe-study-clothing-security",
      place: {
        deck,
        at: [Number(at.x.toFixed(2)), Number(at.y.toFixed(2))],
        faceDeg: 0,
      },
    };
    placing = false;
    if (edit((m) => void m.posts.push(next))) select(postNode(id));
    else placing = true;
    ui.invalidate();
  };

  // ---------------------------------------------------- patrols of drones
  const beatOf = (d: Doc, node: string | undefined) => {
    const id = readBeatNode(node);
    return id === undefined ? undefined : d.beats.find((b) => b.id === id);
  };
  const cornersOf = (st: CompiledStation, beat: WatchBeat): Place[] => {
    const wing = st.plan.wings.find(({ id }) => id === beat.wing);
    return wing
      ? beat.round.map((at) => {
          const [x, y] = wingToStation(wing, at);
          return { x, y };
        })
      : [];
  };
  const beatLabel = (d: Doc, beat: WatchBeat) => {
    const st = stationOf(d.planId);
    return st ? nameText(beatName(st.plan, beat)) : beat.id;
  };
  const changeBeat = (id: string, part: Partial<WatchBeat>) =>
    edit((m) => {
      m.beats = m.beats.map((b) => (b.id === id ? { ...b, ...part } : b));
    });
  /** The room under a click, and the place on the grid of its wing. */
  const inWing = (st: CompiledStation, at: Place) => {
    const room = st.roomAt(deck, at.x, at.y),
      wing = room && st.plan.wings.find(({ id }) => id === room.wing);
    if (!room || !wing) return undefined;
    const [x, y] = stationToWing(wing, [at.x, at.y]);
    return {
      ...{ room, wing },
      spot: [Number(x.toFixed(1)), Number(y.toFixed(1))] as StationPoint,
    };
  };
  const putPatrol = (at: Place) => {
    const d = draft()?.document,
      st = d && stationOf(d.planId),
      here = st && inWing(st, at);
    if (!d || !st) return;
    const beat = here && {
        id: `patrol-${crypto.randomUUID().slice(0, 8)}`,
        ...{ wing: here.wing.id, deck, rooms: [here.room.id] },
        ...{ drones: ["trooper"], level: 5 },
      },
      round = beat && firstRound(st, beat, here.spot);
    if (!round)
      return say(
        "That is not possible",
        Error("A drone has no room to fly there"),
      );
    if (edit((m) => void m.beats.push({ ...beat, round }))) {
      pointing = undefined;
      select(beatNode(beat.id));
    }
  };
  /** A new corner goes behind the one the form is about. Its room belongs to the patrol from then on. */
  const putCorner = (beat: WatchBeat, at: Place) => {
    const d = draft()?.document,
      st = d && stationOf(d.planId),
      here = st && inWing(st, at);
    if (!here || here.wing.id !== beat.wing)
      return say(
        "That is not possible",
        Error("The round stays in one wing of the station"),
      );
    const moves = pointing === "move-stop",
      { id: room } = here.room,
      round = [...beat.round];
    round.splice(moves ? stopAt : stopAt + 1, moves ? 1 : 0, here.spot);
    if (
      !changeBeat(beat.id, {
        round,
        rooms: beat.rooms.includes(room) ? beat.rooms : [...beat.rooms, room],
      })
    )
      return;
    if (moves) pointing = undefined;
    else stopAt++;
    if (round.length >= BEAT_LIMITS.corners[1]) pointing = undefined;
  };
  const beatForm = (d: Doc, beat: WatchBeat) => {
    const st = stationOf(d.planId),
      disabled = !draft(),
      { round, rooms, drones } = beat,
      at = Math.min(stopAt, round.length - 1),
      name = beatLabel(d, beat),
      roomName = (id: string) =>
        nameText(st?.plan.rooms.find((r) => r.id === id)?.name ?? id),
      change = (part: Partial<WatchBeat>) => void changeBeat(beat.id, part),
      metres = round.reduce((sum, [x, y], i) => {
        const [nx, ny] = round[(i + 1) % round.length]!;
        return sum + Math.hypot(nx - x, ny - y);
      }, 0),
      others = (st?.plan.rooms ?? []).filter(
        (r) =>
          r.wing === beat.wing &&
          r.deck === beat.deck &&
          r.kind !== "void" &&
          !rooms.includes(r.id),
      ),
      blocked = st && beatBlocked(st, beat),
      tool = (
        what: "stop" | "move-stop",
        label: string,
        icon: Parameters<typeof iconPainter>[0],
      ): ToolbarItem => ({
        kind: "toggle",
        ...{ id: `corner-${what}`, label, icon: iconPainter(icon) },
        active: pointing === what,
        change: () => {
          pointing = pointing === what ? undefined : what;
          placing = false;
          if (pointing) focus(beatNode(beat.id));
          ui.invalidate();
        },
      });
    return {
      title: name,
      detail: `${drones.length} drone${drones.length === 1 ? "" : "s"}${draft() ? " · Draft" : ""}`,
      icon: "shield" as const,
      close: () => select(undefined),
      tools: [
        {
          id: "focus",
          label: "Show",
          text: true,
          icon: iconPainter("target-lock"),
          action: () => focus(beatNode(beat.id)),
        },
        ...(disabled
          ? []
          : [
              ...(round.length < BEAT_LIMITS.corners[1]
                ? [tool("stop", `Add a corner behind ${at + 1}`, "route")]
                : []),
              tool("move-stop", `Put corner ${at + 1} somewhere else`, "move"),
              ...(round.length > BEAT_LIMITS.corners[0]
                ? [
                    {
                      id: "remove-corner",
                      label: `Leave out corner ${at + 1}`,
                      icon: iconPainter("remove"),
                      action: () => {
                        if (
                          changeBeat(beat.id, {
                            round: round.filter((_, i) => i !== at),
                          })
                        )
                          stopAt = Math.max(0, at - 1);
                      },
                    },
                  ]
                : []),
              {
                id: "remove",
                label: "Remove",
                danger: true,
                icon: iconPainter("trash"),
                action: removeSelected,
              },
            ]),
      ],
      groups: [
        {
          id: "drones",
          title: "Drones",
          fields: [
            {
              id: "count",
              label: "How many",
              kind: "number",
              ...{ min: 1, max: BEAT_LIMITS.drones[1], step: 1 },
              disabled,
              value: drones.length,
              onChange: (n: number) =>
                change({
                  drones: Array.from(
                    { length: Math.round(n) },
                    (_, i) => drones[i] ?? drones.at(-1)!,
                  ),
                }),
            },
            ...drones.map((type, n) => ({
              id: `type-${n}`,
              label: `Drone ${n + 1}`,
              kind: "choice" as const,
              disabled,
              value: type,
              options: DRONE_TYPES.map((t) => ({
                value: t,
                label: DRONES[t].name,
              })),
              onChange: (t: string) =>
                change({ drones: drones.map((old, i) => (i === n ? t : old)) }),
            })),
            {
              id: "level",
              label: "Level",
              kind: "number",
              min: BEAT_LIMITS.level[0],
              max: BEAT_LIMITS.level[1],
              step: 1,
              disabled,
              value: beat.level,
              onChange: (level: number) => change({ level: Math.round(level) }),
            },
          ],
        },
        {
          id: "round",
          title: "Round",
          fields: [
            {
              id: "round-long",
              label: "Once round",
              kind: "fact",
              value: `${Math.round(metres)} m, ${round.length} corners`,
            },
            {
              id: "corner",
              label: "Corner",
              kind: "choice",
              value: String(at),
              options: round.map((_, i) => ({
                value: String(i),
                label: `${i + 1}`,
              })),
              onChange: (v: string) => {
                stopAt = Number(v);
                ui.invalidate();
              },
            },
            {
              id: "way",
              label: "The way",
              kind: "fact",
              value: blocked
                ? blocked[0]!.toUpperCase() + blocked.slice(1)
                : "Free",
            },
          ],
        },
        {
          id: "rooms",
          title: "Looks after",
          fields: [
            ...rooms.map((id) => ({
              id: `room-${id}`,
              label: roomName(id),
              kind: "toggle" as const,
              disabled: disabled || rooms.length === 1,
              value: true,
              onChange: () => change({ rooms: rooms.filter((r) => r !== id) }),
            })),
            ...(!disabled &&
            others.length &&
            rooms.length < BEAT_LIMITS.rooms[1]
              ? [
                  {
                    id: "more",
                    label: "One more room",
                    kind: "choice" as const,
                    value: "",
                    options: [
                      { value: "", label: "Which room?" },
                      ...others.map((r) => ({
                        value: r.id,
                        label: nameText(r.name),
                      })),
                    ],
                    onChange: (id: string) =>
                      id && change({ rooms: [...rooms, id] }),
                  },
                ]
              : []),
          ],
        },
      ] satisfies PropertyGroup[],
    };
  };

  // -------------------------------------------------------------- the round
  const SEAT_NEAR_M = 0.9;
  /** A free seat near the click, or a place to stand. */
  const stopHere = (d: Doc, post: StationPost, at: Place): VisitorStop => {
    const st = stationOf(d.planId),
      taken = new Set(
        d.posts.flatMap(({ place, round }) =>
          (round?.stops ?? [place]).flatMap((s) =>
            "seat" in s ? [s.seat] : [],
          ),
        ),
      );
    let best: string | undefined,
      away = SEAT_NEAR_M;
    for (const seat of st ? allStationSeats(st) : []) {
      if (seat.deck !== deck || taken.has(seat.id)) continue;
      const m = Math.hypot(seat.x - at.x, seat.y - at.y);
      if (m < away) [best, away] = [seat.id, m];
    }
    const minutes = post.trade === "visitor" ? 5 : 1;
    return best
      ? { seat: best, minutes }
      : {
          at: [Number(at.x.toFixed(2)), Number(at.y.toFixed(2))],
          ...{ faceDeg: 0, minutes },
        };
  };
  const doorOf = ({ round }: StationPost) =>
    round && round.ways[0]!.length > 1 ? round.ways[0]![0] : undefined;
  /** Searches the ways anew. `door`: null takes it away, undefined keeps it. */
  const setRound = (
    post: StationPost,
    stops: readonly VisitorStop[],
    given?: StationPoint | null,
  ): boolean => {
    const d = draft()?.document,
      st = d && stationOf(d.planId);
    if (!d || !st) return false;
    const door = given === null ? undefined : (given ?? doorOf(post)),
      on = post.round?.deck ?? deck,
      found = searchRoundWays(st, on, stops, door);
    if ("unreached" in found) {
      say(
        "That is not possible",
        Error(`There is no way to stop ${found.unreached + 1}`),
      );
      return false;
    }
    const next = {
        party: post.round?.party ?? post.id,
        behindS: post.round?.behindS ?? 0,
        ...{ deck: on, stops, ways: found.ways },
        everyMinutes: post.round?.everyMinutes ?? 0,
      },
      takes = roundMinutes(next);
    // They are away for a while, or nobody would see the door used.
    if (door && next.everyMinutes < takes)
      next.everyMinutes = Math.min(
        ROUND_LIMITS.everyMinutes[1],
        Math.ceil(takes + 5),
      );
    return edit((m) => {
      const target = m.posts.find(({ id }) => id === post.id);
      if (target) target.round = next;
    });
  };
  const putStop = (at: Place) => {
    const d = draft()?.document,
      post = d?.posts.find(({ id }) => id === readPostNode(selected)),
      beat = d && beatOf(d, selected),
      what = pointing;
    if (what === "patrol") putPatrol(at);
    else if (beat && what) putCorner(beat, at);
    if (!d || !post || !what || what === "patrol") return ui.invalidate();
    let own = post.round?.stops ?? [firstStop(post)];
    if (what === "door") {
      if (post.round && setRound(post, own, [at.x, at.y])) pointing = undefined;
    } else {
      const old = post.round && what === "move-stop" ? own[stopAt] : undefined,
        here = stopHere(d, post, at),
        st = stationOf(d.planId),
        begin = own[0]!,
        to = st && stopStand(st, here);
      if (st && to && !post.round && "at" in begin) {
        const free = walkableNear(st, deck, begin.at, to);
        if (free) own = [{ ...begin, at: free }];
      }
      const stop = old
        ? {
            ...here,
            minutes: old.minutes,
            ...("at" in here && "at" in old ? { faceDeg: old.faceDeg } : {}),
          }
        : here;
      if (
        setRound(
          post,
          old ? own.map((s) => (s === old ? stop : s)) : [...own, stop],
        )
      ) {
        if (old) pointing = undefined;
        else stopAt = own.length;
      }
    }
    ui.invalidate();
  };
  const firstStop = (post: StationPost): VisitorStop => {
    const minutes = post.trade === "visitor" ? 5 : 1;
    return "seat" in post.place
      ? { seat: post.place.seat, minutes }
      : { at: post.place.at, faceDeg: post.place.faceDeg, minutes };
  };
  const roundTools = (post: StationPost): ToolbarItem[] => {
    if (!draft()) return [];
    const { round } = post,
      point = (
        what: NonNullable<typeof pointing>,
        label: string,
        icon: Parameters<typeof iconPainter>[0],
      ): ToolbarItem => ({
        kind: "toggle",
        ...{ id: `round-${what}`, label, icon: iconPainter(icon) },
        active: pointing === what,
        change: () => {
          pointing = pointing === what ? undefined : what;
          placing = false;
          // Their floor, or a click would be on another one.
          if (pointing) focus(postNode(post.id));
          ui.invalidate();
        },
      });
    const full = (round?.stops.length ?? 1) >= ROUND_LIMITS.stops[1];
    return [
      ...(full
        ? []
        : [point("stop", round ? "Add a stop" : "Give them a round", "route")]),
      ...(round
        ? [
            point("move-stop", `Put stop ${stopAt + 1} somewhere else`, "move"),
            point("door", "Where they come in and leave", "airlock"),
          ]
        : []),
    ];
  };
  const roundGroups = (d: Doc, post: StationPost): PropertyGroup[] => {
    const { round, watches } = post,
      disabled = !draft(),
      change = (run: (p: StationPost) => void) =>
        void edit((m) => {
          const target = m.posts.find((p) => p.id === post.id);
          if (target) run(target);
        }),
      number = (
        id: string,
        label: string,
        value: number,
        [min, max]: readonly [number, number],
        onChange: (n: number) => void,
        unit: string,
        step = 1,
      ) => ({
        ...{ id, label, kind: "number" as const, value, min, max, step, unit },
        ...{ disabled, onChange },
      });
    const watching: PropertyGroup = {
      id: "watches",
      title: "Eyes and ears",
      fields: [
        {
          id: "camera-desk",
          label: "Watches cameras",
          kind: "toggle",
          disabled: disabled || !("seat" in post.place) || !!round,
          value: !!post.cameraDesk,
          onChange: (on: boolean) =>
            change((p) => {
              if (on) p.cameraDesk = true;
              else delete p.cameraDesk;
            }),
        },
        {
          id: "asleep",
          label: "Asleep",
          kind: "toggle",
          disabled: disabled || !("seat" in post.place) || !!round,
          value: !!post.asleep,
          onChange: (on: boolean) =>
            change((p) => {
              if (on) p.asleep = true;
              else delete p.asleep;
            }),
        },
        {
          id: "watches",
          label: "Tells the security",
          kind: "toggle",
          disabled,
          value: !!watches,
          onChange: (on: boolean) =>
            change((p) => {
              if (on) p.watches = { seesM: 14, angleDeg: 120, hearsM: 12 };
              else delete p.watches;
            }),
        },
        ...(watches
          ? [
              number(
                "sees",
                "Sees",
                watches.seesM,
                PEOPLE_WATCH.seesM,
                (seesM) =>
                  change((p) => void (p.watches = { ...watches, seesM })),
                "m",
              ),
              number(
                "angle",
                "View",
                watches.angleDeg,
                PEOPLE_WATCH.angleDeg,
                (angleDeg) =>
                  change((p) => void (p.watches = { ...watches, angleDeg })),
                "°",
                5,
              ),
              number(
                "hears",
                "Hears",
                watches.hearsM,
                PEOPLE_WATCH.hearsM,
                (hearsM) =>
                  change((p) => void (p.watches = { ...watches, hearsM })),
                "m",
              ),
            ]
          : []),
      ],
    };
    if (!round) return [watching];
    const at = Math.min(stopAt, round.stops.length - 1),
      stop = round.stops[at]!,
      st = stationOf(d.planId),
      roomOf = (s: VisitorStop) => {
        const stand = st && stopStand(st, s),
          room = stand && st.roomAt(round.deck, stand[0], stand[1]);
        return nameText(
          st?.plan.rooms.find(({ id }) => id === room?.id)?.name ?? "Nowhere",
        );
      },
      setStop = (part: { minutes?: number; faceDeg?: number }) =>
        change((p) => {
          if (p.round)
            p.round = {
              ...p.round,
              stops: p.round.stops.map((s, i) =>
                i === at ? ({ ...s, ...part } as VisitorStop) : s,
              ),
            };
        }),
      others = d.posts.filter(
        (p) => p.id !== post.id && p.round && p.round.deck === round.deck,
      );
    return [
      {
        id: "round",
        title: "Round",
        fields: [
          {
            id: "round-takes",
            label: "Once round",
            kind: "fact",
            value: `${roundMinutes(round).toFixed(1)} min, ${round.stops.length} stops`,
          },
          ...(doorOf(post)
            ? [
                number(
                  "every",
                  "Back every",
                  round.everyMinutes,
                  ROUND_LIMITS.everyMinutes,
                  (everyMinutes) =>
                    change((p) => {
                      if (p.round) p.round = { ...p.round, everyMinutes };
                    }),
                  "min",
                ),
              ]
            : [
                {
                  id: "every",
                  label: "Back every",
                  kind: "fact" as const,
                  value: "Never leaves",
                },
              ]),
          {
            id: "party",
            label: "Timetable of",
            kind: "choice",
            disabled,
            value: round.party,
            options: [
              { value: post.id, label: "Their own" },
              ...(round.party === post.id
                ? []
                : [{ value: round.party, label: "The group they have" }]),
              ...others
                .filter(({ round: r }) => r!.party !== round.party)
                .map((o) => ({
                  value: o.round!.party,
                  label: `${o.role} (${o.id})`,
                })),
            ],
            onChange: (party: string) =>
              change((p) => {
                if (p.round) p.round = { ...p.round, party };
              }),
          },
          number(
            "behind",
            "Goes later by",
            round.behindS,
            ROUND_LIMITS.behindS,
            (behindS) =>
              change((p) => {
                if (p.round) p.round = { ...p.round, behindS };
              }),
            "s",
          ),
          {
            id: "stop",
            label: "Stop",
            kind: "choice",
            value: String(at),
            options: round.stops.map((s, i) => ({
              value: String(i),
              label: `${i + 1}: ${roomOf(s)}`,
            })),
            onChange: (v: string) => {
              stopAt = Number(v);
              ui.invalidate();
            },
          },
          number(
            "minutes",
            "Stays there",
            stop.minutes,
            ROUND_LIMITS.minutes,
            (minutes) => setStop({ minutes }),
            "min",
            0.5,
          ),
          ...("at" in stop
            ? [
                number(
                  "stop-face",
                  "Looks to",
                  stop.faceDeg,
                  [-180, 180],
                  (faceDeg) => setStop({ faceDeg }),
                  "°",
                  5,
                ),
              ]
            : []),
        ],
      },
      watching,
    ];
  };
  const removeStop = (post: StationPost) => {
    const { round } = post;
    if (!round) return;
    if (round.stops.length <= ROUND_LIMITS.stops[0])
      return void edit((m) => {
        const target = m.posts.find((p) => p.id === post.id);
        if (target) delete target.round;
      });
    if (
      setRound(
        post,
        round.stops.filter((_, i) => i !== stopAt),
      )
    )
      stopAt = Math.max(0, stopAt - 1);
  };

  const movePost = (node: string, to: Place, done: boolean) => {
    const pid = readPostNode(node);
    if (!pid) return;
    const apply = (m: Doc) => {
      const post = m.posts.find((p) => p.id === pid);
      if (post && "at" in post.place)
        post.place = {
          ...post.place,
          at: [Number(to.x.toFixed(2)), Number(to.y.toFixed(2))],
        };
    };
    if (done) return void edit(apply);
    const now = draft();
    if (!now) return;
    preview = JSON.parse(JSON.stringify(now.document)) as Doc;
    apply(preview);
    ui.invalidate();
  };

  const removeSelected = () => {
    const pid = readPostNode(selected),
      bid = readBeatNode(selected);
    if (!pid && !bid) return;
    const before = selected;
    selected = undefined;
    pointing = undefined;
    if (bid) {
      if (!edit((m) => void (m.beats = m.beats.filter((b) => b.id !== bid))))
        selected = before;
      return;
    }
    if (
      !edit((m) => {
        const idx = m.posts.findIndex((p) => p.id === pid);
        if (idx >= 0) m.posts.splice(idx, 1);
        for (const p of m.posts) if (p.mate === pid) delete p.mate;
      })
    )
      selected = before;
  };

  /** Whoever this is, with this list. */
  const profile = (d: Doc, id: string) =>
    npcIn({ id: d.planId, people: peopleForPlan(d) }, npcId(d.planId, id));
  /** A pair from the sourced lists that nobody here has. */
  const freeName = (d: Doc, body: StationPost["bodyType"], keep?: string) => {
    const taken = new Set(
        [...d.posts, ...STATION_SHOPS].map(({ id }) => profile(d, id)?.name),
      ),
      any = (list: readonly string[]) =>
        list[Math.floor(Math.random() * list.length)]!;
    for (let tries = 0; ; tries++) {
      const name = `${keep ?? any(PEOPLE_FIRST_NAMES[body])} ${any(PEOPLE_LAST_NAMES)}`;
      if (!taken.has(name) || tries > 50) return name;
    }
  };
  /** What everybody has, at a post or behind a counter. */
  const lookFields = (
    d: Doc,
    now: {
      name: string;
      bodyType: StationPost["bodyType"];
      hair: StationPost["hair"];
      clothes: string;
      manner: NpcManner;
      reaction?: NpcReaction | undefined;
    },
    change: (part: Omit<StationKeeper, "shopId">) => void,
  ): PropertyGroup["fields"] => {
    const disabled = !draft(),
      [first = "", last = ""] = now.name.split(" "),
      listed = (list: readonly string[], value: string) => [
        ...(list.includes(value) ? [] : [{ value, label: value || "None" }]),
        ...list.map((v) => ({ value: v, label: v })),
      ],
      known = (list: readonly string[], value: string, names: Labels) => [
        // The game has more than this list; what somebody has now stays.
        ...(list.includes(value) ? [] : [{ value, label: "As it is" }]),
        ...list.map((v) => ({ value: v, label: names[v] ?? v })),
      ],
      named = PEOPLE_LAST_NAMES.includes(last);
    return [
      {
        id: "first-name",
        label: "First name",
        kind: "choice",
        disabled,
        value: named ? first : "",
        options: listed(PEOPLE_FIRST_NAMES[now.bodyType], named ? first : ""),
        onChange: (v: string) =>
          v &&
          change({
            name: named ? `${v} ${last}` : freeName(d, now.bodyType, v),
          }),
      },
      {
        id: "last-name",
        label: "Last name",
        kind: "choice",
        disabled,
        value: named ? last : "",
        options: listed(PEOPLE_LAST_NAMES, named ? last : ""),
        onChange: (v: string) =>
          v &&
          change({
            name: `${named ? first : freeName(d, now.bodyType).split(" ")[0]} ${v}`,
          }),
      },
      {
        id: "body",
        label: "Body",
        kind: "choice",
        disabled,
        value: now.bodyType,
        options: PEOPLE_BODY_TYPES.map((b) => ({
          value: b,
          label: b[0]!.toUpperCase() + b.slice(1),
        })),
        onChange: (b: string) =>
          change({ bodyType: b as StationPost["bodyType"] }),
      },
      {
        id: "clothes",
        label: "Clothes",
        kind: "choice",
        disabled,
        value: now.clothes,
        options: known(PEOPLE_CLOTHES, now.clothes, CLOTHES_LABELS),
        onChange: (clothes: string) => change({ clothes }),
      },
      {
        id: "hair-style",
        label: "Hair",
        kind: "choice",
        disabled,
        value: now.hair[0],
        options: known(PEOPLE_HAIR_STYLES, now.hair[0], HAIR_LABELS),
        onChange: (style: string) =>
          change({ hair: [style as `hair.${string}`, now.hair[1]] }),
      },
      {
        id: "hair-colour",
        label: "Hair colour",
        kind: "choice",
        disabled,
        value: now.hair[1],
        options: known(PEOPLE_HAIR_COLOURS, now.hair[1], HAIR_COLOUR_LABELS),
        onChange: (colour: string) => change({ hair: [now.hair[0], colour] }),
      },
      {
        id: "manner",
        label: "Manner",
        kind: "choice",
        disabled,
        value: now.manner,
        options: NPC_MANNERS.map((m) => ({
          value: m,
          label: m[0]!.toUpperCase() + m.slice(1),
        })),
        onChange: (m: string) => change({ manner: m as NpcManner }),
      },
      {
        id: "reaction",
        label: "To players",
        kind: "choice",
        disabled,
        value: now.reaction ?? "",
        options: [
          { value: "", label: "As their manner" },
          ...NPC_REACTIONS.map((r) => ({
            value: r,
            label: r[0]!.toUpperCase() + r.slice(1),
          })),
        ],
        onChange: (r: string) =>
          change({ reaction: (r || undefined) as NpcReaction | undefined }),
      },
    ];
  };
  /** What they say is written in the Stories room. */
  const talksOf = (d: Doc, id: string) =>
    host.talks?.(npcId(d.planId, id)) ?? [];
  const talkGroup = (talks: readonly PersonTalk[]): PropertyGroup => ({
    id: "talk",
    title: "Talk",
    fields: talks.length
      ? talks.map((t) => ({
          id: `${t.kind}-${t.id}`,
          label: TALK_LABELS[t.kind] ?? t.kind,
          kind: "fact" as const,
          value: `${nameText(t.name)}${t.own ? "" : " (everybody here)"}`,
        }))
      : [
          {
            id: "none",
            label: "Conversation",
            kind: "fact" as const,
            value: "Nobody has written one yet",
          },
        ],
  });
  const talkTool = (talks: readonly PersonTalk[]): ToolbarItem[] =>
    talks.length
      ? [
          {
            id: "talk",
            label: "What they say",
            icon: iconPainter("chat"),
            action: () =>
              host.choose(
                "Open which story?",
                talks.map((t) => ({
                  id: `${t.kind}-${t.id}`,
                  label: nameText(t.name),
                  detail: TALK_LABELS[t.kind] ?? t.kind,
                  group: "Stories",
                  icon: iconPainter("chat"),
                  run: t.open,
                })),
              ),
          },
        ]
      : [];
  const nameTool = (run: () => void): ToolbarItem[] =>
    draft()
      ? [
          {
            id: "name",
            label: "Another name from the lists",
            icon: iconPainter("refresh"),
            action: run,
          },
        ]
      : [];

  const postForm = (d: Doc, post: StationPost) => {
    const st = stationOf(d.planId),
      disabled = !draft(),
      change = (run: (p: StationPost) => void) =>
        edit((m) => {
          const target = m.posts.find((p) => p.id === post.id);
          if (target) run(target);
        }),
      placed = st && stationPostPlace(st, post),
      seats = st ? [...allStationSeats(st)] : [],
      decks = st ? [...st.decks.keys()].sort((a, b) => a - b) : [2],
      takenSeats = new Set(
        d.posts
          .filter((p) => p.id !== post.id && "seat" in p.place)
          .map((p) => ("seat" in p.place ? p.place.seat : "")),
      ),
      freeSeats = seats.filter(
        (s) =>
          !takenSeats.has(s.id) ||
          ("seat" in post.place && post.place.seat === s.id),
      );
    const who = profile(d, post.id)!,
      talks = talksOf(d, post.id);
    const groups: PropertyGroup[] = [
      {
        id: "who",
        title: "Who",
        fields: [
          {
            id: "role",
            label: "Role",
            kind: "text",
            max: 60,
            disabled,
            value: post.role,
            onChange: (role: string) => change((p) => void (p.role = role)),
          },
          {
            id: "trade",
            label: "Work",
            kind: "choice",
            disabled,
            value: post.trade,
            options: PEOPLE_TRADES.map((t) => ({
              value: t,
              label: TRADE_LABELS[t],
            })),
            onChange: (trade: string) =>
              change((p) => void (p.trade = trade as StationPost["trade"])),
          },
          ...lookFields(d, { ...post, name: who.name }, (part) =>
            change((p) => void Object.assign(p, part)),
          ),
          {
            id: "mate",
            label: "Chats with",
            kind: "choice",
            disabled,
            value: post.mate ?? "",
            options: [
              { value: "", label: "Nobody" },
              ...d.posts
                .filter((o) => o.id !== post.id)
                .map((o) => ({ value: o.id, label: `${o.role} (${o.id})` })),
            ],
            onChange: (mate: string) =>
              change((p) => {
                if (mate) p.mate = mate;
                else delete p.mate;
              }),
          },
        ],
      },
      {
        id: "place",
        title: "Post",
        fields: post.round
          ? []
          : [
              {
                id: "mode",
                label: "Stands or sits",
                kind: "choice",
                disabled,
                value: "seat" in post.place ? "seat" : "floor",
                options: [
                  { value: "floor", label: "Stands on floor" },
                  ...(freeSeats.length
                    ? [{ value: "seat", label: "Sits on seat" }]
                    : []),
                ],
                onChange: (mode: string) =>
                  change((p) => {
                    if (mode === "seat" && freeSeats[0]) {
                      p.place = { seat: freeSeats[0].id };
                    } else if (mode === "floor") {
                      const s =
                        "seat" in p.place && st
                          ? stationSeat(st, p.place.seat)
                          : undefined;
                      p.place = {
                        deck: s?.deck ?? deck,
                        at: s
                          ? [Number(s.x.toFixed(2)), Number(s.y.toFixed(2))]
                          : [130, 120],
                        faceDeg: s ? Math.round((s.facing * 180) / Math.PI) : 0,
                      };
                    }
                  }),
              },
              ...("seat" in post.place
                ? [
                    {
                      id: "seat",
                      label: "Seat",
                      kind: "choice" as const,
                      disabled,
                      value: post.place.seat,
                      options: freeSeats.map((s) => ({
                        value: s.id,
                        label: `${s.room} (deck ${s.deck}) · ${s.id.split("/").slice(1).join("/")}`,
                      })),
                      onChange: (seat: string) =>
                        change((p) => void (p.place = { seat })),
                    },
                  ]
                : [
                    {
                      id: "deck",
                      label: "Deck",
                      kind: "choice" as const,
                      disabled,
                      value: String(post.place.deck),
                      options: decks.map((n) => ({
                        value: String(n),
                        label: `Deck ${n}`,
                      })),
                      onChange: (v: string) =>
                        change((p) => {
                          if ("at" in p.place)
                            p.place = { ...p.place, deck: Number(v) };
                        }),
                    },
                    {
                      id: "x",
                      label: "X",
                      kind: "number" as const,
                      unit: "m",
                      step: 0.2,
                      disabled,
                      value: post.place.at[0],
                      onChange: (x: number) =>
                        change((p) => {
                          if ("at" in p.place)
                            p.place = { ...p.place, at: [x, p.place.at[1]] };
                        }),
                    },
                    {
                      id: "y",
                      label: "Y",
                      kind: "number" as const,
                      unit: "m",
                      step: 0.2,
                      disabled,
                      value: post.place.at[1],
                      onChange: (y: number) =>
                        change((p) => {
                          if ("at" in p.place)
                            p.place = { ...p.place, at: [p.place.at[0], y] };
                        }),
                    },
                    {
                      id: "face",
                      label: "Facing",
                      kind: "number" as const,
                      unit: "°",
                      min: -180,
                      max: 180,
                      step: 5,
                      disabled,
                      value: post.place.faceDeg,
                      onChange: (faceDeg: number) =>
                        change((p) => {
                          if ("at" in p.place)
                            p.place = { ...p.place, faceDeg };
                        }),
                    },
                  ]),
              ...(placed
                ? [
                    {
                      id: "room",
                      label: "Room",
                      kind: "fact" as const,
                      value:
                        st?.plan.rooms.find((r) => r.id === placed.room)
                          ?.name ?? placed.room,
                    },
                  ]
                : []),
            ],
      },
    ];
    if (post.round) groups.pop();
    groups.push(...roundGroups(d, post), talkGroup(talks));
    const fig = toFigureArgs(who.look);
    return {
      title: nameText(who.name),
      detail: `${nameText(post.role)}${draft() ? " · Draft" : ""}`,
      icon: "user" as const,
      close: () => select(undefined),
      portrait: (r: Rect) => figure.draw(r, fig.items, fig.cosmetics),
      tools: [
        {
          id: "focus",
          label: "Show",
          text: true,
          icon: iconPainter("target-lock"),
          action: () => focus(postNode(post.id)),
        },
        ...nameTool(() =>
          change((p) => void (p.name = freeName(d, post.bodyType))),
        ),
        ...talkTool(talks),
        ...roundTools(post),
        ...(draft() && post.round
          ? [
              {
                id: "remove-stop",
                label:
                  post.round.stops.length > ROUND_LIMITS.stops[0]
                    ? `Leave out stop ${stopAt + 1}`
                    : "Stay at one place",
                icon: iconPainter("remove"),
                action: () => removeStop(post),
              },
            ]
          : []),
        ...(draft()
          ? [
              {
                id: "remove",
                label: "Remove",
                danger: true,
                icon: iconPainter("trash"),
                action: removeSelected,
              },
            ]
          : []),
      ],
      groups,
    };
  };

  /** The stations of this plan in the world, and the one that is looked at. */
  const inWorld = () => {
    const d = doc(),
      here = shops?.stations.filter((s) => s.planId === d?.planId) ?? [];
    return { here, station: here.find((s) => s.id === shopsAt) ?? here[0] };
  };
  const stationField = (): PropertyGroup["fields"][number] => {
    const { here, station } = inWorld();
    return here.length > 1
      ? {
          id: "station",
          label: "Station",
          kind: "choice",
          value: station!.id,
          options: here.map((s) => ({ value: s.id, label: nameText(s.name) })),
          onChange: (id: string) => {
            shopsAt = id;
            ui.invalidate();
          },
        }
      : {
          id: "station",
          label: "Station",
          kind: "fact",
          value: nameText(station?.name ?? "None in the world"),
        };
  };
  /** The ships that come when pirates threaten somebody near the station. */
  const patrolForm = () => {
    const { station } = inWorld(),
      { live } = host;
    if (!station) return undefined;
    const { on, ships, most, flying } = station.patrol,
      ask = (part: { on?: boolean; ships?: number }, title: string) =>
        live?.(
          { do: "patrol", id: station.id, on, ships, ...part },
          title,
          "Change it",
        );
    return {
      title: "PATROL SHIPS",
      detail: "Against pirates nearby",
      icon: "ship" as const,
      close: () => select(undefined),
      tools: [],
      groups: [
        {
          id: "now",
          title: "In the world now",
          fields: [
            stationField(),
            {
              id: "patrol",
              label: "Sends them",
              kind: "toggle",
              disabled: !live,
              value: on,
              onChange: (next: boolean) =>
                ask(
                  { on: next },
                  `${next ? "Send" : "No more"} patrol ships from ${nameText(station.name)}?`,
                ),
            },
            {
              id: "ready",
              label: "Ready",
              kind: "number",
              ...{ min: 0, max: most, step: 1 },
              disabled: !live,
              value: ships,
              onChange: (n: number) => {
                const next = Math.round(n);
                if (next !== ships)
                  ask(
                    { ships: next },
                    `${next} ship${next === 1 ? "" : "s"} ready at ${nameText(station.name)}?`,
                  );
              },
            },
            {
              id: "out",
              label: "Out there",
              kind: "fact",
              value:
                flying.map((stage) => PATROL_LABELS[stage]).join(", ") ||
                "None",
            },
          ],
        },
      ] satisfies PropertyGroup[],
    };
  };
  /** What the shop has on a station in the world. Every change is tried out and asked first. */
  const shopNow = (shopId: string): PropertyGroup | undefined => {
    const { station } = inWorld(),
      shop = station?.shops.find((s) => s.id === shopId),
      name = nameText(
        (shopId === PUMP_ID
          ? stationPump("")
          : STATION_SHOPS.find((s) => s.id === shopId)
        )?.name ?? "",
      );
    if (!station || !shop) return undefined;
    const { live } = host,
      disabled = !live,
      wareOf = (s: (typeof shop.shelves)[number]) =>
        `${s.definitionId} ${s.quality}`,
      wareName = (s: (typeof shop.shelves)[number]) =>
        `${s.definitionId === SHIP_FUEL_ID ? "Litres of fuel" : nameText(inventoryDefinition(s.definitionId).name)}${s.quality === "common" ? "" : ` (${s.quality})`}`,
      shelf =
        shop.shelves.find((s) => wareOf(s) === shelfAt) ?? shop.shelves[0];
    return {
      id: "now",
      title: "In the world now",
      fields: [
        stationField(),
        ...(shop.open === undefined
          ? []
          : [
              {
                id: "open",
                label: "Open",
                kind: "toggle" as const,
                disabled,
                value: shop.open,
                onChange: (open: boolean) =>
                  live?.(
                    { do: "shop", id: station.id, shopId, open },
                    `${open ? "Open" : "Shut"} ${name}?`,
                    open ? "Open it" : "Shut it",
                  ),
              },
            ]),
        ...(shelf
          ? [
              {
                id: "shelf",
                label: "Shelf",
                kind: "choice" as const,
                value: wareOf(shelf),
                options: shop.shelves.map((s) => ({
                  value: wareOf(s),
                  label: `${wareName(s)}: ${s.quantity} of ${s.full}`,
                })),
                onChange: (ware: string) => {
                  shelfAt = ware;
                  ui.invalidate();
                },
              },
              {
                id: "stock",
                label: "On the shelf",
                kind: "number" as const,
                ...{ min: 0, max: shelf.most, step: 1 },
                disabled,
                value: shelf.quantity,
                onChange: (n: number) => {
                  const quantity = Math.round(n);
                  if (quantity !== shelf.quantity)
                    live?.(
                      {
                        do: "stock",
                        ...{ id: station.id, shopId, quantity },
                        definitionId: shelf.definitionId,
                        quality: shelf.quality,
                      },
                      `${quantity} of ${wareName(shelf)} in ${name}?`,
                      "Change the shelf",
                    );
                },
              },
            ]
          : []),
      ],
    };
  };
  /** The pumps at the berths: a tank, and nobody behind a counter. */
  const pumpForm = (now: PropertyGroup) => ({
    title: nameText(stationPump("").name),
    detail: "One tank for all berths",
    icon: "fuel" as const,
    close: () => select(undefined),
    tools: [],
    groups: [now],
  });
  const shopForm = (d: Doc, shopId: string) => {
    const shop = STATION_SHOPS.find((s) => s.id === shopId),
      who = shop && profile(d, shop.id);
    if (!shop || !who) return undefined;
    const own = d.keepers.find((k) => k.shopId === shopId),
      change = (part: Omit<StationKeeper, "shopId">) =>
        edit((m) => {
          m.keepers = [
            ...m.keepers.filter((k) => k.shopId !== shopId),
            { ...own, ...part, shopId },
          ];
        }),
      talks = talksOf(d, shop.id),
      now = shopNow(shopId),
      fig = toFigureArgs(who.look);
    return {
      title: nameText(who.name),
      detail: `${nameText(who.role)}, ${nameText(shop.name)}${draft() ? " · Draft" : ""}`,
      icon: "store" as const,
      close: () => select(undefined),
      portrait: (r: Rect) => figure.draw(r, fig.items, fig.cosmetics),
      tools: [
        {
          id: "focus",
          label: "Show",
          text: true,
          icon: iconPainter("target-lock"),
          action: () => focus(shopNode(shop.id)),
        },
        ...nameTool(() => change({ name: freeName(d, who.look.bodyType) })),
        ...talkTool(talks),
        ...(draft() && own
          ? [
              {
                id: "plain",
                label: "As they ship with the game",
                icon: iconPainter("undo"),
                action: () =>
                  void edit((m) => {
                    m.keepers = m.keepers.filter((k) => k.shopId !== shopId);
                  }),
              },
            ]
          : []),
      ],
      groups: [
        {
          id: "who",
          title: "Who",
          fields: lookFields(
            d,
            {
              name: who.name,
              bodyType: who.look.bodyType,
              hair: [who.look.hairStyle, who.look.hair],
              clothes: who.outfit,
              manner: who.manner,
              reaction: who.reaction,
            },
            change,
          ),
        },
        talkGroup(talks),
        ...(now ? [now] : []),
        {
          id: "shop",
          title: "Shop",
          fields: [
            {
              id: "room",
              label: "Place",
              kind: "fact" as const,
              value: shopPlaceLabel(shop.place),
            },
            {
              id: "fitout",
              label: "Fitout",
              kind: "fact" as const,
              value: shop.fitout,
            },
          ],
        },
      ] satisfies PropertyGroup[],
    };
  };

  // ------------------------------------------------------------ publishing
  const publication = (now: DraftDetail<Doc>) => {
    const revision =
        list?.designs.find((d) => d.id === now.document.planId)?.revision ?? 0,
      next = Math.max(revision, DEVELOPER_STATION_REVISION_BASE) + 1,
      station = stationOf(now.document.planId),
      problems = now.problems.length
        ? now.problems
        : station
          ? peopleProblems(now.document, station)
          : [],
      wrong = problems.filter(({ severity }) => severity !== "warning"),
      lines = diffs();
    return {
      next,
      plan: {
        lines: [
          `Writes ${formatStationRevision(next)} of ${nameText(now.document.name)}, with the newest published layout and these people`,
          ...lines.slice(0, 8),
          ...(lines.length > 8
            ? [`…and ${lines.length - 8} more changes`]
            : []),
        ],
        warnings: problems
          .filter(({ severity }) => severity === "warning")
          .map(({ text }) => text),
        blocked: waiting
          ? "The last step is still being saved"
          : wrong.length
            ? wrong[0]!.text
            : lines.length
              ? undefined
              : "These are the people that were published last",
      },
    };
  };
  const bringTo = (planId: string, revision: number) =>
    bringStation(host, shops?.stations, planId, revision);
  /** A station in the world does not have the people yet that were published last. */
  const behind = (planId: string) =>
    stationsBehind(
      host,
      shops?.stations,
      planId,
      list?.designs.find((d) => d.id === planId)?.revision ?? 0,
    );
  const publish = async () => {
    const now = draft();
    if (!now || publishing) return;
    const { next } = publication(now),
      { planId } = now.document;
    publishing = true;
    ui.invalidate();
    const ok = await send(now.id, { do: "publish" }, "It was not published");
    publishing = false;
    if (ok) {
      review.close();
      await readList();
      await Promise.all([show(now.id), readShops()]);
      const known = shops?.stations.some((s) => s.planId === planId);
      toasts.push({
        ...{ id: "said", duration: 12000, tone: "success", icon: "check" },
        title: `${formatStationRevision(next)} is published`,
        detail: "No station has changed yet",
        ...(host.live && known
          ? {
              action: {
                label: "Bring it to a station",
                run: () => bringTo(planId, next),
              },
            }
          : {}),
      });
    }
    ui.invalidate();
  };

  const step = (what: "undo" | "redo") => {
    const now = draft();
    if (!now) return undefined;
    const last =
      what === "undo"
        ? now.steps.filter((s) => !s.undone).at(-1)
        : now.steps.find((s) => s.undone);
    return (
      last && {
        label: last.words,
        run: () => {
          if (!waiting) void send(now.id, { do: what }, "It was not done");
        },
      }
    );
  };

  const diffs = () =>
    open && live
      ? peopleDifference(
          live.document,
          open.document,
          stationOf(open.document.planId)?.plan,
        )
      : [];

  return {
    any: () => host.may(),
    /** `at`: the draft to show, or `post:plan:id` for somebody on a station of that plan,
     * or `room:plan:id` to put one more in that room. */
    open(at?: string) {
      if (!host.may()) return;
      void readShops();
      const [what, planId, id] = at?.split(":") ?? [];
      if ((what === "post" || what === "room") && planId && id)
        void (async () => {
          await readList();
          const mine = list?.drafts.find(
            (d) => !d.dropped && (d.from || planId) === planId,
          );
          await show(mine?.id ?? liveDraftId("people", planId));
          if (what === "room") return void addIn(planId, id);
          if (!doc()?.posts.some((p) => p.id === id)) return;
          select(postNode(id));
          focus(postNode(id));
        })();
      else if (at) void show(at);
      else if (open) void show(open.id);
      else void start();
    },
    rest() {
      placing = false;
      pointing = undefined;
      figure.release();
    },
    refresh() {
      if (!open) return;
      if (!waiting) void show(open.id);
      void readShops();
    },
    close() {
      closed = true;
      figure.release();
    },
    steps: () => ({ undo: step("undo"), redo: step("redo") }),
    stop() {
      if (placing) placing = false;
      else if (pointing) pointing = undefined;
      else if (selected) select(undefined);
      else return false;
      ui.invalidate();
      return true;
    },
    key(e: KeyboardEvent) {
      if (
        (e.code === "Delete" || e.code === "Backspace") &&
        draft() &&
        (readPostNode(selected) || readBeatNode(selected))
      ) {
        removeSelected();
        return true;
      }
      if (e.code === "KeyF") {
        focus(selected ?? "");
        return true;
      }
      return false;
    },
    commands: (): PaletteCommand[] => {
      const d = doc();
      if (!d) return [];
      return [
        ...d.posts.map((p) => ({
          id: postNode(p.id),
          label: nameText(profile(d, p.id)?.name ?? p.role),
          detail: nameText(p.role),
          group: "People",
          icon: iconPainter("user"),
          run: () => {
            select(postNode(p.id));
            focus(postNode(p.id));
          },
        })),
        ...STATION_SHOPS.map((s) => ({
          id: shopNode(s.id),
          label: nameText(s.name),
          detail: "Shop counter",
          group: "People",
          icon: iconPainter("store"),
          run: () => {
            select(shopNode(s.id));
            focus(shopNode(s.id));
          },
        })),
        ...d.beats.map((b) => ({
          id: beatNode(b.id),
          label: beatLabel(d, b),
          detail: "Drones",
          group: "People",
          icon: iconPainter("shield"),
          run: () => {
            select(beatNode(b.id));
            focus(beatNode(b.id));
          },
        })),
      ];
    },
    badge: (): Pick<DeveloperBarProps, "world" | "access"> =>
      draft()
        ? {
            world: { label: "DRAFT", tone: "warning" },
            access: "Nobody else sees it",
          }
        : {
            world: { label: "PUBLISHED", tone: "accent" },
            access: "Read-only · draft to edit",
          },
    status: (): StatusItem[] => {
      const now = draft();
      if (!now) return [];
      const n = diffs().length;
      return [
        waiting
          ? { id: "draft", label: "Draft", value: "saving" }
          : { id: "draft", label: "Draft", value: "saved", tone: "success" },
        {
          id: "differs",
          label: "Against the station",
          value: n ? `${n} difference${n === 1 ? "" : "s"}` : "the same",
        },
      ];
    },
    draw(r: Rect) {
      const d = doc(),
        now = draft(),
        st = d ? stationOf(d.planId) : undefined,
        decks = st ? [...st.decks.keys()].sort((a, b) => a - b) : [];

      let floor: Parameters<typeof view.draw>[1]["floor"];
      if (d && st) {
        const { rooms, bounds } = floorRooms(st, deck);
        const people: PeopleFloorPerson[] = [];
        const byPostId = new Map<string, Place>();
        for (const post of d.posts) {
          const placed = stationPostPlace(st, post);
          if (!placed || placed.deck !== deck) continue;
          byPostId.set(post.id, placed);
          people.push({
            id: postNode(post.id),
            name: post.role,
            icon: "user",
            color:
              post.trade === "watch"
                ? "#4fd1c5"
                : post.trade === "dock"
                  ? "#d4a660"
                  : "#a987e0",
            x: placed.x,
            y: placed.y,
            facing: placed.facing,
            seated: placed.seated,
            draggable: !!now && !placed.seated && !post.round,
            senses:
              post.watches && (postNode(post.id) === selected || !selected)
                ? {
                    ...post.watches,
                    halfAngle: (post.watches.angleDeg * Math.PI) / 360,
                  }
                : undefined,
          });
        }
        for (const shop of STATION_SHOPS) {
          const at = shopSpot(st, shop.place);
          if (!at || at.deck !== deck) continue;
          people.push({
            id: shopNode(shop.id),
            name: shop.name,
            icon: "store",
            color: "#7fd07a",
            x: at.x,
            y: at.y,
            facing: 0,
            draggable: false,
          });
        }
        for (const beat of d.beats) {
          const [first] = beat.deck === deck ? cornersOf(st, beat) : [];
          // The numbers of its corners show where the chosen one is.
          if (first && beatNode(beat.id) !== selected)
            people.push({
              id: beatNode(beat.id),
              name: beatLabel(d, beat),
              icon: "shield",
              color: "#e07a6a",
              ...first,
              facing: 0,
              draggable: false,
            });
        }
        const links: PeopleFloorLink[] = [];
        const linked = new Set<string>();
        for (const post of d.posts) {
          if (!post.mate) continue;
          const pair = [post.id, post.mate].sort().join(":");
          if (linked.has(pair)) continue;
          const a = byPostId.get(post.id),
            b = byPostId.get(post.mate);
          if (a && b) {
            linked.add(pair);
            links.push({ id: `mate:${pair}`, from: a, to: b });
          }
        }
        const goes = d.posts.find((p) => postNode(p.id) === selected)?.round;
        let round: PeopleFloorRound | undefined;
        if (goes?.deck === deck)
          round = {
            ways: goes.ways.map((way) => way.map(([x, y]) => ({ x, y }))),
            stops: goes.stops.flatMap((stop, i) => {
              const at = stopStand(st, stop);
              return at ? [{ x: at[0], y: at[1], label: `${i + 1}` }] : [];
            }),
            at: stopAt,
            choose: (i) => {
              stopAt = i;
              ui.invalidate();
            },
          };
        const flies = beatOf(d, selected);
        if (flies?.deck === deck) {
          const corners = cornersOf(st, flies);
          round = {
            ways: corners.map((at, i) => [
              at,
              corners[(i + 1) % corners.length]!,
            ]),
            stops: corners.map((at, i) => ({ ...at, label: `${i + 1}` })),
            at: Math.min(stopAt, corners.length - 1),
            choose: (i) => {
              stopAt = i;
              ui.invalidate();
            },
          };
        }
        floor = { bounds, rooms, people, links, round };
        if (!fitted) {
          fitted = true;
          view.fit();
        }
      }

      const pumpNow = shopNow(PUMP_ID),
        patrolNow = inWorld().station?.patrol;
      const nodes: TreeItem[] = d
        ? [
            {
              id: "shops",
              label: "Shops and counters",
              icon: iconPainter("store"),
              children: [
                ...STATION_SHOPS.map((s) => ({
                  id: shopNode(s.id),
                  label: nameText(s.name),
                  detail: nameText(profile(d, s.id)?.name ?? ""),
                  icon: iconPainter("store"),
                })),
                ...(pumpNow
                  ? [
                      {
                        id: shopNode(PUMP_ID),
                        label: nameText(stationPump("").name),
                        detail: "At the berths",
                        icon: iconPainter("fuel"),
                      },
                    ]
                  : []),
              ],
            },
            {
              id: "guards",
              label: "Guards and dock",
              icon: iconPainter("shield"),
              children: d.posts
                .filter((p) => p.trade === "watch" || p.trade === "dock")
                .map((p) => ({
                  id: postNode(p.id),
                  label: nameText(profile(d, p.id)?.name ?? p.role),
                  detail: nameText(p.role),
                  icon: iconPainter("user"),
                })),
            },
            {
              id: "drones",
              label: "Drones and patrol ships",
              icon: iconPainter("shield"),
              children: [
                ...d.beats.map((b) => ({
                  id: beatNode(b.id),
                  label: beatLabel(d, b),
                  detail: `${b.drones.length} drones, level ${b.level}`,
                  icon: iconPainter("shield"),
                })),
                ...(patrolNow
                  ? [
                      {
                        id: PATROL_NODE,
                        label: "PATROL SHIPS",
                        detail: patrolNow.on
                          ? `${patrolNow.ships} ready`
                          : "Off",
                        icon: iconPainter("ship"),
                      },
                    ]
                  : []),
              ],
            },
            {
              id: "visitors",
              label: "Visitors",
              icon: iconPainter("users"),
              children: d.posts
                .filter((p) => p.trade === "visitor")
                .map((p) => ({
                  id: postNode(p.id),
                  label: nameText(profile(d, p.id)?.name ?? p.role),
                  detail: p.round
                    ? `${p.round.stops.length} stops`
                    : "seat" in p.place
                      ? "Seated"
                      : "Standing",
                  icon: iconPainter("user"),
                })),
            },
          ]
        : [];

      const tools: ToolbarItem[] = [
        {
          id: "open",
          label: "Drafts",
          text: true,
          icon: iconPainter("folder"),
          action: chooseDraft,
        },
        ...(decks.length > 1
          ? [
              {
                kind: "group" as const,
                id: "deck",
                label: "Deck",
                value: `deck-${deck}`,
                change: (v: string) => {
                  deck = Number(v.replace("deck-", ""));
                  ui.invalidate();
                },
                items: decks.map((n) => ({
                  id: `deck-${n}`,
                  label: `Deck ${n}`,
                  text: true,
                })),
              },
            ]
          : []),
        ...(now
          ? [
              {
                kind: "toggle" as const,
                id: "new-post",
                label: "Place on floor",
                icon: iconPainter("add"),
                active: placing,
                change: () => {
                  placing = !placing;
                  pointing = undefined;
                  ui.invalidate();
                },
              },
              {
                kind: "toggle" as const,
                id: "new-patrol",
                label: "New patrol of drones",
                icon: iconPainter("shield"),
                active: pointing === "patrol",
                change: () => {
                  pointing = pointing === "patrol" ? undefined : "patrol";
                  placing = false;
                  ui.invalidate();
                },
              },
              {
                id: "publish",
                label: "Publish…",
                text: true,
                icon: iconPainter("upload"),
                action: () => review.open(),
              },
              ...(behind(now.document.planId)
                ? [
                    {
                      id: "bring",
                      label: "Bring the published ones to a station…",
                      icon: iconPainter("station"),
                      action: () =>
                        bringTo(now.document.planId, publication(now).next - 1),
                    },
                  ]
                : []),
              {
                id: "rename",
                label: "Rename the draft",
                icon: iconPainter("edit"),
                action: () => {
                  renaming = now.name;
                  naming.open();
                },
              },
            ]
          : open
            ? [
                {
                  id: "draft",
                  label: "Make a draft",
                  text: true,
                  icon: iconPainter("add"),
                  action: () => void draftOfLive(),
                },
              ]
            : []),
        {
          id: "save",
          label: "Save posts as a file",
          icon: iconPainter("download"),
          action: () => {
            if (!open) return;
            const { planId } = open.document,
              text = `${JSON.stringify(open.document, null, 2)}\n`;
            void (async () => files.save(`${planId}-posts.json`, text))().catch(
              (error) => {
                if (!wasClosed(error)) say("The file was not saved", error);
              },
            );
          },
        },
        ...(now
          ? [
              {
                id: "drop",
                label: "Remove the draft",
                danger: true,
                icon: iconPainter("trash"),
                action: drop,
              },
            ]
          : []),
      ];

      const selectedPostId = readPostNode(selected),
        selectedShopId = readShopNode(selected),
        selectedPost =
          d && selectedPostId
            ? d.posts.find((p) => p.id === selectedPostId)
            : undefined,
        selectedBeat = d && beatOf(d, selected);
      const nDiff = diffs().length;

      view.draw(r, {
        outliner: {
          title: "People",
          icon: "users",
          nodes,
          total:
            (d ? d.posts.length + d.beats.length : 0) +
            STATION_SHOPS.length +
            (pumpNow ? 1 : 0) +
            (patrolNow ? 1 : 0),
          selected,
          select,
          goTo: (node) => {
            select(node);
            focus(node);
          },
        },
        add: now
          ? {
              label: "New person",
              run: () => {
                placing = !placing;
                pointing = undefined;
                ui.invalidate();
              },
            }
          : undefined,
        tools,
        title: nameText(now?.name ?? d?.name ?? "People"),
        detail: !open
          ? ""
          : !now
            ? `Deck ${deck} · as published`
            : nDiff
              ? `Deck ${deck} · ${nDiff} difference${nDiff === 1 ? "" : "s"}`
              : `Deck ${deck} · as published`,
        floor,
        status: trouble
          ? {
              kind: "error",
              title: "The people list cannot be read",
              detail: trouble,
            }
          : { kind: "loading", label: "Reading people" },
        selected,
        select,
        move: now ? movePost : undefined,
        placing: placing
          ? {
              label: `Click on a room floor (deck ${deck}) to place a new person. Esc stops`,
              put: putNew,
            }
          : pointing
            ? {
                label: `${
                  pointing === "patrol"
                    ? "Click on the floor of the room that the new patrol looks after"
                    : selectedBeat
                      ? pointing === "stop"
                        ? `Click where they fly after corner ${stopAt + 1}`
                        : `Click where corner ${stopAt + 1} goes`
                      : pointing === "door"
                        ? "Click where they come in and leave"
                        : pointing === "stop"
                          ? "Click where they go next: a seat, or the floor"
                          : `Click where stop ${stopAt + 1} goes: a seat, or the floor`
                } (deck ${deck}). Esc stops`,
                put: putStop,
              }
            : undefined,
        form:
          selectedPost && d
            ? postForm(d, selectedPost)
            : selectedBeat && d
              ? beatForm(d, selectedBeat)
              : selected === PATROL_NODE
                ? patrolForm()
                : selectedShopId
                  ? selectedShopId === PUMP_ID
                    ? pumpNow && pumpForm(pumpNow)
                    : d && shopForm(d, selectedShopId)
                  : undefined,
      });

      if (renaming !== undefined)
        naming.draw({
          title: "What is this draft called?",
          value: renaming,
          max: 40,
          acceptLabel: "Rename",
          change: (v) => {
            renaming = v;
            ui.invalidate();
          },
          accept: () => {
            const name = renaming?.trim();
            if (now && name && name !== now.name)
              void send(
                now.id,
                { do: "rename", name },
                "The name was not saved",
              );
          },
          closed: () => {},
        });
      if (now) {
        const { plan, next } = publication(now);
        review.draw({
          title: `Publish the people of ${nameText(now.document.name)}`,
          note: "This writes a new revision. No station in the world changes.",
          plan,
          acceptLabel: `Publish ${formatStationRevision(next)}`,
          pending: publishing,
          accept: () => void publish(),
          again: () => ui.invalidate(),
          closed: () => ui.invalidate(),
        });
      }
      toasts.draw(r);
    },
  };
}
export type PeopleRoom = ReturnType<typeof createPeopleRoom>;
