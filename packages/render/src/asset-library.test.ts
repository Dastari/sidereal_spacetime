import { afterEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { readVisualManifest, verifiedVisual } from "./asset-library";

const encode = (s: string) => new TextEncoder().encode(s);
const pin = (s: string) => ({
  sha256: createHash("sha256").update(s).digest("hex"),
  bytes: encode(s).length,
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it("requires both the pinned manifest hash and the intended channel", async () => {
  const data = JSON.stringify({
    schema: "sidereal.visual-assets.v1",
    audience: "review",
    assets: { "model/test": pin("body") },
  });
  const hash = pin(data).sha256;
  expect(
    (await readVisualManifest(encode(data), hash, "review")).assets[
      "model/test"
    ],
  ).toEqual(pin("body"));
  await expect(
    readVisualManifest(encode(data), hash, "published"),
  ).rejects.toThrow(/channel/);
  await expect(
    readVisualManifest(encode(data + " "), hash, "review"),
  ).rejects.toThrow(/revision/);
});
it("assembles independent texture and mesh chunks and checks their order", async () => {
  const fetchMock = vi.fn(
    async (url: string) =>
      new Response(
        gzipSync(url.includes(pin("mesh").sha256) ? "mesh" : "texture"),
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const chunks = [pin("mesh"), pin("texture")];
  const spec = { ...pin("meshtexture"), chunks };
  expect(await verifiedVisual(spec)).toEqual(encode("meshtexture"));
  expect(fetchMock.mock.calls[0][0]).toBe(
    "/objects/" + chunks[0].sha256 + ".pack",
  );
  await expect(
    verifiedVisual({ ...spec, chunks: [...chunks].reverse() }),
  ).rejects.toThrow(/revision/);
});
it("refuses malformed digests, short, oversized, and modified payloads", async () => {
  const request = vi.fn(async () => new Response(gzipSync("rock")));
  vi.stubGlobal("fetch", request);
  await expect(verifiedVisual({ bytes: 1, sha256: "../data" })).rejects.toThrow(
    /pin/,
  );
  expect(request).not.toHaveBeenCalled();
  await expect(verifiedVisual(pin("ore"))).rejects.toThrow(/Oversized/);
  await expect(verifiedVisual(pin("stone"))).rejects.toThrow(/revision/);
  await expect(verifiedVisual(pin("lava"))).rejects.toThrow(/revision/);
});
