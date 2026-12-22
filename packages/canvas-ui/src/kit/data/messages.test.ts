import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { createActivityFeed, feedRows, type FeedEvent } from "./activity-feed";
import { createLeaderboard } from "./leaderboard";
import {
  createConversationList,
  createMessageThread,
  threadRows,
  type ThreadMessage,
} from "./messages";
import {
  createNotificationList,
  type NotificationItem,
} from "./notification-list";
import { ageText, dayText } from "./time-text";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const now = new Date(2348, 5, 12, 14, 0).getTime();
const MIN = 60_000;
const still = { reducedMotion: () => true };

test("ages and day names", () => {
  expect(
    [10_000, 4 * MIN, 59 * MIN + 40_000, 3 * 60 * MIN, 50 * 60 * MIN].map(
      (ms) => ageText(now - ms, now),
    ),
  ).toEqual(["Now", "4 min", "1 h", "3 h", "2 d"]);
  // A clock that runs slightly ahead is not a negative age.
  expect(ageText(now + 5000, now)).toBe("Now");
  expect(dayText(now - 15 * 60 * MIN, now)).toBe("Yesterday");
});

test("feed order keeps follow-ups under their event", () => {
  const events: FeedEvent[] = [
    { id: "a", text: "A", at: 1, children: [{ id: "a1", text: "A1", at: 9 }] },
    { id: "none", text: "No time" },
    { id: "b", text: "B", at: 5 },
  ];
  expect(feedRows(events, "newest").map((r) => r.event.id)).toEqual([
    "b",
    "a",
    "a1",
    "none",
  ]);
});

test("a feed selects by mouse and keyboard and only draws what shows", () => {
  const f = kitFixture(600, 400);
  const events = Array.from({ length: 5000 }, (_, i) => ({
    id: `e${i}`,
    text: `Event ${i}`,
    at: now - i * MIN,
  }));
  let selected = "";
  const feed = createActivityFeed(f.ui, "feed", { label: "Log", ...still });
  f.ui.modal = true;
  f.ui.draw = () =>
    feed.draw(
      { x: 0, y: 0, w: 300, h: 300 },
      { events, now, selected, onSelect: (id) => (selected = id) },
    );
  f.paint();
  expect(f.ui.hits.length).toBeLessThan(20);
  f.click("feed:e1");
  expect(selected).toBe("e1");
  f.key("ArrowDown");
  f.key(" ");
  expect(selected).toBe("e2");
  f.key("End");
  f.key(" ");
  expect(selected).toBe("e4999");
});

function notices() {
  const f = kitFixture(600, 500);
  let items: NotificationItem[] = Array.from({ length: 12 }, (_, i) => ({
    id: `n${i}`,
    title: `Notice ${i}`,
    at: now - i * 5 * 60 * MIN,
    read: i > 2,
  }));
  const opened: string[] = [],
    run = vi.fn();
  items[1] = { ...items[1], action: { label: "Reroute", run } };
  const list = createNotificationList(f.ui, "notes", {
    label: "Notices",
    ...still,
  });
  f.ui.modal = true;
  f.ui.draw = () =>
    list.draw(
      { x: 0, y: 0, w: 340, h: 420 },
      {
        items,
        now,
        onOpen: (n) => opened.push(n.id),
        onReadChange: (ids, read) => {
          items = items.map((n) => (ids.includes(n.id) ? { ...n, read } : n));
        },
        onDismiss: (n) => {
          items = items.filter((x) => x.id !== n.id);
        },
      },
    );
  f.paint();
  return {
    ...f,
    run,
    opened,
    list,
    unread: () => items.filter((n) => !n.read).map((n) => n.id),
    ids: () => items.map((n) => n.id),
    add: (n: NotificationItem) => {
      items = [n, ...items];
      f.paint();
    },
  };
}

test("opening marks a notice read, and it stays put under Unread", () => {
  const f = notices();
  f.click("notes-unread");
  expect(f.has("notes:n5")).toBe(false);
  f.click("notes:n0");
  expect(f.opened).toEqual(["n0"]);
  expect(f.unread()).toEqual(["n1", "n2"]);
  expect(f.has("notes:n0")).toBe(true);
  f.click("notes-all");
  f.click("notes-unread");
  expect(f.has("notes:n0")).toBe(false);
  f.click("notes:n1/action");
  expect(f.run).toHaveBeenCalledOnce();
  // The action is not the row.
  expect(f.opened).toEqual(["n0"]);
  f.click("notes-read-all");
  expect(f.unread()).toEqual([]);
});

test("notices are dismissed from the keyboard and by their button", () => {
  const f = notices();
  f.click("notes:n4");
  f.key("Delete");
  expect(f.ids()).not.toContain("n4");
  f.key("Enter");
  expect(f.opened.at(-1)).toBe("n5");
  const { x, y } = f.find("notes:n5").rect;
  f.pointer("pointermove", x + 40, y + 10);
  f.paint();
  f.click("notes:n5/dismiss");
  expect(f.ids()).not.toContain("n5");
});

test("arrivals wait behind a count", () => {
  const f = notices();
  f.add({ id: "late", title: "Hull breach", at: now + 1000 });
  expect(f.has("notes:late")).toBe(false);
  f.click("notes-new");
  expect(f.has("notes:late")).toBe(true);
  expect(f.has("notes-new")).toBe(false);
});

const nova = { id: "nova", name: "Nova" },
  me = { id: "me", name: "Dastari" };
const message = (
  id: string,
  minutes: number,
  extra: Partial<ThreadMessage> = {},
): ThreadMessage => ({
  id,
  author: nova,
  text: `Message ${id}`,
  at: now + minutes * MIN,
  ...extra,
});

