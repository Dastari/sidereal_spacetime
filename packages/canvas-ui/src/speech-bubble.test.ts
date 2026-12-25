import { describe, expect, test } from "vitest";
import { faceBox, placeSpeech } from "./speech-bubble";

describe("speech-bubble placement", () => {
  test("anchors above the speaker head and leans clear of another person's face", () => {
    const bounds = { x: 0, y: 0, w: 1440, h: 900 };
    const otherFace = faceBox({ x: 700, y: 390, h: 80 });
    const placed = placeSpeech({ x: 700, y: 510 }, { w: 200, h: 56 }, bounds, [
      otherFace,
    ]);
    expect(placed).toBeDefined();
    // Bubble does not intersect the other face rectangle.
    const overlaps =
      placed!.x < otherFace.x + otherFace.w &&
      otherFace.x < placed!.x + placed!.w &&
      placed!.y < otherFace.y + otherFace.h &&
      otherFace.y < placed!.y + placed!.h;
    expect(overlaps).toBe(false);
    // Tail stays horizontally anchored on the speaker's head.
    expect(700).toBeGreaterThan(placed!.x + 10);
    expect(700).toBeLessThan(placed!.x + placed!.w - 10);
  });
});
