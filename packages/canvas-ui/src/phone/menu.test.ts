import { expect, it } from "vitest";
import { menuParent } from "./menu";
it("backs out of settings a level at a time and opens the ship directly", () => {
  expect(menuParent("Graphics")).toBe("Settings");
  expect(menuParent("Settings")).toBe("Home");
  expect(menuParent("Vessel")).toBe("Home");
  expect(menuParent("Home")).toBeUndefined();
});
