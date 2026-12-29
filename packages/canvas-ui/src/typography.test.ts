import { expect, test, vi } from "vitest";
import { canvasFont, loadCanvasFonts, watchCanvasFonts } from "./typography";

test("rarer characters wait until they are drawn, then the interface repaints", async () => {
  const loaded: string[] = [];
  class Face {
    constructor(
      readonly family: string,
      readonly source: string,
      readonly options: { unicodeRange?: string },
    ) {}
    load() {
      loaded.push(this.source);
      return Promise.resolve(this);
    }
  }
  const added: Face[] = [],
    fonts = Object.assign(new EventTarget(), {
      add: (face: Face) => added.push(face),
    });
  vi.stubGlobal("FontFace", Face);
  vi.stubGlobal("document", { fonts });
  try {
    const changed = vi.fn(),
      stop = watchCanvasFonts(changed);
    await loadCanvasFonts();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(loaded).toHaveLength(5);
    expect(
      added.find((face) => face.family === "Sidereal Display")?.source,
    ).toContain("SiderealDisplay-Regular.woff2");
    expect(loaded.filter((source) => source.includes("-more"))).toEqual([]);
    // Every file that waits says for which characters.
    const waiting = added.filter(({ source }) => !loaded.includes(source));
    expect(waiting).toHaveLength(3);
    for (const { options } of waiting)
      expect(options.unicodeRange).toBeTruthy();

    fonts.dispatchEvent(new Event("loadingdone"));
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    fonts.dispatchEvent(new Event("loadingdone"));
    expect(changed).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("display lettering is opt-in and keeps a fallback for missing glyphs", () => {
  expect(canvasFont(36, "display")).toBe(
    '400 36px "Sidereal Display", Orbitron, Rajdhani, "Fira Sans", sans-serif',
  );
  expect(canvasFont(36, "title")).toContain('"Orbitron"');
  expect(canvasFont(16, "body")).toContain('"Fira Sans"');
});

test("a late font repaints every waiting screen but a new screen already has it", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((done) => {
    finish = done;
  });
  vi.stubGlobal(
    "FontFace",
    class {
      load() {
        return pending;
      }
    },
  );
  const fonts = Object.assign(new EventTarget(), { add() {} });
  vi.stubGlobal("document", { fonts });
  const first = vi.fn(),
    second = vi.fn(),
    gone = vi.fn(),
    later = vi.fn();
  const stop = [watchCanvasFonts(first), watchCanvasFonts(second)];
  try {
    watchCanvasFonts(gone)();
    finish();
    await loadCanvasFonts();
    stop.push(watchCanvasFonts(later));
    await Promise.resolve();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();
    fonts.dispatchEvent(new Event("loadingdone"));
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);
    expect(later).toHaveBeenCalledTimes(1);
    expect(gone).not.toHaveBeenCalled();
  } finally {
    for (const off of stop) off();
    vi.unstubAllGlobals();
  }
});
