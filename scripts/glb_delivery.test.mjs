import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readdir,
  writeFile,
  rm,
  symlink,
  utimes,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer, request } from "node:http";
import {
  brotliCompressSync,
  brotliDecompressSync,
  gunzipSync,
  gzipSync,
  zstdDecompressSync,
} from "node:zlib";
import { createHash } from "node:crypto";
import {
  assetDelivery,
  earlierReleases,
  IMMUTABLE,
  REVALIDATE,
} from "./glb_delivery.mjs";
import { dropPlain, precompress } from "./precompress_assets.mjs";
const sha = (data) => createHash("sha256").update(data).digest("hex");

test("actual HTTP representation, cache, precondition, range and path behavior", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "sidereal-glb-"));
  await mkdir(join(folder, "assets"));
  const bytes = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(50000, 65)]);
  await writeFile(join(folder, "assets/model.glb"), bytes);
  await symlink("/etc/passwd", join(folder, "assets/escape.glb"));
  const middleware = assetDelivery(folder);
  const server = createServer((req, res) =>
    middleware(req, res, () => res.writeHead(200).end("ordinary asset")),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const get = (headers = {}, path = "/assets/model.glb", method = "GET") =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port: server.address().port,
          path,
          headers,
          method,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              bytes: Buffer.concat(chunks),
            }),
          );
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      req.end();
    });
  try {
    await t.test(
      "only revisioned crew parts serve raw, cacheable pack bytes",
      async () => {
        const dir = "assets/crew/flightline-r001/parts/hair";
        const file = dir + "/hair.crop-all-full.glb.pack";
        const payload = gzipSync(bytes);
        await mkdir(join(folder, dir), { recursive: true });
        await writeFile(join(folder, file), payload);
        const packed = await get({ "accept-encoding": "gzip, br" }, "/" + file);
        assert.equal(packed.status, 200);
        assert.equal(
          packed.headers["content-type"],
          "application/octet-stream",
        );
        assert.equal(packed.headers["content-encoding"], undefined);
        assert.equal(packed.headers["cache-control"], IMMUTABLE);
        assert.deepEqual(packed.bytes, payload);
        // The rebuilt packs, and the jetpack an older client still asks for.
        for (const pack of [
          "assets/crew/packs-r001/parts/armor/back.eva_jetpack_pack-all.glb.pack",
          "assets/crew/eva-pack-r001/parts/armor/back.eva_jetpack-all.glb.pack",
        ]) {
          await mkdir(join(folder, pack, ".."), { recursive: true });
          await writeFile(join(folder, pack), payload);
          const served = await get({}, "/" + pack);
          assert.equal(served.headers["cache-control"], IMMUTABLE);
          assert.deepEqual(served.bytes, payload);
        }
        for (const path of [
          "/assets/private.pack",
          "/assets/hair.crop-all-full.glb.pack",
          "/" + dir + "/private.pack",
          "/" + file + ".gz",
        ]) {
          assert.equal(
            (await get({}, path)).bytes.toString(),
            "ordinary asset",
          );
        }
      },
    );
    await t.test("every fitted crew part in the game is served", async () => {
      const crew = new URL("../assets/runtime/crew/", import.meta.url);
      const packs = (await readdir(crew, { recursive: true })).filter((file) =>
        file.endsWith(".glb.pack"),
      );
      assert.ok(packs.length > 0);
      const missing = [];
      for (const pack of packs) {
        const file = join(folder, "assets/crew", pack);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, "pack");
        const served = await get({}, "/assets/crew/" + pack);
        if (
          served.bytes.toString() !== "pack" ||
          served.headers["cache-control"] !== IMMUTABLE
        )
          missing.push(pack);
      }
      assert.deepEqual(missing, []);
    });
    const raw = await get();
    const compressed = await get({ "Accept-Encoding": "br, gzip" });
    await t.test(
      "gzip preserves decoded bytes, MIME and variant validators",
      () => {
        assert.equal(raw.status, 200);
        assert.equal(compressed.status, 200);
        assert.equal(raw.headers["content-encoding"], undefined);
        assert.equal(compressed.headers["content-encoding"], "gzip");
        assert.equal(compressed.headers["content-type"], "model/gltf-binary");
        assert.equal(compressed.headers.vary, "Accept-Encoding");
        assert.equal(raw.headers.vary, "Accept-Encoding");
        assert.equal(sha(raw.bytes), sha(bytes));
        assert.equal(sha(gunzipSync(compressed.bytes)), sha(bytes));
        assert.ok(compressed.bytes.length < raw.bytes.length / 10);
        assert.notEqual(raw.headers.etag, compressed.headers.etag);
      },
    );
    await t.test("q values, explicit refusal and wildcard", async () => {
      for (const encoding of ["gzip;q=0", "gzip;q=0.2, identity;q=1", "br"])
        assert.equal(
          (await get({ "Accept-Encoding": encoding })).headers[
            "content-encoding"
          ],
          undefined,
        );
      assert.equal(
        (await get({ "Accept-Encoding": "gzip;q=0, *;q=1" })).headers[
          "content-encoding"
        ],
        undefined,
      );
      assert.equal(
        (await get({ "Accept-Encoding": "*;q=1, identity;q=0" })).headers[
          "content-encoding"
        ],
        "gzip",
      );
      assert.equal(
        (await get({ "Accept-Encoding": "gzip;q=0, identity;q=0" })).status,
        406,
      );
    });
    await t.test("HEAD reports representation without body", async () => {
      const head = await get({ "Accept-Encoding": "gzip" }, undefined, "HEAD");
      assert.equal(head.headers.etag, compressed.headers.etag);
      assert.equal(head.headers["content-encoding"], "gzip");
      assert.equal(head.bytes.length, 0);
    });
    await t.test(
      "conditional GET preserves encoding and respects precedence",
      async () => {
        const unchanged = await get({
          "Accept-Encoding": "gzip",
          "If-None-Match": compressed.headers.etag,
        });
        assert.equal(unchanged.status, 304);
        assert.equal(unchanged.bytes.length, 0);
        assert.equal(unchanged.headers.vary, "Accept-Encoding");
        assert.equal(
          (await get({ "If-None-Match": `W/${raw.headers.etag}` })).status,
          304,
        );
        assert.equal(
          (await get({ "If-Modified-Since": raw.headers["last-modified"] }))
            .status,
          304,
        );
        assert.equal(
          (
            await get({
              "If-None-Match": '"different"',
              "If-Modified-Since": raw.headers["last-modified"],
            })
          ).status,
          200,
        );
        assert.equal((await get({ "If-Match": '"different"' })).status, 412);
        assert.equal((await get({ "If-Match": raw.headers.etag })).status, 200);
        assert.equal(
          (
            await get({
              "If-Unmodified-Since": "Thu, 01 Jan 1970 00:00:00 GMT",
            })
          ).status,
          412,
        );
      },
    );
    await t.test(
      "ranges select raw bytes with strong If-Range and suffix support",
      async () => {
        const part = await get({
          "Accept-Encoding": "gzip",
          Range: "bytes=1-9",
          "If-Range": raw.headers.etag,
        });
        assert.equal(part.status, 206);
        assert.equal(part.headers["content-encoding"], undefined);
        assert.equal(
          part.headers["content-range"],
          `bytes 1-9/${bytes.length}`,
        );
        assert.deepEqual(part.bytes, bytes.subarray(1, 10));
        const suffix = await get({ Range: "bytes=-3" });
        assert.deepEqual(suffix.bytes, bytes.subarray(-3));
        assert.equal((await get({ Range: "bytes=9999999-" })).status, 416);
        assert.equal((await get({ Range: "bytes=-0" })).status, 416);
        for (const validator of [
          '"wrong"',
          `W/${raw.headers.etag}`,
          "Thu, 01 Jan 1970 00:00:00 GMT",
        ]) {
          const full = await get({
            "Accept-Encoding": "gzip",
            Range: "bytes=1-9",
            "If-Range": validator,
          });
          assert.equal(full.status, 200);
          assert.equal(sha(gunzipSync(full.bytes)), sha(bytes));
        }
        assert.equal(
          (
            await get({
              Range: "bytes=1-9",
              "If-Range": raw.headers["last-modified"],
            })
          ).status,
          206,
        );
        assert.equal((await get({ Range: "bytes=0-1,5-6" })).status, 200);
        const gzipOnly = await get({
          "Accept-Encoding": "gzip, identity;q=0",
          Range: "bytes=0-1",
        });
        assert.equal(gzipOnly.status, 200);
        assert.equal(sha(gunzipSync(gzipOnly.bytes)), sha(bytes));
      },
    );
    await t.test(
      "unknown types and sidecars are delegated; missing/escaped assets never SPA-fallback",
      async () => {
        assert.equal(
          (await get({}, "/assets/ordinary.unknown")).bytes.toString(),
          "ordinary asset",
        );
        assert.equal(
          (await get({}, "/assets/model.glb.br")).bytes.toString(),
          "ordinary asset",
        );
        assert.equal((await get({}, "/assets/missing.js")).status, 404);
        assert.equal((await get({}, "/assets/missing.glb")).status, 404);
        assert.equal((await get({}, "/assets/escape.glb")).status, 404);
        assert.equal((await get({}, "/assets/model.glb", "POST")).status, 405);
        assert.equal(raw.headers["cache-control"], REVALIDATE);
      },
    );
    await t.test(
      "every published type gets validators; only compressible ones encode",
      async () => {
        await writeFile(
          join(folder, "assets/hull-manifest.json"),
          JSON.stringify({ parts: Array(2000).fill("part") }),
        );
        await writeFile(
          join(folder, "assets/icon.png"),
          Buffer.alloc(30000, 7),
        );
        const manifest = await get(
          { "Accept-Encoding": "gzip, br" },
          "/assets/hull-manifest.json",
        );
        assert.equal(manifest.headers["content-type"], "application/json");
        assert.equal(manifest.headers["content-encoding"], "gzip");
        assert.equal(manifest.headers["cache-control"], REVALIDATE);
        assert.equal(
          gunzipSync(manifest.bytes).toString(),
          JSON.stringify({ parts: Array(2000).fill("part") }),
        );
        const png = await get(
          { "Accept-Encoding": "gzip, br" },
          "/assets/icon.png",
        );
        assert.equal(png.headers["content-type"], "image/png");
        assert.equal(png.headers["content-encoding"], undefined);
        assert.equal(png.headers["content-length"], "30000");
        assert.match(png.headers.etag, /^"sha256-/);
        assert.equal(
          (await get({ "If-None-Match": png.headers.etag }, "/assets/icon.png"))
            .status,
          304,
        );
      },
    );
    await t.test(
      "Vite hashed bundle files are immutable, plain runtime names revalidate",
      async () => {
        await writeFile(
          join(folder, "assets/index-B4bNcXSU.js"),
          "console.log(1)".repeat(200),
        );
        await mkdir(join(folder, "assets/assembly"));
        await writeFile(
          join(folder, "assets/assembly/parts-B4bNcXSU.js"),
          "nested",
        );
        await writeFile(join(folder, "assets/wayfarer.glb"), bytes);
        assert.equal(
          (await get({}, "/assets/index-B4bNcXSU.js")).headers["cache-control"],
          IMMUTABLE,
        );
        assert.equal(
          (await get({}, "/assets/index-B4bNcXSU.js")).headers["content-type"],
          "text/javascript",
        );
        assert.equal(
          (await get({}, "/assets/assembly/parts-B4bNcXSU.js")).headers[
            "cache-control"
          ],
          REVALIDATE,
        );
        assert.equal(
          (await get({}, "/assets/wayfarer.glb")).headers["cache-control"],
          REVALIDATE,
        );
        await mkdir(join(folder, "assets/ship-kit/r002"), { recursive: true });
        await writeFile(join(folder, "assets/ship-kit/r002/bow.glb"), bytes);
        assert.equal(
          (await get({}, "/assets/ship-kit/r002/bow.glb")).headers[
            "cache-control"
          ],
          IMMUTABLE,
        );
      },
    );
    await t.test(
      "reviewed-planets (.json & .snp) and reviewed-stars serve precompressed sidecars with exact bytes",
      async () => {
        await mkdir(join(folder, "reviewed-planets/volcanic-r023"), {
          recursive: true,
        });
        await mkdir(join(folder, "reviewed-planets/desert-r014"), {
          recursive: true,
        });
        await mkdir(join(folder, "reviewed-stars/yellow-main-sequence"), {
          recursive: true,
        });
        const kitJson = Buffer.from(
          JSON.stringify({
            schema: "sidereal.native-planet-kit.v1",
            positions: Array(4000).fill(0.123456789),
          }),
        );
        const kitSnp = Buffer.concat([
          Buffer.from("SDNPK002"),
          Buffer.alloc(40000, 42),
        ]);
        await writeFile(
          join(folder, "reviewed-planets/volcanic-r023/kit.json"),
          kitJson,
        );
        await writeFile(
          join(folder, "reviewed-planets/desert-r014/kit.snp"),
          kitSnp,
        );
        await writeFile(
          join(folder, "reviewed-stars/yellow-main-sequence/star.glb"),
          bytes,
        );
        await precompress(folder, { cache: join(folder, ".cache") });
        const pJson = await get(
          { "Accept-Encoding": "br, gzip" },
          "/reviewed-planets/volcanic-r023/kit.json",
        );
        assert.equal(pJson.status, 200);
        assert.equal(pJson.headers["content-encoding"], "br");
        assert.equal(pJson.headers["content-type"], "application/json");
        assert.equal(pJson.headers["cache-control"], IMMUTABLE);
        assert.equal(sha(brotliDecompressSync(pJson.bytes)), sha(kitJson));
        assert.ok(pJson.bytes.length < kitJson.length / 5);

        const pSnp = await get(
          { "Accept-Encoding": "br, gzip" },
          "/reviewed-planets/desert-r014/kit.snp",
        );
        assert.equal(pSnp.status, 200);
        assert.equal(pSnp.headers["content-encoding"], "br");
        assert.equal(pSnp.headers["content-type"], "application/octet-stream");
        assert.equal(pSnp.headers["cache-control"], IMMUTABLE);
        assert.equal(sha(brotliDecompressSync(pSnp.bytes)), sha(kitSnp));
        assert.ok(pSnp.bytes.length < kitSnp.length / 10);

        const star = await get(
          { "Accept-Encoding": "br, gzip" },
          "/reviewed-stars/yellow-main-sequence/star.glb",
        );
        assert.equal(star.status, 200);
        assert.equal(star.headers["content-encoding"], "br");
        assert.equal(star.headers["content-type"], "model/gltf-binary");
        assert.equal(star.headers["cache-control"], REVALIDATE);
        assert.equal(sha(brotliDecompressSync(star.bytes)), sha(bytes));
      },
    );
    await t.test(
      "precompressed sidecars are served exactly, stale ones are ignored",
      async () => {
        const summary = await precompress(folder, {
          cache: join(folder, ".cache"),
        });
        assert.ok(summary.sidecars >= 2, JSON.stringify(summary));
        const br = await get({ "Accept-Encoding": "gzip, br" });
        assert.equal(br.headers["content-encoding"], "br");
        assert.equal(br.headers["content-type"], "model/gltf-binary");
        assert.equal(br.headers["content-length"], String(br.bytes.length));
        assert.equal(sha(brotliDecompressSync(br.bytes)), sha(bytes));
        assert.notEqual(br.headers.etag, compressed.headers.etag);
        assert.equal(
          (
            await get({
              "Accept-Encoding": "br",
              "If-None-Match": br.headers.etag,
            })
          ).status,
          304,
        );
        const zipped = await get({ "Accept-Encoding": "gzip" });
        assert.equal(zipped.headers["content-encoding"], "gzip");
        assert.equal(sha(gunzipSync(zipped.bytes)), sha(bytes));
        // Ranges still come from the identity bytes.
        const part = await get({
          "Accept-Encoding": "br, gzip",
          Range: "bytes=4-7",
        });
        assert.equal(part.status, 206);
        assert.deepEqual(part.bytes, bytes.subarray(4, 8));
        // A sidecar older than its source must not be trusted.
        const changed = Buffer.concat([
          Buffer.from("glTF"),
          Buffer.alloc(50000, 66),
        ]);
        await writeFile(join(folder, "assets/model.glb"), changed);
        await utimes(
          join(folder, "assets/model.glb.br"),
          new Date(0),
          new Date(0),
        );
        const fresh = await get({ "Accept-Encoding": "br, gzip" });
        assert.equal(fresh.headers["content-encoding"], "gzip");
        assert.equal(sha(gunzipSync(fresh.bytes)), sha(changed));
        // Hand-written sidecars that are newer are served as-is.
        await writeFile(
          join(folder, "assets/model.glb.br"),
          brotliCompressSync(changed),
        );
        await writeFile(join(folder, "assets/model.glb.gz"), gzipSync(changed));
        assert.equal(
          sha(
            brotliDecompressSync(
              (await get({ "Accept-Encoding": "br" })).bytes,
            ),
          ),
          sha(changed),
        );
      },
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(folder, { recursive: true });
  }
});

