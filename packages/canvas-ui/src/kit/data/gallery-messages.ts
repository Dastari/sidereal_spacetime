import { createChatLog } from "./chat-log";
import { palette } from "../../toolkit";
import {
  drawMessageLine,
  drawMessageRing,
  drawMessageRow,
  type Message,
} from "../../message-line";
import { drawButton } from "../display/button";
import { drawSpecimens, type KitPage } from "../gallery-page";
import { createActivityFeed, type FeedEvent } from "./activity-feed";
import { crew, crewNames, sequence } from "./fixtures";
import { createLeaderboard, type LeaderboardEntry } from "./leaderboard";
import {
  createConversationList,
  createMessageThread,
  type ConversationItem,
  type ThreadMessage,
} from "./messages";
import {
  createNotificationList,
  type NotificationItem,
} from "./notification-list";

const SAID: readonly Message[] = [
  {
    ...{ id: "0", icon: "check", tone: "good", title: "Step done" },
    text: "Next: bring two medkits to the quartermaster",
  },
  {
    ...{ id: "1", icon: "cargo", tone: "warning", title: "Cargo hold full" },
    text: "Make room by unloading heavy goods.",
  },
  {
    ...{ id: "2", icon: "siren", tone: "danger", title: "Station attacked" },
    ...{ text: "Keystone", action: { id: "map", label: "Map", run() {} } },
  },
  { id: "3", icon: "error", tone: "danger", text: "The berth is taken." },
];
const MIN = 60_000;
/** Midday, so that no sample crosses a day when captured near midnight. */
const now = new Date(2348, 5, 12, 14, 32).getTime();

export const shipLog: readonly FeedEvent[] = [
  {
    id: "breach",
    text: "Pressure lost in cargo bay B4",
    at: now - 20_000,
    tone: "danger",
    icon: "oxygen",
    isNew: true,
    detail: "Bulkheads closed. No crew inside.",
    children: [
      {
        id: "breach-crew",
        text: "Nova sent to seal the hull",
        at: now - 10_000,
      },
    ],
  },
  {
    id: "dock",
    text: "Dock clearance granted by Meridian Yard",
    at: now - 6 * MIN,
    tone: "success",
    icon: "ship",
  },
  {
    id: "scan",
    text: "Survey of the outer ring finished with 14 new contacts",
    at: now - 48 * MIN,
    icon: "scan",
  },
  { id: "watch", text: "Rook took over the watch", at: now - 3.2 * 60 * MIN },
  {
    id: "ammo",
    text: "Turret pair below 20 % ammunition",
    at: now - 5 * 60 * MIN,
    tone: "warning",
    icon: "guns",
  },
  {
    id: "fuel",
    text: "Refuelled 420 units at Kestrel Reach",
    at: now - 27 * 60 * MIN,
    icon: "flame",
  },
  { id: "depart", text: "Left Ceres Anchorage", at: now - 49 * 60 * MIN },
];

const notices: readonly NotificationItem[] = [
  {
    id: "n1",
    title: "Pressure lost in cargo bay B4",
    detail: "Bulkheads closed automatically. Two sealed lots are in the bay.",
    at: now - 2 * MIN,
    icon: "oxygen",
    tone: "danger",
    action: { label: "Show bay", run: () => {} },
  },
  {
    id: "n2",
    title: "Contract offer from Meridian Yard",
    detail: "Deliver 180 armour plates within six days.",
    at: now - 55 * MIN,
    icon: "cargo",
  },
  {
    id: "n3",
    title: "Nova reached level 8",
    at: now - 3 * 60 * MIN,
    icon: "heart",
    tone: "success",
    read: true,
  },
  {
    id: "n4",
    title: "Reactor service is due",
    detail: "Last inspected 41 days ago.",
    at: now - 26 * 60 * MIN,
    icon: "gear",
    tone: "warning",
  },
  {
    id: "n5",
    title: "Docking fee paid",
    detail: "120 cr to Ceres Anchorage",
    at: now - 29 * 60 * MIN,
    icon: "ship",
    read: true,
  },
];

