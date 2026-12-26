import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createConnectionSession,
  RECONNECT_STALL_MS,
  type ConnectionStatus,
  type ConnectionStatusOptions,
} from "./connection-session";

interface FakeSocket {
  id: number;
  disconnect: ReturnType<typeof vi.fn<() => void>>;
  emitStatus: (
    state: ConnectionStatus,
    error?: string,
    options?: ConnectionStatusOptions,
  ) => void;
}

describe("createConnectionSession (#574 reconnect stall recovery)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const sockets: FakeSocket[] = [];
    const connections: Array<FakeSocket | null> = [];
    const statuses: Array<[ConnectionStatus, string | undefined]> = [];
    const changes = vi.fn();
    const session = createConnectionSession<FakeSocket>(
      (_change, status) => {
        const sock: FakeSocket = {
          id: sockets.length + 1,
          disconnect: vi.fn<() => void>(),
          emitStatus: status,
        };
        sockets.push(sock);
        return sock;
      },
      (conn) => connections.push(conn),
      (state, error) => statuses.push([state, error]),
      changes,
    );
    return { session, sockets, connections, statuses, changes };
  }

  it("leaves a healthy waiting connection alone until admission", () => {
    vi.useFakeTimers();
    const { session, sockets, connections, statuses } = setup();
    sockets[0].emitStatus("waiting", undefined, {
      line: { place: 2, total: 7, paused: false, cancel: vi.fn() },
    });
    vi.advanceTimersByTime(180_000);
    expect(sockets).toHaveLength(1);
    expect(connections).toHaveLength(0);
    expect(statuses.at(-1)?.[0]).toBe("waiting");
    sockets[0].emitStatus("ready");
    expect(connections).toEqual([sockets[0]]);
    session.dispose();
  });

  it("opens a fresh connection when SDK automatic reconnect stalls in connecting (#574)", () => {
    vi.useFakeTimers();
    const { session, sockets, connections, statuses } = setup();
    expect(sockets).toHaveLength(1);

    // First connection becomes ready.
    sockets[0]!.emitStatus("ready");
    expect(connections.at(-1)).toBe(sockets[0]);

    // Connection drops into SDK automatic reconnect ("connecting") and never recovers.
    sockets[0]!.emitStatus("connecting", "Reconnecting to your account…");
    vi.advanceTimersByTime(RECONNECT_STALL_MS - 1);
    expect(sockets).toHaveLength(1);

    // At RECONNECT_STALL_MS, session forces a fresh replacement socket.
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    expect(statuses.at(-1)?.[0]).toBe("connecting");

    // Fresh socket succeeds and retires the stalled one.
    sockets[1]!.emitStatus("ready");
    expect(connections.at(-1)).toBe(sockets[1]);
    expect(sockets[0]!.disconnect).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toEqual(["ready", undefined]);

    session.dispose();
  });

  it("cancels the stall timer if SDK reconnect recovers in time or session disposes", () => {
    vi.useFakeTimers();
    const { session, sockets } = setup();
    sockets[0]!.emitStatus("ready");

    // Transient connecting -> recovers before deadline: no duplicate socket opened.
    sockets[0]!.emitStatus("connecting", "Reconnecting…");
    vi.advanceTimersByTime(RECONNECT_STALL_MS / 2);
    sockets[0]!.emitStatus("ready");
    vi.advanceTimersByTime(RECONNECT_STALL_MS * 2);
    expect(sockets).toHaveLength(1);

    // Connecting -> disposed before deadline: timer cleared, no replacement opened.
    sockets[0]!.emitStatus("connecting", "Reconnecting…");
    session.dispose();
    vi.advanceTimersByTime(RECONNECT_STALL_MS * 2);
    expect(sockets).toHaveLength(1);
  });
});
