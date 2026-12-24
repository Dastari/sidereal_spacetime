import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { createTalkWindow, talkLayout, type TalkView } from "./index";

let kit: ReturnType<typeof kitFixture>, words: string[], view: TalkView;
const choose = vi.fn(),
  leave = vi.fn(),
  pin = vi.fn();
let talk: ReturnType<typeof createTalkWindow>;
beforeEach(() => {
  kit = kitFixture(1600, 900);
  words = [];
  kit.ui.ctx.fillText = (text) => void words.push(text);
  view = {
    key: "a",
    name: "Goran",
    role: "Quartermaster",
    mood: "friendly",
    parts: [
      "Go to ",
      {
        label: "the hall",
        link: { kind: "place", id: "hall", card: { title: "The hall" }, pin },
      },
      ". It is a long way to walk, so eat something before you leave.",
    ],
    choices: [
      { n: 1, kind: "ask", text: "Why?" },
      { n: 2, kind: "ask", text: "The good ones?", locked: "Earn more" },
      { n: 3, kind: "leave", text: "Bye." },
    ],
    history: [{ own: true, text: "Any news?" }],
    pending: false,
    connected: true,
  };
  talk = createTalkWindow(
    () => view,
    { choose, leave },
    { portrait: () => ({ status: "empty" }) },
  );
  kit.ui.draw = () => talk.draw(kit.ui);
  kit.ui.shortcut = (code) => talk.key(code);
  kit.paint();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  choose.mockClear();
  leave.mockClear();
});

it("lets the words appear, and one press shows them all", () => {
  expect(talk.typing).toBe(true);
  expect(kit.has("talk-link-0")).toBe(false);
  expect(talk.key("Space")).toBe(true);
  expect(talk.typing).toBe(false);
  kit.paint();
  kit.click("talk-link-0");
  expect(pin).toHaveBeenCalledOnce();
});
it("answers by mouse and by number, never with a locked one", () => {
  kit.click("talk-choice-3");
  expect(choose).toHaveBeenLastCalledWith(3);
  talk.key("Digit1");
  expect(choose).toHaveBeenLastCalledWith(1);
  talk.key("Digit2");
  kit.click("talk-choice-2");
  talk.key("Digit9");
  expect(choose).toHaveBeenCalledTimes(2);
  expect(words).toContain("Earn more");
});
it("walks the answers with the arrows, past the locked one", () => {
  talk.key("ArrowDown");
  talk.key("Enter");
  expect(choose).toHaveBeenLastCalledWith(3);
  talk.key("ArrowDown");
  talk.key("Enter");
  expect(choose).toHaveBeenLastCalledWith(1);
});
it("sends nothing while an answer is on its way or the line is gone", () => {
  for (const change of [{ pending: true }, { connected: false }]) {
    view = { ...view, pending: false, connected: true, ...change };
    kit.paint();
    talk.key("Digit1");
    kit.click("talk-choice-1");
  }
  expect(choose).not.toHaveBeenCalled();
  expect(words).toContain("Offline");
  // Leaving is always possible.
  kit.click("talk-leave");
  expect(leave).toHaveBeenCalledOnce();
});
it("reaches the answers first with keys or a controller", () => {
  const order = kit.ui.hits.filter((h) => !h.skipTab).map((h) => h.id);
  expect(order[0]).toBe("talk-choice-1");
  expect(order.indexOf("talk-leave")).toBeGreaterThan(
    order.indexOf("talk-choice-3"),
  );
});
it("shows what was said before, and a new node closes that again", () => {
  kit.click("talk-history");
  expect(words).toContain("Any news? ");
  view = { ...view, key: "b" };
  kit.paint();
  words = [];
  kit.paint();
  expect(words).not.toContain("Any news? ");
});
it("stays on the screen, whatever its size", () => {
  for (const [w, h] of [
    [1920, 1080],
    [1280, 720],
    [844, 390],
    [390, 844],
  ] as const)
    for (const choices of [1, 8]) {
      const { panel } = talkLayout({ w, h }, { choices, offer: false });
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.w).toBeLessThanOrEqual(w);
      expect(panel.y + panel.h).toBeLessThanOrEqual(h);
    }
});
