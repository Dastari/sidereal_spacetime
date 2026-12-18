import { afterEach, expect, test, vi } from "vitest";
import { createPanelAtlas, PANEL_FLOORS, PANEL_WALLS } from "./panel-patterns";

afterEach(() => vi.unstubAllGlobals());

// Exercise the actual rasteriser and only substitute the Canvas2D upload.
function capture() {
  const putImageData = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    getContext: (type: string) =>
      type === "2d"
        ? {
            createImageData: (width: number, height: number) => ({
              width,
              height,
              data: new Uint8ClampedArray(width * height * 4),
            }),
            putImageData,
          }
        : null,
  };
  vi.stubGlobal("document", {
    createElement: (tag: string) => (tag === "canvas" ? canvas : null),
  });
  expect(createPanelAtlas()).toBe(canvas);
  expect([canvas.width, canvas.height]).toEqual([1024, 1024]);
  expect(putImageData).toHaveBeenCalledOnce();
  const [image, x, y] = putImageData.mock.calls[0];
  expect([image.width, image.height, x, y]).toEqual([1024, 1024, 0, 0]);
  return image.data as Uint8ClampedArray;
}

const offset = (i: number, x: number, y: number) =>
  4 * ((256 * Math.floor(i / 4) + y) * 1024 + 256 * (i % 4) + x);

test("all sixteen masks are distinct, fully opaque and share an uninterrupted gasket at every tile boundary", () => {
  const data = capture();
  const signatures = new Set<number>();
  const names = [...PANEL_FLOORS, ...PANEL_WALLS];
  expect(PANEL_FLOORS).toHaveLength(8);
  expect(PANEL_WALLS).toHaveLength(8);
  expect(new Set(names).size).toEqual(16);
  names.forEach((name, i) => {
    let hash = 0;
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const p = offset(i, x, y);
        if (data[p + 3] !== 255) throw new Error(name + " is translucent");
        if (
          (x === 0 || x === 255 || y === 0 || y === 255) &&
          (data[p] !== 52 || data[p + 1] !== 60 || data[p + 2] !== 113)
        )
          throw new Error(name + " leaks into its border");
        // Ignore brushing and detect duplicate plate silhouettes.
        hash = Math.imul(hash, 31) + data[p + 2];
      }
    signatures.add(hash);
  });
  expect(signatures.size).toEqual(16);
});

test("top-down lookup separates floor and wall details with polished edges and wear around bolts", () => {
  const data = capture();
  // The quarter tiles have a horizontal joint where the wainscot has enamel.
  expect(data[offset(1, 64, 127)]).toBeLessThan(90);
  expect(data[offset(9, 64, 127)]).toBeGreaterThan(205);
  const flat = offset(0, 128, 128);
  expect(data[flat]).toBeGreaterThan(210);
  expect(data[flat + 1]).toBeLessThan(160);
  expect(data[flat + 2]).toBe(20);
  const lip = offset(0, 1, 128);
  expect(data[lip]).toBeGreaterThan(240);
  expect(data[lip + 1]).toBeGreaterThan(220);
  expect(data[lip + 2]).toBeGreaterThan(200);
  const streak = offset(0, 9, 70);
  expect(data[streak + 2]).toBeGreaterThan(data[streak + 4 * 5 + 2]);
  expect(data[streak + 2]).toBeGreaterThan(data[streak + 1024 * 4 * 12 + 2]);
});
