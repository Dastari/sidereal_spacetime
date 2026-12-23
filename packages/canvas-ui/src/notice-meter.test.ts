import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import {
  drawNoticeMeter,
  noticeMeterRevision,
  noticeMeterShows,
  noticeMeterText,
  type NoticeMeterState,
} from "./notice-meter";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const state = (more: Partial<NoticeMeterState> = {}): NoticeMeterState => ({
  level: 0.4,
  stage: "suspicious",
  seen: true,
  by: "camera",
  ...more,
});

it("tells who looks and when they know, and stays away for a glance", () => {
  expect(noticeMeterShows(undefined)).toBe(false);
  expect(noticeMeterShows(state({ level: 0.03 }))).toBe(false);
  expect(noticeMeterText(state())).toBe("A camera looks your way");
  expect(noticeMeterText(state({ stage: "alerted", by: "drone" }))).toBe(
    "A drone sees you",
  );
  expect(noticeMeterText(state({ stage: "alerted", seen: false }))).toBe(
    "Out of sight",
  );
  expect(noticeMeterText(state({ seen: false }))).toBe("Nobody looks now");
});

it("asks for a new picture only when the bar moves enough to see", () => {
  const at = (level: number) => noticeMeterRevision(state({ level }));
  expect(at(0.4)).toBe(at(0.402));
  expect(at(0.4)).not.toBe(at(0.45));
  expect(at(0.4)).not.toBe(noticeMeterRevision(state({ seen: false })));
  expect(noticeMeterRevision(undefined)).toBe("");
});

it("takes no clicks", () => {
  kit.ui.draw = () =>
    drawNoticeMeter(kit.ui, { x: 10, y: 10, w: 230, h: 40 }, state());
  kit.paint();
  expect(kit.ui.hits).toEqual([]);
});
