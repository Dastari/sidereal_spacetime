export { tokenNeedsRefresh } from "spacetimedb";
export type GameAuthentication = {
  token: string;
  kind: "oidc";
  /** Supply a fresh non-expired ID token for SDK automatic reconnects.
   * Returning undefined signals that authentication is no longer available. */
  refreshToken?: (currentToken?: string) => Promise<string | undefined>;
  /** Called when reconnect or session proof terminates on auth/identity failure. */
  onAuthExpired?: (reason: string) => void;
};
export type PlayerLine = {
  place: number;
  total: number;
  paused: boolean;
  cancel: () => Promise<void>;
};
export type ConnectionStatus = "waiting" | "connecting" | "ready" | "offline";
/** How long an active connection may stay in SDK "connecting" before opening a fresh socket (#574). */
export const RECONNECT_STALL_MS = 20_000;
export type ConnectionStatusOptions = {
  /** Terminal auth/identity failure: stop retrying until fresh credentials arrive. */
  terminal?: boolean;
  line?: PlayerLine;
  /** The token that the server accepted last, for the connection that follows. */
  token?: string;
};
type Status = ConnectionStatus;
/** Replace a socket on token change or transport failure, never on a ticket timer.
 * The SDK exchanges credentials when opening the WebSocket; that handshake does
 * not establish a periodic renewal deadline. OIDC owns token renewal. Keep an old
 * usable subscription until its replacement is ready to preserve presence.
 * When the active socket reports "connecting", SDK automatic reconnect owns
 * recovery on that connection without opening a duplicate socket. */
export function createConnectionSession<T extends { disconnect(): void }>(
  open: (
    change: () => void,
    status: (
      state: Status,
      error?: string,
      options?: ConnectionStatusOptions,
    ) => void,
    auth?: GameAuthentication,
  ) => T,
  onConnection: (connection: T | null) => void,
  onStatus: (state: Status, error?: string, line?: PlayerLine) => void,
  onChange: () => void,
  initialAuth?: GameAuthentication,
) {
  let auth = initialAuth,
    current: T | undefined,
    pending: T | undefined,
    disposed = false;
  let retryDelay = 1_000;
  let generation = 0,
    retryTimer: ReturnType<typeof setTimeout> | undefined,
    timeout: ReturnType<typeof setTimeout> | undefined,
    reconnectTimeout: ReturnType<typeof setTimeout> | undefined;
  const clearReconnectTimeout = () => {
    clearTimeout(reconnectTimeout);
    reconnectTimeout = undefined;
  };
  const clearTimers = () => {
    clearTimeout(retryTimer);
    clearTimeout(timeout);
    clearReconnectTimeout();
  };
  const schedule = (delay: number) => {
    clearTimeout(retryTimer);
    if (!disposed) retryTimer = setTimeout(replace, delay);
  };
  const retry = () => {
    schedule(retryDelay);
    retryDelay = Math.min(retryDelay * 2, 5_000);
  };
  const terminate = (error?: string) => {
    generation++;
    clearTimers();
    const oldPending = pending;
    const oldCurrent = current;
    pending = undefined;
    current = undefined;
    oldPending?.disconnect();
    oldCurrent?.disconnect();
    onConnection(null);
    onStatus("offline", error);
  };
  function replace() {
    if (disposed) return;
    clearTimers();
    const previousPending = pending;
    pending = undefined;
    previousPending?.disconnect();
    const run = ++generation;
    let inLine = false;
    const startTimeout = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (disposed || pending !== candidate) return;
        pending = undefined;
        candidate.disconnect();
        onStatus(
          current ? "connecting" : "offline",
          "Account connection timed out; retrying.",
        );
        retry();
      }, 15_000);
    };
    const candidate = open(
      () => {
        if (!disposed && current === candidate) onChange();
      },
      (state, error, options) => {
        if (disposed || (run !== generation && candidate !== current)) return;
        if (state === "waiting" && pending === candidate) {
          // Waiting is a healthy connection. The world has no reason to reply yet.
          inLine = true;
          clearTimeout(timeout);
          onStatus(state, undefined, options?.line);
        } else if (inLine && state === "connecting" && pending === candidate) {
          inLine = false;
          startTimeout();
          onStatus(state, error);
        } else if (state === "ready" && pending === candidate) {
          clearTimeout(timeout);
          clearReconnectTimeout();
          pending = undefined;
          const old = current;
          current = candidate;
          retryDelay = 1_000;
          onConnection(candidate);
          onStatus("ready");
          onChange();
          old?.disconnect();
        } else if (candidate === current) {
          if (state === "offline") {
            clearReconnectTimeout();
            if (options?.terminal) {
              terminate(error);
            } else {
              if (auth && options?.token)
                auth = { ...auth, token: options.token };
              onStatus("connecting", error ?? "Reconnecting to your account…");
              if (!pending) schedule(0);
            }
          } else if (state === "ready") {
            clearReconnectTimeout();
            retryDelay = 1_000;
            onStatus("ready");
            onChange();
          } else {
            onStatus(state, error);
            if (!reconnectTimeout && !pending && !disposed) {
              reconnectTimeout = setTimeout(() => {
                reconnectTimeout = undefined;
                if (disposed || current !== candidate || pending) return;
                onStatus(
                  "connecting",
                  "Reconnection timed out; opening a fresh connection…",
                );
                replace();
              }, RECONNECT_STALL_MS);
            }
          }
        } else if (state === "offline" && pending === candidate) {
          clearTimeout(timeout);
          pending = undefined;
          if (options?.terminal) {
            candidate.disconnect();
            terminate(error);
          } else {
            candidate.disconnect();
            onStatus(
              current ? "connecting" : "offline",
              "Account connection renewal failed; retrying.",
            );
            retry();
          }
        }
      },
      auth,
    );
    pending = candidate;
    startTimeout();
  }
  replace();
  return {
    authenticate(next?: GameAuthentication) {
      if (next?.token === auth?.token) {
        auth = next;
        return;
      }
      auth = next;
      replace();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      clearTimers();
      pending?.disconnect();
      current?.disconnect();
      pending = undefined;
      current = undefined;
      onConnection(null);
    },
  };
}
