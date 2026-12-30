import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Identity,
  IdentityChangedError,
  type AutomaticReconnectOptions,
  type TokenProvider,
} from "spacetimedb";
import { DbConnection } from "./generated";
import {
  buildReconnectingConnection,
  IDENTITY_CHANGED_MESSAGE,
  isDevelopmentToken,
  jwtSubjectKey,
  RECONNECTING_MESSAGE,
  SESSION_EXPIRED_MESSAGE,
  SIDEREAL_RECONNECT_OPTIONS,
  type ReconnectingBuilderLike,
  type ReconnectingConnectionLike,
} from "./reconnect";

function makeJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

const IDENTITY_A = Identity.fromString("a".repeat(64));
const IDENTITY_B = Identity.fromString("b".repeat(64));

const CONN_ID_1 = "1".repeat(32);
const CONN_ID_2 = "2".repeat(32);
const CONN_ID_3 = "3".repeat(32);

function makeFakeBuilder() {
  let reconnectOptions: AutomaticReconnectOptions | undefined;
  let tokenProvider: TokenProvider | undefined;
  let onConnectCb:
    ((conn: FakeConn, identity: Identity, token: string) => void) | undefined;
  let onAutoReconnectCb:
    ((conn: FakeConn, identity: Identity, token: string) => void) | undefined;
  let onConnectErrorCb:
    | ((ctx: unknown, error: Error, attempt?: number, delayMs?: number) => void)
    | undefined;
  let onDisconnectCb:
    | ((
        ctx: unknown,
        error?: Error,
        attempt?: number,
        delayMs?: number,
      ) => void)
    | undefined;

  type FakeConn = ReconnectingConnectionLike & {
    rawDisconnect: ReturnType<typeof vi.fn>;
    setConnectionId(hex: string): void;
  };

  let connIdHex = CONN_ID_1;
  const rawDisconnect = vi.fn(() => {
    conn.isActive = false;
    onDisconnectCb?.(conn, undefined, undefined, undefined);
  });

  const conn: FakeConn = {
    isActive: false,
    identity: undefined,
    connectionId: { toHexString: () => connIdHex },
    token: undefined,
    rawDisconnect,
    disconnect: rawDisconnect,
    setConnectionId(hex: string) {
      connIdHex = hex;
    },
  };

  const builder: ReconnectingBuilderLike<FakeConn> = {
    withAutomaticReconnect(options) {
      reconnectOptions = options;
      return builder;
    },
    withTokenProvider(provider) {
      tokenProvider = provider;
      return builder;
    },
    onConnect(cb) {
      onConnectCb = cb;
      return builder;
    },
    onAutomaticReconnect(cb) {
      onAutoReconnectCb = cb;
      return builder;
    },
    onConnectError(cb) {
      onConnectErrorCb = cb;
      return builder;
    },
    onDisconnect(cb) {
      onDisconnectCb = cb;
      return builder;
    },
    build() {
      return conn;
    },
  };

  return {
    builder,
    conn,
    getReconnectOptions: () => reconnectOptions,
    getTokenProvider: () => tokenProvider,
    emitConnect(identity = IDENTITY_A, token = "dev-token", hex = CONN_ID_1) {
      conn.setConnectionId(hex);
      conn.identity = identity;
      conn.token = token;
      conn.isActive = true;
      onConnectCb?.(conn, identity, token);
    },
    emitAutoReconnect(
      identity = IDENTITY_A,
      token = "dev-token",
      hex = CONN_ID_2,
    ) {
      conn.setConnectionId(hex);
      conn.identity = identity;
      conn.token = token;
      conn.isActive = true;
      onAutoReconnectCb?.(conn, identity, token);
    },
    emitDisconnect(error?: Error, attempt?: number, delayMs?: number) {
      conn.isActive = false;
      onDisconnectCb?.(conn, error, attempt, delayMs);
    },
    emitConnectError(error: Error, attempt?: number, delayMs?: number) {
      conn.isActive = false;
      onConnectErrorCb?.(conn, error, attempt, delayMs);
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

afterEach(() => {
  vi.useRealTimers();
});

describe("SpacetimeDB 2.19 automatic reconnect integration", () => {
  it("classifies development tokens and extracts stable JWT subject keys", () => {
    const devJwt = makeJwt({ iss: "localhost", sub: "dev-1" });
    const oidcJwt = makeJwt({
      iss: "https://auth.dastari.net/realms/dastari",
      sub: "user-42",
    });
    expect(isDevelopmentToken(devJwt)).toBe(true);
    expect(isDevelopmentToken(oidcJwt)).toBe(false);
    expect(isDevelopmentToken("not-a-jwt")).toBe(false);
    expect(jwtSubjectKey(oidcJwt)).toBe(
      "https://auth.dastari.net/realms/dastari\0user-42",
    );
    expect(jwtSubjectKey("not-a-jwt")).toBeUndefined();
  });

  it("replays development connections without duplicate subscriptions or proof calls", async () => {
    const fake = makeFakeBuilder();
    const bindProof = vi.fn(async () => {});
    const onStatus = vi.fn();
    const onTransportLost = vi.fn();
    const onSessionEstablished = vi.fn();
    const onReplayedReconnect = vi.fn();
    const onPrepareProofReconnect = vi.fn();

    buildReconnectingConnection({
      builder: fake.builder,
      origin: "wss://game.example.test",
      database: "world",
      bindProof,
      onStatus,
      onTransportLost,
      onPrepareProofReconnect,
      onSessionEstablished,
      onReplayedReconnect,
    });

    expect(fake.getReconnectOptions()).toEqual(SIDEREAL_RECONNECT_OPTIONS);
    expect(fake.getTokenProvider()).toBeUndefined();

    fake.emitConnect(IDENTITY_A, "lab-token", CONN_ID_1);
    await flush();
    expect(bindProof).not.toHaveBeenCalled();
    expect(onSessionEstablished).toHaveBeenCalledTimes(1);
    expect(onSessionEstablished).toHaveBeenLastCalledWith(fake.conn, {
      isReconnect: false,
      identity: IDENTITY_A,
      token: "lab-token",
    });

    // Transient socket drop schedules SDK automatic reconnect.
    fake.emitDisconnect(new Error("socket dropped"), 1, 1000);
    expect(onTransportLost).toHaveBeenCalledWith(fake.conn, true);
    expect(onStatus).toHaveBeenLastCalledWith(
      "connecting",
      RECONNECTING_MESSAGE,
    );

    // Failed attempt keeps reconnecting state without dropping offline.
    fake.emitConnectError(new Error("network down"), 2, 2000);
    expect(onStatus).toHaveBeenLastCalledWith(
      "connecting",
      RECONNECTING_MESSAGE,
    );

    // Automatic reconnect preserves identity and lets SDK replay subscriptions.
    fake.emitAutoReconnect(IDENTITY_A, "lab-token", CONN_ID_2);
    await flush();
    expect(onPrepareProofReconnect).not.toHaveBeenCalled();
    expect(onSessionEstablished).toHaveBeenCalledTimes(1);
    expect(onReplayedReconnect).toHaveBeenCalledTimes(1);
    expect(bindProof).not.toHaveBeenCalled();
  });

  it("refreshes OIDC token, clears pre-proof subscriptions, rebinds proof for the new connectionId, and re-subscribes once", async () => {
    const token1 = makeJwt({
      iss: "https://auth.dastari.net/realms/dastari",
      sub: "pilot-1",
      exp: 1000,
    });
    const token2 = makeJwt({
      iss: "https://auth.dastari.net/realms/dastari",
      sub: "pilot-1",
      exp: 5000,
    });
    const fake = makeFakeBuilder();
    const events: string[] = [];
    const bindProof = vi.fn(async ({ connectionId, token }) => {
      events.push(`proof:${connectionId}:${token === token2 ? "t2" : "t1"}`);
    });
    const refreshToken = vi.fn(async () => token2);
    const onStatus = vi.fn();
    const onAuthExpired = vi.fn();

    buildReconnectingConnection({
      builder: fake.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: {
        kind: "oidc",
        token: token1,
        refreshToken,
        onAuthExpired,
      },
      bindProof,
      onStatus,
      onTransportLost: (_c, willReconnect) =>
        events.push(`lost:${willReconnect}`),
      onPrepareProofReconnect: () => events.push("prepare-proof"),
      onSessionEstablished: (_c, { isReconnect }) =>
        events.push(`established:${isReconnect}`),
    });

    fake.emitConnect(IDENTITY_A, token1, CONN_ID_1);
    await flush();
    expect(events).toEqual([`proof:${CONN_ID_1}:t1`, "established:false"]);

    // Mid-session disconnect triggers token provider refresh and proof rebind.
    fake.emitDisconnect(new Error("dropped"), 1, 1000);
    const provider = fake.getTokenProvider();
    expect(provider).toBeTypeOf("function");
    const nextToken = await provider!();
    expect(nextToken).toBe(token2);
    expect(refreshToken).toHaveBeenCalledWith(token1);

    fake.emitAutoReconnect(IDENTITY_A, token2, CONN_ID_2);
    await flush();

    expect(events).toEqual([
      `proof:${CONN_ID_1}:t1`,
      "established:false",
      "lost:true",
      "prepare-proof",
      `proof:${CONN_ID_2}:t2`,
      "established:true",
    ]);
    expect(onAuthExpired).not.toHaveBeenCalled();
  });

  it("rechecks gameplay admission before development subscription replay", async () => {
    const fake = makeFakeBuilder();
    const onStatus = vi.fn(),
      replayed = vi.fn();
    const connection = buildReconnectingConnection({
      builder: fake.builder,
      origin: "ws://localhost",
      database: "world",
      replaceOnReconnect: true,
      onStatus,
      onSessionEstablished: vi.fn(),
      onReplayedReconnect: replayed,
    });
    fake.emitConnect(IDENTITY_A, "first", CONN_ID_1);
    fake.emitDisconnect(new Error("dropped"), 1, 1000);
    fake.emitAutoReconnect(IDENTITY_A, "second", CONN_ID_2);
    expect(connection.isActive).toBe(false);
    expect(replayed).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledWith(
      "offline",
      RECONNECTING_MESSAGE,
      expect.anything(),
    );
  });

  it("hands over to a new connection before the SDK replays without proof", async () => {
    const token = makeJwt({
      iss: "https://auth.dastari.net/realms/dastari",
      sub: "pilot-1",
      exp: 5000,
    });
    const fake = makeFakeBuilder();
    const bindProof = vi.fn(async () => {});
    const onStatus = vi.fn();
    const onSessionEstablished = vi.fn();
    const connection = buildReconnectingConnection({
      builder: fake.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: { kind: "oidc", token },
      replaceOnReconnect: true,
      bindProof,
      onStatus,
      onSessionEstablished,
    });
    const disconnect = vi.spyOn(connection, "disconnect");
    fake.emitConnect(IDENTITY_A, token, CONN_ID_1);
    await flush();
    fake.emitDisconnect(new Error("dropped"), 1, 1000);
    fake.emitAutoReconnect(IDENTITY_A, token, CONN_ID_2);
    // In the same step: the SDK sends its replay right after this callback.
    expect(disconnect).toHaveBeenCalledOnce();
    await flush();
    expect(onStatus).toHaveBeenLastCalledWith("offline", RECONNECTING_MESSAGE, {
      token,
    });
    expect(bindProof).toHaveBeenCalledOnce();
    expect(onSessionEstablished).toHaveBeenCalledOnce();
  });

  it("retries proof once with a refreshed token after 401/403 and terminates if still rejected", async () => {
    const token1 = makeJwt({
      iss: "https://auth.dastari.net/realms/dastari",
      sub: "pilot-1",
    });
    const token2 = makeJwt({
      iss: "https://auth.dastari.net/realms/dastari",
      sub: "pilot-1",
    });
    const fake = makeFakeBuilder();
    const bindProof = vi
      .fn()
      .mockResolvedValueOnce(undefined) // initial connect ok
      .mockRejectedValueOnce(
        new Error("Game session verification rejected (401)"),
      ) // reconnect stale token
      .mockRejectedValueOnce(
        new Error("Game session verification rejected (403)"),
      ); // refreshed token also rejected
    const refreshToken = vi.fn(async () => token2);
    const onStatus = vi.fn();
    const onAuthExpired = vi.fn();
    const onSessionEstablished = vi.fn();

    buildReconnectingConnection({
      builder: fake.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: { kind: "oidc", token: token1, refreshToken, onAuthExpired },
      bindProof,
      onStatus,
      onSessionEstablished,
    });

    fake.emitConnect(IDENTITY_A, token1, CONN_ID_1);
    await flush();
    expect(onSessionEstablished).toHaveBeenCalledTimes(1);

    fake.emitDisconnect(new Error("dropped"), 1, 1000);
    fake.emitAutoReconnect(IDENTITY_A, token1, CONN_ID_2);
    await flush();

    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(bindProof).toHaveBeenCalledTimes(3);
    expect(onSessionEstablished).toHaveBeenCalledTimes(1);
    expect(onAuthExpired).toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE);
    expect(onStatus).toHaveBeenLastCalledWith(
      "offline",
      SESSION_EXPIRED_MESSAGE,
      { terminal: true },
    );
    expect(fake.conn.rawDisconnect).toHaveBeenCalledOnce();
  });

  it("terminates immediately when reconnect returns a different identity or token refresh switches subject", async () => {
    // 1. Server returns different Identity on automaticReconnect.
    const fake1 = makeFakeBuilder();
    const onStatus1 = vi.fn();
    const onAuthExpired1 = vi.fn();
    const onEstablished1 = vi.fn();
    buildReconnectingConnection({
      builder: fake1.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: {
        kind: "oidc",
        token: makeJwt({ iss: "https://auth.example", sub: "alice" }),
        onAuthExpired: onAuthExpired1,
      },
      bindProof: vi.fn(async () => {}),
      onStatus: onStatus1,
      onSessionEstablished: onEstablished1,
    });
    fake1.emitConnect(IDENTITY_A, "t1", CONN_ID_1);
    await flush();
    fake1.emitDisconnect(new Error("drop"), 1, 1000);
    fake1.emitAutoReconnect(IDENTITY_B, "t2", CONN_ID_2);
    await flush();

    expect(onEstablished1).toHaveBeenCalledTimes(1);
    expect(onAuthExpired1).toHaveBeenCalledWith(IDENTITY_CHANGED_MESSAGE);
    expect(onStatus1).toHaveBeenLastCalledWith(
      "offline",
      IDENTITY_CHANGED_MESSAGE,
      { terminal: true },
    );
    expect(fake1.conn.rawDisconnect).toHaveBeenCalledOnce();

    // 2. SDK reports IdentityChangedError via onConnectError.
    const fake2 = makeFakeBuilder();
    const onStatus2 = vi.fn();
    const onAuthExpired2 = vi.fn();
    buildReconnectingConnection({
      builder: fake2.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: {
        kind: "oidc",
        token: makeJwt({ iss: "https://auth.example", sub: "alice" }),
        onAuthExpired: onAuthExpired2,
      },
      bindProof: vi.fn(async () => {}),
      onStatus: onStatus2,
      onSessionEstablished: vi.fn(),
    });
    fake2.emitConnectError(new IdentityChangedError());
    expect(onAuthExpired2).toHaveBeenCalledWith(IDENTITY_CHANGED_MESSAGE);
    expect(onStatus2).toHaveBeenLastCalledWith(
      "offline",
      IDENTITY_CHANGED_MESSAGE,
      { terminal: true },
    );

    // 3. Token provider returns JWT belonging to a different subject.
    const fake3 = makeFakeBuilder();
    const onStatus3 = vi.fn();
    const onAuthExpired3 = vi.fn();
    buildReconnectingConnection({
      builder: fake3.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: {
        kind: "oidc",
        token: makeJwt({ iss: "https://auth.example", sub: "alice" }),
        refreshToken: async () =>
          makeJwt({ iss: "https://auth.example", sub: "bob" }),
        onAuthExpired: onAuthExpired3,
      },
      bindProof: vi.fn(async () => {}),
      onStatus: onStatus3,
      onSessionEstablished: vi.fn(),
    });
    await expect(fake3.getTokenProvider()!()).rejects.toBeInstanceOf(
      IdentityChangedError,
    );
    expect(onAuthExpired3).toHaveBeenCalledWith(IDENTITY_CHANGED_MESSAGE);
    expect(onStatus3).toHaveBeenLastCalledWith(
      "offline",
      IDENTITY_CHANGED_MESSAGE,
      { terminal: true },
    );
    expect(fake3.conn.rawDisconnect).toHaveBeenCalledOnce();
  });

  it("handles logout/auth expiry terminally while allowing transient refresh network errors to retry", async () => {
    const token = makeJwt({ iss: "https://auth.example", sub: "alice" });

    // Transient network error during offline reconnect does NOT terminate auth.
    const fakeNet = makeFakeBuilder();
    const onStatusNet = vi.fn();
    const onAuthExpiredNet = vi.fn();
    buildReconnectingConnection({
      builder: fakeNet.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: {
        kind: "oidc",
        token,
        refreshToken: async () => {
          throw new TypeError("Failed to fetch");
        },
        onAuthExpired: onAuthExpiredNet,
      },
      bindProof: vi.fn(async () => {}),
      onStatus: onStatusNet,
      onSessionEstablished: vi.fn(),
    });
    await expect(fakeNet.getTokenProvider()!()).rejects.toThrow(
      "Failed to fetch",
    );
    expect(onAuthExpiredNet).not.toHaveBeenCalled();
    expect(fakeNet.conn.rawDisconnect).not.toHaveBeenCalled();

    // OIDC login_required terminates auth and disconnects.
    const fakeLoginReq = makeFakeBuilder();
    const onStatusLogin = vi.fn();
    const onAuthExpiredLogin = vi.fn();
    buildReconnectingConnection({
      builder: fakeLoginReq.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: {
        kind: "oidc",
        token,
        refreshToken: async () => {
          throw Object.assign(new Error("login_required"), {
            error: "login_required",
          });
        },
        onAuthExpired: onAuthExpiredLogin,
      },
      bindProof: vi.fn(async () => {}),
      onStatus: onStatusLogin,
      onSessionEstablished: vi.fn(),
    });
    await expect(fakeLoginReq.getTokenProvider()!()).rejects.toThrow(
      SESSION_EXPIRED_MESSAGE,
    );
    expect(onAuthExpiredLogin).toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE);
    expect(onStatusLogin).toHaveBeenLastCalledWith(
      "offline",
      SESSION_EXPIRED_MESSAGE,
      { terminal: true },
    );
    expect(fakeLoginReq.conn.rawDisconnect).toHaveBeenCalledOnce();

    // Logged-out refresh (returns undefined) terminates auth and disconnects.
    const fakeLoggedOut = makeFakeBuilder();
    const onStatusOut = vi.fn();
    const onAuthExpiredOut = vi.fn();
    buildReconnectingConnection({
      builder: fakeLoggedOut.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: {
        kind: "oidc",
        token,
        refreshToken: async () => undefined,
        onAuthExpired: onAuthExpiredOut,
      },
      bindProof: vi.fn(async () => {}),
      onStatus: onStatusOut,
      onSessionEstablished: vi.fn(),
    });
    await expect(fakeLoggedOut.getTokenProvider()!()).rejects.toThrow(
      SESSION_EXPIRED_MESSAGE,
    );
    expect(onAuthExpiredOut).toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE);
    expect(onStatusOut).toHaveBeenLastCalledWith(
      "offline",
      SESSION_EXPIRED_MESSAGE,
      { terminal: true },
    );
    expect(fakeLoggedOut.conn.rawDisconnect).toHaveBeenCalledOnce();
  });

  it("aborts in-flight session proof on disposal or superseded disconnect so late callbacks never establish", async () => {
    const token = makeJwt({ iss: "https://auth.example", sub: "alice" });
    const fake = makeFakeBuilder();
    const signals: AbortSignal[] = [];
    let resolveFirst!: () => void;
    let resolveSecond!: () => void;
    const bindProof = vi
      .fn()
      .mockImplementationOnce(({ signal }) => {
        signals.push(signal);
        return new Promise<void>((r) => {
          resolveFirst = r;
        });
      })
      .mockImplementationOnce(({ signal }) => {
        signals.push(signal);
        return new Promise<void>((r) => {
          resolveSecond = r;
        });
      });
    const onSessionEstablished = vi.fn();
    const onDispose = vi.fn();

    const conn = buildReconnectingConnection({
      builder: fake.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: { kind: "oidc", token },
      bindProof,
      onStatus: vi.fn(),
      onSessionEstablished,
      onDispose,
    });

    // Supersede an in-flight proof with a disconnect + newer reconnect.
    fake.emitConnect(IDENTITY_A, token, CONN_ID_1);
    expect(signals[0]?.aborted).toBe(false);
    fake.emitDisconnect(new Error("drop"), 1, 1000);
    expect(signals[0]?.aborted).toBe(true);
    resolveFirst();
    await flush();
    expect(onSessionEstablished).not.toHaveBeenCalled();

    // Dispose while second proof is in flight.
    fake.emitAutoReconnect(IDENTITY_A, token, CONN_ID_3);
    expect(signals[1]?.aborted).toBe(false);
    conn.disconnect();
    expect(signals[1]?.aborted).toBe(true);
    expect(onDispose).toHaveBeenCalledOnce();
    resolveSecond();
    await flush();
    expect(onSessionEstablished).not.toHaveBeenCalled();
  });

  it("wires SpacetimeDB 2.19 DbConnection.builder().withAutomaticReconnect and cleans up on disconnect", async () => {
    const openCalls: { sessionId?: string; connectionId?: string }[] = [];
    const close = vi.fn();
    const builder = DbConnection.builder()
      .withUri("wss://game.example.test")
      .withDatabaseName("world")
      .withWSFn(async (args) => {
        openCalls.push({
          sessionId: args.sessionId,
          connectionId: args.connectionId,
        });
        return {
          protocol: "v2.bsatn.spacetimedb",
          readyState: 1,
          send: vi.fn(),
          close,
          set onclose(_fn: (ev: CloseEvent) => void) {},
          set onopen(_fn: () => void) {},
          set onmessage(_fn: (msg: { data: Uint8Array }) => void) {},
          set onerror(_fn: (msg: ErrorEvent) => void) {},
        };
      });

    const onDispose = vi.fn();
    const conn = buildReconnectingConnection({
      builder,
      origin: "wss://game.example.test",
      database: "world",
      onStatus: vi.fn(),
      onSessionEstablished: vi.fn(),
      onDispose,
    });

    await flush();
    expect(openCalls).toHaveLength(1);
    // SpacetimeDB 2.19 sends a non-empty sessionId only when withAutomaticReconnect is active.
    expect(openCalls[0]?.sessionId).toMatch(/^[0-9a-f]{32}$/);

    conn.disconnect();
    expect(onDispose).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not emit post-dispose offline status or clobber transient proof failure messages on disconnect", async () => {
    const token = makeJwt({ iss: "https://auth.example", sub: "alice" });
    const fake = makeFakeBuilder();
    const statuses: { state: string; error?: string }[] = [];
    const transportLost: boolean[] = [];

    const conn = buildReconnectingConnection({
      builder: fake.builder,
      origin: "wss://game.example.test",
      database: "world",
      auth: { kind: "oidc", token },
      bindProof: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("Proof gateway unavailable (503)")),
      onStatus: (state, error) => statuses.push({ state, error }),
      onTransportLost: (_c, willReconnect) => transportLost.push(willReconnect),
      onSessionEstablished: vi.fn(),
    });

    fake.emitConnect(IDENTITY_A, token, CONN_ID_1);
    await flush();

    // Transient proof error on reconnect reports the error once, then disconnects without a duplicate undefined offline status.
    fake.emitDisconnect(new Error("dropped"), 1, 1000);
    fake.emitAutoReconnect(IDENTITY_A, token, CONN_ID_2);
    await flush();

    expect(fake.conn.rawDisconnect).toHaveBeenCalledOnce();
    expect(statuses).toEqual([
      { state: "connecting", error: RECONNECTING_MESSAGE },
      { state: "offline", error: "Proof gateway unavailable (503)" },
    ]);
    expect(transportLost).toEqual([true]);

    // Explicit disconnect on an active connection also stays silent after disposal.
    const fake2 = makeFakeBuilder();
    const statuses2: { state: string; error?: string }[] = [];
    const transportLost2: boolean[] = [];
    const conn2 = buildReconnectingConnection({
      builder: fake2.builder,
      origin: "wss://game.example.test",
      database: "world",
      onStatus: (state, error) => statuses2.push({ state, error }),
      onTransportLost: (_c, willReconnect) =>
        transportLost2.push(willReconnect),
      onSessionEstablished: vi.fn(),
    });
    fake2.emitConnect(IDENTITY_A, "dev-token", CONN_ID_1);
    await flush();
    conn2.disconnect();
    expect(statuses2).toEqual([]);
    expect(transportLost2).toEqual([]);
    void conn;
  });
});
