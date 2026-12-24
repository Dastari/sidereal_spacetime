import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { crewArmedClass, crewItem } from "./crew-items";
import {
  CREW_STUDY,
  crewStudyUrl,
  LEGENDARY_GUN_CATALOG,
  type PinnedStudyFile,
} from "./crew-study";
import { inventoryDefinition } from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";
import { LEGENDARY_GUNS } from "./legendary-guns";
import { LAMP_CHANNEL } from "./weapon-lights";
import { weaponCalibre } from "./weapon-ammunition";
import {
  flightSeconds,
  swingFeel,
  weaponFeel,
  weaponFeelId,
} from "./weapon-feel";
import { LAB_WEAPONS } from "./weapons";
import { every } from "./test-every";

const asset = (url: string) =>
  readFileSync(
    new URL(
      "../../../assets/runtime/" + url.slice("/assets/".length),
      import.meta.url,
    ),
  );

describe("every legendary gun", () => {
  it("copies the rules, ammunition and mass of the weapon it stands beside", () =>
    every(
      LEGENDARY_GUNS.map((g) => [g.id, g] as const),
      (id, g) => {
        expect(LAB_WEAPONS[id]).toEqual(LAB_WEAPONS[g.rules]);
        expect(weaponCalibre(id)).toBe(weaponCalibre(g.rules));
        const item = inventoryDefinition(id),
          twin = inventoryDefinition(g.rules);
        expect(item.massKg).toBe(twin.massKg);
        expect(item.equipSlot).toBe("hand");
        expect(
          INVENTORY_PHYSICAL_DEFINITIONS.find((p) => p.id === "inventory:" + id)
            ?.massKg,
        ).toBe(item.massKg);
      },
    ));

  it("is held, carried in the bag and heard like its class", () =>
    every(
      LEGENDARY_GUNS.map((g) => [g.id, g] as const),
      (id, g) => {
        const held = inventoryDefinition(g.hold),
          item = inventoryDefinition(id);
        expect([item.width, item.height]).toEqual([held.width, held.height]);
        expect(crewArmedClass(crewItem(id))).toBe(
          crewArmedClass(crewItem(g.hold)),
        );
      },
    ));

  it("fires with its own profile, of its class and damage, and hits at the same moment", () =>
    every(
      LEGENDARY_GUNS.map((g) => [g.id, g] as const),
      (id, g) => {
        expect(crewItem(id).fxProfile).toBe(g.fxProfile);
        const own = weaponFeelId(crewItem(id), id);
        if (!g.fxProfile) {
          // The blade does not fire; it has a swing of its own.
          expect(own).toBeUndefined();
          expect(swingFeel(id)).toBeDefined();
          expect(swingFeel(id)).not.toBe(swingFeel(g.rules));
          expect(swingFeel(id)!.contactS).toBe(swingFeel(g.rules)!.contactS);
          return;
        }
        const feel = weaponFeel(own);
        expect(feel.id).toBe(id.replace("legend-", "legend."));
        const plain = weaponFeel(g.fxProfile);
        expect(plain.id).not.toBe(feel.id);
        expect([feel.damage, feel.projectile.kind]).toEqual([
          plain.damage,
          plain.projectile.kind,
        ]);
        // The look may differ; when the round arrives may not.
        for (const metres of [2, 10, 40])
          expect(flightSeconds(feel.projectile, metres)).toBe(
            flightSeconds(plain.projectile, metres),
          );
      },
    ));

  it("ships the pinned models and an icon at its bag shape", () =>
    every(
      LEGENDARY_GUNS.map((g) => [g.id, g] as const),
      (id, g) => {
        const entry = CREW_STUDY.items["item." + id.replaceAll("-", "_")];
        for (const file of Object.values(entry.files)) {
          const url = crewStudyUrl(file.file);
          expect(url).toContain(LEGENDARY_GUN_CATALOG.revision);
          expect(createHash("sha256").update(asset(url)).digest("hex")).toBe(
            (file as PinnedStudyFile).sha256,
          );
        }
        const item = inventoryDefinition(id),
          png = asset(item.iconUrl!);
        expect(png.readUInt32BE(16)).toBe(item.width * 96);
        expect(png.readUInt32BE(20)).toBe(item.height * 96);
      },
    ));

  it("keeps its own colours and has keys for the lamps the model has", () =>
    every(
      LEGENDARY_GUNS.map((g) => [g.id, g] as const),
      (id, g) => {
        const entry = CREW_STUDY.items["item." + id.replaceAll("-", "_")];
        expect(entry.ownColours).toBe(true);
        const glb = asset(crewStudyUrl(entry.files.lod0.file));
        const model = JSON.parse(
          glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"),
        ) as {
          materials: { name: string }[];
          animations: { name: string }[];
        };
        const channels = new Set(
          model.materials.flatMap(
            (m) =>
              LAMP_CHANNEL[/^slot:([a-z_]+)@/.exec(m.name)?.[1] ?? ""] ?? [],
          ),
        );
        const clips = new Set(model.animations.map((a) => a.name));
        expect([...clips]).toEqual(expect.arrayContaining(["fire", "reload"]));
        for (const [clip, keys] of Object.entries(entry.lights!.clips)) {
          expect(clips).toContain(clip);
          for (const channel of Object.keys(keys))
            if (channel !== "light") expect(channels).toContain(channel);
        }
      },
    ));
});

it("moves the Shearline's cutting line together with its steel edge", () => {
  const glb = asset(
    crewStudyUrl(CREW_STUDY.items["item.legend_cb1_shearline"].files.lod0.file),
  );
  const { nodes } = JSON.parse(
    glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"),
  ) as { nodes: { name: string; children?: number[] }[] };
  const edge = nodes.find((n) => n.name === "part.edge")!;
  expect(edge.children?.map((i) => nodes[i].name)).toContain("part.line");
});
