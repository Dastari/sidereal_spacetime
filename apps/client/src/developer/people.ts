/**
 * The People room of developer mode (#876, #877): edits station posts (`StationPost`)
 * on the real station floor plan, with live 3D crew portraits, floor dragging,
 * seat picking, undo/redo, and JSON file export/import.
 *
 * Follows `attachments/developer-mode/people.webp`. Features shown in that sheet
 * that do not exist in the data model yet (multi-stop timed routines, per-person
 * sight/hearing cones, per-post faction/conversation/reactions bindings, and live
 * station NPC republishing) are intentionally left out until backed by data.
 */
import { createCrewFigure } from "@sidereal/canvas-ui/crew-figure";
import {
  createDeveloperNameDialog,
  createDeveloperPeople,
  type DeveloperBarProps,
  type PeopleFloorLink,
  type PeopleFloorPerson,
  type PeopleFloorRoom,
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
import { NPC_MANNERS, type NpcManner } from "@sidereal/content/npcs";
import {
  KEYSTONE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import type { StationPost } from "@sidereal/content/station-posts";
import {
  postLook,
  shopKeeperLook,
  type NpcLook,
} from "@sidereal/content/station-shop-keepers";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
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
  peopleCommands,
  peopleDifference,
  type PeopleCommand,
  type StationPeopleDocument,
} from "@sidereal/sim/people-draft";
import { stationPostPlace } from "@sidereal/sim/station-posts";
import { allStationSeats, stationSeat } from "@sidereal/sim/station-seats";
import {
  stationStructure,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type { DraftCalls, SystemFiles } from "./systems";

type Ui = Parameters<typeof createDeveloperPeople>[0];
type Rect = { x: number; y: number; w: number; h: number };
type Place = { readonly x: number; readonly y: number };
type Doc = StationPeopleDocument;

export interface PeopleHost {
  readonly ask: <T>(
    question: (calls: DraftCalls) => Promise<string>,
  ) => Promise<T | undefined>;
  readonly may: () => boolean;
  readonly choose: (
    placeholder: string,
    items: readonly PaletteCommand[],
  ) => void;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly files?: SystemFiles;
}

const KEPT = "sidereal.developer.people.v1";
const FILE_MOST = 300_000;
const PLANS: readonly StationPlan[] = [KEYSTONE_PLAN];
const compiledCache = new Map<string, CompiledStation>();
function stationOf(planId: string): CompiledStation | undefined {
  let c = compiledCache.get(planId);
  if (!c) {
    const plan = PLANS.find((p) => p.id === planId);
    if (!plan) return undefined;
    c = stationStructure(plan.id, plan.revision);
    if (c) compiledCache.set(planId, c);
  }
  return c;
}
const words = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^(SenderError|Error): /,
    "",
  );
const browserFiles: SystemFiles = {
  save(name, text) {
    const url = URL.createObjectURL(
        new Blob([text], { type: "application/json" }),
      ),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  pick: () =>
    new Promise((found) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json,application/json";
      input.addEventListener("cancel", () => found(undefined));
      input.addEventListener("change", () => {
        const [file] = input.files ?? [];
        if (!file) found(undefined);
        else if (file.size > FILE_MOST) found("");
        else void file.text().then(found, () => found(""));
      });
      input.click();
    }),
};

const CLOTHES_LABELS: Readonly<Record<string, string>> = {
  "wardrobe-study-clothing-civilian": "Civilian",
  "wardrobe-study-clothing-civilian_f": "Civilian (fitted)",
  "wardrobe-study-clothing-engineer": "Engineer",
  "wardrobe-study-clothing-mechanic": "Mechanic",
  "wardrobe-study-clothing-scientist": "Scientist",
  "wardrobe-study-clothing-security": "Security",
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
      appearance: () => ({
        bodyType: look.bodyType,
        skin: look.skin,
        hair: look.hair,
        hairStyle: look.hairStyle,
      }),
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
    toasts = createToasts(ui, "developer-people-toast"),
    figure = createCrewFigure(ui, "developer-people-figure"),
    files = host.files ?? browserFiles;
  let list: DraftList | undefined,
    open: DraftDetail<Doc> | undefined,
    live: DraftDetail<Doc> | undefined,
    trouble = "",
    selected: string | undefined,
    preview: Doc | undefined,
    placing = false,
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
        known = list?.designs.some((d) => d.id === planId);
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
  const draftOfLive = () => {
    if (!open) return;
    const { name } = open.document,
      n = (list?.drafts ?? []).filter((d) => d.name.startsWith(name)).length;
    void newDraft(
      { design: open.document.planId },
      `${name}, draft ${n + 1}`.slice(-40),
    );
  };
  const readFile = async () => {
    const text = await files.pick();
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
    if (node && !readPostNode(node) && !readShopNode(node)) return;
    selected = node;
    const d = doc(),
      st = d && stationOf(d.planId);
    if (d && st && node) {
      const pid = readPostNode(node);
      if (pid) {
        const post = d.posts.find((p) => p.id === pid);
        const placed = post && stationPostPlace(st, post);
        if (placed) deck = placed.deck;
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
    const pid = readPostNode(selected);
    if (!pid) return;
    const before = selected;
    selected = undefined;
    if (
      !edit((m) => {
        const idx = m.posts.findIndex((p) => p.id === pid);
        if (idx >= 0) m.posts.splice(idx, 1);
        for (const p of m.posts) if (p.mate === pid) delete p.mate;
      })
    )
      selected = before;
  };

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
          {
            id: "body",
            label: "Body",
            kind: "choice",
            disabled,
            value: post.bodyType,
            options: PEOPLE_BODY_TYPES.map((b) => ({
              value: b,
              label: b[0]!.toUpperCase() + b.slice(1),
            })),
            onChange: (b: string) =>
              change((p) => void (p.bodyType = b as StationPost["bodyType"])),
          },
          {
            id: "clothes",
            label: "Clothes",
            kind: "choice",
            disabled,
            value: post.clothes,
            options: PEOPLE_CLOTHES.map((c) => ({
              value: c,
              label: CLOTHES_LABELS[c] ?? c,
            })),
            onChange: (c: string) => change((p) => void (p.clothes = c)),
          },
          {
            id: "hair-style",
            label: "Hair",
            kind: "choice",
            disabled,
            value: post.hair[0],
            options: PEOPLE_HAIR_STYLES.map((h) => ({
              value: h,
              label: HAIR_LABELS[h] ?? h,
            })),
            onChange: (style: string) =>
              change(
                (p) => void (p.hair = [style as `hair.${string}`, p.hair[1]]),
              ),
          },
          {
            id: "hair-colour",
            label: "Hair colour",
            kind: "choice",
            disabled,
            value: post.hair[1],
            options: PEOPLE_HAIR_COLOURS.map((c) => ({
              value: c,
              label: HAIR_COLOUR_LABELS[c] ?? c,
            })),
            onChange: (colour: string) =>
              change((p) => void (p.hair = [p.hair[0], colour])),
          },
          {
            id: "manner",
            label: "Manner",
            kind: "choice",
            disabled,
            value: post.manner,
            options: NPC_MANNERS.map((m) => ({
              value: m,
              label: m[0]!.toUpperCase() + m.slice(1),
            })),
            onChange: (m: string) =>
              change((p) => void (p.manner = m as NpcManner)),
          },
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
        fields: [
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
                      if ("at" in p.place) p.place = { ...p.place, faceDeg };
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
                    st?.plan.rooms.find((r) => r.id === placed.room)?.name ??
                    placed.room,
                },
              ]
            : []),
        ],
      },
    ];
    const fig = toFigureArgs(postLook(post));
    return {
      title: nameText(post.role),
      detail: draft()
        ? `${TRADE_LABELS[post.trade]} · Draft`
        : TRADE_LABELS[post.trade],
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

  const shopForm = (shopId: string) => {
    const shop = STATION_SHOPS.find((s) => s.id === shopId);
    if (!shop) return undefined;
    const fig = toFigureArgs(shopKeeperLook(shop.id, shop.fitout));
    return {
      title: nameText(shop.name),
      detail: "Shop counter (read-only)",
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
      ],
      groups: [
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
            {
              id: "note",
              label: "Editing",
              kind: "fact" as const,
              value: "Defined by station-shops.ts",
            },
          ],
        },
      ],
    };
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
    open && live ? peopleDifference(live.document, open.document) : [];

  return {
    any: () => host.may(),
    open() {
      if (!host.may()) return;
      if (open) void show(open.id);
      else void start();
    },
    rest() {
      placing = false;
      figure.release();
    },
    refresh() {
      if (open && !waiting) void show(open.id);
    },
    close() {
      closed = true;
      figure.release();
    },
    steps: () => ({ undo: step("undo"), redo: step("redo") }),
    stop() {
      if (placing) placing = false;
      else if (selected) select(undefined);
      else return false;
      ui.invalidate();
      return true;
    },
    key(e: KeyboardEvent) {
      if (
        (e.code === "Delete" || e.code === "Backspace") &&
        draft() &&
        readPostNode(selected)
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
          label: nameText(p.role),
          detail: TRADE_LABELS[p.trade],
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
      ];
    },
    badge: (): Pick<DeveloperBarProps, "world" | "access"> =>
      draft()
        ? {
            world: { label: "DRAFT", tone: "warning" },
            access: "Nobody else sees it",
          }
        : {
            world: { label: "LIVE POSTS", tone: "danger" },
            access: "To look at. Make a draft to change it",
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
            draggable: !!now && !placed.seated,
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
        floor = { bounds, rooms, people, links };
        if (!fitted) {
          fitted = true;
          view.fit();
        }
      }

      const nodes: TreeItem[] = d
        ? [
            {
              id: "shops",
              label: "Shops and counters",
              icon: iconPainter("store"),
              children: STATION_SHOPS.map((s) => ({
                id: shopNode(s.id),
                label: nameText(s.name),
                detail: shopPlaceLabel(s.place),
                icon: iconPainter("store"),
              })),
            },
            {
              id: "guards",
              label: "Guards and dock",
              icon: iconPainter("shield"),
              children: d.posts
                .filter((p) => p.trade === "watch" || p.trade === "dock")
                .map((p) => ({
                  id: postNode(p.id),
                  label: nameText(p.role),
                  detail: TRADE_LABELS[p.trade],
                  icon: iconPainter("user"),
                })),
            },
            {
              id: "visitors",
              label: "Visitors",
              icon: iconPainter("users"),
              children: d.posts
                .filter((p) => p.trade === "visitor")
                .map((p) => ({
                  id: postNode(p.id),
                  label: nameText(p.role),
                  detail: "seat" in p.place ? "Seated" : "Standing",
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
                  ui.invalidate();
                },
              },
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
                  action: draftOfLive,
                },
              ]
            : []),
        {
          id: "save",
          label: "Save posts as a file",
          icon: iconPainter("download"),
          action: () => {
            if (!open) return;
            files.save(
              `${open.document.planId}-posts.json`,
              `${JSON.stringify(open.document, null, 2)}\n`,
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
            : undefined;
      const nDiff = diffs().length;

      view.draw(r, {
        outliner: {
          title: "People",
          icon: "users",
          nodes,
          total: (d?.posts.length ?? 0) + STATION_SHOPS.length,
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
                ui.invalidate();
              },
            }
          : undefined,
        tools,
        title: nameText(now?.name ?? d?.name ?? "People"),
        detail: !open
          ? ""
          : !now
            ? `Deck ${deck} · live posts`
            : nDiff
              ? `Deck ${deck} · ${nDiff} difference${nDiff === 1 ? "" : "s"}`
              : `Deck ${deck} · like live`,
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
          : undefined,
        form:
          selectedPost && d
            ? postForm(d, selectedPost)
            : selectedShopId
              ? shopForm(selectedShopId)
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
      toasts.draw(r);
    },
  };
}
export type PeopleRoom = ReturnType<typeof createPeopleRoom>;
