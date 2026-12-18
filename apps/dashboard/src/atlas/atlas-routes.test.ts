import { describe, it, expect } from "vitest";
import { sections, readStudio, studioHash, draftMode } from "./atlas-routes";
describe("Atlas navigation", () => {
  it("round trips every studio without dropping a library selection", () => {
    const base = "#asset=a%2Fb&theme=rust";
    for (const { pages } of sections)
      for (const page of pages) {
        const url = studioHash(page, base);
        expect(readStudio(url, true)).toBe(page);
        expect(studioHash("models", url)).toBe(base);
      }
  });
  it("supports previous station URLs and falls back for unavailable pages", () => {
    expect(readStudio("#studio=station", false)).toBe("station");
    expect(readStudio("#studio=ships", false)).toBe("models");
    expect(readStudio("#studio=toString", true)).toBe("models");
  });
  it("shares a draft only between wardrobe and motion arena", () => {
    expect(draftMode("crew")).toBe(draftMode("arena"));
    expect(draftMode("npcs")).not.toBe(draftMode("crew"));
    expect(draftMode("quests")).not.toBe(draftMode("npcs"));
  });
});
