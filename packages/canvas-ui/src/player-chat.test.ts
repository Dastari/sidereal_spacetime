import { inventoryDefinition } from "@sidereal/content/inventory";
import { skillReaders } from "./skill-link";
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

it("reads both links from the receipt, opens the reader's skill and keeps draft labels readable", () => {
  const f = kitFixture(),
    send = vi.fn().mockResolvedValue(undefined),
    show = vi.fn();
  const d = inventoryDefinition("medkit");
  const body = "Brace and " + d.name;
  const lines = [
    {
      id: "links",
      channel: "radio",
      name: "Alpha",
      own: false,
      speaker: "",
      sentMicros: 1n,
      body,
      links: [
        { kind: "skill" as const, start: 0, end: 5, id: "brace" },
        {
          kind: "item" as const,
          start: 10,
          end: body.length,
          definition: d,
          quantity: 1,
        },
      ],
    },
  ];
  skillReaders.set(f.ui, { owned: () => ["brace"], show });
  const chat = createPlayerChat(f.ui, {
    read: () => lines,
    actor: () => "one",
    release: () => {},
    send,
    head: () => undefined,
  });
  f.ui.draw = () => chat.draw(520);
  const text = vi.spyOn(f.ui, "text");
  f.paint();
  chat.start();
  f.paint();
  const link = "chat-history:links/body-link-";
  expect(f.find(link + "1").label).toContain(d.name);
  expect(text.mock.calls.flatMap((c) => c[0])).not.toContain("You know this.");
  f.ui.focus = link + "0";
  f.ui.keyboard = true;
  f.paint();
  expect(text.mock.calls.flatMap((c) => c[0])).toContain("You know this.");
  f.click(link + "0");
  expect(show).toHaveBeenCalledWith("brace");
  // The composer keeps keyboard focus until the pointer tap.
  chat.start();
  f.paint();
  const box = f.find(link + "0").rect;
  for (const type of ["pointerdown", "pointerup"])
    f.pointer(type, box.x + 6, box.y + 6, {
      pointerType: "touch",
      isTrusted: true,
    });
  f.paint();
  expect(f.has("link-open-skills")).toBe(true);
  chat.close();
  f.paint();
  chat.start();
  f.paint();
  expect(f.has("link-open-skills")).toBe(false);
  expect(show).toHaveBeenCalledTimes(1);
  chat.insert("skill", "brace", "Brace");
  chat.insert("item", "my-id", d.name);
  f.paint();
  expect(f.find("chat-message").edit?.value).toContain(
    "[Brace] [" + d.name + "]",
  );
  f.click("chat-send");
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ body: "{skill:brace} {item:my-id}" }),
  );
});

it.each([false, true])(
  "keeps local dialogue and links beside player receipts without player actions (phone %s)",
  (mobile) => {
    if (mobile) touchScreen();
    const f = mobile ? kitFixture(390, 844) : kitFixture();
    if (mobile) f.ui.phone = phone;
    const send = vi.fn(),
      invite = vi.fn();
    let actor = "one";
    const at = BigInt(new Date(2026, 11, 30, 10, 11, 12).getTime()) * 1000n;
    const rows = [
      {
        id: "pilot",
        channel: "ship",
        name: "Lee",
        own: false,
        speaker: "",
        sentMicros: at + 1000000n,
        body: "Ready?",
      },
    ];
    const chat = createPlayerChat(f.ui, {
      actor: () => actor,
      read: () => rows,
      send,
      invite,
      head: () => undefined,
      release: vi.fn(),
    });
    const text = vi.spyOn(f.ui, "text");
    f.ui.draw = () => chat.draw(f.ui.height);
    const page = {
      key: "first",
      parts: [
        "Try ",
        {
          label: "Medicine",
          link: {
            kind: "item" as const,
            definition: inventoryDefinition("medkit"),
          },
        },
      ],
      name: "Iris",
      role: "Medic",
      mood: "neutral" as const,
      choices: [],
      history: [],
      pending: false,
      connected: true,
    };
    const history = chat.history()!;
    history.talk(page);
    history.talk({ ...page });
    history.record({
      name: "You",
      body: "Keystone, requesting docking.",
      sentMicros: at,
    });
    const read = () => {
      text.mockClear();
      f.paint();
      return text.mock.calls.map((c) => c[0]);
    };
    chat.start();
    const words = read();
    expect(words.indexOf("10:11:12   System   YOU")).toBeGreaterThanOrEqual(0);
    expect(words.indexOf("10:11:13   Ship   LEE")).toBeGreaterThan(
      words.indexOf("10:11:12   System   YOU"),
    );
    expect(f.find("chat-history:local-1/body-link-0").label).toContain(
      "Medicine",
    );
    expect(f.has("chat-history:local-1")).toBe(false);
    expect(f.has("chat-history:local-2")).toBe(false);
    expect(f.has("chat-history:pilot")).toBe(true);
    expect(chat.bubbles()).toEqual([]);
    chat.close();
    f.paint();
    chat.start();
    expect(read().some((v) => v.includes("IRIS"))).toBe(true);
    actor = "two";
    chat.update();
    chat.start();
    expect(read().some((v) => v.includes("IRIS"))).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  "keeps the reader's position through new arrivals, closing and eviction (phone %s)",
  (mobile) => {
    if (mobile) touchScreen();
    const f = mobile ? kitFixture(390, 844) : kitFixture();
    if (mobile) f.ui.phone = phone;
    const rows: never[] = [];
    const chat = createPlayerChat(f.ui, {
      actor: () => "one",
      read: () => rows,
      send: vi.fn(),
      release: vi.fn(),
      head: () => undefined,
    });
    const text = vi.spyOn(f.ui, "text");
    const add = (i: number) =>
      chat.history()!.record({ name: "Control", body: `Line ${i}` });
    f.ui.draw = () => chat.draw(f.ui.height);
    for (let i = 1; i <= 200; i++) add(i);
    const visible = () => {
      text.mockClear();
      f.paint();
      return text.mock.calls
        .filter((c) => c[0].startsWith("Line "))
        .map((c) => [c[0], c[2]]);
    };
    chat.start();
    expect(visible().some(([line]) => line === "Line 200")).toBe(true);
    f.wheel(120, mobile ? 280 : 414, -450);
    const before = visible();
    expect(before.length).toBeGreaterThan(0);
    expect(before.some(([line]) => line === "Line 200")).toBe(false);
    chat.close();
    add(201);
    f.paint();
    chat.start();
    expect(visible()).toEqual(before);
    f.wheel(120, mobile ? 280 : 414, -50000);
    expect(visible()[0]?.[0]).toBe("Line 2");
  },
);
