import { expect, test } from "vitest";
import { stationScreens } from "@sidereal/content/station-screens";
import type { WorldScreen } from "@sidereal/content/world-screens";
import {
  type CameraPageFeed,
  createCameraPage,
  letterM,
  readable,
} from "./camera-page";

test("words on a screen are large or not there at all", () => {
  const wall = stationScreens("keystone").find(
      ({ id }) => id === "screen-hq-wall",
    )!,
    main = wall.slots.find((slot) => slot.main)!,
    letter = letterM(main.h * wall.heightM);
  // From the room a metre is about 67 pixels at 1080 lines, on a small window 45.
  expect(readable(letter, 67)).toBe(true);
  expect(readable(letter, 45)).toBe(false);
  // The desk of a pilot has no words until somebody goes close.
  expect(readable(letterM(0.36), 67)).toBe(false);
  expect(readable(letterM(0.36), 900)).toBe(true);
  // No flicker of a word at one distance.
  expect(readable(letter, 63)).toBe(false);
  expect(readable(letter, 63, true)).toBe(true);
});

test.each([
  [1.6, 0.9],
  [0.6, 1.2],
  [1, 1],
  [4, 0.6],
])(
  "name and time stay on a glass of %f by %f metres, one beside or over the other",
  (widthM, heightM) => {
    const lines: { text: string; from: number; to: number; y: number }[] = [];
    let px = 0;
    const g = new Proxy(
      {
        set font(value: string) {
          px = Number(/(\d+)px/.exec(value)![1]);
        },
        textAlign: "left",
        // Half as wide as high, as the letters of the interface are.
        measureText: (text: string) => ({ width: text.length * px * 0.5 }),
        fillText(
          this: { textAlign: string },
          text: string,
          x: number,
          y: number,
        ) {
          const wide = text.length * px * 0.5,
            from = this.textAlign === "right" ? x - wide : x;
          lines.push({ text, from, to: from + wide, y });
        },
      } as Record<string, unknown>,
      { get: (of, key) => of[key as string] ?? (() => undefined) },
    ) as unknown as CanvasRenderingContext2D;
    const width = widthM * 400,
      height = heightM * 400;
    createCameraPage(
      () => [
        {
          ...{ feed: "cam", x: 0, y: 0, w: 1, h: 1, main: true, state: "live" },
          name: "Promenade west 12",
        },
      ],
      () => 400,
    ).paint(g, { width, height }, { widthM, heightM } as WorldScreen, 0);
    expect(lines).toHaveLength(2);
    const [time, name] = lines as [(typeof lines)[0], (typeof lines)[0]];
    for (const { from, to, y } of lines) {
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThanOrEqual(width);
      expect(y).toBeLessThan(height);
    }
    // Beside each other with room between, or no digit of the name joins the time.
    expect(
      time.from - name.to >= (time.to - time.from) * 0.18 ||
        Math.abs(name.y - time.y) > 8,
    ).toBe(true);
  },
);

function caption(main: boolean) {
  const feed: CameraPageFeed = {
    ...{ feed: "A", name: "Cabin", state: main ? "live" : "connecting", main },
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  };
  let pixels = 40;
  const page = createCameraPage(
    () => [feed],
    () => pixels,
  );
  const g = new Proxy(
    {},
    { get: () => () => ({ width: 10 }) },
  ) as CanvasRenderingContext2D;
  return {
    feed,
    paint(at = 40) {
      pixels = at;
      return page.paint(
        g,
        { width: 512, height: 288 },
        { widthM: 1.2, heightM: 0.7 } as WorldScreen,
        0,
      );
    },
  };
}

test("a camera cut only changes the caption when the new words can be seen", () => {
  const { feed, paint } = caption(true);
  expect(paint()).toBeDefined();
  feed.feed = "B";
  feed.name = "Exit";
  expect(paint()).toBeUndefined();
  expect(paint(360)).toBeDefined();
  feed.feed = "C";
  expect(paint(360)).toBeUndefined();
  feed.name = "Cabin";
  expect(paint(360)).toBeDefined();
});

test("a small feed has no live dot but still shows lost signal", () => {
  const { feed, paint } = caption(false);
  expect(paint()).toBeDefined();
  feed.state = "live";
  expect(paint()).toBeUndefined();
  feed.state = "no-signal";
  expect(paint()).toBeDefined();
  feed.state = "no-access";
  expect(paint()).toBeUndefined();
});