export const feedPage: KitPage = {
  id: "activity",
  title: "Activity and notices",
  create: (ui) => {
    const feed = createActivityFeed(ui, "ship-log", { label: "Ship log" });
    const plain = createActivityFeed(ui, "ship-events", {
      label: "Recent events",
    });
    const list = createNotificationList(ui, "notices", { label: "Notices" });
    const board = createLeaderboard(ui, "salvage", { label: "Salvage ranks" });
    const wide = createLeaderboard(ui, "salvage-wide", {
      label: "Top salvage crews",
    });
    const next = sequence(4);
    let score = 184_200;
    const entries: LeaderboardEntry[] = Array.from({ length: 240 }, (_, i) => {
      score -= Math.round(next() * 1500);
      return {
        id: `r${i}`,
        rank: i + 1,
        name:
          i === 37
            ? "Dastari"
            : `${crewNames[1 + Math.floor(next() * 7)]}${i > 6 ? ` ${100 + i}` : ""}`,
        detail: i % 3 ? "Independent" : "Meridian Yard",
        score,
        moved: Math.round(next() * 6 - 3),
      };
    });
    let items = notices,
      selected = "dock",
      row = "",
      extra = 0;
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Timeline",
            height: 400,
            draw: (r) =>
              feed.draw(r, {
                events: shipLog,
                now,
                variant: "timeline",
                selected,
                onSelect: (id) => {
                  selected = id;
                },
              }),
          },
          {
            label: "Notifications",
            height: 400,
            draw: (r) =>
              list.draw(r, {
                items,
                now,
                onOpen: () => {
                  // Opening one brings in another, to show the held count.
                  extra++;
                  items = [
                    {
                      id: `x${extra}`,
                      title: "Trade request from Kestrel Han",
                      at: now + extra,
                      icon: "cargo",
                    },
                    ...items,
                  ];
                },
                onReadChange: (ids, read) => {
                  items = items.map((n) =>
                    ids.includes(n.id) ? { ...n, read } : n,
                  );
                },
                onDismiss: (n) => {
                  items = items.filter((i) => i.id !== n.id);
                },
              }),
          },
          {
            label: "Leaderboard, own row kept in view",
            height: 400,
            draw: (r) =>
              board.draw(r, {
                entries,
                own: "r37",
                selected: row,
                onSelect: (id) => {
                  row = id;
                },
              }),
          },
          {
            label: "Feed",
            height: 240,
            draw: (r) => plain.draw(r, { events: shipLog.slice(1), now }),
          },
          {
            label: "Leaderboard, wide",
            height: 240,
            wide: true,
            draw: (r) => {
              wide.draw(r, { entries: entries.slice(0, 8), own: "r2" });
            },
          },
          {
            label: "The one line for what the game says",
            height: 190,
            wide: true,
            draw(r) {
              for (const [i, m] of SAID.entries())
                drawMessageLine(ui, { ...r, y: r.y + i * 42 }, m, {
                  ...{ id: "said-" + i, hide() {} },
                });
            },
          },
          {
            label: "The column at the bottom right, the newest last",
            height: 230,
            wide: true,
            draw: (r) => {
              const right = r.x + r.w - 12;
              let bottom = r.y + 224;
              drawMessageRing(ui, { right, bottom }, SAID[2]!, {
                ...{ id: "column-sign", word: "ASH FIELD", press: "open" },
                action() {},
              });
              bottom -= 40;
              for (const m of SAID.slice(0, 3))
                bottom =
                  drawMessageRow(
                    ui,
                    { right, bottom, w: Math.min(360, r.w - 24) },
                    m,
                    { id: "column-" + m.id, hide() {} },
                  ).y - 10;
            },
          },
        ],
        330,
      );
  },
};

