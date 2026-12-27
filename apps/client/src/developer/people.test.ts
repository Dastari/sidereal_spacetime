import { beforeEach, expect, it, vi } from "vitest";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { STATION_POSTS } from "@sidereal/content/station-posts";
import {
  liveDraftId,
  type DraftChange,
  type DraftDetail,
  type DraftList,
} from "@sidereal/sim/developer-draft";
import {
  editPeopleDocument,
  peopleStepWords,
  plainPeopleDocument,
  readPeopleCommands,
  type StationPeopleDocument,
} from "@sidereal/sim/people-draft";
import { stationStructure } from "@sidereal/sim/station-structure";
import type {
  DeveloperPeopleProps,
  DeveloperReviewProps,
} from "@sidereal/canvas-ui/developer";
import { createPeopleRoom } from "./people";
import type { DraftCalls } from "./systems";

vi.mock("@sidereal/canvas-ui/developer", () => ({
  createDeveloperPeople: (ui: Record<string, unknown>) => ({
    fit: vi.fn(),
    focus: vi.fn(),
    draw: (_r: unknown, props: unknown) => {
      ui.view = props;
    },
  }),
  createDeveloperReview: (ui: Record<string, unknown>) => ({
    open: vi.fn(),
    close: vi.fn(),
    draw: (props: unknown) => {
      ui.review = props;
    },
  }),
  createDeveloperNameDialog: (ui: Record<string, unknown>) => ({
    open: vi.fn(),
    draw: (props: unknown) => {
      ui.naming = props;
    },
  }),
}));
vi.mock("@sidereal/canvas-ui/crew-figure", () => ({
  createCrewFigure: () => ({ draw: vi.fn(), release: vi.fn() }),
}));
vi.mock("@sidereal/canvas-ui/kit", async (actual) => {
  const real = await actual<typeof import("@sidereal/canvas-ui/kit")>();
  return {
    ...real,
    createToasts: (ui: Record<string, unknown>) => ({
      push: (t: unknown) => {
        ((ui.said as unknown[]) ??= []).push(t);
      },
      draw: vi.fn(),
    }),
  };
});

