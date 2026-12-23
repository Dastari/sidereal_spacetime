import { expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  ARSENAL_CATALOGUES,
  ARSENAL_KITS,
  ARSENAL_PARTS,
  arsenalMark,
  ARSENAL_WEARABLES,
  arsenalPackUrl,
} from "./crew-arsenal";
import {
  CREW_STUDY,
  crewStudyEquipment,
  crewStudyUrl,
  type PinnedStudyFile,
} from "./crew-study";
import { crewWardrobeItem, evaRating, evaSuitCheck } from "./crew-wardrobe";
import { GEAR_SETS } from "./gear-sets";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";

const worn = (set: string) =>
  ARSENAL_WEARABLES.filter((w) => w.set === set).map((w) => ({
    slot: w.slot,
    id: `wardrobe-${w.id}`,
  }));
/** Single pieces of a faction are rated with the set of their model. */
const single = (set: string) =>
  ARSENAL_WEARABLES.some((w) => w.set === set && w.ratedWith);
const sets = [...new Set(ARSENAL_WEARABLES.map((w) => w.set))];

it("ships every pack that a catalogue names, unchanged", () => {
  const seen = new Set<string>();
  for (const { parts } of ARSENAL_CATALOGUES)
    for (const [id, part] of Object.entries(parts)) {
      expect(seen.has(id), id).toBe(false);
      seen.add(id);
      for (const file of Object.values(part.files)) {
        const url = arsenalPackUrl(file.file)!;
        expect(crewStudyUrl(file.file)).toBe(url);
        const pack = readFileSync(
          new URL(
            "../../../assets/runtime" + url.slice("/assets".length),
            import.meta.url,
          ),
        );
        expect(createHash("sha256").update(pack).digest("hex")).toBe(
          (file as PinnedStudyFile).sha256,
        );
      }
    }
});

it("makes each part one wearable item that the game knows everywhere", () => {
  expect(new Set(ARSENAL_WEARABLES.map((w) => w.id)).size).toBe(
    Object.keys(ARSENAL_PARTS).length,
  );
  for (const w of ARSENAL_WEARABLES) {
    const id = `wardrobe-${w.id}`;
    const definition = INVENTORY_DEFINITIONS.find((d) => d.id === id)!;
    expect(definition.equipSlot, id).toBe(w.slot);
    expect(crewStudyEquipment(w.slot, id)).toEqual(w.study);
    const part = CREW_STUDY.parts[w.study.id];
    expect(part.slot).toBe(w.slot);
    expect(part.covers, id).toBeInstanceOf(Array);
    const { under } = ARSENAL_PARTS[w.study.id];
    if (under) expect(CREW_STUDY.parts[under].slot, id).toBe("uniform");
    expect(
      INVENTORY_PHYSICAL_DEFINITIONS.find((d) => d.id === `inventory:${id}`)
        ?.massKg,
    ).toBe(w.massKg);
  }
});

it("gives the four qualities of a piece the same weight and size", () => {
  for (const w of ARSENAL_WEARABLES) {
    // A bespoke set comes in one quality only.
    if (/^(epic|legendary)$/.test(ARSENAL_PARTS[w.study.id].quality)) continue;
    const plain = crewWardrobeItem(w.id.replace(/-[a-z]+$/, "-common"))!;
    expect([w.massKg, w.grid], w.id).toEqual([plain.massKg, plain.grid]);
  }
});

it("puts every scarf, shawl and bow in the neck slot, apart from the hat of its set", () => {
  const neckwear = ARSENAL_WEARABLES.filter((w) => w.slot === "neck");
  expect([
    ...new Set(neckwear.map((w) => w.id.replace(/-[a-z]+$/, ""))),
  ]).toEqual([
    "wear-bow-gala",
    "wear-neck-drifter",
    "wear-scarf-layover",
    "wear-shawl-homeport",
  ]);
  for (const w of neckwear) {
    expect(w.comparable, w.id).toBeUndefined();
    expect(evaRating(w.id), w.id).toBeUndefined();
  }
  expect(ARSENAL_KITS["arsenal-drifter-common"]).toEqual(
    expect.arrayContaining([
      "wardrobe-wear-hat-drifter-common",
      "wardrobe-wear-neck-drifter-common",
    ]),
  );
  for (const set of sets) {
    const slots = worn(set).map(({ slot }) => slot);
    expect(new Set(slots).size, set).toBe(slots.length);
  }
});

it("names the four shapes of a piece Mk 1 to Mk 4, and never by quality", () => {
  for (const [id, part] of Object.entries(ARSENAL_PARTS)) {
    const mark = arsenalMark(part);
    // Bespoke designs and what a faction issues come in one shape.
    expect(mark === undefined, id).toBe(
      /^(epic|legendary)$/.test(part.quality) || !!part.issue,
    );
    if (part.issue)
      expect(part.label, id).not.toMatch(/common|rare|superior|Mk/i);
    if (!mark) continue;
    expect(part.label.endsWith(` ${mark}`), id).toBe(true);
    expect(part.label, id).not.toMatch(/common|rare|superior/i);
  }
  const names = GEAR_SETS.map((set) => set.name);
  expect(names).toContain("Cordon Mk 3 set");
  expect(names.filter((n) => /(common|rare|superior)/i.test(n))).toEqual([]);
});

