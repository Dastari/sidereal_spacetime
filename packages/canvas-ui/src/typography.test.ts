import { expect, test, vi } from "vitest";
import { loadCanvasFonts, watchCanvasFonts } from "./typography";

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
    expect(loaded).toHaveLength(4);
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
