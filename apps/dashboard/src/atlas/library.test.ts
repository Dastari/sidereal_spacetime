import { it, expect } from "vitest";
import { THEMES } from "@sidereal/content";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { channelFor, channels } from "@sidereal/render/atlas-paint";
import { entries, available, loadFiles, styles } from "./library";
import { manifest } from "@sidereal/render/orbital-kit";

it("does not name the covert faction, of which players only hear rumours", () => {
  expect(entries.filter((r) => /covert/i.test(r.name))).toEqual([]);
});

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
  const published = entries.filter((r) => available(r, source) === "Published");
  expect(published.length).toBeGreaterThan(0);
  expect(published.every((r) => Boolean(r.path))).toBe(true);
  expect(
    entries
      .filter((r) => r.wiki)
      .every((r) => !r.path && available(r, source) === "Planned"),
  ).toBe(true);
  expect(entries.filter((r) => r.grid?.measured).length).toBeGreaterThan(0);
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

import { hostedLibrary } from "./hosted";
import { textureChannel } from "./Textures";
it("separates the earlier model, the review model, and unbuilt design entries", () => {
  const row = entries.find((e) => e.id === "ion-drive.lg")!;
  const earlier = { sha256: "a".repeat(64), bytes: 20 };
  const draft = { sha256: "b".repeat(64), bytes: 28 };
  const host = hostedLibrary({
    schema: "sidereal.visual-assets.v1",
    audience: "review",
    assets: {
      ["published/" + row.id]: earlier,
      ["orbital/" + row.kitId]: draft,
    },
  });
  const source = { files: new Map(), host };
  expect(host.pin(row)).toBe(draft);
  expect(host.pin(row, true)).toBe(earlier);
  expect(available(row, source)).toBe("Review");
  expect(available(row, { ...source, baseline: true })).toBe("Published");
  expect(
    available(
      entries.find((e) => !!e.wiki)!,
      source,
    ),
  ).toBe("Planned");
});
it("separates the actual scalar map channels and retains normal RGB", () => {
  const stride = 512 * 512 * 4;
  const data = new Uint8Array(3 * stride);
  data.set([18, 55, 111, 255], stride);
  data.set([10, 20, 30, 99], stride * 2);
  for (const [i, value] of [
    [1, 18],
    [2, 55],
    [3, 111],
    [5, 99],
  ])
    expect([...textureChannel(data, i).slice(0, 4)]).toEqual([
      value,
      value,
      value,
      255,
    ]);
  expect([...textureChannel(data, 4).slice(0, 4)]).toEqual([10, 20, 30, 255]);
});
