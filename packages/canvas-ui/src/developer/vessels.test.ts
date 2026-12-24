import { afterEach, describe, expect, test, vi } from "vitest";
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
