import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { createShipDesigner, type DesignerLookProps } from ".";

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
  f.click("designer-sides-look");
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
