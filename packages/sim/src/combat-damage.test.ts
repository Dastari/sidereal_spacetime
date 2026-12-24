import { describe, expect, it } from "vitest";
import {
  ARMOR_SLOT_WEIGHTS,
  shieldSectorOf,
  shieldResponse,
  handheldShieldDamageKind,
  armorRatingForDefinition,
  availabilityLoss,
  calibreBallisticsForWeapon,
  castCharacterBeam,
  prefabPowerFactor,
  catalogDamageStates,
  characterArmorMitigation,
  CHARACTER_MAX_HEALTH,
  componentDamageState,
  componentHitDamage,
  conditionOf,
  freshVitals,
  healCharacter,
  hitCharacter,
  MAX_CHARACTER_ARMOR_MITIGATION,
  mitigateCharacterDamage,
  REGEN_DELAY_MICROS,
  RESPAWN_MICROS,
  respawnDue,
  respawnedVitals,
  settledVitals,
} from "./combat-damage";
import {
  ARSENAL_PARTS,
  ARSENAL_WEARABLES,
} from "@sidereal/content/crew-arsenal";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { GUN_ITEMS } from "@sidereal/content/gun-items";
import {
  STARTER_CLOTHING,
  STUDY_CLOTHING,
  STUDY_RP_WEARABLES,
} from "@sidereal/content/crew-study-equipment";
import { every } from "@sidereal/content/test-every";

const S = 1_000_000n;

describe("character health", () => {
  it("takes damage, dies at zero and takes no more while dead", () => {
    let v = freshVitals(0n);
    const first = hitCharacter(v, 40, S);
    expect(first).toMatchObject({ applied: 40, killed: false });
    expect(first.vitals.health).toBe(60);
    v = first.vitals;
    const last = hitCharacter(v, 90, 2n * S);
    expect(last).toMatchObject({ applied: 60, killed: true });
    expect(last.vitals).toMatchObject({
      health: 0,
      state: "dead",
      downedUntilMicros: 2n * S + RESPAWN_MICROS,
    });
    const again = hitCharacter(last.vitals, 50, 3n * S);
    expect(again).toMatchObject({ applied: 0, killed: false });
    expect(again.vitals.health).toBe(0);
  });
  it("stays dead (no regeneration or recovery) until the respawn time, then respawns at full health", () => {
    const dead = hitCharacter(freshVitals(0n), 500, S).vitals;
    const late = settledVitals(dead, S + 1000n * S);
    expect(late).toMatchObject({ state: "dead", health: 0 });
    expect(respawnDue(dead, S + RESPAWN_MICROS - 1n)).toBe(false);
    expect(respawnDue(dead, S + RESPAWN_MICROS)).toBe(true);
    expect(respawnDue(freshVitals(0n), S + RESPAWN_MICROS)).toBe(false);
    const back = respawnedVitals(dead, S + RESPAWN_MICROS);
    expect(back).toMatchObject({
      state: "active",
      health: CHARACTER_MAX_HEALTH,
      downedUntilMicros: 0n,
      checkpointMicros: S + RESPAWN_MICROS,
    });
    // Respawning is idempotent and alive characters take hits normally again.
    expect(respawnedVitals(back, S + RESPAWN_MICROS)).toEqual(back);
    expect(hitCharacter(back, 10, S + RESPAWN_MICROS).applied).toBe(10);
  });
  it("reads rows stored by the earlier downed rule as dead", () => {
    expect(conditionOf("downed")).toBe("dead");
    expect(conditionOf("dead")).toBe("dead");
    expect(conditionOf("active")).toBe("active");
  });
  it("regenerates 2/s only after the damage delay", () => {
    const hurt = hitCharacter(freshVitals(0n), 60, S).vitals;
    expect(settledVitals(hurt, S + REGEN_DELAY_MICROS).health).toBe(40);
    expect(settledVitals(hurt, S + REGEN_DELAY_MICROS + 2n * S).health).toBe(
      44,
    );
    expect(settledVitals(hurt, S + 1000n * S).health).toBe(
      CHARACTER_MAX_HEALTH,
    );
  });
  it("never double counts regeneration across checkpoints", () => {
    const hit = hitCharacter(freshVitals(0n), 50, 0n).vitals;
    const a = settledVitals(hit, REGEN_DELAY_MICROS + 1n * S);
    const b = settledVitals(a, REGEN_DELAY_MICROS + 3n * S);
    expect(b.health).toBeCloseTo(
      settledVitals(hit, REGEN_DELAY_MICROS + 3n * S).health,
    );
    expect(b.health).toBeCloseTo(56);
  });
  it("rejects nonsense damage", () => {
    expect(() => hitCharacter(freshVitals(0n), -1, 0n)).toThrow();
    expect(() => hitCharacter(freshVitals(0n), NaN, 0n)).toThrow();
  });
  it("heals after settling regeneration, clamps at maxHealth, and rejects dead/full/non-positive", () => {
    const hurt = hitCharacter(freshVitals(0n), 70, S).vitals;
    // After delay + 2s regen -> 30 + 4 = 34, then +50 -> 84
    const first = healCharacter(hurt, 50, S + REGEN_DELAY_MICROS + 2n * S);
    expect(first.vitals.health).toBeCloseTo(84);
    expect(first.applied).toBeCloseTo(50);
    expect(first.vitals.checkpointMicros).toBe(S + REGEN_DELAY_MICROS + 2n * S);
    // Clamps at maxHealth
    const topped = healCharacter(
      first.vitals,
      50,
      S + REGEN_DELAY_MICROS + 2n * S,
    );
    expect(topped.vitals.health).toBe(CHARACTER_MAX_HEALTH);
    expect(topped.applied).toBeCloseTo(16);
    // Rejects already full, dead, and non-positive amounts
    expect(() =>
      healCharacter(topped.vitals, 10, S + REGEN_DELAY_MICROS + 2n * S),
    ).toThrow(/full/);
    const dead = hitCharacter(freshVitals(0n), 200, S).vitals;
    expect(() => healCharacter(dead, 50, 2n * S)).toThrow(/dead/);
    for (const amount of [0, -5, NaN, Infinity])
      expect(() => healCharacter(hurt, amount, 2n * S)).toThrow(/Invalid heal/);
  });
  it("every lab weapon deals positive damage", () => {
    for (const w of Object.values(LAB_WEAPONS))
      expect(w.damage).toBeGreaterThan(0);
  });
});

