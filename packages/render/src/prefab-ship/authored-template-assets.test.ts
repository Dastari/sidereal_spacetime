import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function published(url: string) {
  const path = new URL(
    "../../../../assets/runtime/" + url.slice("/assets/".length),
    import.meta.url,
  );
  return new Response(Uint8Array.from(readFileSync(path)));
}

it("shares five verified documents across concurrent ships and subsequent refits", async () => {
  const request = vi.fn(published);
  vi.stubGlobal("fetch", request);
  const { templateAssets } = await import("./authored-template-assets");
  const [initial, second] = await Promise.all([
    templateAssets(),
    templateAssets(),
  ]);
  expect(initial).toBe(second);
  expect(await templateAssets()).toBe(initial);
  expect(request).toHaveBeenCalledTimes(5);
  expect(initial.kit.pieces.length).toBeGreaterThan(0);
  expect(initial.props.pieces.length).toBeGreaterThan(0);
  expect(initial.lighting.size).toBeGreaterThan(0);
});

it("rejects descriptor drift and retries without retaining the failed read", async () => {
  let corrupt = true;
  vi.stubGlobal("fetch", (url: string) =>
    corrupt && url.endsWith("wayfarer-authored-r001/descriptor.json")
      ? new Response("{}")
      : published(url),
  );
  const { templateAssets } = await import("./authored-template-assets");
  await expect(templateAssets()).rejects.toThrow(
    "Changed authored template source",
  );
  corrupt = false;
  expect((await templateAssets()).props.pieces.length).toBeGreaterThan(0);
});
