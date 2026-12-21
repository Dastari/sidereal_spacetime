import { UserManager, WebStorageStateStore, type User } from "oidc-client-ts";
import { tokenNeedsRefresh } from "@sidereal/net/connection-session";

export function usableAuthoringSession(user: User | null): user is User {
  return Boolean(user && !user.expired && user.id_token);
}

export async function refreshAuthoringToken(
  manager: Pick<UserManager, "getUser" | "signinSilent"> = authoringAuth(),
  currentToken?: string,
  nowMs: number = Date.now(),
): Promise<string | undefined> {
  const existing = await manager.getUser();
  if (!existing) return undefined;
  if (
    usableAuthoringSession(existing) &&
    existing.id_token !== currentToken &&
    !tokenNeedsRefresh(existing.id_token, nowMs)
  ) {
    return existing.id_token;
  }
  const renewed = await manager.signinSilent();
  return usableAuthoringSession(renewed) ? renewed.id_token : undefined;
}
let manager: UserManager | undefined;
export function authoringAuth() {
  return (manager ??= new UserManager({
    authority: import.meta.env.VITE_AUTH_ISSUER,
    client_id: import.meta.env.VITE_AUTHORING_CLIENT_ID,
    redirect_uri: import.meta.env.VITE_AUTH_ORIGIN + "/shipyard/auth/callback",
    post_logout_redirect_uri: import.meta.env.VITE_AUTH_ORIGIN + "/",
    response_type: "code",
    scope: "openid profile email",
    userStore: new WebStorageStateStore({ store: sessionStorage }),
    stateStore: new WebStorageStateStore({ store: sessionStorage }),
    automaticSilentRenew: true,
    loadUserInfo: false,
  }));
}
let callback: Promise<User> | undefined;
export async function loadAuthoringAccount() {
  if (location.pathname === "/shipyard/auth/callback") {
    callback ??= authoringAuth().signinRedirectCallback();
    const user = await callback;
    const target = (user.state as { returnTo?: string } | undefined)?.returnTo;
    const next = target?.startsWith("/")
      ? new URL(target, location.origin)
      : null;
    if (
      next?.origin === location.origin &&
      [
        "/atlas",
        "/map",
        "/planets",
        "/shipyard/prefabs",
        "/definitions",
      ].includes(next.pathname)
    )
      location.replace(next.pathname + next.search);
    else history.replaceState(null, "", "/shipyard/prefabs");
    return user;
  }
  // Panels can unmount while the account renews. Read current storage, not a cached old User.
  return authoringAuth().getUser();
}