const people = Object.fromEntries(
  crew.map((m) => [
    m.name,
    {
      id: m.id,
      name: m.name,
      tone: m.role === "Medic" ? ("success" as const) : undefined,
    },
  ]),
);
const say = (
  id: string,
  who: string,
  minutes: number,
  text: string,
  extra: Partial<ThreadMessage> = {},
): ThreadMessage => ({
  id,
  author: people[who],
  at: now - minutes * MIN,
  text,
  own: who === "Dastari",
  ...extra,
});
export const comms: readonly ThreadMessage[] = [
  say("c0", "Rook", 1500, "Airlock 2 is sealed for the night."),
  say("c1", "Nova", 42, "Reactor 2 is still offline."),
  say(
    "c2",
    "Nova",
    41,
    "The coolant pump failed again. I need about twenty minutes and a second pair of hands.",
  ),
  say("c3", "Dastari", 38, "Take Bram with you.", { state: "read" }),
  say("c4", "Nova", 21, "Bram Achterberg joined the channel", {
    notice: true,
  }),
  say("c5", "Bram Achterberg", 14, "Pump is in. Bringing it up slowly.", {
    replyTo: "c2",
  }),
  say("c6", "Ines Vale", 6, "Tomas is stable. He can stand watch tomorrow."),
  say("c7", "Dastari", 2, "Good work, both of you.", { state: "sent" }),
  say("c8", "Dastari", 0, "Set a course for Meridian Yard.", {
    state: "failed",
    error: "Out of comms range",
  }),
];
const talks: readonly ConversationItem[] = [
  {
    id: "crew",
    name: "Ship crew",
    icon: "ship",
    preview: "Ines: Tomas is stable.",
    at: now - 6 * MIN,
    unread: 3,
    pinned: true,
  },
  {
    id: "nova",
    name: "Nova",
    presence: "online",
    typing: true,
    at: now - 41 * MIN,
  },
  {
    id: "kestrel",
    name: "Kestrel Han",
    presence: "away",
    preview: "Route plotted, 3 jumps.",
    at: now - 4 * 60 * MIN,
  },
  {
    id: "yard",
    name: "Meridian Yard dock control",
    icon: "flag",
    preview: "Clearance granted for pad 4.",
    at: now - 7 * 60 * MIN,
    muted: true,
    unread: 128,
  },
  {
    id: "rook",
    name: "Rook",
    presence: "offline",
    preview: "Switch the watch at six",
    at: now - 30 * 60 * MIN,
    failed: true,
  },
];
const reviewNotes: readonly ThreadMessage[] = [
  say("k1", "Kestrel Han", 300, "The drive mount sits outside the frame.", {
    badge: "Aft hull",
  }),
  say("k2", "Bram Achterberg", 240, "Moved one tile forward. Please check.", {
    replyTo: "k1",
  }),
  say("k3", "Kestrel Han", 200, "It clears the frame now.", {
    replyTo: "k1",
  }),
  say("k4", "Mirela Voss", 90, "Cargo capacity drops by 12 units with this."),
];

export const messagePage: KitPage = {
  id: "messages",
  title: "Messages",
  create: (ui) => {
    const log = createChatLog(ui, "plain-chat");
    let selected = "";
    const thread = createMessageThread(ui, "crew-chat", {
      label: "Ship crew channel",
    });
    const list = createConversationList(ui, "channels", { label: "Channels" });
    const comments = createMessageThread(ui, "refit-notes", {
      label: "Refit notes",
      anchor: "start",
    });
    let messages = comms,
      notes = reviewNotes,
      open = "crew",
      n = 0;
    const post = (text: string, replyTo?: string): ThreadMessage => ({
      id: `own-${++n}`,
      author: people.Dastari,
      own: true,
      text,
      replyTo,
      at: now + n,
      state: "sending",
    });
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Conversations",
            height: 480,
            draw: (r) =>
              list.draw(r, {
                items: talks,
                now,
                selected: open,
                onSelect: (id) => {
                  open = id;
                },
              }),
          },
          {
            label: "Plain chat log" + (selected ? " · " + selected : ""),
            height: 240,
            draw: (r) =>
              log.draw(
                r,
                comms.map((m) => ({
                  id: m.id,
                  label: m.author.name,
                  text: m.text,
                  selectable: !m.own,
                  color: m.own ? palette.blue : palette.green,
                })),
                (item) => {
                  selected = item.label;
                  ui.invalidate();
                },
              ),
          },
          {
            label: "Crew channel",
            height: 480,
            draw: (r) =>
              thread.draw(r, {
                messages,
                now,
                replies: true,
                unreadFrom: "c5",
                typing: ["Nova"],
                placeholder: "Message the crew",
                onSend: (text, replyTo) => {
                  const m = post(text, replyTo);
                  messages = [...messages, m];
                  setTimeout(() => {
                    messages = messages.map((x) =>
                      x.id === m.id ? { ...x, state: "sent" } : x,
                    );
                    ui.invalidate();
                  }, 900);
                },
                onRetry: (m) => {
                  messages = messages.map((x) =>
                    x.id === m.id ? { ...x, state: "sent" } : x,
                  );
                },
                onDiscard: (m) => {
                  messages = messages.filter((x) => x.id !== m.id);
                },
              }),
          },
          {
            label: "Comments with replies",
            height: 480,
            draw: (r) =>
              comments.draw(r, {
                messages: notes,
                now,
                variant: "comments",
                replies: true,
                placeholder: "Add a note",
                onSend: (text, replyTo) => {
                  notes = [...notes, { ...post(text, replyTo), state: "sent" }];
                },
              }),
          },
        ],
        330,
      );
  },
};
