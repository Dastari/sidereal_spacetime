import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { expect, it, vi } from "vitest";
import { drawActionBar, ringBarRect, showsRings } from "./action-bar";
import { createRest, REST } from "./bar";
import { kitFixture } from "./kit/test-fixture";

type Options = Parameters<typeof drawActionBar>[2];
/** A carbine on 1, a cutter on 3, a medkit on 0 and a learned skill on 6. */
function bar(width: number, height: number, patch: Partial<Options> = {}) {
  const kit = kitFixture(width, height),
    item = (id: string, equipped = false) => ({
      ...{
        id,
        equipped,
        quantity: 1,
        definition: itemDefinitionOf({ definitionId: id })!,
      },
    }),
    activate = vi.fn();
  const options: Options = {
    entries: [
      ...[item("carbine", true), undefined, item("plasma-cutter")],
      ...Array.from({ length: 5 }, () => undefined),
    ],
    quick: [undefined, item("medkit")],
    ...{ assign: false, pending: false, icon: () => {}, clear: vi.fn() },
    ...{ activate, activateQuick: vi.fn() },
    abilities: [{ id: "brace", slot: 0, readyAt: 0 }],
    ...patch,
  };
  kit.ui.draw = () =>
    void drawActionBar(
      kit.ui,
      ringBarRect(width, height, options.abilities),
      options,
    );
  kit.paint();
  const ids = () => kit.ui.hits.map((h) => h.id);
  return { ...kit, ids, activate };
}

it("shows only what the hands can do now, on the keys it always had", () => {
  const kit = bar(1920, 1080),
    { ids, find, activate } = kit;
  expect(ids()).toEqual(["tool-0", "tool-2", "ability-foot-0", "quick-slot-1"]);
  expect(find("tool-2").label).toMatch(/^3: /);
  kit.click("tool-2");
  expect(activate).toHaveBeenCalledWith(2);
});

it("offers the empty places while the player arranges the bar", () => {
  const { ids } = bar(1280, 720, { assign: true });
  expect(ids().filter((id) => /^(tool|quick)/.test(id))).toEqual([
    ...["tool-0", "tool-1", "tool-2", "tool-3", "tool-4"],
    ...["quick-slot-0", "quick-slot-1"],
  ]);
  expect(ids()).toContain("clear-tool-0");
  expect(ids()).not.toContain("clear-tool-1");
});

it("keeps all of it on the screen and apart", () => {
  for (const [w, h] of [
    [1000, 560],
    [1280, 720],
    [3440, 1440],
  ] as const) {
    const { ui } = bar(w, h, { assign: true });
    const rects = ui.hits
      .filter((hit) => !hit.id.startsWith("clear"))
      .map((hit) => hit.rect)
      .sort((a, b) => a.x - b.x);
    rects.forEach((r, i) => {
      expect(r.y + r.h).toBeLessThan(h);
      if (i) expect(r.x).toBeGreaterThan(rects[i - 1]!.x + rects[i - 1]!.w);
    });
  }
});

it("leaves tiny windows and fingers the bar they had", () => {
  const at = (width: number, height: number) => {
    const { ui, paint } = kitFixture(width, height);
    paint();
    return ui;
  };
  expect(showsRings(at(1280, 720))).toBe(true);
  expect(showsRings(at(800, 480))).toBe(true);
  expect(showsRings(at(760, 480))).toBe(false);
  const ui = at(1280, 720);
  ui.pointerType = "touch";
  expect(showsRings(ui)).toBe(false);
});

it("stands clear of the player and their suit in a small window", () => {
  // The ring of the player and beside it what the suit has left.
  const taken = 22 + 124 + 10 + 112;
  for (const width of [800, 900, 1024, 1280]) {
    const { x, w } = ringBarRect(width, 540);
    expect(x).toBeGreaterThan(taken);
    expect(x + w).toBeLessThanOrEqual(width);
  }
  // With room for it the bar stands in the middle.
  const { x, w } = ringBarRect(1280, 720);
  expect(x + w / 2).toBe(640);
});

it("steps back when nothing happens, and returns at once", () => {
  const rest = createRest(),
    end = REST.afterMs + REST.fadeMs;
  expect(rest(0, "a", false)).toEqual({ strength: 1, next: REST.afterMs });
  expect(rest(end, "a", false)).toEqual({ strength: REST.strength });
  // Another thing in the hands, a hit or a wait that ends.
  expect(rest(end + 1, "b", false).strength).toBe(1);
  // While a weapon is up it stays, without asking for frames.
  expect(rest(3 * end, "b", true)).toEqual({ strength: 1 });
  expect(rest(3 * end + 10, "b", false).strength).toBe(1);
  // Without motion it goes in one step.
  expect(rest(5 * end - REST.fadeMs, "b", false, true).strength).toBe(
    REST.strength,
  );
});
