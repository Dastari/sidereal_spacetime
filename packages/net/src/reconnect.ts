import {
  IdentityChangedError,
  type AutomaticReconnectOptions,
  type Identity,
  type TokenProvider,
} from "spacetimedb";
import type {
  ConnectionStatus,
  ConnectionStatusOptions,
  GameAuthentication,
} from "./connection-session";
import { bindGameSessionProof } from "./game-session-proof";

export const SIDEREAL_RECONNECT_OPTIONS: Readonly<AutomaticReconnectOptions> =
  Object.freeze({
    minDelayMs: 1_000,
    // Somebody is looking at "Reconnecting…" for all of it.
    maxDelayMs: 5_000,
  });

export const RECONNECTING_MESSAGE = "Reconnecting to your account…";
export const SESSION_EXPIRED_MESSAGE = "Your session expired. Sign in again.";
export const IDENTITY_CHANGED_MESSAGE =
  "Account identity changed. Sign in again.";

export type SessionAuthFailureKind =
  "expired" | "identity-changed" | "rejected" | "logged-out";

export class SessionAuthError extends Error {
  readonly terminal = true;
  readonly kind: SessionAuthFailureKind;
  constructor(message: string, kind: SessionAuthFailureKind) {
    super(message);
    this.name = "SessionAuthError";
    this.kind = kind;
  }
}

const OIDC_TERMINAL_ERRORS = new Set([
  "login_required",
  "interaction_required",
  "consent_required",
  "invalid_grant",
  "account_selection_required",
  "access_denied",
  "unauthorized_client",
]);

function decodeJwtPayload(token: string): Record<string, unknown> | undefined {
  const part = token.split(".")[1];
  if (!part) return undefined;
  try {
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const json = atob(padded);
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Server-issued development tokens (issuer `localhost`) are game sessions already. */
export function isDevelopmentToken(token: string | undefined): boolean {
  if (!token) return false;
  return decodeJwtPayload(token)?.iss === "localhost";
}

/** Stable `iss\0sub` key from a JWT payload for client-side defense-in-depth checks. */
export function jwtSubjectKey(token: string | undefined): string | undefined {
  if (!token) return undefined;
  const payload = decodeJwtPayload(token);
  if (
    typeof payload?.iss === "string" &&
    payload.iss.length > 0 &&
    typeof payload.sub === "string" &&
    payload.sub.length > 0
  ) {
    return `${payload.iss}\0${payload.sub}`;
  }
  return undefined;
}

export function isIdentityChangedError(error: unknown): boolean {
  return (
    error instanceof IdentityChangedError ||
    (error instanceof SessionAuthError && error.kind === "identity-changed") ||
    (error instanceof Error && error.name === "IdentityChangedError")
  );
}

export function isWebSocketAuthError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "WebSocketTokenError")
    return false;
  const status = (error as { status?: unknown }).status;
  return status === 401 || status === 403;
}

export function isOidcTerminalAuthError(error: unknown): boolean {
  if (error instanceof SessionAuthError) return true;
  if (isIdentityChangedError(error) || isWebSocketAuthError(error)) return true;
  if (error && typeof error === "object") {
    const code = (error as { error?: unknown }).error;
    if (typeof code === "string" && OIDC_TERMINAL_ERRORS.has(code)) return true;
  }
  return false;
}

export function isProofAuthRejected(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /^Game session verification rejected \((401|403)\)$/.test(
    error.message,
  );
}

export function isTerminalReconnectError(error: unknown): boolean {
  if (isOidcTerminalAuthError(error)) return true;
  if (isProofAuthRejected(error)) return true;
  if (error instanceof Error && error.name === "WebSocketProtocolError")
    return true;
  return false;
}

export function sanitizeReconnectError(
  error: unknown,
  fallback = "Connection lost.",
): string {
  if (isIdentityChangedError(error)) return IDENTITY_CHANGED_MESSAGE;
  if (isOidcTerminalAuthError(error) || isProofAuthRejected(error))
    return SESSION_EXPIRED_MESSAGE;
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
}

