import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { expect, it } from "vitest";
import {
  crewPublicAssets,
  publicCrewPart,
  publicPreparedAsset,
} from "./crew-public-assets";
import { CREW_STUDY, crewStudyUrl } from "../packages/content/src/crew-study";

const REPO_SCRIPTS_DIR = fileURLToPath(new URL(".", import.meta.url));

function runPrepareOnFixture(fixtureRoot: string, app: "client" | "dashboard") {
  execFileSync(
    "python3",
    [
      "-c",
      `import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); import prepare_app; prepare_app.prepare(sys.argv[2], Path(sys.argv[3]))`,
      REPO_SCRIPTS_DIR,
      app,
      fixtureRoot,
    ],
    { encoding: "utf8" },
  );
}

function seedFixtureRuntime(fixtureRoot: string) {
  execFileSync(
    "python3",
    [
      "-c",
      `import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from test_prepare_app import seed_runtime; seed_runtime(Path(sys.argv[2]))`,
      REPO_SCRIPTS_DIR,
      fixtureRoot,
    ],
    { encoding: "utf8" },
  );
}

it("resolves every published study fit without accepting non-public or unrecognised paths", async () => {
  const dir = mkdtempSync(join(tmpdir(), "public-crew-"));
  const publicDir = join(dir, "public");
  try {
    for (const part of Object.values(CREW_STUDY.parts))
      for (const { file } of Object.values(part.files)) {
        const url = crewStudyUrl(file);
        const asset = join(publicDir, decodeURIComponent(url));
        mkdirSync(join(asset, ".."), { recursive: true });
        writeFileSync(asset, "");
        expect(await publicCrewPart(publicDir, url + "?v=1"), url).toBe(asset);
      }
    const base = "/assets/crew/study-v2-r002/parts/hair/";
    for (const name of [
      "../../../../secret",
      "%2e%2e%2fsecret.glb",
      "a%2Fb.glb",
      "evil\\nested.glb",
      "a.b%40all.glb.js",
      "x.y%40all%2523full.glb",
      "a.b%40all%23full.glb/../../env",
    ])
      expect(await publicCrewPart(publicDir, base + name)).toBeUndefined();
    const outside = join(dir, "private.glb");
    writeFileSync(outside, "");
    symlinkSync(outside, join(publicDir, base, "a.b@all.glb"));
    expect(
      await publicCrewPart(publicDir, base + "a.b%40all.glb"),
    ).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("resolves prepared public assets safely and blocks traversal, symlinks and temp files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "public-assets-"));
  const publicDir = join(dir, "public");
  try {
    const glb = join(publicDir, "assets/voxels/asteroid.glb");
    const pack = join(publicDir, "assets/crew/packs/helmet.pack");
    const png = join(publicDir, "assets/ui/icons.png");
    const temp = join(publicDir, "assets/voxels/.prepare-tmp-12345");
    mkdirSync(join(glb, ".."), { recursive: true });
    mkdirSync(join(pack, ".."), { recursive: true });
    mkdirSync(join(png, ".."), { recursive: true });
    writeFileSync(glb, "glTF");
    writeFileSync(pack, "PACK");
    writeFileSync(png, "PNG");
    writeFileSync(temp, "TMP");

    expect(await publicPreparedAsset(publicDir, "/assets/voxels/asteroid.glb?v=2")).toEqual({
      file: glb,
      contentType: "model/gltf-binary",
    });
    expect(await publicPreparedAsset(publicDir, "/assets/crew/packs/helmet.pack")).toEqual({
      file: pack,
      contentType: "application/octet-stream",
    });
    expect(await publicPreparedAsset(publicDir, "/assets/ui/icons.png")).toEqual({
      file: png,
      contentType: "image/png",
    });
    expect(await publicPreparedAsset(publicDir, "/assets/voxels/.prepare-tmp-12345")).toBeUndefined();
    expect(await publicPreparedAsset(publicDir, "/assets/voxels/missing.glb")).toBeUndefined();
    expect(await publicPreparedAsset(publicDir, "/assets/../secret.txt")).toBeUndefined();
    expect(await publicPreparedAsset(publicDir, "/assets/%2e%2e/secret.txt")).toBeUndefined();

    const outside = join(dir, "outside.glb");
    writeFileSync(outside, "glTF");
    symlinkSync(outside, join(publicDir, "assets/voxels/escape.glb"));
    expect(await publicPreparedAsset(publicDir, "/assets/voxels/escape.glb")).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("keeps serving existing, updated and newly staged assets after repeat prepare against a running Vite dev server (#215)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vite-repeat-prepare-215-"));
  const appRoot = join(dir, "apps/client");
  const publicDir = join(appRoot, "public");
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    seedFixtureRuntime(dir);
    const glbV1 = Buffer.concat([Buffer.from("glTF\x02\x00\x00\x00"), Buffer.alloc(64, 0x11)]);
    const glbV2 = Buffer.concat([Buffer.from("glTF\x02\x00\x00\x00"), Buffer.alloc(80, 0x22)]);
    const packBytes = Buffer.from("SIDEREAL-HELMET-PACK-R002");
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

    mkdirSync(join(dir, "assets/runtime/voxels"), { recursive: true });
    writeFileSync(join(dir, "assets/runtime/voxels/asteroid.glb"), glbV1);
    writeFileSync(join(dir, "assets/runtime/voxels/withdrawn.glb"), glbV1);

    mkdirSync(appRoot, { recursive: true });
    writeFileSync(
      join(appRoot, "index.html"),
      "<!doctype html><html><body><div id='root'>SPA</div></body></html>",
    );

    runPrepareOnFixture(dir, "client");

    server = await createServer({
      root: appRoot,
      publicDir,
      configFile: false,
      logLevel: "silent",
      plugins: [crewPublicAssets()],
      server: {
        host: "127.0.0.1",
        port: 0,
        strictPort: false,
      },
    });
    await server.listen();
    const address = server.httpServer?.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // Initial serve before repeat prepare.
    const initialRes = await fetch(`${baseUrl}/assets/voxels/asteroid.glb`);
    expect(initialRes.status).toBe(200);
    expect(initialRes.headers.get("content-type")).toBe("model/gltf-binary");
    expect(Buffer.from(await initialRes.arrayBuffer())).toEqual(glbV1);

    // Stage updated GLB, brand-new helmet pack + icon sheet, and withdraw old GLB
    // while the Vite dev server remains running, then re-run prepare_app.
    writeFileSync(join(dir, "assets/runtime/voxels/asteroid.glb"), glbV2);
    unlinkSync(join(dir, "assets/runtime/voxels/withdrawn.glb"));
    mkdirSync(join(dir, "assets/runtime/crew/packs"), { recursive: true });
    writeFileSync(join(dir, "assets/runtime/crew/packs/helmet-new.pack"), packBytes);
    mkdirSync(join(dir, "assets/runtime/ui"), { recursive: true });
    writeFileSync(join(dir, "assets/runtime/ui/icons-new.png"), pngBytes);

    runPrepareOnFixture(dir, "client");

    // Immediately fetch all paths from the SAME running Vite process (no restart, no sleep).
    const glbRes = await fetch(`${baseUrl}/assets/voxels/asteroid.glb`);
    expect(glbRes.status).toBe(200);
    expect(glbRes.headers.get("content-type")).toBe("model/gltf-binary");
    expect(Buffer.from(await glbRes.arrayBuffer())).toEqual(glbV2);

    const packRes = await fetch(`${baseUrl}/assets/crew/packs/helmet-new.pack`);
    expect(packRes.status).toBe(200);
    expect(packRes.headers.get("content-type")).toBe("application/octet-stream");
    expect(Buffer.from(await packRes.arrayBuffer())).toEqual(packBytes);

    const pngRes = await fetch(`${baseUrl}/assets/ui/icons-new.png`);
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await pngRes.arrayBuffer())).toEqual(pngBytes);

    // Withdrawn/missing asset must return 404, never 200 text/html SPA fallback.
    const withdrawnRes = await fetch(`${baseUrl}/assets/voxels/withdrawn.glb`);
    expect(withdrawnRes.status).toBe(404);

    // SPA root still serves index.html normally.
    const indexRes = await fetch(`${baseUrl}/`);
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get("content-type")).toContain("text/html");
  } finally {
    if (server) await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