describe("component damage states", () => {
  const rules = catalogDamageStates("ship-components-v1@2");
  it("reads the catalogue table for every admitted revision", () => {
    expect(rules.map((r) => r.state)).toEqual([
      "pristine",
      "scuffed",
      "damaged",
      "destroyed",
    ]);
    expect(catalogDamageStates("ship-components-v1@1")).toEqual(rules);
    expect(() => catalogDamageStates("ship-components-v1@99")).toThrow();
  });
  it("maps hp fractions to states and performance", () => {
    expect(componentDamageState(80, 80, rules)).toEqual({
      state: "pristine",
      performance: 1,
    });
    expect(componentDamageState(50, 80, rules).state).toBe("scuffed");
    expect(componentDamageState(20, 80, rules)).toEqual({
      state: "damaged",
      performance: 0.5,
    });
    expect(componentDamageState(0.0001, 80, rules).state).toBe("damaged");
    expect(componentDamageState(0, 80, rules)).toEqual({
      state: "destroyed",
      performance: 0,
    });
  });
  it("applies armour as a flat per-hit reduction", () => {
    expect(componentHitDamage(15, 3)).toBe(12);
    expect(componentHitDamage(7, 8)).toBe(0);
    expect(() => componentHitDamage(-1, 0)).toThrow();
  });
  it("computes the multiplicative IFCS loss to reach a target availability", () => {
    expect(availabilityLoss(1, 0.5)).toBe(0.5);
    expect(availabilityLoss(0.5, 0)).toBe(1);
    expect(availabilityLoss(1, 1)).toBeUndefined();
    expect(availabilityLoss(0.5, 1)).toBeUndefined();
    expect(availabilityLoss(0, 0)).toBeUndefined();
  });
});

