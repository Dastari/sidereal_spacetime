import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import {
  createShipDesigner,
  type DesignerLookProps,
  type DesignerModulesProps,
} from ".";

vi.mock("../faction-emblem", () => ({ drawFactionEmblem: () => {} }));
afterEach(() => vi.unstubAllGlobals());

test("the look has a page of its own beside the parts, and says what was chosen", () => {
  const f = kitFixture(1280, 800),
    screen = createShipDesigner(f.ui),
    turned = vi.fn(),
    look = {
      ...{ setColour: vi.fn(), setCockpit: vi.fn(), setEmblem: vi.fn() },
      ...{ setName: vi.fn(), setNumber: vi.fn() },
      colours: [
        { id: "a", label: "First", bands: ["#112233", "#445566"] },
        { id: "b", label: "Second", bands: ["#aa2233", "#445566"] },
      ],
      colour: "a",
      cockpits: [
        { id: "canopy", label: "Canopy" },
        { id: "dome", label: "Dome" },
      ],
      cockpit: "canopy",
      ...{ name: "TEAL", number: "1" },
      emblems: ["none", "leaf"],
      emblem: "none",
    } satisfies DesignerLookProps;
  let props = { look: look as DesignerLookProps };
  f.ui.draw = () =>
    void screen.draw({
      ...{ title: "Ship builder", shipName: "Teal", place: "Berth" },
      ...{ leave: () => {}, shelf: { groups: [], pick: () => {} } },
      ...{ numbers: [], problems: [], turned, ...props },
    });
  f.paint();
  expect(f.has("designer-colours-b")).toBe(false);
  const ink = vi.spyOn(f.ui, "text");
  f.click("designer-sides-look");
  const { x, w } = f.find("designer-emblem-none").rect;
  const none = ink.mock.calls.find(([label]) => label === "None");
  expect(none).toBeDefined();
  expect(none![1]).toBeGreaterThan(x);
  expect(none![1] + 4 * 7).toBeLessThan(x + w);
  expect(turned).toHaveBeenCalledWith("look");
  f.click("designer-colours-b");
  f.click("designer-colours-a");
  expect(look.setColour.mock.calls).toEqual([["b"]]);
  f.click("designer-cockpit-dome");
  expect(look.setCockpit).toHaveBeenCalledWith("dome");
  f.click("designer-emblem-leaf");
  expect(look.setEmblem).toHaveBeenCalledWith("leaf");
  // While the drones work nothing can be chosen, and a hood has no other cockpit.
  props = { look: { ...look, disabled: true, cockpits: undefined } };
  f.paint();
  expect(f.has("designer-cockpit-dome")).toBe(false);
  f.click("designer-colours-b");
  expect(look.setColour).toHaveBeenCalledTimes(1);
});

test("whole parts of a ship are chosen by a picture of the ship, and the page goes with that ship", () => {
  const f = kitFixture(1280, 800),
    screen = createShipDesigner(f.ui),
    choose = vi.fn(),
    shape = {
      strong: true,
      points: [
        [0, -1],
        [3, 0],
        [0, 1],
      ],
    } as const,
    modules = {
      groups: [
        {
          ...{ id: "nose", label: "Nose", value: "long" },
          options: [
            { id: "long", label: "Long", shapes: [shape] },
            { id: "blunt", label: "Blunt", shapes: [shape] },
          ],
        },
      ],
      choose,
    } satisfies DesignerModulesProps;
  let props: { modules?: DesignerModulesProps } = { modules };
  f.ui.draw = () =>
    void screen.draw({
      ...{ title: "Ship builder", shipName: "Teal", place: "Berth" },
      ...{ leave: () => {}, shelf: { groups: [], pick: () => {} } },
      ...{ numbers: [], problems: [], ...props },
    });
  f.paint();
  f.click("designer-sides-modules");
  f.click("designer-module-nose-long");
  f.click("designer-module-nose-blunt");
  expect(choose.mock.calls).toEqual([["nose", "blunt"]]);
  props = {};
  f.paint();
  expect(f.has("designer-module-nose-blunt")).toBe(false);
  expect(f.has("designer-sides-modules")).toBe(false);
});
