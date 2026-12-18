// Public browser endpoint for the two SDK POSTs and one ticketed upgrade only.
// The world independently checks the original provider proof at bind time.
import { createPublicKey, randomBytes, verify } from "node:crypto";

export function gameGateway(
  { issuer, audience, origin, database, target, atlas },
  request = fetch,
) {
  if (
    !issuer?.startsWith("https://") ||
    !audience ||
    !origin?.startsWith("https://") ||
    !atlas?.startsWith("https://") ||
    !/^[a-z0-9-]+$/.test(database ?? "") ||
    !target
  )
    throw Error("Incomplete public game policy");
  const socketPath = "/v1/database/" + database + "/subscribe";
  const proofPath = "/v1/database/" + database + "/call/bind_game_session";
  const exchange = "/v1/identity/websocket-token";
  const tickets = new Map();
  let keys,
    refreshAt = 0;
  async function verified(token) {
    const [a, b, sig] = token.split(".");
    const decode = (part) =>
      JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    const header = decode(a),
      claims = decode(b);
    const now = Date.now();
    if (
      header.alg !== "RS256" ||
      typeof header.kid !== "string" ||
      claims.iss !== issuer ||
      ![claims.aud].flat().includes(audience) ||
      (claims.azp && claims.azp !== audience) ||
      !claims.sub ||
      !Number.isSafeInteger(claims.exp) ||
      claims.exp * 1000 <= now ||
      (claims.nbf !== undefined && !(claims.nbf * 1000 <= now))
    )
      return false;
    if (now >= refreshAt) {
      refreshAt = now + 10000;
      keys = request(issuer + "/protocol/openid-connect/certs", {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      }).then(async (r) => {
        if (!r.ok) throw Error("Issuer unavailable");
        const { keys } = await r.json();
        refreshAt = now + 300000;
        return keys;
      });
    }
    const key = (await keys).find(
      (k) =>
        k.kid === header.kid &&
        k.kty === "RSA" &&
        k.use === "sig" &&
        k.alg === "RS256",
    );
    return (
      !!key &&
      verify(
        "RSA-SHA256",
        Buffer.from(a + "." + b),
        createPublicKey({ key, format: "jwk" }),
        Buffer.from(sig, "base64url"),
      )
    );
  }
  const fail = (res, code) => {
    res.writeHead(code, { "Cache-Control": "no-store" });
    res.end();
  };
  async function middleware(req, res, next) {
    const path = req.url.split("?")[0];
    if (path === "/admin" || path === "/admin/") {
      res.writeHead(302, {
        "Cache-Control": "no-store",
        Location: new URL("/", atlas).href,
        "Referrer-Policy": "no-referrer",
      });
      return res.end();
    }
    if (!path.startsWith("/v1")) return next();
    if (
      req.method !== "POST" ||
      (req.url !== exchange && req.url !== proofPath)
    )
      return fail(res, 404);
    const auth = req.headers.authorization;
    if (
      req.headers.origin !== origin ||
      !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth ?? "")
    )
      return fail(res, 401);
    try {
      if (!(await verified(auth.slice(7)))) return fail(res, 401);
      let body = "";
      for await (const bytes of req) {
        body += bytes;
        if (body.length > 128) return fail(res, 413);
      }
      if (
        req.url === exchange ? body !== "" : !/^\["[0-9a-f]{32}"\]$/i.test(body)
      )
        return fail(res, 400);
      const response = await request(target + path, {
        method: "POST",
        redirect: "error",
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: body || undefined,
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok || path === proofPath) {
        await response.body?.cancel();
        return fail(res, response.ok ? 204 : response.status);
      }
      const { token } = await response.json();
      if (!token || typeof token !== "string") return fail(res, 502);
      const now = Date.now();
      for (const [id, t] of tickets) if (t.until <= now) tickets.delete(id);
      if (tickets.size >= 4096) return fail(res, 503);
      const id = randomBytes(32).toString("hex");
      tickets.set(id, { token, until: now + 45000 });
      res.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type": "application/json",
      });
      res.end(JSON.stringify({ token: id }));
    } catch {
      return fail(res, 401);
    }
  }
  function bypass(req, res) {
    if (
      res ||
      req.method !== "GET" ||
      req.headers.origin !== origin ||
      req.headers.authorization ||
      !req.url.startsWith(socketPath + "?")
    )
      return false;
    const params = new URLSearchParams(req.url.slice(socketPath.length + 1));
    const id = params.get("token"),
      ticket = tickets.get(id);
    if (!ticket || params.getAll("token").length !== 1) return false;
    tickets.delete(id);
    if (ticket.until <= Date.now()) return false;
    const q = new URLSearchParams({ token: ticket.token });
    for (const key of ["compression", "light", "confirmed", "connection_id"]) {
      if (params.has(key)) q.set(key, params.get(key));
    }
    req.url = socketPath + "?" + q;
    delete req.headers.cookie;
  }
  return { middleware, bypass };
}