describe("power-fed fittings", () => {
  const wren = [
    { mountId: "reactor", generationKw: 700, activeKw: 5, fitted: false },
    { mountId: "main", generationKw: 0, activeKw: 400, fitted: true },
    { mountId: "rcs", generationKw: 0, activeKw: 20, fitted: true },
    { mountId: "core", generationKw: 0, activeKw: 0.5, fitted: true },
    { mountId: "life", generationKw: 0, activeKw: 8, fitted: false },
  ];
  it("keeps full supply while generation covers the fitted draw", () => {
    expect(prefabPowerFactor(wren, () => 1)).toBe(1);
  });
  it("browns out with a damaged reactor and cuts off with a destroyed one", () => {
    expect(
      prefabPowerFactor(wren, (id) => (id === "reactor" ? 0.5 : 1)),
    ).toBeCloseTo(350 / 420.5, 9);
    expect(prefabPowerFactor(wren, (id) => (id === "reactor" ? 0 : 1))).toBe(0);
  });
  it("does not limit ships without rated generation", () => {
    expect(prefabPowerFactor(wren.slice(1), () => 0)).toBe(1);
  });
});

describe("character beam targets", () => {
  it("hits the nearest body in front and never the shooter", () => {
    const hit = castCharacterBeam([0, 0], 0, 60, [
      { id: "self", x: 0, y: 0.1 },
      { id: "far", x: 0, y: 5 },
      { id: "near", x: 0.2, y: 3 },
      { id: "behind", x: 0, y: -2 },
      { id: "wide", x: 1, y: 2 },
    ]);
    expect(hit?.id).toBe("near");
    expect(hit!.distanceM).toBeCloseTo(3 - Math.sqrt(0.09 - 0.04), 6);
  });
  it("stops at the given distance (a wall in front)", () => {
    expect(
      castCharacterBeam([0, 0], Math.PI / 2, 2, [{ id: "a", x: 3, y: 0 }]),
    ).toBeUndefined();
    expect(
      castCharacterBeam([0, 0], Math.PI / 2, 4, [{ id: "a", x: 3, y: 0 }])
        ?.point,
    ).toEqual([2.7, 0]);
  });
});