test("managed preview configuration serves assets, SPA and restricted game gateway", async () => {
  const { preview } = await import("vite");
  const folder = await mkdtemp(join(tmpdir(), "sidereal-preview-"));
  await mkdir(join(folder, "assets"));
  await writeFile(join(folder, "index.html"), "<html>immutable game</html>");
  const bytes = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(10000, 23)]);
  await writeFile(join(folder, "assets/model.glb"), bytes);
  const upstream = createServer((req, res) => res.end(`database:${req.url}`));
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.SIDEREAL_PUBLIC_POLICY = JSON.stringify({
    issuer: "https://issuer.test",
    audience: "game",
    origin: "https://example.test",
    database: "test",
    atlas: "https://studio.test",
  });
  process.env.SIDEREAL_PUBLIC_ROOT = folder;
  process.env.SIDEREAL_PUBLIC_DATABASE_URL = `http://127.0.0.1:${upstream.address().port}`;
  process.env.SIDEREAL_PUBLIC_ALLOWED_HOSTS = '["example.test"]';
  const { default: config } = await import("./public_client_preview.mjs");
  const app = await preview({
    ...config,
    configFile: false,
    logLevel: "silent",
    preview: { ...config.preview, host: "127.0.0.1", port: 0 },
  });
  const get = (path, headers = {}) =>
    new Promise((resolve, reject) => {
      request(
        {
          hostname: "127.0.0.1",
          port: app.httpServer.address().port,
          path,
          headers,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("error", reject);
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              bytes: Buffer.concat(chunks),
            }),
          );
        },
      )
        .on("error", reject)
        .end();
    });
  try {
    const zipped = await get("/assets/model.glb", {
      "Accept-Encoding": "gzip",
    });
    assert.equal(zipped.status, 200);
    assert.equal(zipped.headers["content-encoding"], "gzip");
    assert.equal(zipped.headers["content-type"], "model/gltf-binary");
    assert.equal(sha(gunzipSync(zipped.bytes)), sha(bytes));
    assert.equal(
      (await get("/")).bytes.toString(),
      "<html>immutable game</html>",
    );
    assert.equal(
      (await get("/callback")).bytes.toString(),
      "<html>immutable game</html>",
    );
    assert.equal((await get("/v1/database/test")).status, 404);
    assert.equal(
      (
        await get("/assets/model.glb", {
          "If-None-Match": zipped.headers.etag,
          "Accept-Encoding": "gzip",
        })
      ).status,
      304,
    );
  } finally {
    await app.close();
    await new Promise((resolve) => upstream.close(resolve));
    await rm(folder, { recursive: true });
    delete process.env.SIDEREAL_PUBLIC_POLICY;
    delete process.env.SIDEREAL_PUBLIC_ROOT;
    delete process.env.SIDEREAL_PUBLIC_DATABASE_URL;
    delete process.env.SIDEREAL_PUBLIC_ALLOWED_HOSTS;
  }
});

