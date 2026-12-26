import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { createReadingWindow, type ReadingView } from "./reading";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("reveals the finished note without pointer or keyboard input", () => {
  const kit = kitFixture(1920, 1080);
  const words: string[] = [];
  kit.ui.ctx.fillText = (word) => void words.push(word);
  let view: ReadingView = {
    name: "Folded note",
    kind: "note",
    state: "reading",
    share: 0,
  };
  const window = createReadingWindow(() => view, { close: vi.fn() });
  kit.ui.draw = () => window.draw(kit.ui);
  kit.paint();
  expect(words).toContain("Reading");
  view = { ...view, state: "read", text: "Visit the yard." };
  kit.advance(2000);
  kit.ui.paint();
  expect(words).toContain("Visit the yard.");
});