describe("equipped armor combat mitigation", () => {
  const ARMOR_SLOTS = [
    "chest",
    "shoulders",
    "gloves",
    "belt",
    "legs",
    "boots",
  ] as const;

  it("returns zero mitigation for an unarmored character", () => {
    expect(characterArmorMitigation([])).toEqual({ mitigation: 0, pieces: 0 });
  });

  it("grants strictly zero mitigation for ordinary uniforms, clothing, RP wearables, backpacks and handhelds", () => {
    const nonArmor = [
      { definitionId: "wardrobe-uniform-command", equipmentSlot: "uniform" },
      { definitionId: "wardrobe-uniform-security", equipmentSlot: "uniform" },
      {
        definitionId: "wardrobe-study-clothing-civilian",
        equipmentSlot: "uniform",
      },
      { definitionId: "wardrobe-study-t0-chest", equipmentSlot: "chest" },
      {
        definitionId: "wardrobe-study-t0-shoulders",
        equipmentSlot: "shoulders",
      },
      {
        definitionId: "wardrobe-study-goggles_blue",
        equipmentSlot: "helmet",
      },
      {
        definitionId: "wardrobe-study-scarf_yellow",
        equipmentSlot: "neck",
      },
      ...["bow-gala", "neck-drifter", "scarf-layover", "shawl-homeport"].map(
        (id) => ({
          definitionId: `wardrobe-wear-${id}-superior`,
          equipmentSlot: "neck",
        }),
      ),
      { definitionId: "wardrobe-study-nurse-cap", equipmentSlot: "helmet" },
      { definitionId: "field-pack", equipmentSlot: "back" },
      { definitionId: "wardrobe-t1-back", equipmentSlot: "back" },
      { definitionId: "wardrobe-t2-back", equipmentSlot: "back" },
      { definitionId: "wardrobe-suit-pack", equipmentSlot: "back" },
      { definitionId: "compact-pistol", equipmentSlot: "hand" },
      { definitionId: "crew-pilot-chest", equipmentSlot: "chest" },
      { definitionId: "crew-captain-chest", equipmentSlot: "chest" },
      { definitionId: "crew-scientist-chest", equipmentSlot: "chest" },
      { definitionId: "crew-marine-visor", equipmentSlot: "visor" },
      { definitionId: "crew-security-back", equipmentSlot: "back" },
    ];
    for (const item of nonArmor) {
      expect(
        armorRatingForDefinition(item.definitionId, item.equipmentSlot),
      ).toBe(0);
    }
    expect(characterArmorMitigation(nonArmor)).toEqual({
      mitigation: 0,
      pieces: 0,
    });
    // Exhaustive contract guard: every STUDY_RP_WEARABLES, STUDY_CLOTHING and STARTER_CLOTHING item grants strictly 0.
    for (const w of [
      ...STUDY_RP_WEARABLES,
      ...STUDY_CLOTHING,
      ...STARTER_CLOTHING,
    ]) {
      expect(armorRatingForDefinition(`wardrobe-${w.id}`, w.slot)).toBe(0);
    }
  });

  it("scales strictly monotonically across T1 light, T2 standard and T3 heavy armor sets", () => {
    const t1 = characterArmorMitigation(
      ARMOR_SLOTS.map((slot) => ({
        definitionId: `wardrobe-t1-${slot}`,
        equipmentSlot: slot,
      })),
    );
    const t1WithHelmet = characterArmorMitigation([
      ...ARMOR_SLOTS.map((slot) => ({
        definitionId: `wardrobe-t1-${slot}`,
        equipmentSlot: slot,
      })),
      {
        definitionId: "wardrobe-study-eva-salvage-helmet",
        equipmentSlot: "helmet",
      },
    ]);
    const t2 = characterArmorMitigation(
      ARMOR_SLOTS.map((slot) => ({
        definitionId: `wardrobe-t2-${slot}`,
        equipmentSlot: slot,
      })),
    );
    const t3Body = characterArmorMitigation(
      ARMOR_SLOTS.map((slot) => ({
        definitionId: `crew-marine-${slot}`,
        equipmentSlot: slot,
      })),
    );
    const t3Full = characterArmorMitigation([
      ...ARMOR_SLOTS.map((slot) => ({
        definitionId: `crew-marine-${slot}`,
        equipmentSlot: slot,
      })),
      { definitionId: "crew-marine-helmet", equipmentSlot: "helmet" },
    ]);

    expect(t1).toEqual({ mitigation: 0.25, pieces: 6 });
    expect(t1WithHelmet).toEqual({ mitigation: 0.3, pieces: 7 });
    expect(t2).toEqual({ mitigation: 0.4375, pieces: 6 });
    expect(t3Body).toEqual({ mitigation: 0.575, pieces: 6 });
    expect(t3Full).toEqual({
      mitigation: MAX_CHARACTER_ARMOR_MITIGATION,
      pieces: 7,
    });

    expect(t1.mitigation).toBeGreaterThan(0);
    expect(t1.mitigation).toBeLessThan(t2.mitigation);
    expect(t2.mitigation).toBeLessThan(t3Body.mitigation);
    expect(t3Body.mitigation).toBeLessThanOrEqual(
      MAX_CHARACTER_ARMOR_MITIGATION,
    );
  });

  it("grants modest light protection for rated EVA pressure hardware and legacy armored archetypes", () => {
    expect(armorRatingForDefinition("wardrobe-suit-body", "uniform")).toBe(
      ARMOR_SLOT_WEIGHTS.chest * 0.5,
    );
    expect(armorRatingForDefinition("wardrobe-suit-helmet", "helmet")).toBe(
      ARMOR_SLOT_WEIGHTS.helmet * 0.5,
    );
    expect(armorRatingForDefinition("wardrobe-suit-pack", "back")).toBe(0);
    expect(
      armorRatingForDefinition("wardrobe-suit-boots", "boots"),
    ).toBeGreaterThan(0);
    expect(
      armorRatingForDefinition("wardrobe-study-eva-medic-chest", "chest"),
    ).toBe(ARMOR_SLOT_WEIGHTS.chest * 0.5);
    expect(
      armorRatingForDefinition("wardrobe-study-eva-marine-chest", "chest"),
    ).toBe(0.23);

    const security = characterArmorMitigation(
      ARMOR_SLOTS.map((slot) => ({
        definitionId: `crew-security-${slot}`,
        equipmentSlot: slot,
      })),
    );
    const recon = characterArmorMitigation(
      ARMOR_SLOTS.map((slot) => ({
        definitionId: `crew-recon-${slot}`,
        equipmentSlot: slot,
      })),
    );
    expect(recon.mitigation).toBe(0.25);
    expect(security.mitigation).toBe(0.4375);
    expect(
      armorRatingForDefinition("crew-legacy-armor-expedition-chest", "chest"),
    ).toBe(ARMOR_SLOT_WEIGHTS.chest);
  });

  it("enforces the strict 60% hard cap even when stacking heavy armor with an EVA pressure suit", () => {
    const stacked = characterArmorMitigation([
      ...ARMOR_SLOTS.map((slot) => ({
        definitionId: `crew-marine-${slot}`,
        equipmentSlot: slot,
      })),
      { definitionId: "crew-marine-helmet", equipmentSlot: "helmet" },
      { definitionId: "wardrobe-suit-body", equipmentSlot: "uniform" },
    ]);
    expect(stacked.mitigation).toBe(MAX_CHARACTER_ARMOR_MITIGATION);
    expect(stacked.pieces).toBe(8);
  });

  it("fails closed on empty/mismatched slots and deduplicates duplicate slot entries", () => {
    expect(armorRatingForDefinition("wardrobe-t2-chest", "")).toBe(0);
    expect(armorRatingForDefinition("wardrobe-t2-chest", "legs")).toBe(0);
    expect(armorRatingForDefinition("unknown-armor-id", "chest")).toBe(0);

    const looseAndWrong = characterArmorMitigation([
      { definitionId: "wardrobe-t2-chest", equipmentSlot: "" },
      { definitionId: "wardrobe-t2-chest", equipmentSlot: "legs" },
      { definitionId: "wardrobe-t2-legs", equipmentSlot: "chest" },
    ]);
    expect(looseAndWrong).toEqual({ mitigation: 0, pieces: 0 });

    const duplicateChest = characterArmorMitigation([
      { definitionId: "wardrobe-t2-chest", equipmentSlot: "chest" },
      { definitionId: "crew-marine-chest", equipmentSlot: "chest" },
      { definitionId: "wardrobe-t1-chest", equipmentSlot: "chest" },
    ]);
    expect(duplicateChest).toEqual({
      mitigation: armorRatingForDefinition("wardrobe-t2-chest", "chest"),
      pieces: 1,
    });
  });

  it("computes mitigated damage cleanly and guards invalid inputs", () => {
    expect(mitigateCharacterDamage(0, 0.4)).toBe(0);
    expect(mitigateCharacterDamage(20, 0)).toBe(20);
    expect(mitigateCharacterDamage(8.885714285714286, 0)).toBe(
      8.885714285714286,
    );
    expect(mitigateCharacterDamage(20, 0.25)).toBe(15);
    expect(mitigateCharacterDamage(15, 0.4375)).toBe(8.4375);
    // Clamps mitigation into [0, MAX_CHARACTER_ARMOR_MITIGATION].
    expect(mitigateCharacterDamage(20, 0.95)).toBe(8);
    expect(mitigateCharacterDamage(20, -0.5)).toBe(20);
    expect(mitigateCharacterDamage(20, Number.NaN)).toBe(20);
    expect(mitigateCharacterDamage(20, Number.POSITIVE_INFINITY)).toBe(20);
    // Rejects invalid rawDamage.
    expect(() => mitigateCharacterDamage(-1, 0.2)).toThrow(/Invalid damage/);
    expect(() => mitigateCharacterDamage(Number.NaN, 0.2)).toThrow(
      /Invalid damage/,
    );
    expect(() =>
      mitigateCharacterDamage(Number.POSITIVE_INFINITY, 0.2),
    ).toThrow(/Invalid damage/);
  });

  it("applies distinct fictional calibre penetration against equipped armour and ship components", () => {
    const heavyMitigation = 0.6;
    const raw = 100;
    const scatterPen =
      calibreBallisticsForWeapon("shotgun")!.characterArmorPenetration;
    const dartPen =
      calibreBallisticsForWeapon("pistol")!.characterArmorPenetration;
    const flechettePen =
      calibreBallisticsForWeapon("rifle")!.characterArmorPenetration;
    const penetratorPen =
      calibreBallisticsForWeapon("long-rifle")!.characterArmorPenetration;
    const railPen =
      calibreBallisticsForWeapon("rail-rifle")!.characterArmorPenetration;

    const dScatter = mitigateCharacterDamage(raw, heavyMitigation, scatterPen);
    const dDart = mitigateCharacterDamage(raw, heavyMitigation, dartPen);
    const dFlechette = mitigateCharacterDamage(
      raw,
      heavyMitigation,
      flechettePen,
    );
    const dPenetrator = mitigateCharacterDamage(
      raw,
      heavyMitigation,
      penetratorPen,
    );
    const dRail = mitigateCharacterDamage(raw, heavyMitigation, railPen);

    expect(dScatter).toBe(40);
    expect(dDart).toBe(46);
    expect(dFlechette).toBe(55);
    expect(dPenetrator).toBe(67);
    expect(dRail).toBe(79);

    // Component armour multiplier differentiates anti-armour calibres from scatter pellets
    expect(
      componentHitDamage(
        20,
        10,
        calibreBallisticsForWeapon("rail-rifle")!.componentArmorMultiplier,
      ),
    ).toBe(15);
    expect(
      componentHitDamage(
        20,
        10,
        calibreBallisticsForWeapon("shotgun")!.componentArmorMultiplier,
      ),
    ).toBe(8.5);
  });
});