test("a browser that holds a part of an earlier release gets the difference, all others the whole", async () => {
  const home = await mkdtemp(join(tmpdir(), "differences-"));
  const program = (n) =>
    Array.from({ length: 900 }, (_, i) => `export const v${i}=${i * n};`).join(
      "\n",
    ) + "\n// the same end ".repeat(200);
  const before = program(1),
    now = before.replace("v5=5", "v5=6");
  const names = [
    "20261225-100000-aaaaaaaaaaaa",
    "20261226-100000-bbbbbbbbbbbb",
  ];
  for (const [i, files] of [
    { "ship-view-Ab_d-234.js": before },
    { "ship-view-Zz_d-999.js": now, "crew-Zz_d-999.js": now, "a.json": now },
  ].entries())
    for (const [name, text] of Object.entries(files)) {
      const file = join(home, names[i], "assets", name);
      await mkdir(dirname(file), { recursive: true });
      // As published: the packed file alone.
      await writeFile(file + ".br", brotliCompressSync(text));
    }
  const deliver = assetDelivery(join(home, names[1]));
  await deliver.ready;
  const server = createServer((req, res) => deliver(req, res, () => res.end()));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const get = (name, headers = {}) =>
    new Promise((done, fail) =>
      request(
        {
          port: server.address().port,
          host: "127.0.0.1",
          path: "/assets/" + name,
          headers: {
            "accept-encoding": "gzip, deflate, br, zstd, dcb, dcz",
            ...headers,
          },
        },
        async (res) => {
          const parts = [];
          for await (const part of res) parts.push(part);
          done({ headers: res.headers, bytes: Buffer.concat(parts) });
        },
      )
        .on("error", fail)
        .end(),
    );
  const hash = createHash("sha256").update(before).digest(),
    held = { "available-dictionary": `:${hash.toString("base64")}:` },
    part = "ship-view-Zz_d-999.js";
  try {
    const { headers, bytes } = await get(part, held);
    assert.equal(headers["content-encoding"], "dcz");
    assert.equal(headers.vary, "Accept-Encoding, Available-Dictionary");
    // It is the base of the next one itself.
    assert.equal(
      headers["use-as-dictionary"],
      'match="/assets/ship-view-*.js"',
    );
    assert.deepEqual(bytes.subarray(8, 40), hash);
    assert.equal(
      zstdDecompressSync(bytes.subarray(40), {
        dictionary: Buffer.from(before),
      }).toString(),
      now,
    );
    for (const [name, asked] of [
      [part, {}],
      [part, { "available-dictionary": `:${"A".repeat(43)}=:` }],
      [part, { "available-dictionary": "nonsense" }],
      [part, { ...held, cookie: "a=b; whole=1" }],
      [part, { ...held, "accept-encoding": "br, zstd" }],
      ["crew-Zz_d-999.js", held],
    ]) {
      const whole = await get(name, asked);
      assert.equal(whole.headers["content-encoding"], "br");
      assert.equal(brotliDecompressSync(whole.bytes).toString(), now);
    }
    const piece = await get(part, { ...held, range: "bytes=0-9" });
    assert.equal(piece.bytes.toString(), now.slice(0, 10));
    assert.equal(piece.headers["use-as-dictionary"], undefined);
    assert.equal(
      (await get("a.json", held)).headers["use-as-dictionary"],
      undefined,
    );
  } finally {
    server.close();
    await rm(home, { recursive: true });
  }
});

