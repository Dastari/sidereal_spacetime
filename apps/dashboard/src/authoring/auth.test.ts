import { describe, expect, it, vi } from "vitest";
import { User } from "oidc-client-ts";
import { refreshAuthoringToken, usableAuthoringSession } from "./auth";

function makeUser(expiresAt: number, idToken = "token") {
  return new User({
    access_token: "access",
    token_type: "Bearer",
    id_token: idToken,
    expires_at: expiresAt,
    profile: {
      sub: "author-1",
      iss: "https://auth.dastari.net/realms/dastari",
      aud: "sidereal-game",
      exp: expiresAt,
      iat: expiresAt - 300,
    },
  });
}

function makeJwt(exp: number) {
  const encode = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${encode({ alg: "RS256" })}.${encode({ iat: exp - 300, exp })}.sig`;
}

describe("authoring token refresh", () => {
  it("validates authoring sessions and refreshes near-expiry tokens on reconnect", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const oldToken = makeJwt(nowSec + 10);
    const storedFresh = makeJwt(nowSec + 300);
    const renewed = makeJwt(nowSec + 600);

    expect(usableAuthoringSession(null)).toBe(false);
    expect(usableAuthoringSession(makeUser(1, oldToken))).toBe(false);
    expect(usableAuthoringSession(makeUser(nowSec + 300, ""))).toBe(false);
    expect(usableAuthoringSession(makeUser(nowSec + 300, storedFresh))).toBe(
      true,
    );

    // Signed out returns undefined without invoking silent renew.
    const signedOut = {
      getUser: vi.fn().mockResolvedValue(null),
      signinSilent: vi.fn(),
    };
    expect(await refreshAuthoringToken(signedOut, oldToken)).toBeUndefined();
    expect(signedOut.signinSilent).not.toHaveBeenCalled();

    // Fresh token already stored is reused directly.
    const cached = {
      getUser: vi.fn().mockResolvedValue(makeUser(nowSec + 300, storedFresh)),
      signinSilent: vi.fn(),
    };
    expect(await refreshAuthoringToken(cached, oldToken)).toBe(storedFresh);
    expect(cached.signinSilent).not.toHaveBeenCalled();

    // Near-expiry or rejected token invokes silent renew.
    const needsRenew = {
      getUser: vi.fn().mockResolvedValue(makeUser(nowSec + 10, oldToken)),
      signinSilent: vi.fn().mockResolvedValue(makeUser(nowSec + 600, renewed)),
    };
    expect(await refreshAuthoringToken(needsRenew, oldToken)).toBe(renewed);
    expect(needsRenew.signinSilent).toHaveBeenCalledOnce();
  });
});
