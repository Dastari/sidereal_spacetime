import { describe, it, expect, vi } from "vitest";
import type { CanvasUI } from "./toolkit";
import { trainingGroups, drawTrainingSelectors } from "./training";
describe("training settings", () => {
  it("keeps all outfit choices reachable in compact menus", () => {
    const options = Array.from({ length: 17 }, (_, i) => ({
      group: "Study",
      id: String(i),
      label: "Look " + i,
    }));
    const groups = trainingGroups(options);
    expect(groups.map((g) => g.items.length)).toEqual([8, 8, 1]);
    expect(groups.flatMap((g) => g.items)).toEqual(options);
  });
  it("routes the selected group, lane and reset actions", () => {
    const controls = new Map<string, (value?: string) => void>();
    const ui = {
      select: (
        id: string,
        _label: string,
        _items: string[],
        _v: string,
        _r: unknown,
        fn: () => void,
      ) => controls.set(id, fn),
      button: (id: string, _label: string, _r: unknown, fn: () => void) =>
        controls.set(id, fn),
    } as unknown as CanvasUI;
    const choose = vi.fn();
    drawTrainingSelectors(
      ui,
      { x: 0, y: 0, w: 240, h: 260 },
      {
        kit: [],
        groups: trainingGroups([
          { id: "base", group: "Base", label: "Original" },
          { id: "suit", group: "EVA", label: "Suit" },
        ]),
        lanes: ["Range", "Ramps"],
        lane: "Range",
        rate: 1,
        selected: "",
        worn: "base",
        combat: false,
        crouch: false,
        feedback: "",
        status: "",
        nearby: "",
        targets: [],
      },
      choose,
    );
    controls.get("practice-lane")!("Ramps");
    controls.get("practice-category")!("EVA");
    controls.get("practice-reset")!();
    expect(choose.mock.calls).toEqual([
      ["lane", "Ramps"],
      ["wear", "suit"],
      ["reset"],
    ]);
  });
});