test("a page that stays open during a release still gets the files of its own", async () => {
  const home = await mkdtemp(join(tmpdir(), "releases-"));
  const releases = {
    "20261224-100000-aaaaaaaaaaaa": { "assets/plain.glb": "first" },
    "20261225-100000-bbbbbbbbbbbb": {
      "assets/gone-AbCd1234.js": "part of the program",
      "assets/plain.glb": "before",
    },
    "20261225-120000-cccccccccccc": { "assets/plain.glb": "now" },
    // Prepared, not live yet.
    "20261225-140000-dddddddddddd": { "assets/early.glb": "too early" },
  };
  for (const [release, files] of Object.entries(releases))
    for (const [name, text] of Object.entries(files)) {
      const file = join(home, release, name);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }
  const deliver = assetDelivery(join(home, "20261225-120000-cccccccccccc"));
  const server = createServer((req, res) =>
    deliver(req, res, () => res.writeHead(404).end()),
  );
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const at = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => {
    const answer = await fetch(at + path);
    return [answer.status, await answer.text()];
  };
  const v = (text) =>
    "?v=" + createHash("sha256").update(text).digest("hex").slice(0, 12);
  try {
    assert.deepEqual(await get("/assets/gone-AbCd1234.js"), [
      200,
      "part of the program",
    ]);
    assert.deepEqual(await get("/assets/plain.glb"), [200, "now"]);
    assert.deepEqual(await get("/assets/plain.glb" + v("first")), [
      200,
      "first",
    ]);
    assert.deepEqual(await get("/assets/plain.glb" + v("nowhere")), [
      200,
      "now",
    ]);
    assert.equal((await get("/assets/early.glb"))[0], 404);
    assert.equal((await get("/assets/never.glb"))[0], 404);
    // Four that were only staged do not push out the one that was live.
    const folder = (n) =>
      join(home, "releases", `20261226-10000${n}-${"e".repeat(12)}`);
    for (const n of [0, 1, 2, 3, 4, 5])
      await mkdir(folder(n), { recursive: true });
    await writeFile(
      join(home, "release.json"),
      JSON.stringify({
        release: folder(5),
        earlier: [{ release: folder(0) }, { release: folder(9) }],
      }),
    );
    assert.deepEqual(earlierReleases(folder(5)), [
      folder(0),
      folder(4),
      folder(3),
    ]);
  } finally {
    server.close();
    await rm(home, { recursive: true });
  }
});

