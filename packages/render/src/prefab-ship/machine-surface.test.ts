import { afterEach, expect, it, vi } from "vitest";
import { assetSha256 } from "../asset-digest";
import { fleetAsset } from "./fleet-test-assets";
import { drawMachineSurface } from "./machine-surface";
import pins from "./orbital-kit.json";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
/** A worker that answers with these bytes, or fails. */
const worker = (bytes?: Uint8Array) =>
  class {
    onmessage?: (event: { data: Uint8Array }) => void;
    onerror?: () => void;
    constructor() {
      queueMicrotask(() =>
        bytes ? this.onmessage?.({ data: bytes }) : this.onerror?.(),
      );
    }
    terminate() {}
  };

it("draws the released surface to the byte, without loading the file", async () => {
  const drawn = drawMachineSurface(),
    fetched = vi.fn();
  expect(await assetSha256(drawn)).toBe(pins.surfaceSha256);
  vi.stubGlobal("Worker", worker(drawn));
  vi.stubGlobal("fetch", fetched);
  const { fleetSurface } = await import("./fleet-components");
  expect(await fleetSurface()).toBe(drawn);
  // One array for all: the textures are shared by it.
  expect(await fleetSurface()).toBe(drawn);
  expect(fetched).not.toHaveBeenCalled();
});

it.each([
  ["comes out differently", new Uint8Array(512 * 512 * 12)],
  ["fails", undefined],
])("loads the file when the drawing %s", async (_, bytes) => {
  vi.stubGlobal("Worker", worker(bytes));
  vi.stubGlobal("fetch", async (url: string) => fleetAsset(url));
  const { fleetSurface } = await import("./fleet-components");
  expect(await assetSha256(await fleetSurface())).toBe(pins.surfaceSha256);
});