export interface ReconnectingConnectionLike {
  isActive: boolean;
  identity?: Identity;
  connectionId?: { toHexString(): string };
  token?: string;
  disconnect(): void;
}

export interface ReconnectingBuilderLike<C extends ReconnectingConnectionLike> {
  withAutomaticReconnect(options?: AutomaticReconnectOptions): this;
  withTokenProvider(provider: TokenProvider): this;
  onConnect(
    callback: (connection: C, identity: Identity, token: string) => void,
  ): this;
  onAutomaticReconnect(
    callback: (connection: C, identity: Identity, token: string) => void,
  ): this;
  onConnectError(
    callback: (
      ctx: unknown,
      error: Error,
      nextReconnectAttempt?: number,
      nextReconnectDelayMs?: number,
    ) => void,
  ): this;
  onDisconnect(
    callback: (
      ctx: unknown,
      error?: Error,
      nextReconnectAttempt?: number,
      nextReconnectDelayMs?: number,
    ) => void,
  ): this;
  build(): C;
}

export interface ReconnectLifecycleOptions<
  C extends ReconnectingConnectionLike,
> {
  builder: ReconnectingBuilderLike<C>;
  origin: string;
  database: string;
  auth?: GameAuthentication;
  /** True when the server requires `bind_game_session` HTTP proof before game views/actions work. */
  requireProof?: boolean;
  reconnectOptions?: AutomaticReconnectOptions;
  proofTimeoutMs?: number;
  bindProof?: typeof bindGameSessionProof;
  onStatus: (
    state: ConnectionStatus,
    error?: string,
    options?: ConnectionStatusOptions,
  ) => void;
  /** Called immediately when the live socket drops (both transient reconnects and terminal disconnects). */
  onTransportLost?: (connection: C, willReconnect: boolean) => void;
  /** Called synchronously inside `onAutomaticReconnect` before SDK subscription replay when proof is required. */
  onPrepareProofReconnect?: (connection: C) => void;
  /** With proof: once the server answers again, hand over to a new connection
   * ("offline" with the accepted token) instead of filling this one again. This
   * one would lose all its rows until the proof is through; as it is, they stay
   * until the new connection has its own. */
  replaceOnReconnect?: boolean;
  /** Called after initial connect (and after proof-gated reconnect) once session proof has succeeded. */
  onSessionEstablished: (
    connection: C,
    info: { isReconnect: boolean; identity: Identity; token: string },
  ) => void;
  /** Called synchronously inside `onAutomaticReconnect` when SDK subscription replay will run directly. */
  onReplayedReconnect?: (
    connection: C,
    info: { identity: Identity; token: string },
  ) => void;
  /** Cleanup called when the connection is disposed/disconnected explicitly. */
  onDispose?: () => void;
}

/**
 * Integrates SpacetimeDB 2.19 `withAutomaticReconnect` and `withTokenProvider`
 * with Sidereal's OIDC `bind_game_session` proof, identity checks, auth expiry
 * handling, and subscription replay lifecycle.
 */
export function buildReconnectingConnection<
  C extends ReconnectingConnectionLike,
