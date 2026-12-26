import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { createPropertyGrid, type PropertyGroup } from "./property-grid";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("updates slider fields via pointer drag, keyboard arrows, clamping and reset", () => {
  const f = kitFixture(480, 320);
  const grid = createPropertyGrid(f.ui, "props", { label: "Values" });
  let density = 40;
  const onChange = vi.fn((next: number) => {
    density = next;
  });
  const onReset = vi.fn(() => {
    density = 25;
  });

  const groups = (): PropertyGroup[] => [
    {
      id: "field",
      title: "Asteroid field",
      fields: [
        {
          id: "density",
          label: "Density",
          kind: "slider",
          value: density,
          min: 0,
          max: 100,
          step: 5,
          unit: "/km²",
          onChange,
          onReset,
        },
        {
          id: "locked",
          label: "Locked slider",
          kind: "slider",
          value: 50,
          min: 0,
          max: 100,
          step: 5,
          disabled: true,
          onChange: vi.fn(),
        },
      ],
    },
  ];

  f.ui.draw = () =>
    grid.draw({ x: 0, y: 0, w: 480, h: 320 }, { groups: groups() });
  f.paint();

  const slider = f.find("props-field-density");
  expect(slider.a11y?.role).toBe("slider");
  // Drag across the track to near 75%
  const startX = slider.rect.x + slider.rect.w * 0.4;
  const endX = slider.rect.x + slider.rect.w * 0.75;
  const midY = slider.rect.y + slider.rect.h / 2;
  f.pointer("pointermove", startX, midY);
  f.pointer("pointerdown", startX, midY);
  f.pointer("pointermove", endX, midY);
  f.pointer("pointerup", endX, midY);
  f.paint();
  expect(density).toBeGreaterThanOrEqual(70);
  expect(density).toBeLessThanOrEqual(80);
  expect(density % 5).toBe(0);

  // Keyboard stepping & clamping
  f.ui.focus = "props-field-density";
  const beforeKey = density;
  f.key("ArrowRight");
  f.paint();
  expect(density).toBe(Math.min(100, beforeKey + 5));
  f.key("End");
  f.paint();
  expect(density).toBe(100);
  f.key("Home");
  f.paint();
  expect(density).toBe(0);

  // Reset button restores value
  f.click("props-field-density-reset");
  f.paint();
  expect(onReset).toHaveBeenCalledTimes(1);
  expect(density).toBe(25);

  // Disabled slider ignores input
  const locked = f.find("props-field-locked");
  expect(locked.disabled).toBe(true);
  expect(locked.change).toBeUndefined();
});

it("applies a typed text before the control that is pressed next, however quick the press", () => {
  const f = kitFixture(480, 320);
  const grid = createPropertyGrid(f.ui, "props", { label: "Values" });
  let story = { name: "Old", on: false };
  f.ui.draw = () => {
    // As in the editors: every field changes the values that it was drawn with.
    const drawn = story;
    grid.draw(
      { x: 0, y: 0, w: 480, h: 320 },
      {
        groups: [
          {
            id: "main",
            title: "Story",
            fields: [
              {
                id: "name",
                label: "Name",
                kind: "text",
                value: drawn.name,
                onChange: (name) => {
                  story = { ...drawn, name };
                },
              },
              {
                id: "on",
                label: "On",
                kind: "toggle",
                value: drawn.on,
                onChange: (on) => {
                  story = { ...drawn, on };
                },
              },
            ],
          },
        ],
      },
    );
  };
  f.paint();
  f.click("props-main-name");
  f.find("props-main-name").edit!.change("New");
  f.paint();
  f.click("props-main-on");
  expect(story).toEqual({ name: "New", on: true });
});

it("leaves a name on Enter, so the next key is a command and not a letter", () => {
  const f = kitFixture(480, 320),
    grid = createPropertyGrid(f.ui, "props", { label: "Values" });
  let name = "Hangar 1";
  f.ui.draw = () =>
    grid.draw(
      { x: 0, y: 0, w: 480, h: 320 },
      {
        groups: [
          {
            ...{ id: "room", title: "Room" },
            fields: [
              {
                ...{ id: "name", label: "Name", value: name },
                kind: "text",
                onChange: (next) => (name = next),
              },
            ],
          },
        ],
      },
    );
  f.paint();
  f.click("props-room-name");
  expect(f.ui.focus).toBe("props-room-name");
  f.type("x");
  f.key("Enter");
  expect(name).toContain("x");
  expect(f.ui.focus).toBe("");
  expect(f.ui.blocked()).toBe(false);
});

it("shows a long help line whole, and the next setting below it", () => {
  const f = kitFixture(480, 320),
    grid = createPropertyGrid(f.ui, "props", { label: "Values" }),
    help = "Drawn while it works. A ship or a station without it stops.",
    drawn: string[] = [];
  f.ui.ctx.fillText = (text: string) => void drawn.push(text);
  const speed = (id: string, description?: string) => ({
    ...{ id, label: id, value: 1, description },
    kind: "number" as const,
    onChange: vi.fn(),
  });
  f.ui.draw = () => {
    drawn.length = 0;
    grid.draw(
      { x: 0, y: 0, w: 480, h: 320 },
      {
        groups: [
          { id: "a", title: "A", fields: [speed("power", help), speed("b")] },
        ],
      },
    );
  };
  f.paint();
  const first = drawn.findIndex((text) => text.startsWith("Drawn while"));
  expect(drawn.slice(first, first + 2).join(" ")).toBe(help);
  const top = (id: string) => f.find(`props-a-${id}`).rect;
  expect(top("b").y - top("power").y).toBeGreaterThanOrEqual(
    top("power").h + 2 * 15,
  );
});
