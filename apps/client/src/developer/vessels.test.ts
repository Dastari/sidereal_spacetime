import { describe, expect, test, vi } from "vitest";
import type { DeveloperVesselsProps } from "@sidereal/canvas-ui/developer";
import { canonicalShipPrefabJson } from "@sidereal/content/ship-prefab";
import { EDITABLE_PREFAB_SHIPS, SHIP_PLANS } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { editStation } from "@sidereal/sim/station-draft";
import type { StationDraftDetail } from "@sidereal/sim/station-draft";
import {
  editVessel,
  DEVELOPER_PROFILE,
  hullAddCandidates,
} from "@sidereal/sim/vessel-edit";
import type { DraftList } from "@sidereal/sim/developer-draft";
import {
  addDraftDeck,
  projectDeck,
  UPPER_DECK_PROFILE,
} from "@sidereal/sim/vessel-draft";
import { shelfGroups } from "../ship-builder/view";
import { HULL_ADD_TOOL } from "../ship-builder/design";
import type { VesselDraftDetail } from "@sidereal/sim/vessel-draft";
import {
  checksForVessel,
  createVesselsRoom,
  vesselComparison,
} from "./vessels";
import type { DraftCalls } from "./systems";

vi.mock("@sidereal/canvas-ui/developer", async (actual) => {
  const real = await actual<typeof import("@sidereal/canvas-ui/developer")>();
  return {
    ...real,
    createDeveloperVessels: (ui: Record<string, unknown>) => ({
      outliner: {},
      draw: (_r: unknown, props: unknown) => {
        ui.view = props;
      },
    }),
    createDeveloperNameDialog: () => ({
      isOpen: () => false,
      open: vi.fn(),
      close: vi.fn(),
      draw: vi.fn(),
    }),
    createDeveloperWordsDialog: () => ({
      isOpen: () => false,
      open: vi.fn(),
      close: vi.fn(),
      draw: vi.fn(),
    }),
    createDeveloperReview: () => ({
      isOpen: () => false,
      open: vi.fn(),
      close: vi.fn(),
      draw: vi.fn(),
    }),
  };
});

vi.mock("@sidereal/canvas-ui/kit", async (actual) => {
  const real = await actual<typeof import("@sidereal/canvas-ui/kit")>();
  return {
    ...real,
    createToasts: () => ({
      push: vi.fn(),
      draw: vi.fn(),
    }),
  };
});

const catalog = defaultPrefabComponentCatalog();
const WREN = [...EDITABLE_PREFAB_SHIPS, ...SHIP_PLANS].find(
  (p) => p.id === "fed.s.wren-plan",
)!;

