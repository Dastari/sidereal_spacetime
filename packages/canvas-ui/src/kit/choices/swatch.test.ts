import { afterEach, expect, it, vi } from "vitest";
import { mount } from "./test-mount";
import { drawSwatchPicker } from "./swatch";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("chooses a colour by pointer and by keys, and names every colour", () => {
  let value: string | null = "#ffffff";
  const f = mount((ui) => (r) => {
    drawSwatchPicker(ui, "paint", r, {
      label: "Paint",
      swatches: [
        { color: "#ffffff", label: "White" },
        { color: "#101010", label: "Black" },
        { color: "#ff2090", label: "Pink" },
      ],
      value,
      change: (color) => (value = color),
    });
  });
  expect(f.find("paint-0").a11y).toMatchObject({
    label: "Paint: White",
    selected: true,
  });
  f.click("paint-1");
  expect(value).toBe("#101010");
  f.focus("paint-1");
  f.key("ArrowRight");
  expect(value).toBe("#ff2090");
  expect(f.find("paint-2").a11y).toMatchObject({
    label: "Paint: Pink",
    selected: true,
  });
});