describe("arsenal clothing and armour", () => {
  it("protects like today's crew set of its weight class, whatever the quality", () => {
    const reference = { light: "recon", medium: "security", heavy: "marine" };
    for (const w of ARSENAL_WEARABLES) {
      const { weight } = ARSENAL_PARTS[w.study.id];
      const expected =
        weight === "cloth" || w.slot === "uniform"
          ? 0
          : armorRatingForDefinition(
              `crew-${reference[weight]}-${w.slot}`,
              w.slot,
            );
      expect(armorRatingForDefinition(`wardrobe-${w.id}`, w.slot), w.id).toBe(
        expected,
      );
    }
    expect(
      armorRatingForDefinition("wardrobe-armor-chest-sapper-common", "chest"),
    ).toBe(0.23);
  });
});

describe("directional shields", () => {
  it("uses local octants with a continuous forward wrap", () => {
    for (let i = 0; i < 8; i++) {
      for (const jitter of [-0.38, 0.38]) {
        const a = (i * Math.PI) / 4 + jitter;
        expect(shieldSectorOf([-Math.sin(a), Math.cos(a)])).toBe(i);
      }
    }
  });
  it("every damage type separates shield loss from transmitted payload", () =>
    every(
      [
        ["ballistic", 25, 75],
        ["kinetic", 25, 75],
        ["physical", 15, 85],
        ["energy", 0, 150],
        ["thermal", 0, 150],
        ["plasma", 0, 125],
        ["explosive", 0, 80],
        ["distortion", 0, 200],
        ["emp", 0, 200],
      ] as const,
      (kind, physical, drained) => {
        expect(shieldResponse(100, kind, 500)).toMatchObject({
          physical,
          drained,
          disruptionMicros: 0n,
        });
      },
    ));
  it("spends only available charge and never converts interference into armour damage", () => {
    expect(shieldResponse(100, "energy", 30)).toMatchObject({
      physical: 80,
      drained: 30,
      absorbed: 20,
    });
    expect(shieldResponse(100, "ballistic", 20)).toMatchObject({
      physical: 80,
      drained: 20,
      absorbed: 20,
    });
    expect(shieldResponse(100, "distortion", 80)).toMatchObject({
      physical: 0,
      drained: 80,
      disruptionMicros: 4_000_000n,
    });
    expect(() => shieldResponse(NaN, "energy", 10)).toThrow();
  });

  it("maps every handheld energy, plasma, distortion and ballistic gun to its shield damage kind (#576)", () => {
    expect(handheldShieldDamageKind("beam-rifle")).toBe("energy");
    expect(handheldShieldDamageKind("stun-gun")).toBe("distortion");
    expect(handheldShieldDamageKind("compact-pistol")).toBe("physical");
    expect(handheldShieldDamageKind("legend-la8-halyard")).toBe("laser");
    expect(handheldShieldDamageKind("legend-lp4-proctor")).toBe("laser");
    expect(handheldShieldDamageKind("legend-pa21-mainstay")).toBe("plasma");
    expect(handheldShieldDamageKind("legend-pc17-vedette")).toBe("plasma");
    expect(handheldShieldDamageKind("legend-hr12-bailiff")).toBe("physical");

    // Every gun in GUN_ITEMS follows its authored fxProfile damage class.
    for (const gun of GUN_ITEMS) {
      const kind = handheldShieldDamageKind(gun.id);
      if (gun.fxProfile?.startsWith("laser."))
        expect(kind, gun.id).toBe("laser");
      else if (gun.fxProfile?.startsWith("plasma."))
        expect(kind, gun.id).toBe("plasma");
      else if (gun.fxProfile?.startsWith("ballistic."))
        expect(kind, gun.id).toBe("physical");
    }
  });
});
