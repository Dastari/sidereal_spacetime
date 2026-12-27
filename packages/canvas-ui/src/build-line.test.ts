import { expect, test, vi } from "vitest";
import {
  buildLineLayout,
  createBuildLineView,
  type BuildLineState,
} from "./build-line";
import { serviceTestUi } from "./kit/test-ui";
import type { Rect } from "./layout";
import { every } from "@sidereal/content/test-every";

function open(
  size: { width: number; height: number },
  over: Partial<BuildLineState> = {},
) {
  const actions = {
    choose: vi.fn(),
    turn: vi.fn(),
    next: vi.fn(),
    clear: vi.fn(),
    build: vi.fn(),
  };
  const state = {
    tools: [
      { id: "belt", name: "Belt", text: "1 iron ingot each", icon: "move" },
      { id: "take", name: "Take away", text: "Gives all back", icon: "trash" },
    ] as const,
    selected: "belt",
    note: "A whole line fits into this room.",
    status: "Fits: 1 belt",
    tone: "ok" as const,
    price: "Costs 1 iron ingot",
    metal: "Carried: 5 iron ingots. In crates here: no metal.",
    planned: true,
    plan: "one belt",
    canBuild: true,
    pending: false,
    level: { name: "Level 1 of 3", text: "On the deck", next: actions.next },
    ...actions,
    ...over,
  } satisfies BuildLineState as BuildLineState & { status: string };
  const close = vi.fn();
  const buttons = new Map<string, { run: () => void; off: boolean }>();
  const ui = serviceTestUi(
    {
      button: ((
        id: string,
        _label: string,
        _r: Rect,
        run: () => void,
        o?: { disabled?: boolean },
      ) => void buttons.set(id, { run, off: !!o?.disabled })) as never,
    },
    size,
  );
  let now: BuildLineState = state;
  const view = createBuildLineView(() => now, close);
  view.draw(ui);
  return {
    ui,
    view,
    buttons,
    actions,
    close,
    change: (part: Partial<BuildLineState>) => (now = { ...now, ...part }),
  };
}

test("every control lies on the screen and apart at every size", () =>
  every(
    [
      [1440, 900],
      [1280, 720],
      [900, 420],
      [844, 390],
      [390, 780],
      [320, 480],
    ],
    (w, h) => {
      const { panel, bar, list, buttons, text } = buildLineLayout(
        { x: 0, y: 0, w, h },
        11,
      );
      const all = [...list, ...buttons];
      for (const r of [bar, text, ...all, ...(panel ? [panel] : [])]) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(w);
        expect(r.y + r.h).toBeLessThanOrEqual(h);
      }
      const apart = (a: Rect, b: Rect) =>
        a.x + a.w <= b.x ||
        b.x + b.w <= a.x ||
        a.y + a.h <= b.y ||
        b.y + b.h <= a.y;
      all.push(text);
      for (const [i, a] of all.entries())
        for (const b of all.slice(i + 1)) expect(apart(a, b)).toBe(true);
      if (panel) expect(apart(panel, bar)).toBe(true);
    },
  ));

test("every piece has room for its name on a small screen", () =>
  every(
    [
      [1024, 640],
      [390, 780],
    ],
    (w, h) => {
      const { list } = buildLineLayout({ x: 0, y: 0, w, h }, 15);
      expect(Math.min(...list.map((r) => r.w))).toBeGreaterThan(70);
    },
  ));

test("the room takes the pointer and the keys for turning and walking", () => {
  const { ui, view } = open({ width: 1280, height: 720 });
  expect([ui.modal, ui.allowScenePointer]).toEqual([true, true]);
  expect(ui.sceneKeyCodes!.has("KeyR")).toBe(true);
  expect(ui.sceneKeyCodes!.has("KeyF")).toBe(true);
  expect(ui.sceneKeyCodes!.has("KeyW")).toBe(true);
  expect(ui.sceneKeyCodes!.has("KeyE")).toBe(false);
  expect(view.allowWalking).toBe(true);
});

test("it builds the plan that is drawn, never a later one", () => {
  const { buttons, actions, change } = open({ width: 1280, height: 720 });
  change({ plan: "three belts" });
  buttons.get("build-commit")!.run();
  expect(actions.build).not.toHaveBeenCalled();
  // What the pointer says meanwhile does not matter.
  change({ plan: "one belt", status: "There is no free floor." });
  buttons.get("build-commit")!.run();
  expect(actions.build).toHaveBeenCalledOnce();
  buttons.get("build-tool-take")!.run();
  expect(actions.choose).toHaveBeenCalledWith("take");
  buttons.get("build-level")!.run();
  expect(actions.next).toHaveBeenCalledOnce();
});

