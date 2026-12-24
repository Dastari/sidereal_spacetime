import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { drawWarning, warningRect, warningRevision } from "./warning";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const warning = {
  who: "Common Watch",
  text: "No drawn weapons here.",
  tone: "warning",
  leftMs: 5_400,
  ofMs: 8_000,
} as const;

it("asks for a new picture ten times a second and only while it counts", () => {
  const at = (leftMs: number) => warningRevision({ ...warning, leftMs });
  expect(at(5_400)).toBe(at(5_310));
  expect(at(5_400)).not.toBe(at(5_200));
  expect(warningRevision(undefined)).toBe("");
});
it("stays inside a narrow screen", () => {
  const r = warningRect({ width: 390, height: 844 });
  expect(r.x).toBeGreaterThanOrEqual(12);
  expect(r.x + r.w).toBeLessThanOrEqual(378);
});
it("counts whole seconds, and takes no clicks", () => {
  const words: string[] = [];
  kit.ui.ctx.fillText = (text) => void words.push(text);
  kit.ui.draw = () =>
    drawWarning(kit.ui, warningRect({ width: 800, height: 600 }), warning);
  kit.paint();
  expect(words).toContain("6");
  expect(kit.ui.hits).toEqual([]);
});
it("never cuts a line that fits on two", () => {
  const words: string[] = [];
  kit.ui.ctx.fillText = (text) => void words.push(text);
  // Seven pixels a letter here: a little more than one line has room for.
  const text = "word ".repeat(12).trim();
  kit.ui.draw = () =>
    drawWarning(
      kit.ui,
      { x: 0, y: 0, w: 480, h: 64 },
      { who: "Common Watch", text, tone: "danger" },
    );
  kit.paint();
  expect(words.join(" ")).toContain("word word");
  expect(words.join("")).not.toContain("…");
});
