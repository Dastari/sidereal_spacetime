import { afterEach, expect, it, vi } from "vitest";
import { kitFixture, touchScreen } from "./kit/test-fixture";
import * as phone from "./phone";
import { createPlayerChat } from "./player-chat";
import { parseChat, chatCommands } from "./player-chat-command";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("keeps quoted names and exact replies and generates help from the commands", () => {
  expect(parseChat('/w "Smoke Beta" meet me', "say")).toEqual({
    channel: "whisper",
    body: "meet me",
    target: "Smoke Beta",
    replyTo: "",
  });
  expect(parseChat('/trade "Smoke Beta"', "say")).toEqual({
    channel: "trade",
    target: "Smoke Beta",
    body: "",
    replyTo: "",
  });
  expect(parseChat("/r ready", "say")).toMatch(/No whisper/);
  expect(parseChat("/constructor", "say")).toMatch(/Unknown/);
  const help = parseChat("/help", "say");
  for (const { usage } of Object.values(chatCommands))
    expect(help).toContain(usage);
});
it("releases held input, submits through Enter, and replies to a clicked sender without exposing an ID", () => {
  const f = kitFixture(),
    release = vi.fn(),
    send = vi.fn().mockResolvedValue(undefined);
  const lines = [
    {
      id: "message",
      channel: "radio",
      name: "Smoke Beta",
      body: "Ready?",
      own: false,
      sentMicros: BigInt(Date.now()) * 1000n,
      speaker: "",
    },
  ];
  const chat = createPlayerChat(f.ui, {
    actor: () => "one",
    read: () => lines,
    head: () => undefined,
    release,
    send,
  });
  f.ui.draw = () => chat.draw(520);
  f.ui.escape = chat.close;
  f.paint();
  f.click("open-chat");
  expect(release).toHaveBeenCalledTimes(1);
  f.click("chat-history:message");
  f.click("chat-Whisper");
  f.clipboard("paste", "Ready");
  f.key("Enter");
  expect(send).toHaveBeenCalledWith({
    channel: "whisper",
    body: "Ready",
    target: "Smoke Beta",
    replyTo: "message",
  });
  f.key("Escape");
  expect(chat.open()).toBe(false);
});

it("keeps the composer and Send above a phone keyboard through rotation", () => {
  touchScreen();
  const f = kitFixture(390, 844);
  f.ui.phone = phone;
  const chat = createPlayerChat(f.ui, {
    actor: () => "one",
    read: () => [],
    head: () => undefined,
    release: vi.fn(),
    send: vi.fn(),
  });
  f.ui.draw = () => chat.draw(f.ui.height);
  f.paint();
  f.click("open-chat");
  f.click("chat-channels");
  for (const channel of ["all", "say", "radio", "ship", "whisper", "system"])
    expect(f.find("chat-tabs-" + channel).rect.h).toBeGreaterThanOrEqual(48);
  f.click("chat-tabs-ship");
  for (const [w, h, offsetTop, height] of [
    [390, 844, 0, 480],
    [844, 390, 50, 170],
  ]) {
    Object.assign(f.ui.canvas, { clientWidth: w, clientHeight: h });
    vi.stubGlobal("visualViewport", { offsetTop, height });
    f.paint();
    for (const id of ["chat-message", "chat-send"]) {
      const r = f.find(id).rect;
      expect(r.y * f.ui.scale).toBeGreaterThanOrEqual(offsetTop);
      expect((r.y + r.h) * f.ui.scale).toBeLessThanOrEqual(offsetTop + height);
    }
  }
});
it("stands beside the readings in a small window, or leaves the place to them", () => {
  const f = kitFixture();
  const chat = createPlayerChat(f.ui, {
    actor: () => "one",
    read: () => [],
    head: () => undefined,
    release: vi.fn(),
    send: vi.fn(),
  });
  const readings = { x: 12, y: 400, w: 300, h: 110 };
  let clear = [readings];
  f.ui.draw = () => chat.draw(500, false, undefined, clear);
  f.paint();
  const button = () => f.ui.hits.find(({ id }) => id === "open-chat")?.rect;
  expect(button()!.x).toBeGreaterThan(readings.x + readings.w);
  // A second panel stands there too: Enter still opens the chat.
  clear = [readings, { x: 312, y: 380, w: 300, h: 140 }];
  f.paint();
  expect(button()).toBeUndefined();
});