test("while it waits for the ship nothing can be pressed or closed", () => {
  const { buttons, close, view } = open(
    { width: 390, height: 780 },
    { pending: true },
  );
  expect([...buttons.values()].every(({ off }) => off)).toBe(true);
  view.close!();
  expect(close).not.toHaveBeenCalled();
});

test("a long refusal can be read to its end at every size", () =>
  every(
    [
      [1280, 720],
      [390, 780],
    ],
    (width, height) => {
      const status =
        "Your pack has no room for 62 iron ingots and 7 copper cathodes. Leave one crate here until last, and they go into it";
      const { ui, view } = open({ width, height }, { status, tone: "problem" });
      const words: string[] = [];
      ui.text = ((text: string) => void words.push(text)) as never;
      view.draw(ui);
      expect(words.join(" ")).toContain(status);
    },
  ));

test("a phone says what the chosen piece costs", () => {
  const { ui, view } = open({ width: 390, height: 780 }, { price: "" });
  const words: string[] = [];
  ui.text = ((text: string) => void words.push(text)) as never;
  view.draw(ui);
  expect(words).toContain("Belt: 1 iron ingot each");
});

test("a small screen can be left without a keyboard", () => {
  const { buttons, close } = open(
    { width: 390, height: 780 },
    { planned: false, canBuild: false },
  );
  buttons.get("build-clear")!.run();
  expect(close).toHaveBeenCalled();
});

test("size buttons keep the chosen machine and expose its full cost and load on a phone", () => {
  const tools = [
    { id: "belt", name: "Belt", text: "1 iron", icon: "move" },
    {
      id: "largePress",
      group: "Large",
      family: "press",
      name: "Large press",
      text: "96 iron, 24 copper",
      icon: "hammer",
    },
    {
      id: "largeSmelter",
      group: "Large",
      family: "smelter",
      name: "Large smelter",
      text: "48 iron, 12 copper",
      detail: "3 × 6 m · 3 lanes · 180 kW",
      icon: "smelter",
    },
    {
      id: "smelter",
      group: "Small",
      family: "smelter",
      name: "Small smelter",
      text: "16 iron, 4 copper",
      icon: "smelter",
    },
  ] as const;
  const { buttons, actions, view, ui, change } = open(
    { width: 390, height: 780 },
    { tools, selected: "smelter" },
  );
  buttons.get("build-group-Large")!.run();
  expect(actions.choose).toHaveBeenCalledWith("largeSmelter");
  change({ selected: "largeSmelter" });
  const words: string[] = [];
  ui.text = ((t: string) => void words.push(t)) as never;
  view.draw(ui);
  expect(words.join(" ")).toContain("48 iron, 12 copper");
  expect(words.join(" ")).toContain("3 × 6 m · 3 lanes · 180 kW");
});

test.each([
  [1280, 720],
  [390, 844],
])(
  "the seven build groups have two rows of full labels at %d × %d",
  (width, height) => {
    const names = ["Line", "Small", "Medium", "Large", "XL", "High", "Job"];
    const { ui, view } = open(
      { width, height },
      {
        selected: "Line",
        tools: names.map((name) => ({
          id: name,
          group: name === "Line" ? undefined : name,
          name,
          text: "",
          icon: "grid",
        })),
      },
    );
    const labels: string[] = [],
      rows = new Set<number>();
    ui.text = ((text: string) => void labels.push(text)) as never;
    ui.button = ((
      id: string,
      _label: string,
      rect: Rect,
      _run: unknown,
      o: { content?: (state: { offset: number }) => void },
    ) => {
      if (!id.startsWith("build-group-")) return;
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(width);
      rows.add(rect.y);
      o.content?.({ offset: 0 });
    }) as never;
    view.draw(ui);
    expect(rows.size).toBe(2);
    expect(labels).toEqual(expect.arrayContaining(names));
  },
);

test("the bar never hides the room while a machine is chosen on a laptop screen", () => {
  // Three kinds and four sizes over ten machines.
  const { wide, panel, bar } = buildLineLayout(
    { x: 0, y: 0, w: 1280, h: 720 },
    10,
    true,
    true,
    true,
  );
  expect(wide).toBe(true);
  expect(bar.h).toBeLessThan(120);
  expect(bar.x + bar.w).toBeLessThanOrEqual(panel!.x);
  expect(bar.y).toBeGreaterThan(560);
  expect(panel!.y + panel!.h).toBeLessThanOrEqual(720);
});
