import type { User } from "oidc-client-ts";

export function usableGameSession(user: User | null): user is User {
  return Boolean(user && !user.expired && user.id_token);
}

/** Return a fresh, non-expired OIDC ID token for automatic reconnects.
 * Returns undefined when the user is signed out or the renewed session is unusable. */
export async function refreshGameToken(
  manager: Pick<
    import("oidc-client-ts").UserManager,
    "getUser" | "signinSilent"
  >,
  currentToken?: string,
  nowMs: number = Date.now(),
): Promise<string | undefined> {
  // With the network code of the game, which the sign-in screen does not need.
  const { tokenNeedsRefresh } =
    await import("@sidereal/net/connection-session");
  const existing = await manager.getUser();
  if (!existing) return undefined;
  if (
    usableGameSession(existing) &&
    existing.id_token !== currentToken &&
    !tokenNeedsRefresh(existing.id_token, nowMs)
  ) {
    return existing.id_token;
  }
  const renewed = await manager.signinSilent();
  return usableGameSession(renewed) ? renewed.id_token : undefined;
}

/** Consume a provider callback once and remove its one-use code even on failure. */
export async function restoreGameSession(
  pathname: string,
  manager: Pick<
    import("oidc-client-ts").UserManager,
    "getUser" | "signinRedirectCallback"
  >,
  replacePath: (path: string) => void,
): Promise<User | null> {
  if (pathname !== "/auth/callback") return manager.getUser();
  let returnPath = "/";
  try {
    const user = await manager.signinRedirectCallback();
    const query = (user.state as { returnQuery?: unknown } | undefined)
      ?.returnQuery;
    if (typeof query === "string" && query.startsWith("?")) returnPath += query;
    return user;
  } finally {
    replacePath(returnPath);
  }
}