const keystone = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
const liveDoc: StationPeopleDocument = plainPeopleDocument({
  version: 1,
  planId: KEYSTONE_PLAN.id,
  name: KEYSTONE_PLAN.name,
  posts: STATION_POSTS.filter((p) => p.planId === KEYSTONE_PLAN.id),
});

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
function bench({ may = true } = {}) {
  const drafts = new Map<
    string,
    Mutable<DraftDetail<StationPeopleDocument>> & { undos: unknown[][] }
  >();
  const live: DraftDetail<StationPeopleDocument> = {
    id: liveDraftId("people", KEYSTONE_PLAN.id),
    kind: "people",
    name: KEYSTONE_PLAN.name,
    from: KEYSTONE_PLAN.id,
    revision: "0",
    by: "",
    micros: "0",
    dropped: false,
    document: structuredClone(liveDoc),
    steps: [],
    problems: [],
  };
  let published = 0;
  const calls: DraftCalls = {
    draftList: vi.fn(async () =>
      JSON.stringify({
        drafts: [...drafts.values()].map(
          ({ document: _d, steps: _s, problems: _p, undos: _u, ...r }) => r,
        ),
        designs: [
          {
            id: KEYSTONE_PLAN.id,
            name: KEYSTONE_PLAN.name,
            detail: `${liveDoc.posts.length} posts`,
            plan: false,
            ...(published ? { revision: 1_000_000 + published } : {}),
          },
        ],
      } satisfies DraftList),
    ),
    draft: vi.fn(async ({ id }) => {
      if (id === live.id) return JSON.stringify(live);
      const d = drafts.get(id);
      if (!d) throw new Error("Draft not found");
      const { undos: _u, ...out } = d;
      return JSON.stringify(out);
    }),
    draftChange: vi.fn(async ({ draftId, expectedRevision, changeJson }) => {
      const c = JSON.parse(changeJson) as DraftChange<StationPeopleDocument>;
      if (c.do === "open") {
        drafts.set(draftId, {
          id: draftId,
          kind: "people",
          name: c.name,
          from: "design" in c ? c.design : "",
          revision: "1",
          by: "Admin",
          micros: "1",
          dropped: false,
          document:
            "design" in c
              ? structuredClone(liveDoc)
              : plainPeopleDocument(c.document),
          steps: [],
          problems: [],
          undos: [],
        });
        return;
      }
      const d = drafts.get(draftId)!;
      if (BigInt(d.revision) !== expectedRevision)
        throw new Error("Somebody else has changed this draft");
      if (c.do === "edit") {
        const res = editPeopleDocument(
          d.document,
          readPeopleCommands(c.commands, d.document.planId),
          keystone,
        );
        d.steps = [
          ...d.steps,
          {
            n: d.steps.length + 1,
            words: peopleStepWords(d.document, res.document),
            by: "Admin",
            micros: "2",
            undone: false,
          },
        ];
        d.undos.push(res.undo);
        d.document = res.document;
        d.revision = String(expectedRevision + 1n);
      } else if (c.do === "undo") {
        const undo = d.undos.pop()!;
        const res = editPeopleDocument(
          d.document,
          readPeopleCommands(undo, d.document.planId),
          keystone,
        );
        d.document = res.document;
        d.steps = d.steps.map((s, i) =>
          i === d.steps.length - 1 ? { ...s, undone: true } : s,
        );
        d.revision = String(expectedRevision + 1n);
      } else if (c.do === "publish") {
        d.revision = String(expectedRevision + 1n);
        published++;
      }
    }),
  };
  const ui = { invalidate: vi.fn() } as unknown as {
    invalidate: ReturnType<typeof vi.fn>;
    view: DeveloperPeopleProps;
    review: DeveloperReviewProps;
    said?: {
      title: string;
      detail?: string;
      action?: { run: () => void };
    }[];
  };
  const begin = vi.fn();
  const room = createPeopleRoom(ui as never, {
    ask: async <T>(q: (c: DraftCalls) => Promise<string>) =>
      JSON.parse(await q(calls)) as T,
    may: () => may,
    choose: vi.fn(),
    live: begin,
    shops: async () => ({
      stations: [
        {
          ...{ id: "station-1", name: "Test post", planId: "keystone" },
          planRevision: 3,
          patrol: { on: false, ships: 2, most: 2, flying: [] },
          shops: [
            {
              ...{ id: "general", open: true },
              shelves: [
                {
                  ...{ definitionId: "medkit", quality: "common" },
                  ...{ quantity: 3, full: 10, most: 20 },
                },
              ],
            },
            {
              id: "fuel-pump",
              shelves: [
                {
                  ...{ definitionId: SHIP_FUEL_ID, quality: "common" },
                  ...{ quantity: 900, full: 1000, most: 2000 },
                },
              ],
            },
          ],
        },
      ],
    }),
    talks: (id) =>
      id === "keystone.general"
        ? [
            {
              kind: "dialogue",
              id: "a",
              name: "Hello",
              own: true,
              open: vi.fn(),
            },
          ]
        : [],
  });
  const draw = () => {
    room.draw({ x: 0, y: 0, w: 1400, h: 800 });
    return ui.view;
  };
  const settle = async () => {
    await vi.runAllTimersAsync();
    return draw();
  };
  const press = async (toolId: string) => {
    const t = draw().tools.find((x) => "id" in x && x.id === toolId) as
      { action?: () => void; change?: (v: boolean) => void } | undefined;
    if (t?.action) t.action();
    else if (t?.change) t.change(true);
    return settle();
  };
  return { room, ui, live: begin, calls, drafts, draw, settle, press };
}

beforeEach(() => {
  vi.useFakeTimers();
});

