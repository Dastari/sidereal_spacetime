import { afterEach, describe, expect, test, vi } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { iconPainter } from "../kit/display/icon";
import { kitFixture } from "../kit/test-fixture";
import type { MapPoint } from "../kit/data/map-view";
import type { StationPlacingProps } from "./station-furniture-view";
import {
  createDeveloperStationPlanView,
  type StationPlanPick,
} from "./station-plan-view";
import { createDeveloperVessels, vesselsLayout } from "./vessels";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DeveloperVessels", () => {
  test("desktop 1440x900 layout keeps all four regions non-overlapping inside bounds", () => {
    const r = { x: 12, y: 52, w: 1416, h: 800 };
    const at = vesselsLayout(r);
    expect(at.list.x).toBe(r.x);
    expect(at.list.x + at.list.w).toBeLessThan(at.stage.x);
    expect(at.stage.x + at.stage.w).toBeLessThan(at.inspector.x);
    expect(at.inspector.x + at.inspector.w).toBeLessThanOrEqual(r.x + r.w + 1);
    expect(at.stage.y + at.stage.h).toBeLessThan(at.checks.y);
    expect(at.checks.y + at.checks.h).toBeLessThanOrEqual(r.y + r.h + 1);

    // With nothing wrong the plan gets the room of the checks.
    const clear = vesselsLayout(r, true, true),
      busy = vesselsLayout(r, true);
    expect(clear.stage.h).toBeGreaterThan(busy.stage.h + 70);
    expect(clear.checks.y).toBeGreaterThan(clear.stage.y + clear.stage.h);

    // On a small screen one place holds the list, the checks and the details, and
    // the plan keeps most of it.
    for (const small of [
      { x: 12, y: 52, w: 936, h: 440 },
      { x: 6, y: 52, w: 378, h: 680 },
    ]) {
      const { stage, tabs, inspector, list, checks } = vesselsLayout(small);
      expect(stage.w * stage.h).toBeGreaterThan(small.w * small.h * 0.5);
      expect([list, checks]).toEqual([inspector, inspector]);
      expect(tabs!.y + tabs!.h).toBeLessThan(inspector.y);
      expect(tabs!.x >= stage.x + stage.w || tabs!.y >= stage.y + stage.h).toBe(
        true,
      );
      expect(inspector.y + inspector.h).toBeLessThanOrEqual(small.y + small.h);
    }
  });

  test("renders interactive station floor plan, selects rooms/doors/fixtures, and switches decks", () => {
    const f = kitFixture(1440, 900);
    const room = createDeveloperVessels(f.ui, "dev-vessels-station");
    const onSelect = vi.fn();
    const onResizeRoom = vi.fn();

    f.ui.draw = () =>
      room.draw(
        { x: 12, y: 52, w: 1416, h: 800 },
        {
          outliner: {
            title: "Vessels",
            icon: "ship",
            nodes: [],
            total: 1,
            selected: "station-draft:1",
            select: vi.fn(),
            goTo: vi.fn(),
          },
          stage: {
            title: "KEYSTONE DRAFT",
            detail: "Station draft · rev 1",
            tools: [],
            stats: [],
            checks: [],
            note: "Publishing saves a new station revision only.",
            stationMap: {
              plan: KEYSTONE_PLAN,
              selected: { kind: "room", id: "wharf" },
              editable: true,
              summary: "80 rooms · 105 doors",
              onSelect,
              onResizeRoom,
            },
          },
        },
      );

    f.paint();
    // Clicking a room on the map selects it
    const wharfHit = f.ui.hits.find(
      (h) => h.id === "dev-vessels-station-station-plan-room-wharf",
    );
    expect(wharfHit).toBeDefined();
    f.click(wharfHit!.id);
    expect(onSelect).toHaveBeenCalledWith({ kind: "room", id: "wharf" });

    // Edge drag handles are registered for the selected room when editable
    const eastEdge = f.ui.hits.find(
      (h) => h.id === "dev-vessels-station-station-plan-edge-wharf-e",
    );
    expect(eastEdge).toBeDefined();
    eastEdge!.press?.();
    eastEdge!.drag?.(40, 0);
    eastEdge!.drop?.(0, 0);
    expect(onResizeRoom).toHaveBeenCalledTimes(1);
    const [resizedId, nextRect] = onResizeRoom.mock.calls[0]!;
    expect(resizedId).toBe("wharf");
    expect(nextRect[2]).toBeGreaterThan(
      KEYSTONE_PLAN.rooms.find((r) => r.id === "wharf")!.rect[2],
    );
  });

  test("a new wing stays open when a frame comes without it, and the plan makes room for all wings", () => {
    const f = kitFixture(936, 520),
      view = createDeveloperStationPlanView(f.ui, "plan"),
      base = KEYSTONE_PLAN.rooms.find((r) => r.id === "wharf")!,
      withWing = {
        ...KEYSTONE_PLAN,
        wings: [
          ...KEYSTONE_PLAN.wings,
          {
            ...KEYSTONE_PLAN.wings[0]!,
            id: "far",
            origin: [400, 0] as [number, number],
            angleDeg: 90,
            bounds: [0, 0, 16, 12] as [number, number, number, number],
          },
        ],
        rooms: [
          ...KEYSTONE_PLAN.rooms,
          {
            ...base,
            id: "far-room",
            wing: "far",
            rect: [0, 0, 16, 12] as [number, number, number, number],
          },
        ],
      };
    const show = (plan: typeof KEYSTONE_PLAN) => {
      f.ui.draw = () =>
        view.draw(
          { x: 0, y: 0, w: 936, h: 520 },
          {
            plan,
            selected: { kind: "room", id: "far-room" },
            onSelect: vi.fn(),
          },
        );
      f.paint();
      return view.wing;
    };
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
    const main = KEYSTONE_PLAN.wings[0]!.id;
    // The selection can be there before the plan has the wing.
    expect(show(KEYSTONE_PLAN)).toBe(main);
    const alone = view.near;
    expect(show(withWing)).toBe("far");
    // Seen from a small wing, the whole station still fits.
    show(withWing);
    expect(view.near).toBeGreaterThan(alone);
    expect(show(KEYSTONE_PLAN)).toBe(main);
    expect(show(withWing)).toBe("far");
  });

  test("furniture of the open room is picked and dragged, and a click puts new things down", () => {
    const f = kitFixture(936, 520),
      view = createDeveloperStationPlanView(f.ui, "plan"),
      wharf = KEYSTONE_PLAN.rooms.find((r) => r.id === "wharf")!,
      [x, y] = [
        (wharf.rect[0] + wharf.rect[2]) / 2,
        (wharf.rect[1] + wharf.rect[3]) / 2,
      ],
      square = (at: MapPoint): MapPoint[] =>
        [
          [-2, -2],
          [2, -2],
          [2, 2],
          [-2, 2],
        ].map(([a, b]) => [at[0] + a!, at[1] + b!]),
      onSelect = vi.fn(),
      move = vi.fn(),
      place = vi.fn(),
      cancel = vi.fn();
    let selected: StationPlanPick = { kind: "room", id: "wharf" },
      placing: StationPlacingProps | undefined;
    f.ui.draw = () =>
      view.draw(
        { x: 0, y: 0, w: 936, h: 520 },
        {
          plan: KEYSTONE_PLAN,
          selected,
          editable: true,
          onSelect,
          onResizeRoom: vi.fn(),
          furniture: {
            room: "wharf",
            pieces: [
              { index: 4, label: "Desk", at: [x, y], corners: square([x, y]) },
            ],
            selected: selected.kind === "piece" ? selected.piece : undefined,
            check: (_, at) => ({ at, corners: square(at) }),
            move,
          },
          placing,
        },
      );
    f.paint();
    f.click("plan-piece-wharf-4");
    expect(onSelect).toHaveBeenCalledWith({
      kind: "piece",
      id: "wharf",
      piece: 4,
    });
    selected = { kind: "piece", id: "wharf", piece: 4 };
    f.paint();
    const piece = f.ui.hits.find((h) => h.id === "plan-piece-wharf-4")!;
    piece.press!();
    piece.drag!(10, -10);
    piece.drop!(0, 0);
    const [index, [toX, toY]] = move.mock.calls[0]!;
    expect(index).toBe(4);
    expect(toX - x).toBeGreaterThan(0);
    expect(toY - y).toBeCloseTo(toX - x);

    placing = {
      ...{ label: "Press where it goes", place, cancel },
      shape: (at) => ({ points: square(at) }),
    };
    f.paint();
    const ids = f.ui.hits.map((h) => h.id);
    expect(ids.some((id) => /plan-(room|door|fix|edge)-/.test(id))).toBe(false);
    f.click("plan-refusal-close");
    expect(cancel).toHaveBeenCalledOnce();
    f.ui.hits.find((h) => h.id === "plan-map-plot")!.action!({
      x: 468,
      y: 260,
      button: 0,
      shiftKey: false,
    });
    expect(place).toHaveBeenCalledOnce();
  });

  test("renders outliner, checks, diff, and triggers launch and publish buttons", () => {
    const f = kitFixture(1440, 900);
    const room = createDeveloperVessels(f.ui, "dev-vessels");
    const launch = vi.fn();
    const publish = vi.fn();
    const remove = vi.fn();
    const select = vi.fn();

    f.ui.draw = () =>
      room.draw(
        { x: 12, y: 52, w: 1416, h: 800 },
        {
          outliner: {
            title: "Vessels",
            icon: "ship",
            nodes: [
              {
                id: "group-drafts",
                label: "Drafts",
                icon: iconPainter("edit"),
                badge: { label: "1" },
                children: [
                  {
                    id: "draft:1",
                    label: "Wren Mk II",
                    detail: "2 steps",
                    badge: { label: "Draft", tone: "warning" },
                  },
                ],
              },
            ],
            total: 1,
            selected: "draft:1",
            select,
            goTo: select,
            add: { label: "New draft", run: vi.fn() },
          },
          stage: {
            title: "WREN MK II",
            detail: "Draft · based on fed.s.wren-plan · 2 steps",
            badge: { label: "Draft · rev 3", tone: "warning" },
            tools: [
              {
                id: "rename",
                label: "Rename",
                text: true,
                icon: iconPainter("edit"),
                action: vi.fn(),
              },
            ],
            launch: {
              label: "Open on 3D bench",
              detail:
                "Edit rooms, modules, and furniture on the shared 3D ship bench.",
              run: launch,
            },
            stats: [
              {
                id: "power",
                label: "Power",
                value: "4.2 / 6.0 MW",
                tone: "success",
              },
              { id: "mass", label: "Mass", value: "42 t" },
              { id: "pieces", label: "Pieces", value: "14" },
            ],
            checks: [
              {
                id: "c1",
                severity: "warning",
                text: "Cargo hold has 1 unused bay tile",
              },
            ],
            note: "Publishing writes a new ship design revision. Live ships stay unchanged.",
          },
          inspector: {
            title: "WREN MK II",
            detail: "Draft · rev 3",
            groups: [
              {
                id: "summary",
                title: "Design",
                fields: [
                  { id: "role", label: "Role", kind: "fact", value: "Courier" },
                  { id: "size", label: "Size class", kind: "fact", value: "S" },
                ],
              },
            ],
            changes: [
              {
                id: "add-1",
                group: "Pieces",
                label: "Added Cargo rack",
                after: "Cargo rack",
              },
            ],
            primary: { label: "Publish rev 1…", run: publish },
            secondary: { label: "Remove draft", danger: true, run: remove },
          },
        },
      );
    f.paint();

    f.click("dev-vessels-launch");
    f.click("dev-vessels-primary");
    f.click("dev-vessels-secondary");
    expect(launch).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
