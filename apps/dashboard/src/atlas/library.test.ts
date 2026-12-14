import { it, expect } from "vitest";
import { THEMES } from "@sidereal/content";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { channelFor, channels } from "@sidereal/render/atlas-paint";
import { entries, available, loadFiles, styles } from "./library";
import { manifest } from "@sidereal/render/orbital-kit";

it("covers every kit pin once and separates published, local and planned rows", async () => {
  expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  expect(entries.flatMap((e) => (e.kitId ? [e.kitId] : [])).sort()).toEqual(
    manifest.pieces.map((p) => p.id).sort(),
  );
  const source = { files: new Map() };
  expect(entries.find((e) => e.kitId === "medical.infusion")).toMatchObject({
    group: "Interiors",
    category: "Medical equipment",
    path: null,
  });
  expect(
    entries.filter((r) => available(r, source) === "Published"),
  ).toHaveLength(3205);
  expect(
    entries
      .filter((r) => r.wiki)
      .every((r) => !r.path && available(r, source) === "Planned"),
  ).toBe(true);
  expect(entries.filter((r) => r.grid?.measured)).toHaveLength(154);
  expect(entries.filter((r) => r.grid?.measured && !r.grid.fits)).toHaveLength(
    21,
  );
  const local = entries.find((r) => r.file)!;
  await expect(
    loadFiles([new File(["wrong"], local.file!)], source),
  ).rejects.toThrow(/mismatch/);
  expect(source.files.size).toBe(0);
});
it("covers every material family and ship preset without changing protected signals", () => {
  for (const name of THEMES)
    expect(styles.some((s) => s.name === name)).toBe(true);
  for (const id of Object.keys(SHIP_THEMES))
    expect(styles.some((s) => s.id === id)).toBe(true);
  for (const s of styles)
    for (const k of channels) expect(s.dye[k]).toMatch(/^#[\da-f]{6}$/i);
  expect(
    [
      "slot0_primary",
      "crew.suit_primary",
      "component.medic.suit",
      "MAT-Frontier-side-hull-pale.008",
      "equipment.porcelain",
    ].map(channelFor),
  ).toEqual(Array(5).fill("primary"));
  expect(channelFor("slot:accent@orion")).toBe("accent");
  for (const m of [
    "crew.hair",
    "crew.skin",
    "glass_canopy",
    "emit_b@low",
    "hazard",
    "core.0",
    "trace.2",
    "screen",
    "status_light",
  ])
    expect(channelFor(m)).toBeUndefined();
});