it("opens live Keystone posts, makes a draft, edits a post, places a new one, and undoes", async () => {
  const b = bench();
  b.room.open();
  let view = await b.settle();
  expect(view.outliner.nodes.map((n) => n.id)).toEqual([
    "shops",
    "guards",
    "drones",
    "visitors",
  ]);
  expect(view.floor!.rooms.length).toBeGreaterThan(5);

  view = await b.press("draft");
  view.select("post:arrivals-gate");
  view = await b.settle();
  expect(view.form!.detail).toBe("GATE GUARD · Draft");

  const roleField = view
    .form!.groups.flatMap((g) => g.fields)
    .find((f) => f.id === "role") as { onChange: (v: string) => void };
  roleField.onChange("Chief gate guard");
  view = await b.settle();
  expect([...b.drafts.values()][0]!.document.posts[0]!.role).toBe(
    "Chief gate guard",
  );

  // Place a new person inside Arrivals hall (near arrivals-gate: 136.2, 101.4)
  view = await b.press("new-post");
  expect(view.placing).toBeDefined();
  view.placing!.put({ x: 135, y: 103 });
  view = await b.settle();
  expect(view.placing).toBeUndefined();
  expect([...b.drafts.values()][0]!.document.posts.length).toBe(
    liveDoc.posts.length + 1,
  );

  // Undo removes the newly added person cleanly
  b.room.steps().undo!.run();
  await b.settle();
  expect([...b.drafts.values()][0]!.document.posts.length).toBe(
    liveDoc.posts.length,
  );
});

it("gives a guard a round by clicks on the floor, and searches the ways", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  let view = await b.press("draft");
  view.select("post:arrivals-gate");
  view = await b.settle();
  const tool = (id: string) =>
    b.ui.view.form!.tools.find((t) => "id" in t && t.id === id) as unknown as {
      action?: () => void;
      change?: () => void;
    };
  const guard = () =>
    [...b.drafts.values()][0]!.document.posts.find(
      ({ id }) => id === "arrivals-gate",
    )!;
  tool("round-stop").change!();
  view = await b.settle();
  view.placing!.put({ x: 134, y: 114 });
  view = await b.settle();
  view.placing!.put({ x: 134, y: 119 });
  view = await b.settle();
  b.room.stop();
  view = await b.settle();
  expect(view.placing).toBeUndefined();
  expect(guard().round!.stops).toHaveLength(3);
  expect(guard().round!.ways).toHaveLength(4);
  expect(view.floor!.round!.stops.map(({ label }) => label)).toEqual([
    ...["1", "2", "3"],
  ]);
  // Outside: nothing changes, and it says why.
  tool("round-move-stop").change!();
  view = await b.settle();
  view.placing!.put({ x: 9999, y: 9999 });
  await b.settle();
  expect(b.ui.said!.at(-1)!.detail).toBe("There is no way to stop 3");
  b.room.stop();
  await b.settle();
  tool("remove-stop").action!();
  await b.settle();
  expect(guard().round!.stops).toHaveLength(2);
  tool("remove-stop").action!();
  await b.settle();
  expect(guard().round).toBeUndefined();
});

it("names a shopkeeper from the lists and publishes; stock and the station change apart from that", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  const field = (id: string) =>
    b.ui.view.form!.groups.flatMap((g) => g.fields).find((f) => f.id === id)!;
  const set = (id: string, value: unknown) =>
    (field(id) as { onChange: (v: unknown) => void }).onChange(value);
  let view = await b.press("draft");
  view.select("shop:general");
  view = await b.settle();
  expect(view.form!.title).toBe("OLIVER SHEVCHUK");
  expect(field("dialogue-a")).toMatchObject({ value: "HELLO" });
  set("last-name", "Nyman");
  view = await b.settle();
  expect([...b.drafts.values()][0]!.document.keepers).toEqual([
    { shopId: "general", name: "Oliver Nyman" },
  ]);
  expect(view.form!.title).toBe("OLIVER NYMAN");

  // The world is only asked, never told, and only for what was changed.
  set("stock", 5);
  set("open", false);
  expect(b.live.mock.calls.map(([change]) => change)).toMatchObject([
    { do: "stock", id: "station-1", shopId: "general", quantity: 5 },
    { do: "shop", id: "station-1", shopId: "general", open: false },
  ]);

  // The pumps have a tank, but no door and nobody behind a counter.
  view.select("shop:fuel-pump");
  view = await b.settle();
  expect(view.form!.title).toBe("FUEL PUMP");
  expect(field("open")).toBeUndefined();
  set("stock", 5);
  expect(b.live.mock.lastCall![0]).toMatchObject({
    ...{ do: "stock", shopId: "fuel-pump", quantity: 5 },
  });

  b.live.mockClear();
  expect(b.ui.review.plan!.blocked).toBeUndefined();
  b.ui.review.accept();
  await b.settle();
  expect(b.calls.draftChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ changeJson: JSON.stringify({ do: "publish" }) }),
  );
  expect(b.live).not.toHaveBeenCalled();
  // The offer is on the notice, and stays in the tools when that is gone.
  b.ui.said!.at(-1)!.action!.run();
  await b.press("bring");
  expect(b.live.mock.calls.map(([change]) => change)).toEqual(
    [1, 2].map(() => ({
      ...{ do: "design", kind: "station", id: "station-1" },
      design: "keystone@1000001",
    })),
  );
});

