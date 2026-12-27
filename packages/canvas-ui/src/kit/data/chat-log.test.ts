import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { createChatLog } from "./chat-log";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("anchors at the end, scrolls into history, and only offers people as targets", () => {
  const f = kitFixture(),
    list = createChatLog(f.ui, "log"),
    pick = vi.fn();
  const items = Array.from({ length: 25 }, (_, i) => ({
    id: String(i),
    text: "<b>plain</b>",
    label: "Radio",
    selectable: i !== 23,
    color: "#ffffff",
  }));
  f.ui.modal = true;
  f.ui.draw = () => list.draw({ x: 10, y: 10, w: 310, h: 200 }, items, pick);
  f.paint();
  expect(f.has("log:23")).toBe(false);
  f.click("log:24");
  expect(pick).toHaveBeenCalledWith(items[24]);
  f.wheel(60, 80, -350);
  expect(list.behind).toBe(true);
  expect(f.has("log:24")).toBe(false);
  list.latest();
  f.advance(500);
  f.paint();
  expect(f.has("log:24")).toBe(true);
});
