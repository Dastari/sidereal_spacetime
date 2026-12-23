import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { crewArmedClass, crewItem, CREW_ITEMS } from "./crew-items";
import { CREW_STUDY, crewStudyUrl, FACTION_UNIQUE_CATALOG } from "./crew-study";
import { FACTION_UNIQUES, UNIQUE_FACTIONS } from "./faction-uniques";
import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
  OPERATOR_ITEM_KITS,
} from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";
import { manufacturingCatalog } from "./manufacturing";
import { LAMP_CHANNEL } from "./weapon-lights";
import { weaponCalibre } from "./weapon-ammunition";
import { weaponFeel, weaponFeelId } from "./weapon-feel";
import { weaponSound } from "./weapon-sound";
import { LAB_WEAPONS } from "./weapons";

const asset = (url: string) =>
  readFileSync(
    new URL(
      "../../../assets/runtime/" + url.slice("/assets/".length),
      import.meta.url,
    ),
  );
const study = (id: string) =>
  CREW_STUDY.items["item." + id.replaceAll("-", "_")];
type Node = { name: string; translation?: number[]; children?: number[] };
type Model = {
  scenes: { nodes: number[] }[];
  nodes: Node[];
  materials: { name: string }[];
  animations: { name: string }[];
};
const model = (id: string): Model => {
  const glb = asset(crewStudyUrl(study(id).files.lod0.file));
  return JSON.parse(
    glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"),
  );
};
/** Where a socket is in the gun at rest; no part above one is turned. */
function socketAt({ scenes, nodes }: Model, name: string) {
  const find = (i: number, at: number[]): number[] | undefined => {
    const here = at.map((v, k) => v + (nodes[i].translation?.[k] ?? 0));
    if (nodes[i].name === name) return here;
    for (const child of nodes[i].children ?? []) {
      const found = find(child, here);
      if (found) return found;
    }
  };
  return find(scenes[0].nodes[0], [0, 0, 0]);
}

it("gives each of the twelve factions eight guns, one per standard gun", () => {
  expect(FACTION_UNIQUES).toHaveLength(96);
  expect(new Set(FACTION_UNIQUES.map((g) => g.id)).size).toBe(96);
  expect(new Set(FACTION_UNIQUES.map((g) => g.name)).size).toBe(96);
  for (const faction of Object.keys(UNIQUE_FACTIONS))
    expect(
      FACTION_UNIQUES.filter((g) => g.faction === faction).map((g) => g.id),
    ).toEqual(OPERATOR_ITEM_KITS[`uniques-${faction}`]);
  expect(Object.keys(FACTION_UNIQUE_CATALOG.items).sort()).toEqual(
    FACTION_UNIQUES.map((g) => "item." + g.id.replaceAll("-", "_")).sort(),
  );
});

it("names the secret faction in no item text", () => {
  const secret = Object.values(UNIQUE_FACTIONS).filter((f) => "secret" in f);
  expect(secret.map((f) => f.name)).toEqual(["Sable Crest"]);
  expect(inventoryDefinition("unique-covert-postern").name).toBe("Postern");
  // Every text of every item, whatever field it is in.
  for (const item of [...INVENTORY_DEFINITIONS, ...CREW_ITEMS])
    for (const { name } of secret)
      expect(JSON.stringify(item).toLowerCase(), item.id).not.toContain(
        name.toLowerCase(),
      );
});

it("cannot be built in a factory", () => {
  const catalog = manufacturingCatalog();
  for (const g of FACTION_UNIQUES)
    expect(catalog.has("item:" + g.id), g.id).toBe(false);
});

it("has a second flash colour for every faction but the silenced one", () => {
  for (const g of FACTION_UNIQUES) {
    if (g.faction === "covert") expect(g.flashAccent).toBeUndefined();
    else expect(g.flashAccent).toMatch(/^#[0-9a-f]{6}$/);
    // Nobody has recorded a quiet machine gun yet.
    expect(!!weaponSound(g.id)!.suppressed, g.id).toBe(
      g.faction === "covert" && g.hold !== "heavy-gun",
    );
  }
});

describe.each(FACTION_UNIQUES.map((g) => [g.id, g] as const))("%s", (id, g) => {
  it("fires, loads, weighs and packs like the standard gun it is made from", () => {
    expect(LAB_WEAPONS[id]).toEqual(LAB_WEAPONS[g.rules]);
    expect(weaponCalibre(id)).toBe(weaponCalibre(g.rules));
    const item = inventoryDefinition(id),
      held = inventoryDefinition(g.hold);
    expect(item.massKg).toBe(inventoryDefinition(g.rules).massKg);
    expect(
      INVENTORY_PHYSICAL_DEFINITIONS.filter((p) => p.id === "inventory:" + id),
    ).toMatchObject([{ massKg: item.massKg }]);
    expect(item.equipSlot).toBe("hand");
    expect([item.width, item.height]).toEqual([held.width, held.height]);
    expect(crewArmedClass(crewItem(id))).toBe(crewArmedClass(crewItem(g.hold)));
    const feel = weaponFeelId(crewItem(id), id);
    expect(feel).toBe(g.fxProfile);
    expect(weaponFeel(feel!).id).toBe(feel);
  });

  it("ships the pinned models with clips, muzzle, vent and keyed lamps, and an icon at its bag shape", () => {
    const entry = study(id);
    expect(entry.ownColours).toBe(true);
    for (const file of Object.values(entry.files)) {
      const url = crewStudyUrl(file.file);
      expect(url).toContain(FACTION_UNIQUE_CATALOG.revision);
      expect(createHash("sha256").update(asset(url)).digest("hex")).toBe(
        file.sha256,
      );
    }
    const gun = model(id);
    expect(gun.animations.map((a) => a.name)).toEqual(
      expect.arrayContaining(["fire", "reload"]),
    );
    expect(gun.nodes.map((n) => n.name)).toEqual(
      expect.arrayContaining(["socket.muzzle", "socket.vent"]),
    );
    const channels = gun.materials.map(
      (m) => LAMP_CHANNEL[/^slot:([a-z_]+)@/.exec(m.name)?.[1] ?? ""],
    );
    for (const keys of Object.values(entry.lights!.clips))
      for (const channel of Object.keys(keys))
        if (channel !== "light") expect(channels).toContain(channel);
    const item = inventoryDefinition(id),
      png = asset(item.iconUrl!);
    expect(png.readUInt32BE(16)).toBe(item.width * 96);
    expect(png.readUInt32BE(20)).toBe(item.height * 96);
  });

  // `crew-gear-contact.test.ts` holds the standard guns in dressed hands.
  it("is gripped at the points of the standard gun", () => {
    const standard = `${g.chassis}-ballistic`;
    expect(study(id).handScale).toBe(study(standard).handScale);
    const own = model(id),
      from = model(standard);
    for (const socket of ["socket.grip", "socket.support"]) {
      const at = socketAt(from, socket);
      if (!at) expect(socketAt(own, socket)).toBeUndefined();
      else
        socketAt(own, socket)!.forEach((v, k) => expect(v).toBeCloseTo(at[k]));
    }
  });
});