test("sounds, music and icon sheets are not sent again after a release that left them alone", async () => {
  const home = await mkdtemp(join(tmpdir(), "releases-")),
    song = "a song",
    sheet = "icons",
    files = {
      "audio/ship/r001/idle.opus": "engine",
      [`music/${sha(song)}.opus`]: song,
      [`music/${sha("instruments")}.bank`]: "instruments",
      [`assets/crew/inventory-icons-r001/${sha(sheet).slice(0, 16)}.pack`]:
        sheet,
    };
  const answers = [];
  try {
    for (const release of ["first", "second"]) {
      for (const [name, text] of Object.entries(files)) {
        const file = join(home, release, name);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, text);
        // Every release writes its files anew.
        if (release === "first") await utimes(file, 1, 1);
      }
      const deliver = assetDelivery(join(home, release));
      const server = createServer((req, res) =>
        deliver(req, res, () => res.writeHead(500).end()),
      );
      await new Promise((done) => server.listen(0, "127.0.0.1", done));
      for (const [i, name] of Object.keys(files).entries()) {
        const answer = await fetch(
          `http://127.0.0.1:${server.address().port}/${name}`,
          { headers: { "If-None-Match": answers[i]?.etag ?? '"none"' } },
        );
        await answer.arrayBuffer();
        answers.push({
          status: answer.status,
          etag: answer.headers.get("etag"),
          cache: answer.headers.get("cache-control"),
        });
      }
      server.close();
    }
    assert.deepEqual(
      answers.map(({ status }) => status),
      [200, 200, 200, 200, 304, 304, 304, 304],
    );
    // Named after their own bytes, so a browser need not even ask.
    assert.deepEqual(
      answers.slice(0, 4).map(({ cache }) => cache),
      [REVALIDATE, IMMUTABLE, IMMUTABLE, IMMUTABLE],
    );
  } finally {
    await rm(home, { recursive: true });
  }
});

