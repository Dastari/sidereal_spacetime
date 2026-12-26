import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { assetList, writeAssetList } from "./asset_list.mjs";
import { assetDelivery, IMMUTABLE, REVALIDATE } from "./glb_delivery.mjs";

const hash = (data) =>
  createHash("sha256").update(data).digest("hex").slice(0, 12);

async function built(t, files) {
  const folder = await mkdtemp(join(tmpdir(), "sidereal-list-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const [name, data] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), data);
  }
  return folder;
}

test("lists sizes as sent and a hash where an address may change its meaning", async (t) => {
  const model = Buffer.alloc(80_000, 65),
    packed = brotliCompressSync(model),
    picture = Buffer.alloc(300, 1);
  const folder = await built(t, {
    "assets/crew/body.glb": model,
    "assets/crew/body.glb.br": packed,
    "assets/sky.webp": picture,
    "assets/ship-kit/r001/hull.glb": Buffer.alloc(60_000, 2),
    "assets/ship-kit/r001/small.glb": Buffer.alloc(10, 2),
    "other/private.txt": "no",
  });
  const list = await assetList(folder);
  assert.deepEqual(list["/assets/crew"], {
    "body.glb": [packed.length, model.length, hash(model)],
  });
  assert.deepEqual(list["/assets"], {
    "sky.webp": [300, 300, hash(picture)],
  });
  // Named by revision: kept for good already, so only its size matters.
  const [revised] = Object.values(list["/assets/ship-kit/r001"]);
  assert.equal(revised.length, 2);
  assert.deepEqual(Object.keys(list["/assets/ship-kit/r001"]), ["hull.glb"]);
  assert.equal(Object.keys(list).length, 3);
});

test("shortens fleet keys without losing colliding files or changing versions", async (t) => {
  const fleet = "assets/ship-components/fleet/plain";
  const prefix = "0123456789ab";
  const first = prefix + "0".repeat(52) + ".bin";
  const second = prefix + "1".repeat(52) + ".bin";
  const folder = await built(t, {
    [`${fleet}/${first}`]: "one",
    [`${fleet}/${second}`]: "four",
    [`assets/other/${first}`]: "five",
  });
  const list = await assetList(folder);
  assert.deepEqual(list[`/${fleet}`], {
    [prefix]: [3, 3, hash("one")],
    [second]: [4, 4, hash("four")],
  });
  assert.deepEqual(list["/assets/other"][first], [4, 4, hash("five")]);
});

test("stands in front of the program, once", async (t) => {
  const folder = await built(t, {
    "index.html":
      '<html><head><script data-first>1</script><link rel="modulepreload" href="/assets/a-12345678.js"><script type="module" src="/assets/b-12345678.js"></script></head></html>',
    "assets/sky.webp": "one",
  });
  const first = await writeAssetList(folder);
  await writeFile(join(folder, "assets/sky.webp"), "two");
  const second = await writeAssetList(folder);
  assert.notEqual(first.name, second.name);
  const page = await readFile(join(folder, "index.html"), "utf8");
  assert.equal(page.match(/asset-list-/g).length, 1);
  assert.ok(page.indexOf(second.name) < page.indexOf("modulepreload"));
  // A list that hangs must not hold up the first screen.
  assert.ok(page.indexOf("data-first") < page.indexOf(second.name));
  const code = await readFile(join(folder, "assets", second.name), "utf8");
  assert.ok(code.includes(hash("two")));
  assert.ok(!code.includes("asset-list-"));
});

test("an address with the hash is kept for good, but only with the right bytes", async (t) => {
  const old = "old picture",
    folder = await built(t, { "assets/sky.webp": "new picture" });
  const middleware = assetDelivery(folder);
  const server = createServer((req, res) =>
    middleware(req, res, () => res.writeHead(404).end()),
  );
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const cache = async (query) => {
    const answer = await fetch(
      `http://127.0.0.1:${server.address().port}/assets/sky.webp${query}`,
    );
    assert.equal(await answer.text(), "new picture");
    return answer.headers.get("cache-control");
  };
  assert.equal(await cache(`?v=${hash("new picture")}`), IMMUTABLE);
  // A page from before a release asks for the old bytes: never keep the new ones as those.
  assert.equal(await cache(`?v=${hash(old)}`), REVALIDATE);
  assert.equal(
    await cache(`?v=${hash("new picture").slice(0, 4)}`),
    REVALIDATE,
  );
  assert.equal(await cache(""), REVALIDATE);
});

test("every kind of file the game loads can be kept", async (t) => {
  for (const kind of ["bin", "glb", "json", "png", "webp", "hdr", "snp"]) {
    const folder = await built(t, { [`assets/thing.${kind}`]: kind });
    const middleware = assetDelivery(folder);
    const answer = await new Promise((done) => {
      const server = createServer((req, res) =>
        middleware(req, res, () => res.writeHead(404).end()),
      ).listen(0, "127.0.0.1", () =>
        done(
          fetch(
            `http://127.0.0.1:${server.address().port}/assets/thing.${kind}?v=${hash(kind)}`,
          ).finally(() => server.close()),
        ),
      );
    });
    assert.equal(answer.headers.get("cache-control"), IMMUTABLE, kind);
    assert.equal(await answer.text(), kind);
  }
});