test("runs, days and replies are laid out", () => {
  const rows = threadRows(
    [
      message("a", -2000),
      message("b", -10),
      message("c", -8),
      message("d", -1, { author: me, own: true }),
    ],
    "chat",
    now,
    "d",
  );
  expect(rows.map((r) => r.key.replace(/-.*/, ""))).toEqual([
    "day",
    "a",
    "day",
    "b",
    "c",
    "unread",
    "d",
  ]);
  expect(
    rows.map((r) => (r.kind === "message" ? Number(r.lead) : "")).join(""),
  ).toBe("1101");
  const comments = threadRows(
    [
      message("a", 0),
      message("b", 1),
      message("r", 2, { replyTo: "a" }),
      message("rr", 3, { replyTo: "r" }),
    ],
    "comments",
    now,
  );
  expect(
    comments.map((r) => (r.kind === "message" ? `${r.key}${r.depth}` : "")),
  ).toEqual(["a0", "r1", "rr1", "b0"]);
});

function chat(count = 40) {
  const f = kitFixture(600, 500);
  let messages = Array.from({ length: count }, (_, i) =>
    message(`m${i}`, i - count),
  );
  const sent: [string, string | undefined][] = [];
  const earlier = vi.fn(),
    retry = vi.fn();
  const thread = createMessageThread(f.ui, "chat", {
    label: "Crew",
    ...still,
  });
  f.ui.modal = true;
  f.ui.draw = () =>
    thread.draw(
      { x: 0, y: 0, w: 400, h: 400 },
      {
        messages,
        now,
        replies: true,
        onSend: (text, to) => sent.push([text, to]),
        onStartReached: earlier,
        onRetry: retry,
      },
    );
  f.paint();
  return {
    ...f,
    thread,
    sent,
    earlier,
    retry,
    set: (next: (list: ThreadMessage[]) => ThreadMessage[]) => {
      messages = next(messages);
      f.paint();
    },
  };
}

test("a thread opens at the newest message and sends with Enter", () => {
  const f = chat();
  expect(f.has("chat:m39")).toBe(true);
  f.click("chat-composer");
  f.type("On my way");
  f.key("Enter");
  f.key("Enter");
  expect(f.sent).toEqual([["On my way", undefined]]);
  expect(f.thread.draft).toBe("");
});

test("replying quotes the message and Escape cancels", () => {
  const f = chat(3);
  const { x, y } = f.find("chat:m1").rect;
  f.pointer("pointermove", x + 60, y + 6);
  f.paint();
  f.click("chat:m1/reply");
  expect(f.ui.focus).toBe("chat-composer");
  f.type("Yes");
  f.key("Escape");
  expect(f.has("chat-reply-cancel")).toBe(false);
  f.thread.replyTo("m2");
  f.paint();
  f.click("chat-send");
  expect(f.sent).toEqual([["Yes", "m2"]]);
});

test("a thread holds its place when messages arrive at either end", () => {
  const f = chat();
  f.set((list) => [...list, message("new", 1)]);
  expect(f.has("chat:new")).toBe(true);
  f.wheel(100, 100, -100_000);
  expect(f.earlier).toHaveBeenCalledOnce();
  const before = f.find("chat:m1").rect.y;
  f.set((list) => [message("old1", -200), message("old2", -199), ...list]);
  // The day heading above m0 moved up with the older messages.
  expect(f.find("chat:m1").rect.y).toBeCloseTo(before, 0);
  f.set((list) => [...list, message("newer", 2)]);
  expect(f.has("chat:newer")).toBe(false);
  expect(f.find("chat-latest").a11y?.label).toContain("1 new");
  f.click("chat-latest");
  expect(f.has("chat:newer")).toBe(true);
  expect(f.has("chat-latest")).toBe(false);
});

test("a failed message offers a retry", () => {
  const f = chat(2);
  f.set((list) => [
    ...list,
    message("bad", 1, { own: true, author: me, state: "failed" }),
  ]);
  f.click("chat:bad/retry");
  expect(f.retry).toHaveBeenCalledOnce();
});

test("conversations and leaderboards select a row", () => {
  const f = kitFixture(700, 400);
  let open = "",
    picked = "";
  const list = createConversationList(f.ui, "talks", {
    label: "Channels",
    ...still,
  });
  const board = createLeaderboard(f.ui, "board", { label: "Ranks", ...still });
  const entries = Array.from({ length: 300 }, (_, i) => ({
    id: `p${i}`,
    rank: i + 1,
    name: `Pilot ${i}`,
    score: 9000 - i * 20,
  }));
  f.ui.modal = true;
  f.ui.draw = () => {
    list.draw(
      { x: 0, y: 0, w: 300, h: 300 },
      {
        items: [
          { id: "nova", name: "Nova", unread: 2, presence: "online" },
          { id: "rook", name: "Rook" },
        ],
        selected: open,
        onSelect: (id) => (open = id),
      },
    );
    board.draw(
      { x: 320, y: 0, w: 340, h: 300 },
      {
        entries,
        own: "p120",
        selected: picked,
        onSelect: (id) => (picked = id),
      },
    );
  };
  f.paint();
  f.click("talks:rook");
  expect(open).toBe("rook");
  f.key("Home");
  f.key("Enter");
  expect(open).toBe("nova");
  // The player's place stays on screen, and leads to the real row.
  expect(f.find("board-own").rect.y).toBe(254);
  f.click("board-own");
  expect(f.has("board:p120")).toBe(true);
  expect(f.has("board-own")).toBe(false);
  f.wheel(400, 100, 100_000);
  expect(f.find("board-own").rect.y).toBe(0);
  f.click("board:p299");
  expect(picked).toBe("p299");
});