test("a release of packed files alone answers every client as one with plain files", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "releases-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  // Longer than one piece of a stream, and not the same everywhere.
  const model = Buffer.from(
      Array.from({ length: 60_000 }, (_, i) => `v ${i} `).join(""),
    ),
    plain = join(home, "20261225-100000-aaaaaaaaaaaa"),
    packed = join(home, "20261225-120000-bbbbbbbbbbbb"),
    after = join(home, "20261225-140000-cccccccccccc"),
    files = {
      "assets/plain.glb": model,
      "assets/crew/packs-r001/body.glb": model,
      "assets/part-AbCd1234.js": model,
      "assets/tiny.json": Buffer.from("{}"),
      "elsewhere/plain.json": model,
    };
  for (const folder of [plain, packed]) {
    for (const [name, bytes] of Object.entries(files)) {
      await mkdir(dirname(join(folder, name)), { recursive: true });
      await writeFile(join(folder, name), bytes);
      await utimes(join(folder, name), 1000, 1000);
    }
    await precompress(folder, { cache: join(home, "cache") });
  }
  assert.deepEqual(await dropPlain(packed), {
    files: 3,
    bytes: model.length * 3,
  });
  assert.deepEqual((await readdir(join(packed, "assets"))).sort(), [
    "crew",
    "part-AbCd1234.js.br",
    "plain.glb.br",
    "tiny.json",
  ]);
  // Not a place this delivery answers for, so its plain file stays.
  assert.ok((await readdir(join(packed, "elsewhere"))).includes("plain.json"));
  await mkdir(join(after, "assets"), { recursive: true });

  const ask = async (folder, path, method, headers) => {
    const deliver = assetDelivery(folder);
    const server = createServer((req, res) =>
      deliver(req, res, () => res.writeHead(500).end()),
    );
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    try {
      return await new Promise((done, fail) =>
        request(
          {
            port: server.address().port,
            host: "127.0.0.1",
            path,
            method,
            headers,
          },
          (res) => {
            const parts = [];
            res.on("data", (bytes) => parts.push(bytes));
            res.on("error", fail);
            res.on("end", () => {
              const { date, ...rest } = res.headers;
              done([res.statusCode, rest, Buffer.concat(parts)]);
            });
          },
        )
          .on("error", fail)
          .end(),
      );
    } finally {
      server.close();
    }
  };
  const tag = `"sha256-${sha(model)}"`,
    last = model.length - 1;
  for (const path of [
    "/assets/plain.glb",
    `/assets/plain.glb?v=${sha(model).slice(0, 12)}`,
    "/assets/crew/packs-r001/body.glb",
    "/assets/part-AbCd1234.js",
  ])
    for (const [headers, status] of [
      [{}, 200],
      [{ "accept-encoding": "br" }, 200],
      [{ "accept-encoding": "gzip" }, 200],
      [{ "accept-encoding": "gzip, br" }, 200],
      [{ range: "bytes=0-0" }, 206],
      [{ range: `bytes=70000-200000`, "accept-encoding": "gzip, br" }, 206],
      [{ range: "bytes=-7" }, 206],
      [{ range: `bytes=${last}-` }, 206],
      [{ range: `bytes=${model.length}-` }, 416],
      [{ "if-none-match": tag }, 304],
      [{ "if-modified-since": new Date(1000_000).toUTCString() }, 304],
      [{ "if-match": '"other"' }, 412],
    ])
      for (const method of ["GET", "HEAD"]) {
        const what = `${method} ${path} ${JSON.stringify(headers)}`,
          before = await ask(plain, path, method, headers);
        assert.equal(
          before[0],
          method === "HEAD" && headers.range ? 200 : status,
          what,
        );
        assert.deepEqual(
          await ask(packed, path, method, headers),
          before,
          what,
        );
      }
  // Without the list, or with one of other files, the bytes themselves say it.
  await writeFile(
    join(packed, "packed-files.json"),
    JSON.stringify({ "/assets/plain.glb": [1, 2, "0"] }),
  );
  for (const headers of [{}, { "accept-encoding": "br" }])
    assert.deepEqual(
      await ask(packed, "/assets/plain.glb", "GET", headers),
      await ask(plain, "/assets/plain.glb", "GET", headers),
    );
  // A page of that release that is still open during the next one.
  const [status, , bytes] = await ask(
    after,
    "/assets/part-AbCd1234.js",
    "GET",
    {},
  );
  assert.equal(status, 200);
  assert.ok(bytes.equals(model));
});

test("a packed file that is not that of the plain one stops the build", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "sidereal-pack-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "assets"));
  await writeFile(join(folder, "assets/a.glb"), "now");
  await writeFile(
    join(folder, "assets/a.glb.br"),
    brotliCompressSync("before"),
  );
  await assert.rejects(dropPlain(folder), /does not unpack to its file/);
  assert.deepEqual((await readdir(join(folder, "assets"))).length, 2);
});