>(options: ReconnectLifecycleOptions<C>): C {
  const {
    builder,
    origin,
    database,
    auth,
    requireProof = !!auth && !isDevelopmentToken(auth.token),
    reconnectOptions = SIDEREAL_RECONNECT_OPTIONS,
    proofTimeoutMs = 10_000,
    bindProof = bindGameSessionProof,
    onStatus,
    onTransportLost,
    onPrepareProofReconnect,
    replaceOnReconnect,
    onSessionEstablished,
    onReplayedReconnect,
    onDispose,
  } = options;

  let disposed = false;
  let terminalReported = false;
  let generation = 0;
  let expectedIdentityHex: string | undefined;
  let activeToken = auth?.token;
  const expectedSubject = jwtSubjectKey(auth?.token);
  let proofAbort: AbortController | undefined;
  let builtConnection: C | undefined;

  const abortProof = () => {
    proofAbort?.abort();
    proofAbort = undefined;
  };

  const reportTerminalAuth = (
    message: string,
    connection?: C,
    notifyAuth = true,
  ) => {
    if (terminalReported) return;
    terminalReported = true;
    generation++;
    abortProof();
    if (notifyAuth) auth?.onAuthExpired?.(message);
    onStatus("offline", message, { terminal: true });
    if (connection && !disposed) connection.disconnect();
  };

  const refreshOidcToken = async (
    currentToken: string | undefined,
  ): Promise<string> => {
    if (disposed || terminalReported)
      throw new SessionAuthError(SESSION_EXPIRED_MESSAGE, "logged-out");
    if (!auth?.refreshToken)
      throw new SessionAuthError(SESSION_EXPIRED_MESSAGE, "expired");
    let fresh: string | undefined;
    try {
      fresh = await auth.refreshToken(currentToken);
    } catch (error) {
      if (isOidcTerminalAuthError(error)) {
        const message = sanitizeReconnectError(error, SESSION_EXPIRED_MESSAGE);
        reportTerminalAuth(message, builtConnection);
        throw new SessionAuthError(
          message,
          isIdentityChangedError(error) ? "identity-changed" : "expired",
        );
      }
      throw error;
    }
    if (disposed || terminalReported)
      throw new SessionAuthError(SESSION_EXPIRED_MESSAGE, "logged-out");
    if (!fresh) {
      reportTerminalAuth(SESSION_EXPIRED_MESSAGE, builtConnection);
      throw new SessionAuthError(SESSION_EXPIRED_MESSAGE, "expired");
    }
    const freshSubject = jwtSubjectKey(fresh);
    if (expectedSubject && freshSubject && freshSubject !== expectedSubject) {
      reportTerminalAuth(IDENTITY_CHANGED_MESSAGE, builtConnection);
      throw new IdentityChangedError(IDENTITY_CHANGED_MESSAGE);
    }
    activeToken = fresh;
    return fresh;
  };

  const verifyProof = async (
    connection: C,
    gen: number,
    token: string,
    allowRefreshRetry: boolean,
  ): Promise<string | undefined> => {
    const runAttempt = async (proofToken: string) => {
      abortProof();
      const controller = new AbortController();
      proofAbort = controller;
      const timer = setTimeout(() => controller.abort(), proofTimeoutMs);
      try {
        await bindProof({
          origin,
          database,
          connectionId: connection.connectionId!.toHexString(),
          token: proofToken,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
        if (proofAbort === controller) proofAbort = undefined;
      }
    };

    try {
      await runAttempt(token);
      return token;
    } catch (error) {
      if (disposed || terminalReported || gen !== generation) return undefined;
      if (
        allowRefreshRetry &&
        isProofAuthRejected(error) &&
        auth?.refreshToken
      ) {
        const refreshed = await refreshOidcToken(token);
        if (disposed || terminalReported || gen !== generation)
          return undefined;
        await runAttempt(refreshed);
        return refreshed;
      }
      throw error;
    }
  };

  const establish = async (
    connection: C,
    identity: Identity,
    token: string,
    isReconnect: boolean,
  ) => {
    const gen = ++generation;
    const proofToken = auth ? (activeToken ?? auth.token) : token;
    if (requireProof) {
      try {
        const verifiedToken = await verifyProof(
          connection,
          gen,
          proofToken,
          Boolean(auth?.refreshToken),
        );
        if (
          verifiedToken === undefined ||
          disposed ||
          terminalReported ||
          gen !== generation ||
          !connection.isActive
        )
          return;
        activeToken = verifiedToken;
      } catch (error) {
        if (disposed || terminalReported || gen !== generation) return;
        if (isTerminalReconnectError(error)) {
          reportTerminalAuth(
            sanitizeReconnectError(error, SESSION_EXPIRED_MESSAGE),
            connection,
          );
          return;
        }
        if (connection.isActive)
          onStatus(
            "offline",
            sanitizeReconnectError(error, "Game session verification failed"),
          );
        connection.disconnect();
        return;
      }
    }
    if (
      disposed ||
      terminalReported ||
      gen !== generation ||
      !connection.isActive
    )
      return;
    onSessionEstablished(connection, {
      isReconnect,
      identity,
      token: activeToken ?? token,
    });
  };

  builder.withAutomaticReconnect(reconnectOptions);
  if (auth?.refreshToken && !isDevelopmentToken(auth.token)) {
    builder.withTokenProvider(() => refreshOidcToken(activeToken));
  }

  builder
    .onConnect((connection, identity, token) => {
      if (disposed || terminalReported || !connection.isActive) return;
      expectedIdentityHex = identity.toHexString();
      if (auth && !activeToken && token) activeToken = token;
      void establish(connection, identity, token, false);
    })
    .onAutomaticReconnect((connection, identity, token) => {
      if (disposed || terminalReported || !connection.isActive) return;
      const identityHex = identity.toHexString();
      if (expectedIdentityHex && identityHex !== expectedIdentityHex) {
        reportTerminalAuth(IDENTITY_CHANGED_MESSAGE, connection);
        return;
      }
      if (auth && token) activeToken = token;
      if (requireProof && replaceOnReconnect) {
        onStatus("offline", RECONNECTING_MESSAGE, {
          token: activeToken ?? token,
        });
        // Before the SDK replays: an unproven replay empties the rows.
        connection.disconnect();
      } else if (requireProof) {
        // Unregister prior subscriptions synchronously while SDK #preparingReplay
        // is true so no unauthenticated SubscribeBatch runs before proof binds.
        onPrepareProofReconnect?.(connection);
        void establish(connection, identity, token, true);
      } else {
        onReplayedReconnect?.(connection, {
          identity,
          token: activeToken ?? token,
        });
      }
    })
    .onConnectError((_ctx, error, nextReconnectAttempt) => {
      if (disposed || terminalReported) return;
      if (nextReconnectAttempt !== undefined) {
        onStatus("connecting", RECONNECTING_MESSAGE);
        return;
      }
      if (isTerminalReconnectError(error)) {
        const message = sanitizeReconnectError(error, SESSION_EXPIRED_MESSAGE);
        const notifyAuth =
          isOidcTerminalAuthError(error) || isProofAuthRejected(error);
        reportTerminalAuth(message, undefined, notifyAuth);
        return;
      }
      onStatus("offline", sanitizeReconnectError(error));
    })
    .onDisconnect((ctx, error, nextReconnectAttempt) => {
      if (disposed) return;
      generation++;
      abortProof();
      const willReconnect =
        !terminalReported && nextReconnectAttempt !== undefined;
      onTransportLost?.(
        builtConnection ?? (ctx as unknown as C),
        willReconnect,
      );
      if (terminalReported) return;
      if (willReconnect) {
        onStatus("connecting", RECONNECTING_MESSAGE);
        return;
      }
      if (error && isTerminalReconnectError(error)) {
        const message = sanitizeReconnectError(error, SESSION_EXPIRED_MESSAGE);
        const notifyAuth =
          isOidcTerminalAuthError(error) || isProofAuthRejected(error);
        reportTerminalAuth(message, undefined, notifyAuth);
        return;
      }
      onStatus("offline", error ? sanitizeReconnectError(error) : undefined);
    });

  const connection = builder.build();
  builtConnection = connection;
  const rawDisconnect = connection.disconnect.bind(connection);
  connection.disconnect = () => {
    if (disposed) return;
    disposed = true;
    generation++;
    abortProof();
    try {
      onDispose?.();
    } finally {
      rawDisconnect();
    }
  };
  return connection;
}