it("changes the patrols of drones, and asks the world about patrol ships", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  const field = (id: string) =>
    b.ui.view.form!.groups.flatMap((g) => g.fields).find((f) => f.id === id)!;
  const set = (id: string, value: unknown) =>
    (field(id) as { onChange: (v: unknown) => void }).onChange(value);
  const tool = (id: string) =>
    [...b.ui.view.form!.tools, ...b.ui.view.tools].find(
      (t) => "id" in t && t.id === id,
    ) as unknown as { action: () => void; change: () => void };
  let view = await b.press("draft");
  view.select("beat:arrivals");
  view = await b.settle();
  const beats = () => [...b.drafts.values()][0]!.document.beats;
  const before = beats().length;
  set("count", 3);
  await b.settle();
  set("type-2", "scout");
  await b.settle();
  expect(beats()[0]!.drones).toEqual(["trooper", "trooper", "scout"]);
  // A corner on the way to the second one keeps the round free.
  tool("corner-stop").change();
  view = await b.settle();
  view.placing!.put({ x: 125, y: 108.8 });
  view = await b.settle();
  expect(beats()[0]!.round[1]).toEqual([125, 108.8]);
  expect(field("way")).toMatchObject({ value: "Free" });
  expect(view.floor!.round!.stops).toHaveLength(7);
  b.room.stop();

  // One more, by a click on the floor of its room.
  await b.settle();
  tool("new-patrol").change();
  view = await b.settle();
  view.placing!.put({ x: 9999, y: 9999 });
  await b.settle();
  expect(b.ui.said!.at(-1)!.detail).toMatch("no room to fly");
  view.placing!.put({ x: 117, y: 117.2 });
  await b.settle();
  expect(beats()).toHaveLength(before + 1);
  expect(b.ui.review.plan!.blocked).toBeUndefined();
  tool("remove").action();
  view = await b.settle();
  expect(beats()).toHaveLength(before);

  view.select("patrol-ships");
  await b.settle();
  set("patrol", true);
  set("ready", 1);
  expect(b.live.mock.calls.map(([change]) => change)).toEqual([
    { do: "patrol", id: "station-1", on: true, ships: 2 },
    { do: "patrol", id: "station-1", on: false, ships: 1 },
  ]);
});

it("opens on one person, or ready to put one more into a room", async () => {
  const b = bench();
  b.room.open("post:keystone:arrivals-gate");
  let view = await b.settle();
  expect(view.form!.detail).toContain("GATE GUARD");
  expect(b.drafts.size).toBe(0);

  // It makes the draft by itself, and the next press on the floor puts somebody there.
  b.room.open("room:keystone:wharf");
  view = await b.settle();
  expect(b.drafts.size).toBe(1);
  expect(view.placing).toBeDefined();
  // A room that is only in a draft of the layout has no floor here yet.
  b.room.stop();
  b.room.open("room:keystone:room-9");
  await b.settle();
  expect(b.ui.said!.at(-1)!.detail).toContain("Publish the layout first");
});
