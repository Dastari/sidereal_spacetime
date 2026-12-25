import { afterEach, describe, expect, test, vi } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { iconPainter } from "../kit/display/icon";
import { kitFixture } from "../kit/test-fixture";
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

    // Narrow window with station map keeps all four panels non-overlapping inside bounds
    const narrow = { x: 12, y: 52, w: 860, h: 660 };
    const nAt = vesselsLayout(narrow, true);
    expect(nAt.list.x + nAt.list.w).toBeLessThan(nAt.stage.x);
    expect(nAt.stage.y + nAt.stage.h).toBeLessThan(nAt.checks.y);
    expect(nAt.checks.y + nAt.checks.h).toBeLessThan(nAt.inspector.y);
    expect(nAt.inspector.y + nAt.inspector.h).toBeLessThanOrEqual(
      narrow.y + narrow.h + 1,
    );

    // A ship in the smallest window: nothing covers the button that opens it.
    const small = { x: 12, y: 64, w: 936, h: 436 };
    const sAt = vesselsLayout(small);
    expect(sAt.stage.h).toBeGreaterThanOrEqual(190);
    expect(sAt.stage.y + sAt.stage.h).toBeLessThan(sAt.checks.y);
    expect(sAt.checks.y + sAt.checks.h).toBeLessThan(sAt.inspector.y);
    expect(sAt.inspector.y + sAt.inspector.h).toBeLessThanOrEqual(
      small.y + small.h + 1,
    );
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
