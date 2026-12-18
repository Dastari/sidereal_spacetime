import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { Readable } from "node:stream";
import { gameGateway } from "./public_game_gateway.mjs";
const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const jwk = {
  ...publicKey.export({ format: "jwk" }),
  use: "sig",
  kid: "game",
  alg: "RS256",
};
const config = {
  issuer: "https://issuer.test",
  audience: "game",
  origin: "https://game.test",
  database: "demo",
  target: "http://localhost:3100",
  atlas: "https://review.test",
};
function jwt(overrides = {}) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const payload =
    enc({ alg: "RS256", kid: "game" }) +
    "." +
    enc({
      aud: "game",
      iss: config.issuer,
      sub: "player",
      exp: Math.floor(Date.now() / 1000) + 240,
      ...overrides,
    });
  return (
    payload +
    "." +
    sign("RSA-SHA256", Buffer.from(payload), privateKey).toString("base64url")
  );
}
const exchange = "/v1/identity/websocket-token";
const proof = "/v1/database/demo/call/bind_game_session";
function setup() {
  const log = [];
  const gateway = gameGateway(config, async (path, args) => {
    if (path === config.issuer + "/protocol/openid-connect/certs")
      return Response.json({ keys: [jwk] });
    log.push({ path, args });
    return Response.json({ token: "server-ticket" });
  });
  async function post(url, token = jwt(), body = "") {
    const req = Object.assign(Readable.from([body]), {
      url,
      method: "POST",
      headers: { authorization: "Bearer " + token, origin: config.origin },
    });
    const res = {
      writeHead(code, headers) {
        this.code = code;
        this.headers = headers;
      },
      end(data) {
        this.data = data;
      },
    };
    await gateway.middleware(req, res, () => {
      throw Error("unhandled");
    });
    return res;
  }
  return { gateway, log, post };
}
test("Only provider-signed game JWTs reach the two player endpoints", async () => {
  const { log, post } = setup();
  for (const token of [
    jwt({ iss: "localhost" }),
    jwt({ aud: "dashboard" }),
    jwt({ azp: "other" }),
    jwt({ exp: 1 }),
    jwt() + "a",
    "x.y.z",
  ])
    assert.equal((await post(exchange, token)).code, 401);
  for (const path of [
    "/v1/identity",
    "/v1/database/demo/sql",
    exchange + "?other",
    proof.replace("demo", "test"),
  ])
    assert.equal((await post(path)).code, 404);
  assert.equal((await post(proof, jwt(), "[]")).code, 400);
  assert.equal(log.length, 0);
  const body = JSON.stringify(["b".repeat(32)]);
  assert.equal((await post(proof, jwt(), body)).code, 204);
  assert.equal(log[0].args.body, body);
  assert.equal(
    (await post("/admin?next=https://untrusted.test")).headers.Location,
    "https://review.test/",
  );
});
test("Socket grants are single-use and origin-, path- and database-bound", async () => {
  const { gateway, post } = setup();
  const res = await post(exchange);
  assert.equal(res.code, 200);
  const { token } = JSON.parse(res.data);
  assert.match(token, /^[0-9a-f]{64}$/);
  const req = {
    url: "/v1/database/demo/subscribe?token=" + token + "&compression=Brotli",
    headers: { origin: config.origin },
    method: "GET",
  };
  assert.equal(
    gateway.bypass({ ...req, headers: { origin: "https://untrusted.test" } }),
    false,
  );
  assert.equal(
    gateway.bypass({ ...req, url: req.url.replace("demo", "other") }),
    false,
  );
  assert.equal(
    gateway.bypass({ ...req, url: req.url + "&token=second" }),
    false,
  );
  assert.equal(gateway.bypass({ ...req, url: req.url.split("?")[0] }), false);
  const copy = { ...req };
  assert.equal(gateway.bypass(copy), undefined);
  assert.equal(
    copy.url,
    "/v1/database/demo/subscribe?token=server-ticket&compression=Brotli",
  );
  assert.equal(gateway.bypass(req), false);
});