describe("Vessels room helpers", () => {
  test("vesselComparison reports moved and removed pieces and stat deltas", () => {
    const edited = editVessel(
      WREN,
      [
        { do: "move", id: "chair-a", at: [5.4, 0.4] },
        { do: "remove", id: "table" },
      ],
      { catalog, profile: DEVELOPER_PROFILE },
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;

    const diff = vesselComparison(WREN, edited.document, catalog);
    expect(diff.totalDiffs).toBe(2);
    expect(diff.changes.some((c) => c.label.includes("Moved"))).toBe(true);
    expect(diff.changes.some((c) => c.label.includes("Removed"))).toBe(true);
    expect(diff.lines.some((l) => l.includes("Moves"))).toBe(true);
    expect(diff.lines.some((l) => l.includes("Removes"))).toBe(true);
  });

  test("vesselComparison tells of every kind of change, so that each can be published", () => {
    const labels = (after: typeof WREN) => {
      const { changes, lines, totalDiffs } = vesselComparison(
        WREN,
        after,
        catalog,
      );
      expect(lines).toHaveLength(totalDiffs);
      return changes
        .filter((c) => c.group !== "Performance")
        .map((c) => c.label);
    };
    expect(labels(structuredClone(WREN))).toEqual([]);
    // As the server writes it: the same design with its fields in another order.
    expect(labels(JSON.parse(canonicalShipPrefabJson(WREN)))).toEqual([]);
    const cell = hullAddCandidates(WREN, catalog, DEVELOPER_PROFILE)[0]!,
      hull = editVessel(WREN, [{ do: "hull-add", cell }], {
        catalog,
        profile: DEVELOPER_PROFILE,
      });
    if (!hull.ok) throw Error(JSON.stringify(hull));
    expect(labels(hull.document)).toContain("Shape of the hull");
    const [room, ...rooms] = WREN.rooms;
    expect(labels({ ...WREN, rooms })).toContain(
      `Removed ${room!.label.toUpperCase()}`,
    );
    expect(labels({ ...WREN, edges: WREN.edges.slice(1) })).toEqual([
      "Walls and doors changed",
    ]);
    expect(labels({ ...WREN, description: "Another" })).toEqual([
      "New description",
    ]);
    expect(labels({ ...WREN, faction: "Another" })).toEqual(["Maker"]);
    expect(labels({ ...WREN, wakeBeside: "elsewhere" })).toEqual([
      "Other parts of the design",
    ]);
  });

  test("checksForVessel reports validation errors when hull volumes are missing", () => {
    const broken = { ...WREN, volumes: [] };
    const checks = checksForVessel(broken, catalog);
    expect(checks.some((c) => c.severity === "error")).toBe(true);
  });
});

describe("createVesselsRoom", () => {
  test("opens a published design as a draft, compares changes, publishes rev 1 with operationId + expectedRevision, and never touches live ships", async () => {
    const ui = { invalidate: vi.fn() } as unknown as {
      invalidate: ReturnType<typeof vi.fn>;
      view: DeveloperVesselsProps;
    };
    const edited = editVessel(
      WREN,
      [{ do: "move", id: "chair-a", at: [5.4, 0.4] }],
      { catalog, profile: DEVELOPER_PROFILE },
    );
    if (!edited.ok) throw new Error("expected edit to succeed");

    let publishedCount = 0;
    let draftDoc = WREN;
    let draftRev = 1n;
    const draftId = "11111111-2222-4333-8444-555555555555";
    const sentChanges: Array<{
      draftId: string;
      operationId: string;
      expectedRevision: bigint;
      changeJson: string;
    }> = [];

    const calls: DraftCalls = {
      draftList: async () =>
        JSON.stringify({
          drafts: [
            {
              id: draftId,
              kind: "vessel",
              name: "Wren Draft",
              from: WREN.id,
              revision: String(draftRev),
              by: "Admin",
              micros: "100",
              dropped: false,
            },
          ],
          designs: [
            ...(publishedCount > 0
              ? [
                  {
                    id: "bp:rev-1",
                    name: `${WREN.name} (rev 1)`,
                    detail: `Published rev 1 · ${WREN.role} · size ${WREN.sizeClass}`,
                    plan: false,
                    published: true,
                    revision: 1,
                    designId: WREN.id,
                  },
                ]
              : []),
            {
              id: WREN.id,
              name: WREN.name,
              detail: `${WREN.role} · size ${WREN.sizeClass}`,
              plan: true,
              designId: WREN.id,
            },
          ],
        } satisfies DraftList),
      draft: async ({ id }) => {
        if (id.startsWith("live:vessel:")) {
          return JSON.stringify({
            id,
            kind: "vessel",
            name: WREN.name,
            from: WREN.id,
            revision: "0",
            by: "",
            micros: "0",
            dropped: false,
            document: id.endsWith("bp:rev-1") ? edited.document : WREN,
            steps: [],
            problems: [],
          } satisfies VesselDraftDetail);
        }
        return JSON.stringify({
          id: draftId,
          kind: "vessel",
          name: "Wren Draft",
          from: WREN.id,
          revision: String(draftRev),
          by: "Admin",
          micros: "100",
          dropped: false,
          document: draftDoc,
          steps:
            draftDoc === WREN
              ? []
              : [
                  {
                    n: 1,
                    words: "Moved Chair",
                    by: "Admin",
                    micros: "100",
                    undone: false,
                  },
                ],
          problems: [],
        } satisfies VesselDraftDetail);
      },
      draftChange: async (args) => {
        sentChanges.push(args);
        const parsed = JSON.parse(args.changeJson) as { do: string };
        if (parsed.do === "edit") {
          draftDoc = edited.document;
          draftRev += 1n;
        } else if (parsed.do === "publish") {
          publishedCount += 1;
          draftRev += 1n;
        }
      },
    };

    const benchStateChanged = vi.fn();
    const changed = vi.fn();
    const fakeCanvas = {} as HTMLCanvasElement;
    const room = createVesselsRoom(ui as never, {
      ask: async <T>(q: (c: DraftCalls) => Promise<string>) =>
        JSON.parse(await q(calls)) as T,
      may: () => true,
      calls: () => calls,
      renderer: () => undefined,
      covered: fakeCanvas,
      built: () => true,
      changed,
      benchStateChanged,
      choose: vi.fn(),
    });

    room.open();
    await vi.waitFor(() => expect(room.state().draftDetail).toBeDefined());

    // Simulate an edited draft ready to publish
    draftDoc = edited.document;
    draftRev = 2n;
    room.refresh();
    await vi.waitFor(() =>
      expect(room.state().draftDetail?.revision).toBe("2"),
    );

    // Draw room and verify desktop view exposes diff and enabled Publish button
    room.draw({ x: 12, y: 52, w: 1416, h: 800 });
    expect(ui.view.inspector?.primary?.label).toBe("Publish rev 1…");
    expect(ui.view.inspector?.primary?.disabled).toBe(false);
    expect(
      ui.view.inspector?.changes.some((c) => c.label.includes("Moved")),
    ).toBe(true);

    // Execute publish and verify CAS expectedRevision + operationId + published list update
    await room.executePublish();
    const pubCall = sentChanges.find(
      (c) => JSON.parse(c.changeJson).do === "publish",
    );
    expect(pubCall).toBeDefined();
    expect(pubCall!.draftId).toBe(draftId);
    expect(pubCall!.expectedRevision).toBe(2n);
    expect(pubCall!.operationId.length).toBeGreaterThan(8);
    expect(publishedCount).toBe(1);
    expect(room.state().list?.designs.some((d) => d.published)).toBe(true);
    // Now the draft is the same as what is published: nothing left to publish.
    await vi.waitFor(() =>
      expect(room.state().draftDetail?.revision).toBe("3"),
    );
    room.draw({ x: 12, y: 52, w: 1416, h: 800 });
    expect(ui.view.inspector?.primary?.label).toBe("Publish rev 2…");
    expect(ui.view.inspector?.changes).toEqual([]);
  });

  test("launches the shared 3D ship bench with a server-backed DesignKeeper and restores cleanly on close", async () => {
    const ui = { invalidate: vi.fn() } as unknown as {
      invalidate: ReturnType<typeof vi.fn>;
      view: DeveloperVesselsProps;
    };
    const edited = editVessel(
      WREN,
      [{ do: "move", id: "chair-a", at: [5.4, 0.4] }],
      { catalog, profile: DEVELOPER_PROFILE },
    );
    if (!edited.ok) throw new Error("expected edit to succeed");

    let draftDoc = WREN;
    let draftRev = 1n;
    const draftId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const sent: Array<{ do: string; expectedRevision: bigint }> = [];

    const calls: DraftCalls = {
      draftList: async () =>
        JSON.stringify({
          drafts: [
            {
              id: draftId,
              kind: "vessel",
              name: "Wren Bench Draft",
              from: WREN.id,
              revision: String(draftRev),
              by: "Admin",
              micros: "100",
              dropped: false,
            },
          ],
          designs: [
            {
              id: WREN.id,
              name: WREN.name,
              detail: `${WREN.role} · size ${WREN.sizeClass}`,
              plan: true,
              designId: WREN.id,
            },
          ],
        } satisfies DraftList),
      draft: async ({ id }) =>
        JSON.stringify({
          id,
          kind: "vessel",
          name: "Wren Bench Draft",
          from: WREN.id,
          revision: id.startsWith("live:") ? "0" : String(draftRev),
          by: "Admin",
          micros: "100",
          dropped: false,
          document: id.startsWith("live:") ? WREN : draftDoc,
          steps:
            draftDoc === WREN
              ? []
              : [
                  {
                    n: 1,
                    words: "Moved Chair",
                    by: "Admin",
                    micros: "100",
                    undone: false,
                  },
                ],
          problems: [],
        } satisfies VesselDraftDetail),
      draftChange: async (args) => {
        const parsed = JSON.parse(args.changeJson) as { do: string };
        sent.push({ do: parsed.do, expectedRevision: args.expectedRevision });
        if (parsed.do === "edit") {
          draftDoc = edited.document;
          draftRev += 1n;
        } else if (parsed.do === "undo") {
          draftDoc = WREN;
          draftRev += 1n;
        }
      },
    };

    let capturedHost: Parameters<
      NonNullable<Parameters<typeof createVesselsRoom>[1]["openBench"]>
    >[0];
    let capturedShip: Parameters<
      NonNullable<Parameters<typeof createVesselsRoom>[1]["openBench"]>
    >[1];
    const benchStateChanged = vi.fn();
    const fakeBench = {
      ui: { invalidate: vi.fn() },
      toasts: { push: vi.fn() },
      close: vi.fn(() => capturedHost.closed()),
      refresh: vi.fn(),
      show: vi.fn(),
      pose: { x: 0, y: 0, z: 12, halfExtent: 8, alpha: 0, beta: 0.7 },
    };

    const room = createVesselsRoom(ui as never, {
      ask: async <T>(q: (c: DraftCalls) => Promise<string>) =>
        JSON.parse(await q(calls)) as T,
      may: () => true,
      calls: () => calls,
      renderer: () => ({
        setFreeCamera: vi.fn(),
        showLoosePieces: vi.fn(),
        freeCameraView: {} as never,
      }),
      covered: {} as HTMLCanvasElement,
      built: () => true,
      changed: vi.fn(),
      benchStateChanged,
      choose: vi.fn(),
      openBench: ((h, s) => {
        capturedHost = h;
        capturedShip = s;
        return fakeBench as never;
      }) as NonNullable<Parameters<typeof createVesselsRoom>[1]["openBench"]>,
    });

    room.open();
    await vi.waitFor(() => expect(room.state().draftDetail).toBeDefined());

    room.launch3DBench();
    expect(room.onBench()).toBe(true);
    expect(benchStateChanged).toHaveBeenCalledWith(true);
    // Synthetic bench vessel uses compiled layout.id so construction-instance validation passes
    const benchVessel = room.benchView()!.vessel();
    const parsedDoc = JSON.parse(
      benchVessel.input.construction!.documentJson,
    ) as {
      layout: { id: string; decks: Array<{ id: string }> };
    };
    expect(benchVessel.input.construction!.instanceId).toBe(
      parsedDoc.layout.id,
    );
    expect(room.benchView()?.builtVesselId()).toBe(parsedDoc.layout.id);
    expect(
      parsedDoc.layout.decks.some(
        (d) => d.id === benchVessel.input.construction!.deckId,
      ),
    ).toBe(true);

    // Lift & move chair-a via the shared ShipDesign (exercises DesignKeeper.commit)
    capturedShip!.design.lift("chair-a");
    capturedShip!.design.point([5.4, 0.4]);
    expect(capturedShip!.design.place()).toEqual([]);
    await vi.waitFor(() =>
      expect(sent).toEqual([{ do: "edit", expectedRevision: 1n }]),
    );

    // Undo via the shared ShipDesign (exercises DesignKeeper.undo)
    capturedShip!.design.undo();
    await vi.waitFor(() =>
      expect(sent).toEqual([
        { do: "edit", expectedRevision: 1n },
        { do: "undo", expectedRevision: 2n },
      ]),
    );

    // Close bench restores developer overlay
    fakeBench.close();
    expect(room.onBench()).toBe(false);
    expect(benchStateChanged).toHaveBeenCalledWith(false);
  });

  test("the upper bench sees only that deck and sends a scoped hull edit with the draft revision", async () => {
    const draftId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      document = addDraftDeck(WREN, catalog);
    const draft = {
      id: draftId,
      kind: "vessel",
      name: "Wren",
      from: WREN.id,
      revision: "8",
      by: "Admin",
      micros: "100",
      dropped: false,
    };
    const calls: DraftCalls = {
      draftList: async ({ kind }) =>
        JSON.stringify({
          drafts: kind === "vessel" ? [draft] : [],
          designs: [],
        }),
      draft: async () =>
        JSON.stringify({ ...draft, document, steps: [], problems: [] }),
      draftChange: vi.fn(async () => {}),
    };
    let ship: Parameters<
      NonNullable<Parameters<typeof createVesselsRoom>[1]["openBench"]>
    >[1];
    const room = createVesselsRoom({ invalidate: vi.fn() } as never, {
      ask: async <T>(q: (c: DraftCalls) => Promise<string>) =>
        JSON.parse(await q(calls)) as T,
      may: () => true,
      calls: () => calls,
      renderer: () => ({}) as never,
      covered: {} as HTMLCanvasElement,
      built: () => true,
      changed: vi.fn(),
      benchStateChanged: vi.fn(),
      choose: vi.fn(),
      openBench: (_host, s) => {
        ship = s;
        return { ui: { invalidate: vi.fn() }, refresh: vi.fn() } as never;
      },
    });
    room.open();
    await vi.waitFor(() => expect(room.state().draftDetail).toBeDefined());
    room.launch3DBench(1);
    const top = projectDeck(document, 1);
    expect(ship!.design.ship).toEqual(top);
    expect(shelfGroups(ship!.design).map((g) => g.id)).toEqual([
      "rooms",
      "walls",
      "outside",
    ]);
    expect(ship!.design.linesLock).toMatch(/main deck/);
    const [x, y] = hullAddCandidates(top, catalog, UPPER_DECK_PROFILE)[0]!;
    ship!.design.pick(HULL_ADD_TOOL);
    ship!.design.point([x + 0.5, y + 0.5]);
    expect(ship!.design.place()).toEqual([]);
    await vi.waitFor(() => expect(calls.draftChange).toHaveBeenCalledOnce());
    const [args] = vi.mocked(calls.draftChange).mock.calls[0]!;
    expect(args.expectedRevision).toBe(8n);
    expect(JSON.parse(args.changeJson)).toMatchObject({
      do: "edit",
      commands: [
        {
          do: "deck-edit",
          index: 1,
          commands: [{ do: "hull-add", cell: [x, y] }],
        },
      ],
    });
  });

  test("lists Station plans in the Vessels room, edits a room on a station draft, and publishes rev 2", async () => {
    const live = vi.fn();
    const ui = { invalidate: vi.fn() } as unknown as {
      invalidate: ReturnType<typeof vi.fn>;
      view: DeveloperVesselsProps;
    };
    const edited = editStation(KEYSTONE_PLAN, [
      { do: "set-room", id: "wharf", patch: { name: "The Outer Wharf" } },
    ]);
    if (!edited.ok) throw new Error("expected station edit to succeed");

    let stationDoc = KEYSTONE_PLAN;
    let stationRev = 1n;
    let published = false;
    const stationDraftId = "22222222-3333-4444-8555-666666666666";
    const sent: Array<{
      draftId: string;
      expectedRevision: bigint;
      do: string;
    }> = [];

    const calls: DraftCalls = {
      draftList: async ({ kind }) =>
        JSON.stringify(
          kind === "station"
            ? ({
                drafts: [
                  {
                    id: stationDraftId,
                    kind: "station",
                    name: "Keystone Draft",
                    from: "keystone",
                    revision: String(stationRev),
                    by: "Admin",
                    micros: "200",
                    dropped: false,
                  },
                ],
                designs: [
                  ...(published
                    ? [
                        {
                          id: "bp:ks-rev-1",
                          name: "Keystone (Published 1)",
                          detail: "Published 1",
                          plan: false,
                          published: true,
                          revision: 1_000_001,
                          designId: "keystone",
                        },
                      ]
                    : []),
                  {
                    id: "keystone",
                    name: KEYSTONE_PLAN.name,
                    detail: "rev 1",
                    plan: false,
                    designId: "keystone",
                  },
                ],
              } satisfies DraftList)
            : ({ drafts: [], designs: [] } satisfies DraftList),
        ),
      draft: async ({ id }) =>
        JSON.stringify({
          id,
          kind: "station",
          name: "Keystone Draft",
          from: "keystone",
          revision: id.startsWith("live:") ? "0" : String(stationRev),
          by: "Admin",
          micros: "200",
          dropped: false,
          document:
            id.startsWith("live:") && !published ? KEYSTONE_PLAN : stationDoc,
          steps:
            stationDoc === KEYSTONE_PLAN
              ? []
              : [
                  {
                    n: 1,
                    words: "Updated room The Wharf",
                    by: "Admin",
                    micros: "200",
                    undone: false,
                  },
                ],
          problems: [],
        } satisfies StationDraftDetail),
      draftChange: async (args) => {
        const parsed = JSON.parse(args.changeJson) as { do: string };
        sent.push({
          draftId: args.draftId,
          expectedRevision: args.expectedRevision,
          do: parsed.do,
        });
        if (parsed.do === "edit") {
          stationDoc = edited.document;
          stationRev += 1n;
        } else if (parsed.do === "publish") {
          published = true;
          stationRev += 1n;
        }
      },
    };

    const room = createVesselsRoom(ui as never, {
      ask: async <T>(q: (c: DraftCalls) => Promise<string>) =>
        JSON.parse(await q(calls)) as T,
      may: () => true,
      calls: () => calls,
      renderer: () => undefined,
      covered: {} as HTMLCanvasElement,
      built: () => true,
      changed: vi.fn(),
      benchStateChanged: vi.fn(),
      choose: vi.fn(),
      live,
      shops: async () => ({
        stations: [
          {
            ...{ id: "station-1", name: "Test station", shops: [] },
            ...{ planId: "keystone", planRevision: 3 },
            patrol: { on: true, ships: 1, most: 3, flying: [] },
          },
        ],
      }),
    });

    room.open();
    await vi.waitFor(() =>
      expect(room.state().stationDraftDetail).toBeDefined(),
    );

    // What somebody works on stays chosen when the changed plan comes back.
    room.draw({ x: 12, y: 52, w: 1416, h: 800 });
    ui.view.stage.stationMap!.onSelect({ kind: "room", id: "wharf" });

    // Edit room name via commitStationCommands
    await room.commitStationCommands([
      { do: "set-room", id: "wharf", patch: { name: "The Outer Wharf" } },
    ]);
    expect(room.state().stationDraftDetail?.revision).toBe("2");

    // Draw room and verify interactive stationMap, plain-word room label, diff, and enabled Publish button
    room.draw({ x: 12, y: 52, w: 1416, h: 800 });
    expect(ui.view.stage.stationMap?.plan.id).toBe("keystone");
    expect(ui.view.stage.stationMap?.selected).toEqual({
      kind: "room",
      id: "wharf",
    });
    expect(ui.view.inspector?.groups[0]?.title).toMatch(/^Room · /);
    expect(ui.view.inspector?.groups[0]?.title).not.toContain("ID locked");
    expect(ui.view.inspector?.primary?.label).toBe("Publish Dev rev 1…");
    expect(ui.view.inspector?.primary?.disabled).toBe(false);
    expect(
      ui.view.inspector?.changes.some((c) => c.id === "room-mod:wharf"),
    ).toBe(true);

    // Publish rev 2
    await room.executePublishStation();
    expect(sent).toContainEqual({
      draftId: stationDraftId,
      expectedRevision: 2n,
      do: "publish",
    });
    expect(published).toBe(true);
    expect(room.state().stationList?.designs.some((d) => d.published)).toBe(
      true,
    );

    // The world has not changed; the button that published it now brings it to the station.
    expect(live).not.toHaveBeenCalled();
    room.draw({ x: 12, y: 52, w: 1416, h: 800 });
    expect(ui.view.inspector?.primary?.label).toBe(
      "Bring Dev rev 1 to a station…",
    );
    ui.view.inspector!.primary!.run!();
    expect(live.mock.calls[0]![0]).toEqual({
      ...{ do: "design", kind: "station", id: "station-1" },
      design: "keystone@1000001",
    });
  });

  test("takes over a live ship or station into a new draft with expectedRevision 0 and human-readable Based on label", async () => {
    const ui = { invalidate: vi.fn() } as unknown as {
      invalidate: ReturnType<typeof vi.fn>;
      view: DeveloperVesselsProps;
    };
    const liveShipId = "ship-live-1";
    const liveStationId = "keystone-station";
    const shipDrafts: DraftList["drafts"][number][] = [];
    const stationDrafts: DraftList["drafts"][number][] = [];
    const sent: Array<{
      draftId: string;
      expectedRevision: bigint;
      change: Record<string, unknown>;
    }> = [];

    const calls: DraftCalls = {
      draftList: async ({ kind }) =>
        JSON.stringify({
          drafts: kind === "station" ? stationDrafts : shipDrafts,
          designs:
            kind === "station"
              ? [
                  {
                    id: "keystone",
                    name: KEYSTONE_PLAN.name,
                    detail: "rev 1",
                    plan: false,
                    designId: "keystone",
                  },
                ]
              : [
                  {
                    id: "bp:rev-1",
                    name: `${WREN.name} (rev 1)`,
                    detail: `Published rev 1 · ${WREN.role} · size ${WREN.sizeClass}`,
                    plan: false,
                    published: true,
                    revision: 1,
                    designId: WREN.id,
                  },
                  {
                    id: WREN.id,
                    name: WREN.name,
                    detail: `${WREN.role} · size ${WREN.sizeClass}`,
                    plan: false,
                    designId: WREN.id,
                  },
                ],
        } satisfies DraftList),
      draft: async ({ id }) => {
        if (id === `live:vessel:ship:${liveShipId}`) {
          throw new Error("Live ship removed");
        }
        if (
          id === `live:vessel:${WREN.id}` ||
          id.startsWith("live:vessel:bp:")
        ) {
          return JSON.stringify({
            id,
            kind: "vessel",
            name: WREN.name,
            from: WREN.id,
            revision: "0",
            by: "",
            micros: "0",
            dropped: false,
            document: WREN,
            steps: [],
            problems: [],
          } satisfies VesselDraftDetail);
        }
        const shipDraft = shipDrafts.find((d) => d.id === id);
        if (shipDraft) {
          return JSON.stringify({
            ...shipDraft,
            document: WREN,
            steps: [],
            problems: [],
          } satisfies VesselDraftDetail);
        }
        const stDraft = stationDrafts.find((d) => d.id === id);
        return JSON.stringify({
          ...(stDraft ?? {
            id,
            kind: "station",
            name: KEYSTONE_PLAN.name,
            from: `station:${liveStationId}`,
            revision: "0",
            by: "",
            micros: "0",
            dropped: false,
          }),
          document: KEYSTONE_PLAN,
          steps: [],
          problems: [],
        } satisfies StationDraftDetail);
      },
      draftChange: async (args) => {
        const change = JSON.parse(args.changeJson) as Record<string, unknown>;
        sent.push({
          draftId: args.draftId,
          expectedRevision: args.expectedRevision,
          change,
        });
        if (change.do === "open" && change.kind === "vessel") {
          shipDrafts.unshift({
            id: args.draftId,
            kind: "vessel",
            name: String(change.name),
            from: String(change.design),
            revision: "1",
            by: "Admin",
            micros: "300",
            dropped: false,
          });
        } else if (change.do === "open" && change.kind === "station") {
          stationDrafts.unshift({
            id: args.draftId,
            kind: "station",
            name: String(change.name),
            from: String(change.design),
            revision: "1",
            by: "Admin",
            micros: "301",
            dropped: false,
          });
        }
      },
    };

    const room = createVesselsRoom(ui as never, {
      ask: async <T>(q: (c: DraftCalls) => Promise<string>) =>
        JSON.parse(await q(calls)) as T,
      may: () => true,
      calls: () => calls,
      renderer: () => undefined,
      covered: {} as HTMLCanvasElement,
      built: () => true,
      changed: vi.fn(),
      benchStateChanged: vi.fn(),
      choose: vi.fn(),
      liveVessels: () => [
        {
          kind: "ship",
          id: liveShipId,
          name: "ISV Finch",
          detail: WREN.id,
        },
        {
          kind: "station",
          id: liveStationId,
          name: "Keystone Station",
          detail: "keystone · rev 1",
        },
      ],
    });

    const newShipDraftId = await room.openDraftFromLive(
      "ship",
      liveShipId,
      "ISV Finch copy",
    );
    expect(newShipDraftId).toBeDefined();
    expect(sent[0]).toMatchObject({
      draftId: newShipDraftId,
      expectedRevision: 0n,
      change: {
        do: "open",
        kind: "vessel",
        name: "ISV Finch copy",
        design: `ship:${liveShipId}`,
      },
    });
    expect(room.state().selectedKey).toBe(`draft:${newShipDraftId}`);
    // Baseline gracefully is what the design is published as, also when the live ship is gone
    expect(room.state().baselineDoc?.id).toBe(WREN.id);

    room.draw({ x: 12, y: 52, w: 1416, h: 800 });
    expect(ui.view.stage.tools?.some((t) => t.id === "take-over-live")).toBe(
      true,
    );
    const fromField = ui.view.inspector?.groups
      .flatMap((g) => g.fields)
      .find((f) => f.id === "from");
    expect(fromField?.kind === "fact" ? fromField.value : "").toBe(
      "Live ship · ISV Finch",
    );
    // Next revision continues from published rev 1 -> rev 2
    expect(ui.view.inspector?.primary?.label).toBe("Publish rev 2…");

    const newStationDraftId = await room.openDraftFromLive(
      "station",
      liveStationId,
      "Keystone copy",
    );
    expect(newStationDraftId).toBeDefined();
    expect(sent[1]).toMatchObject({
      draftId: newStationDraftId,
      expectedRevision: 0n,
      change: {
        do: "open",
        kind: "station",
        name: "Keystone copy",
        design: `station:${liveStationId}`,
      },
    });
    room.draw({ x: 12, y: 52, w: 1416, h: 800 });
    const planFromField = ui.view.inspector?.groups
      .flatMap((g) => g.fields)
      .find((f) => f.id === "plan-from");
    expect(planFromField?.kind === "fact" ? planFromField.value : "").toBe(
      "Live station · Keystone Station",
    );
  });
});
