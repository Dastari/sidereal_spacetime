import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { signFontMetrics } from "@sidereal/content/station-sign-text";
import { afterEach, expect, it, vi } from "vitest";
import { createSignAtlas } from "./atlas";

const advance = signFontMetrics.label.advance as Record<string, number>;
/** How much wider the letters come out than in our own typeface. */
let wider = 1;
let drawn: { char: string; x: number; y: number; w: number }[] = [];
const paint = {
  font: "",
  measureText(this: { font: string }, char: string) {
    const em = Number(/(\d+)px/.exec(this.font)![1]);
    return { width: advance[char] * em * wider };
  },
  fillText(char: string, x: number, y: number, most = Infinity) {
    const w = Math.min(this.measureText(char).width, most);
    drawn.push({ char, x, y, w });
  },
};
const context = new Proxy(paint as Record<PropertyKey, unknown>, {
  get: (target, key) =>
    Reflect.get(target, key) ??
    (/^create.*Gradient$/.test(String(key))
      ? () => ({ addColorStop() {} })
      : () => {}),
});

function atlasIn(fonts: EventTarget) {
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext = () => context;
  }
  vi.stubGlobal("OffscreenCanvas", Canvas);
  vi.stubGlobal("document", { fonts });
  const engine = new NullEngine();
  engine.createCanvas = (w, h) => new Canvas(w, h) as never;
  drawn = [];
  return createSignAtlas(new Scene(engine));
}
afterEach(() => {
  wider = 1;
  vi.unstubAllGlobals();
});

it("keeps every letter clear of the next, also in another typeface", () => {
  wider = 1.3;
  atlasIn(new EventTarget());
  expect(drawn.length).toBeGreaterThan(100);
  drawn.forEach(({ char, x, y, w }, i) => {
    const next = drawn[i + 1];
    if (next?.y === y)
      expect(x + w, `${char} runs into ${next.char}`).toBeLessThan(next.x);
  });
});

it("draws the letters again when their typeface comes late", () => {
  wider = 1.3;
  const fonts = new EventTarget(),
    { texture } = atlasIn(fonts),
    first = drawn;
  const update = vi.spyOn(texture, "update");
  drawn = [];
  // Another typeface has come, not this one.
  fonts.dispatchEvent(new Event("loadingdone"));
  expect(drawn).toHaveLength(0);
  wider = 1;
  fonts.dispatchEvent(new Event("loadingdone"));
  const places = (letters: typeof drawn) =>
    letters.map(({ char, x, y }) => [char, x, y]);
  expect(places(drawn)).toEqual(places(first));
  expect(update).toHaveBeenCalledTimes(1);
  // Once is enough.
  fonts.dispatchEvent(new Event("loadingdone"));
  expect(update).toHaveBeenCalledTimes(1);
});

it("does not draw for a station that has gone", () => {
  wider = 1.3;
  const fonts = new EventTarget(),
    { texture } = atlasIn(fonts);
  drawn = [];
  texture.dispose();
  wider = 1;
  fonts.dispatchEvent(new Event("loadingdone"));
  expect(drawn).toHaveLength(0);
});
