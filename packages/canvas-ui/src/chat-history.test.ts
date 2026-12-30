import { expect, it, vi } from "vitest";
import { createChatHistory } from "./chat-history";
import { gameMessages } from "./game-messages";
import type { Message } from "./message-line";

it("remembers the actual event once, not its controls or changing readings", () => {
  const append = vi.fn(),
    history = createChatHistory(append);
  const completion: Message = {
    id: "docking:wren:1",
    icon: "check",
    event: true,
    title: "Docking complete",
    tone: "good",
  };
  const status = (n: number) =>
    history.status(
      [
        completion,
        ...gameMessages({
          notice: {
            title: "Batteries low",
            short: "Start a reactor, or dock",
            icon: "battery",
            tone: "warning",
            lines: [],
          },
          error: "Too far away",
          near: {
            id: "station",
            name: "Keystone",
            text: "Close enough to dock",
          },
          quest: {
            title: "Fuel delivered",
            detail: "Return to the desk",
            until: 42,
          },
          skill: `Speed ${n}`,
        }),
        {
          id: "notice:land:P1",
          title: "Pad P1",
          text: "Turn left",
          icon: "helm",
          action: { id: "land:P1", label: "Dock for me", run: vi.fn() },
        },
      ],
      { who: "Guard", text: "Stop there!", tone: "warning", leftMs: n },
      {
        items: [
          {
            id: "helm",
            title: "Helm broken",
            detail: `${n} m away`,
            icon: "helm",
            danger: true,
          },
        ],
      },
      `${n} missiles incoming`,
    );
  for (let i = 1; i <= 100; i++) status(i);
  expect(append.mock.calls.map(([n]) => n.body)).toEqual([
    "Stop there!",
    "1 missiles incoming",
    "Helm broken · 1 m away",
    "Docking complete",
    "Batteries low · Start a reactor, or dock",
    "Fuel delivered · Return to the desk",
  ]);
  history.status([]);
  history.status([completion], undefined, undefined, "Missile incoming");
  expect(append).toHaveBeenCalledTimes(7);
  history.status([{ ...completion, id: "docking:wren:2" }]);
  expect(append).toHaveBeenCalledTimes(8);
});
