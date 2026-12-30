import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { drawButton } from "./button";

afterEach(() => vi.unstubAllGlobals());
it("keeps a borderless action interactive across its full box and from the keyboard", () => {
  const f = kitFixture(),
    run = vi.fn();
  const box = { x: 20, y: 20, w: 106, h: 48 };
  f.ui.draw = () =>
    drawButton(f.ui, "back", "Back", box, run, {
      variant: "ghost",
      bare: true,
    });
  f.paint();
  expect(f.find("back").rect).toEqual(box);
  f.clickAt(22, 22);
  expect(run).toHaveBeenCalledOnce();
  f.ui.modal = true;
  f.ui.keyboard = true;
  f.ui.focus = "back";
  f.key("Enter");
  expect(run).toHaveBeenCalledTimes(2);
});
