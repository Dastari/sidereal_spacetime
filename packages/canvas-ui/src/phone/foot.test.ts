import { expect, it } from "vitest";
import { useLabel } from "./foot";
it("names the target of a bare action and keeps complete prompts intact", () => {
  expect(useLabel("Open", "Locker")).toBe("Open LOCKER");
  expect(useLabel("Take the helm", "Pilot chair")).toBe("Take the helm");
  expect(useLabel("Talk with AISHA", "Aisha Masuda")).toBe("Talk with AISHA");
  expect(useLabel("Buy PISTOL, 600 cr", "Display island")).toBe(
    "Buy PISTOL, 600 cr",
  );
});
