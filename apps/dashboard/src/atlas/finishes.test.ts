import { expect, it } from "vitest";
import { channels } from "@sidereal/render/atlas-paint";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import type { LocalTemplate } from "@sidereal/render/prefab-ship";
import { readPalette, styles, withPalette } from "./finishes";

it("round trips all eleven Atlas finishes through their six-channel export format", () => {
  expect(new Set(styles.map((style) => style.id)).size).toBe(11);
  for (const { id, dye } of styles) {
    const data = {
      id,
      dye,
      mapping: { slot0_primary: "accent", trim: "original" },
    };
    expect(Object.keys(dye)).toEqual([...channels]);
    expect(readPalette(JSON.stringify(data))).toEqual(data);
  }
});

it("rejects unrecognised presets, invalid colours and untrusted mapping values", () => {
  const { id, dye } = styles[0];
  for (const invalid of [
    null,
    [],
    { id, dye },
    { id: "custom", dye, mapping: {} },
    { id, dye: { ...dye, primary: "rgb(0,0,0)" }, mapping: {} },
    { id, dye: { ...dye, primary: ["#ff0000"] }, mapping: {} },
    { id, dye, mapping: [] },
    { id, dye, mapping: { primary: "glass" } },
    { id, dye, mapping: { primary: 1 } },
  ])
    expect(() => readPalette(JSON.stringify(invalid))).toThrow();
});

it("converts display paint to linear RGB and keeps kit bytes and default swatches untouched", () => {
  const kit: LocalTemplate = {
    maps: new Uint8Array(0),
    pieces: new Map(),
    colours: { federation: { primary: [0.45, 0.43, 0.49] } },
  };
  const palette = readPalette(
    JSON.stringify({
      id: "helix",
      dye: { ...styles[0].dye, primary: "#ff8000" },
      mapping: { slot0_primary: "trim", dark: "original" },
    }),
  );
  const preview = withPalette(kit, palette);
  expect(preview.pieces).toBe(kit.pieces);
  expect(preview.maps).toBe(kit.maps);
  expect(kit.colours.federation?.primary).toEqual([0.45, 0.43, 0.49]);
  expect(preview.paintMapping?.get("slot0_primary")).toBe("trim");
  expect(preview.paintMapping?.get("dark")).toBe("original");
  expect(Object.keys(preview.colours)).toEqual(Object.keys(SHIP_THEMES));
  for (const slots of Object.values(preview.colours)) {
    expect(Object.keys(slots)).toEqual([...channels]);
    expect(slots.primary).toEqual([1, (128 / 255) ** 2.2, 0]);
  }
});

it("carries the station panel selection to ship previews and rejects invalid indices and wear", () => {
  const { id, dye } = styles[0];
  const load = (panels: unknown) =>
    readPalette(JSON.stringify({ id, dye, mapping: {}, panels }));
  const panels = { floor: 7, wall: 3, wear: 0.46 };
  const palette = load(panels);
  expect(
    withPalette(
      { maps: new Uint8Array(0), pieces: new Map(), colours: {} },
      palette,
    ).panels,
  ).toEqual(panels);
  for (const v of [
    null,
    {},
    { ...panels, wall: 1.1 },
    { ...panels, floor: 8 },
    { ...panels, wear: 2 },
    { ...panels, wear: -0.1 },
    { ...panels, wear: "0" },
  ])
    expect(() => load(v)).toThrow();
});
