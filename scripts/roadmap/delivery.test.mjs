import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { roadmap } from "../public_roadmap.mjs";

test("Only the public roadmap files are readable, independent of the game", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "roadmap-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "index.html"), "roadmap");
  await writeFile(join(folder, "cache.json"), "internal");
  const handler = roadmap(folder);
  const request = async (url, method = "GET", headers = {}) => {
    const response = {
      writeHead(code, headers) {
        this.code = code;
        this.headers = headers;
        return this;
      },
      end(body) {
        this.body = body;
      },
    };
    await handler({ url, method, headers }, response, () => {
      response.next = true;
    });
    return response;
  };
  for (const url of ["/roadmap", "/roadmap/", "/roadmap?version=88"]) {
    const r = await request(url);
    assert.equal(r.code, 200);
    assert.equal(String(r.body), "roadmap");
    assert.match(r.headers["Content-Security-Policy"], /default-src 'none'/);
  }
  const first = await request("/roadmap");
  assert.equal(
    (await request("/roadmap", "GET", { "if-none-match": first.headers.ETag }))
      .code,
    304,
  );
  const sample = "samples/3055-1234567890abcdef-thumb.webp";
  await mkdir(join(folder, "samples"));
  await writeFile(join(folder, sample), "sample");
  assert.equal(
    (await request("/roadmap/" + sample)).headers["Content-Type"],
    "image/webp",
  );
  assert.equal((await request("/roadmap/samples/not-public.webp")).code, 404);
  for (const url of ["/", "/roadmaps", "/v1", "/admin", "/assets/a"])
    assert.ok((await request(url)).next);
  for (const url of [
    "/roadmap/cache.json",
    "/roadmap/../index.html",
    "/roadmap/%2e%2e/foo",
  ])
    assert.equal((await request(url)).code, 404);
  assert.equal((await request("/roadmap", "POST")).code, 405);
  assert.equal((await request("/roadmap", "HEAD")).body, undefined);
  assert.equal((await request("/roadmap/data.json")).code, 503);
});
