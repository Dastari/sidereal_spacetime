import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { crewArmedClass, crewItem, CREW_ITEMS } from "./crew-items";
import {
  CREW_STUDY,
  crewStudyUrl,
  FACTION_UNIQUE_CATALOG,
  type PinnedStudyFile,
} from "./crew-study";
import { FACTION_UNIQUES, UNIQUE_FACTIONS } from "./faction-uniques";
import { GUN_ITEMS } from "./gun-items";
import { INVENTORY_DEFINITIONS, inventoryDefinition } from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";
import { manufacturingCatalog } from "./manufacturing";
import { LAMP_CHANNEL } from "./weapon-lights";
import { weaponCalibre } from "./weapon-ammunition";
import {
  flightSeconds,
  SHOCK_COLOR,
  weaponFeel,
  weaponFeelId,
} from "./weapon-feel";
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
    expect(FACTION_UNIQUES.filter((g) => g.faction === faction)).toHaveLength(
      8,
    );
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

it("fires like its class, with the faction's colour round the flash and a heat vent", () => {
  for (const g of FACTION_UNIQUES) {
    const feel = weaponFeel(weaponFeelId(crewItem(g.id), g.id));
    expect(feel.id).toBe(g.id.replace("unique-", "unique."));
    const plain = weaponFeel(g.fxProfile);
    const { accent, ...flash } = feel.flash;
    expect(accent, g.id).toBe(g.flashAccent);
    const same = { ...feel, id: plain.id, flash, heat: plain.heat };
    if (g.silenced)
      expect({ ...same, flash: 0, smoke: 0, projectile: 0 }).toEqual({
        ...plain,
        flash: 0,
        smoke: 0,
        projectile: 0,
      });
    else expect(same).toEqual(plain);
    // The look may differ; when the round arrives may not.
    for (const metres of [2, 10, 40])
      expect(flightSeconds(feel.projectile, metres)).toBe(
        flightSeconds(plain.projectile, metres),
      );
  }
});

it("shows every silenced gun as a small dim glow, and its round and hit as before", () => {
  const silenced = GUN_ITEMS.filter((g) => g.silenced);
  expect(silenced.map((g) => g.id).sort()).toEqual(
    [
      "legend-sx5-stillwater",
      ...FACTION_UNIQUES.filter((g) => g.faction === "covert").map((g) => g.id),
    ].sort(),
  );
  for (const g of silenced) {
    const feel = weaponFeel(weaponFeelId(crewItem(g.id), g.id));
    const plain = weaponFeel(g.fxProfile);
    expect(feel.flash, g.id).toMatchObject({
      shape: "glow",
      sparks: 0,
      plumeM: 0,
      sideM: 0,
      pool: { power: 0 },
    });
    expect(feel.flash.gap ?? feel.flash.accent).toBeUndefined();
    expect(feel.flash.sizeM).toBeLessThan(plain.flash.sizeM / 2);
    expect(feel.flash.lifeS).toBeLessThan(plain.flash.lifeS);
    expect(feel.smoke.wisps).toBeGreaterThan(0);
    expect(feel.projectile.pool.power).toBe(0);
    if (g.id.startsWith("unique-"))
      expect(feel.impact, g.id).toEqual(plain.impact);
  }
});

it("gets hot in steady fire well before the magazine is empty, never from one shot", () => {
  for (const g of FACTION_UNIQUES) {
    const { capacity, shotCost, cooldownMs } = LAB_WEAPONS[g.id]!;
    const { perShot, coolS, showAt, vent } = weaponFeel(
      weaponFeelId(crewItem(g.id), g.id),
    ).heat;
    expect(vent!.puffs).toBeGreaterThanOrEqual(1);
    expect(vent!.puffs).toBeLessThanOrEqual(6);
    let heat = perShot,
      shots = 1;
    expect(heat, g.id).toBeLessThan(showAt);
    while (heat <= showAt && shots < 200) {
      heat = Math.max(0, heat - cooldownMs / 1000 / coolS) + perShot;
      shots++;
    }
    expect(shots / Math.floor(capacity / shotCost), g.id).toBeLessThanOrEqual(
      2 / 3,
    );
  }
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

it("keeps the flash away from the violet that means stunned", () => {
  const hue = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const turn = Math.atan2(Math.sqrt(3) * (g! - b!), 2 * r! - g! - b!);
    return (turn * 180) / Math.PI;
  };
  for (const g of FACTION_UNIQUES) {
    if (!g.flashAccent) continue;
    const apart = Math.abs(hue(g.flashAccent) - hue(SHOCK_COLOR));
    expect(Math.min(apart, 360 - apart), g.id).toBeGreaterThan(28);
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
    expect(crewItem(id).fxProfile).toBe(g.fxProfile);
  });

  it("ships the pinned models with clips, muzzle, vent and keyed lamps, and an icon at its bag shape", () => {
    const entry = study(id);
    expect(entry.ownColours).toBe(true);
    for (const file of Object.values(entry.files)) {
      const url = crewStudyUrl(file.file);
      expect(url).toContain(FACTION_UNIQUE_CATALOG.revision);
      expect(createHash("sha256").update(asset(url)).digest("hex")).toBe(
        (file as PinnedStudyFile).sha256,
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
