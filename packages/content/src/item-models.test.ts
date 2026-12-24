import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CREW_STUDY,
  FIELD_ITEMS,
  type PinnedStudyFile,
  type StudyFile,
} from "./crew-study";
import { gunItem } from "./gun-items";
import iconCatalog from "./item-icons.catalog.json";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { itemModel, itemModelIcon } from "./item-models";
import partIconCatalog from "./ship-part-icons.catalog.json";
import { shipCoverItem } from "./ship-covers";
import { shipPart } from "./ship-part-items";
import { PROVISIONS } from "./provisions";
import { SHIP_AMMO_DEFINITIONS } from "./ship-ammunition";
import { AMMO_ITEM_IDS } from "./weapon-ammunition";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const file = (url: string) =>
  repo +
  "assets/runtime/" +
  decodeURIComponent(url.replace("/assets/", "").replace(/\?.*$/, ""));
const sha = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const pin = (file: StudyFile) => (file as PinnedStudyFile).sha256;
const icons: Record<string, { sha256: string; model: string }> =
  iconCatalog.items;
const modelled = INVENTORY_DEFINITIONS.map((d) => ({ d, m: itemModel(d)! }));

describe("one model per item", () => {
  // Clothing is drawn from the worn parts.
  it("gives every item a model, except clothing", () => {
    const without = modelled.filter(({ m }) => !m).map(({ d }) => d);
    expect(
      without.filter((d) => !d.wardrobeId && !d.characterComponentId),
    ).toEqual([]);
  });

  it("gives every kind of ammunition a shape and a picture of its own", () => {
    const kinds = [
      ...AMMO_ITEM_IDS,
      "power-cell",
      ...SHIP_AMMO_DEFINITIONS.map((d) => d.id),
    ].map((id) => itemModel({ id })!);
    expect(new Set(kinds.map((m) => m.near)).size).toBe(13);
    expect(new Set(kinds.map((m) => m.icon)).size).toBe(13);
  });

  it("gives every food and drink a shape and a picture of its own", () => {
    const models = PROVISIONS.map((d) => itemModel(d)!);
    expect(new Set(models.map((m) => m.near)).size).toBe(PROVISIONS.length);
    expect(new Set(models.map((m) => m.icon)).size).toBe(PROVISIONS.length);
  });

  it("ships every model file unchanged", () => {
    for (const { d, m } of modelled) {
      if (!m) continue;
      for (const url of [m.near, m.far])
        expect(existsSync(file(url)), `${d.id} ${url}`).toBe(true);
      if (!m.item) continue;
      expect(sha(file(m.near)), d.id).toBe(pin(m.item.files.lod0));
      expect(sha(file(m.far)), d.id).toBe(pin(m.item.files.lod1));
    }
  });

  it("shows an item from before its definition named a model as the model of today", () => {
    for (const { d, m } of modelled) {
      if (!d.crewItemId) continue;
      const old = { ...d, crewItemId: undefined, iconUrl: undefined };
      expect(itemModel(old)?.near, d.id).toBe(m.near);
      expect(itemModelIcon(old), d.id).toBe(m.icon);
    }
  });

  it("bakes each picture from the model it stands for", () => {
    for (const { d, m } of modelled) {
      // Our own guns come with pictures of their own.
      if (!m || gunItem(d.id) || shipPart(d.id) || shipCoverItem(d.id))
        continue;
      expect(m.icon, `${d.id} has no picture of its model`).toBeDefined();
      expect(sha(file(m.icon!)), d.id).toBe(icons[m.key].sha256);
      expect(
        icons[m.key].model,
        `${d.id}: run scripts/build_item_icons.py`,
      ).toBe(sha(file(m.near)));
      expect(itemModelIcon(d)).toBe(m.icon);
    }
  });

  it("shows each ship part as itself, from the model that the ships use", () => {
    const kit = JSON.parse(
      readFileSync(
        repo + "packages/render/src/prefab-ship/orbital-kit.json",
        "utf8",
      ),
    ) as { pieces: { id: string; sha256: string }[] };
    const looks = JSON.parse(
      readFileSync(
        repo + "packages/render/src/prefab-ship/part-looks.json",
        "utf8",
      ),
    ) as { pieces: { part: string; sha256: string }[] };
    const models = new Map(
      // A new shape of a part comes before the one of the kit.
      [
        ...kit.pieces,
        ...looks.pieces.map(({ part, sha256 }) => ({ id: part, sha256 })),
      ].map((p) => [p.id.replace(/^(drive|module)\./, ""), p.sha256]),
    );
    const covers = (
      JSON.parse(
        readFileSync(
          repo + "packages/render/src/prefab-ship/part-covers.json",
          "utf8",
        ),
      ) as { pieces: { sha256: string }[] }
    ).pieces.map((p) => p.sha256);
    const pins: Record<string, { sha256: string; model: string }> =
      partIconCatalog.parts;
    const parts = modelled.flatMap(({ d, m }) => {
      const part = shipPart(d.id),
        cover = shipCoverItem(d.id);
      return part
        ? [{ d, m, id: part.id }]
        : cover
          ? [{ d, m, id: `cover.${cover.kind}` }]
          : [];
    });
    expect(parts.map((p) => p.id).sort()).toEqual(Object.keys(pins).sort());
    for (const { d, m, id } of parts) {
      expect(sha(file(m.icon!)), id).toBe(pins[id].sha256);
      expect(
        pins[id].model,
        `${id}: run scripts/build_ship_part_icons.py`,
      ).toBe(
        id.startsWith("cover.")
          ? covers.find((sha256) => sha256 === pins[id].model)
          : models.get(id),
      );
      expect(itemModelIcon(d)).toBe(m.icon);
      // Lying about, it is still a crate.
      expect(m.key).toBe("item.cargo_box");
    }
    expect(new Set(parts.map((p) => p.m.icon)).size).toBe(parts.length);
    expect(
      readdirSync(repo + "assets/runtime/ship-components/icons-r001").sort(),
    ).toEqual(parts.map((p) => p.id + ".webp").sort());
  });

  it("never asks for a removed picture of the first set", () => {
    // Saved items can carry the old address of their own or of another item.
    const saved = "/assets/crew/items/r001/icons/grid/medkit.png?revision=r001";
    for (const { d, m } of modelled)
      if (m?.key && !gunItem(d.id))
        expect(itemModelIcon({ ...d, iconUrl: saved }), d.id).toBe(m.icon);
    const own = "/assets/crew/other/picture.png";
    expect(itemModelIcon({ ...modelled[0].d, iconUrl: own })).toBeUndefined();
  });

  it("leaves no unused or second file beside the models", () => {
    const folder = repo + `assets/runtime/crew/${FIELD_ITEMS.revision}/`;
    expect(readdirSync(folder + "field").sort()).toEqual(
      Object.values(FIELD_ITEMS.items)
        .flatMap((i) => [i.files.lod0.file, i.files.lod1.file])
        .map((name) => name.replace("field/", ""))
        .sort(),
    );
    expect(readdirSync(folder + "icons").sort()).toEqual(
      Object.keys(icons)
        .map((key) => key.replace("item.", "") + ".png")
        .sort(),
    );
    for (const [key, item] of Object.entries(FIELD_ITEMS.items))
      expect(CREW_STUDY.items[key]).toBe(item);
  });

  it("is the only place that picks a model or picture for an item", () => {
    // Older sets that still ship. Nothing but the listed files may draw items from them.
    const old = /crew\/items\/r001\/|handheldGridIconUrl|equipment\/icons\//;
    const allowed = [
      // The published definitions keep their first picture address; the client looks past it.
      "packages/content/src/inventory.ts",
      // Owns the first set: its grips, body clips and effects are still in use.
      "packages/content/src/crew-items.ts",
      // Last resort for a published item that has no model here.
      "packages/canvas-ui/src/inventory.ts",
    ];
    const found: string[] = [];
    for (const folder of [
      "packages/content/src",
      "packages/render/src",
      "packages/canvas-ui/src",
      "apps/client/src",
    ])
      for (const name of readdirSync(repo + folder, { recursive: true })) {
        const path = `${folder}/${name}`;
        if (!/\.tsx?$/.test(path) || /\.test\.ts$/.test(path)) continue;
        if (old.test(readFileSync(repo + path, "utf8"))) found.push(path);
      }
    expect(found.sort()).toEqual(allowed.sort());
  });
});
