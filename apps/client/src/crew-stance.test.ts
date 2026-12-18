import { expect, it } from "vitest";
import { nextCrewStance, resolveCrewStance } from "./crew-stance";
it("cycles all long poses and falls back cleanly on a change of item", () => {
  expect(nextCrewStance("hip", "rifle")).toBe("aim");
  expect(nextCrewStance("aim", "rifle")).toBe("scoped");
  expect(nextCrewStance("scoped", "rifle")).toBe("hip");
  for (const pose of ["pistol", undefined]) {
    expect(resolveCrewStance("scoped", pose)).toBe("aim");
    expect(nextCrewStance("scoped", pose)).toBe("hip");
    expect(nextCrewStance("hip", pose)).toBe("aim");
    expect(nextCrewStance("aim", pose)).toBe("hip");
  }
});
