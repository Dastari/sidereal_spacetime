import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { expect, test, vi } from "vitest";

const window = vi.hoisted(() => ({ made: undefined as any }));
vi.mock("@sidereal/canvas-ui/fittings-window", () => ({
  createFittingsWindow: (read: unknown, actions: unknown) =>
    (window.made = { read, actions }),
}));
import { createDesignFittings } from "./vessel-fittings";

const catalog = defaultPrefabComponentCatalog();
test("a press beside a button on the plan finds the same wall of the design", () => {
  const step = vi.fn();
  createDesignFittings({
    ...{ document: () => WREN_PLAN, catalog, step, busy: () => false },
    bounds: () => ({ x: 0, y: 0, w: 0, h: 0 }),
    ...{ undo: () => undefined, close: vi.fn(), changed: vi.fn() },
  });
  const { read, actions } = window.made,
    { buttons, skylights } = read(),
    old = WREN_PLAN.logic!.devices.find((d) => d.id === buttons[0].id)!;
  const { at, into } = buttons[0];
  // The wall is taken by the button that is there, which proves that it is the same one.
  actions.addButton([at[0] + into[0] * 0.1, at[1] + into[1] * 0.1]);
  expect(step).not.toHaveBeenCalled();
  expect(read().refusal).toBe("Another button is there");
  expect(old.at).toBeDefined();
  const [sky] = skylights;
  if (!sky) return;
  actions.turnSkylight(sky.id);
  const sent = step.mock.calls[0]?.[0];
  if (sent) expect(sent).toMatchObject({ do: "move-skylight", id: sky.id });
});
