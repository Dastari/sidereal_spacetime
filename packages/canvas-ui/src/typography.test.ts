import { afterEach, expect, test, vi } from "vitest";
import { canvasFont, loadCanvasFonts } from "./typography";
afterEach(() => vi.unstubAllGlobals());

test("control, reading, title and numeric fonts have local fallbacks", () => {
  expect(canvasFont(14)).toMatch(/^700 14px "Rajdhani", .*sans-serif$/);
  expect(canvasFont(14, "body")).toContain('"Fira Sans"');
  expect(canvasFont(19, "title")).toContain('"Orbitron"');
  expect(canvasFont(14, "number")).toContain('"Geist Mono", monospace');
});

test("entry and helm share a load even if one asset fails", async () => {
  const add = vi.fn(),
    attempts: string[] = [];
  class TestFace {
    constructor(
      public family: string,
      public src: string,
    ) {}
    async load() {
      attempts.push(this.family);
      if (this.family === "Orbitron") throw new Error("unavailable");
    }
  }
  vi.stubGlobal("FontFace", TestFace);
  const fonts = { add } as unknown as FontFaceSet;
  const ready = loadCanvasFonts(fonts);
  expect(loadCanvasFonts(fonts)).toBe(ready);
  await ready;
  expect(attempts).toEqual(["Rajdhani", "Fira Sans", "Orbitron", "Geist Mono"]);
  expect(add).toHaveBeenCalledTimes(4);
  for (const [face] of add.mock.calls)
    expect(face.src).toMatch(/fonts\/.*\.ttf/);
});
