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
it("starts at the answer that pays, else at the first one", () => {
  talk.key("Enter");
  expect(choose).toHaveBeenLastCalledWith(1);
  view = {
    ...view,
    key: "b",
    choices: [
      { n: 1, kind: "ask", text: "Show me the stores." },
      { n: 2, kind: "ask", text: "Patrol done.", hint: "reward" },
    ],
  };
  kit.paint();
  talk.key("Enter");
  expect(choose).toHaveBeenLastCalledWith(2);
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
it("makes room for a long offer up to what it pays, and never takes the whole screen", () => {
  const room = (textHeight: number) =>
    talkLayout({ w: 1440, h: 810 }, { choices: 3, offer: true, textHeight });
  expect(room(410).text.h).toBeGreaterThanOrEqual(410);
  expect(room(200).panel.h).toBe(380);
  expect(room(2000).panel.h).toBeLessThan(500);
});
it("uses full width and compact height without a choice divider when there are no choices", () => {
  const withChoices = talkLayout(
    { w: 1440, h: 900 },
    { choices: 3, offer: false },
  );
  const noChoices = talkLayout(
    { w: 1440, h: 900 },
    { choices: 0, offer: false, textHeight: 54 },
  );
  expect(noChoices.choices.w).toBe(0);
  expect(noChoices.text.w).toBeGreaterThan(withChoices.text.w + 300);
  expect(noChoices.panel.h).toBeLessThan(withChoices.panel.h - 60);

  // Draws cleanly without a history button when both choices and history are empty.
  view = { ...view, key: "scene-line", choices: [], history: [] };
  kit.paint();
  expect(kit.ui.hits.some((h) => h.id === "talk-history")).toBe(false);
  expect(kit.ui.hits.some((h) => h.id === "talk-leave")).toBe(true);
});