it("makes a set an EVA suit exactly when its helmet has a visor", () => {
  for (const set of sets.filter((set) => !single(set))) {
    const pieces = worn(set);
    const helmet = Object.values(ARSENAL_PARTS).find(
      (p) => p.set === set && p.slot === "helmet",
    );
    expect(evaSuitCheck(pieces).ready, set).toBe(!!helmet?.visor);
    if (!helmet?.visor)
      for (const { id } of pieces) expect(evaRating(id), id).toBeUndefined();
  }
  expect(evaSuitCheck(worn("cordon.common")).ready).toBe(true);
  expect(evaSuitCheck(worn("sapper.superior")).ready).toBe(true);
  expect(evaSuitCheck(worn("picket.superior")).ready).toBe(false);
});

it("offers each set as one kit, with the suit liner under armour", () => {
  expect(Object.keys(ARSENAL_KITS)).toHaveLength(sets.length);
  expect(ARSENAL_KITS["arsenal-cordon-rare"]).toHaveLength(9);
  expect(ARSENAL_KITS["arsenal-cordon-rare"]).toContain(
    "wardrobe-uniform-liner-rare",
  );
  expect(ARSENAL_KITS["arsenal-garrison-rare"]).toHaveLength(9);
});

it("holds the 24 bespoke sets, each of eight pieces", () => {
  const bespoke = Object.values(ARSENAL_PARTS).filter(
    (p) => /^(epic|legendary)$/.test(p.quality) && !p.issue,
  );
  const bySet = new Map(
    [...new Set(bespoke.map((p) => p.set))].map((set) => [
      set,
      bespoke.filter((p) => p.set === set),
    ]),
  );
  expect(bySet.size).toBe(24);
  for (const [set, pieces] of bySet) {
    expect(new Set(pieces.map((p) => p.slot)).size, set).toBe(8);
    expect(new Set(pieces.map((p) => p.weight)).size, set).toBe(1);
    expect(ARSENAL_KITS[`arsenal-${set.replaceAll(".", "-")}`]).toHaveLength(8);
    for (const piece of pieces) {
      expect(piece.ownGlow, piece.label).toBe(true);
      if (piece.under) expect(CREW_STUDY.parts[piece.under]).toBeDefined();
    }
  }
  // Goggles, a lantern hat and a shako seal nothing.
  const open = [...bySet.keys()].filter(
    (set) => !evaSuitCheck(worn(set)).ready,
  );
  expect(open.sort()).toEqual([
    "epic.lamplighter",
    "epic.ridgeline",
    "legend.calliope",
  ]);
});

it.each([
  [
    "security",
    [
      "security.uniform",
      "security.checkpoint",
      "security.suit",
      "security.riot",
    ],
  ],
  ["covert", ["covert.plain", "covert.light", "covert.heavy"]],
])(
  "dresses the %s faction in released pieces, with the same protection",
  (faction, sets) => {
    const issued = Object.entries(ARSENAL_PARTS).filter(
      ([, p]) => p.issue === faction,
    );
    expect([...new Set(issued.map(([, p]) => p.set))]).toEqual(sets);
    for (const [id, part] of issued) {
      const base =
        ARSENAL_PARTS[id.slice(0, id.lastIndexOf(".")) + ".uncommon"];
      expect(id.endsWith("." + faction)).toBe(true);
      expect(part.files).toBe(base.files);
      expect([part.weight, part.visor, part.covers]).toEqual([
        base.weight,
        base.visor,
        base.covers,
      ]);
      expect(Object.keys(part.palette)).toEqual(Object.keys(base.palette));
      for (const colour of Object.values(part.palette))
        expect(colour, id).toMatch(/^#[0-9a-f]{6}$/);
      if (part.under) expect(ARSENAL_PARTS[part.under], id).toBeDefined();
      // A checkered band on a cap or helmet belongs to real police forces.
      if (part.slot === "helmet") expect(part.check, id).toBeUndefined();
    }
    expect(ARSENAL_PARTS[`wear.chest.garrison.${faction}`].under).toBe(
      `uniform.garrison.${faction}`,
    );
  },
);

it("names covert gear by its colour only, without lamps or a pattern", () => {
  for (const part of Object.values(ARSENAL_PARTS))
    if (part.issue === "covert") {
      expect(part.label).toMatch(/^Carbon /);
      expect(part.family).toMatch(/^carbon /);
      expect(part.check).toBeUndefined();
      expect(part.palette.emit ?? "#0b0c0f").toBe("#0b0c0f");
    }
});

it("holds one Unique for each of the ten factions, as safe as its model", () => {
  const { parts } = ARSENAL_CATALOGUES.find(
    (c) => c.revision === "arsenal-signature-r001",
  )!;
  expect(Object.keys(parts).sort()).toEqual([
    "unique.aegis.helmet",
    "unique.aurelian.helmet",
    "unique.corsair.shoulders",
    "unique.crystalline.back",
    "unique.federation.back",
    "unique.helix.chest",
    "unique.industrial.back",
    "unique.riftjack.shoulders",
    "unique.umbra.shoulders",
    "unique.verdant.back",
  ]);
  for (const [id, part] of Object.entries(parts)) {
    expect(part.quality, id).toBe("epic");
    // A piece of its model's set in the same slot and weight class.
    const [like] = Object.entries(ARSENAL_PARTS).find(
      ([, p]) => p.set === part.ratedWith && p.slot === part.slot,
    )!;
    expect(ARSENAL_PARTS[like].weight, id).toBe(part.weight);
    const item = (p: string) => "wardrobe-" + p.replaceAll(".", "-");
    expect(evaRating(item(id)), id).toEqual(evaRating(item(like)));
    const base = ARSENAL_PARTS[part.modelOf!];
    if (!base) continue;
    expect(part.files).toBe(base.files);
    expect(Object.keys(part.palette).sort(), id).toEqual(
      Object.keys(base.palette).sort(),
    );
  }
});
