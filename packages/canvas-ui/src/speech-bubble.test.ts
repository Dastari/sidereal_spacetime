import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  drawSpeechBubble,
  placeSpeech,
  speechRevision,
  wordsOut,
  type SpeechBubble,
} from "./speech-bubble";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const bounds = { x: 0, y: 0, w: 960, h: 640 };
const bubble = (more: Partial<SpeechBubble> = {}): SpeechBubble => ({
  id: "keystone.general",
  text: "If you touch it, you hold it. If you drop it, it's yours.",
  shown: 99,
  x: 480,
  y: 300,
  ...more,
});

it("shows whole words as they are said", () => {
  expect(wordsOut("Hello there", 0)).toBe("");
  expect(wordsOut("Hello there", 1)).toBe("Hello");
  expect(wordsOut("Hello there", 6)).toBe("Hello there");
  expect(wordsOut("Hello there", 99)).toBe("Hello there");
});

it("asks for a new picture only for a new word or a real move", () => {
  const at = (more: Partial<SpeechBubble>) => speechRevision([bubble(more)]);
  expect(at({ shown: 1 })).toBe(at({ shown: 2 }));
  expect(at({ shown: 1 })).not.toBe(at({ shown: 4 }));
  expect(at({ x: 480 })).toBe(at({ x: 480.6 }));
  expect(at({ x: 480 })).not.toBe(at({ x: 484 }));
  expect(speechRevision([])).toBe("");
});

it("stands above the head and gives way to what the player works with", () => {
  const size = { w: 200, h: 56 },
    head = { x: 480, y: 300 };
  const free = placeSpeech(head, size, bounds)!;
  expect(free.y + free.h).toBeLessThan(head.y);
  expect(free.x + free.w / 2).toBeCloseTo(head.x, 0);
  // The actions beside the counter take the right half: it leans to the left.
  const tip = { x: 520, y: 200, w: 200, h: 120 };
  const left = placeSpeech(head, size, bounds, [tip])!;
  expect(left.x + left.w).toBeLessThanOrEqual(tip.x);
  // The whole place is taken: it goes above that, still over the head.
  const wide = { x: 300, y: 226, w: 400, h: 60 },
    raised = placeSpeech(head, size, bounds, [wide])!;
  expect(raised.y + raised.h).toBeLessThan(wide.y);
  expect(raised.x + raised.w / 2).toBeCloseTo(head.x, 0);
  // Not so high that nobody knows whose words they are, and not off the screen.
  expect(
    placeSpeech(head, size, bounds, [{ ...wide, y: 100, h: 200 }]),
  ).toBeUndefined();
  expect(
    placeSpeech({ x: 480, y: 110 }, size, bounds, [{ ...wide, y: 50 }]),
  ).toBeUndefined();
});

it("stays in the picture, and away with a head that is not", () => {
  const size = { w: 200, h: 56 };
  const edge = placeSpeech({ x: 60, y: 300 }, size, bounds)!;
  expect(edge.x).toBeGreaterThanOrEqual(8);
  expect(placeSpeech({ x: -5, y: 300 }, size, bounds)).toBeUndefined();
  expect(placeSpeech({ x: 480, y: 30 }, size, bounds)).toBeUndefined();
  expect(placeSpeech({ x: NaN, y: 30 }, size, bounds)).toBeUndefined();
});

it("keeps its size from the first word to the last, and takes no clicks", () => {
  const areas: unknown[] = [];
  for (const shown of [1, 20, 99]) {
    kit.ui.draw = () => {
      areas.push(drawSpeechBubble(kit.ui, bubble({ shown }), { bounds }));
    };
    kit.paint();
  }
  expect(areas[0]).toBeDefined();
  expect(areas[1]).toEqual(areas[0]);
  expect(areas[2]).toEqual(areas[0]);
  expect(kit.ui.hits).toEqual([]);
});

it("says above the words who speaks", () => {
  const drawn = (name?: string) => {
    let area: { h: number } | undefined;
    const text = vi.spyOn(kit.ui, "text");
    text.mockClear();
    kit.ui.draw = () => {
      area = drawSpeechBubble(kit.ui, bubble({ name }), { bounds });
    };
    kit.paint();
    return { h: area!.h, words: text.mock.calls.map(([words]) => words) };
  };
  const named = drawn("Oliver Shevchuk");
  expect(named.words[0]).toBe("Oliver Shevchuk");
  expect(named.h).toBeGreaterThan(drawn().h);
});
