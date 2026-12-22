import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEAPON_FEEL,
  defineLegend,
  ENERGY_COLOR,
  flightSeconds,
  sampleLight,
  WEAPON_DAMAGE,
  WEAPON_FAMILIES,
  WEAPON_FEEL_IDS,
  weaponFeel,
  weaponFeelId,
} from "./weapon-feel";
import { CREW_ITEM_CATALOG } from "./crew-items";

describe("weapon feel profiles", () => {
  it("covers every damage type and family with finite, sane numbers", () => {
    const numbers = (value: unknown, path: string): void => {
      if (typeof value === "number")
        expect(Number.isFinite(value) && value >= 0, path).toBe(true);
      else if (value && typeof value === "object")
        for (const [k, v] of Object.entries(value)) numbers(v, `${path}.${k}`);
    };
    for (const damage of WEAPON_DAMAGE)
      for (const family of WEAPON_FAMILIES) {
        const id = `${damage}.${family}`;
        expect(WEAPON_FEEL_IDS).toContain(id);
        const feel = weaponFeel(id);
        expect(feel).toMatchObject({ id, damage, family });
        expect(feel.color).toMatch(/^#[0-9a-f]{6}$/);
        numbers(feel, id);
      }
  });

  it("fixes energy colour by damage type; only a legend brings its own", () => {
    for (const damage of WEAPON_DAMAGE)
      for (const family of WEAPON_FAMILIES)
        expect(weaponFeel(`${damage}.${family}`).color).toBe(
          ENERGY_COLOR[damage],
        );
    const over = { color: "#ffd75a" };
    expect(defineLegend("legend.x", { base: "plasma.smg", over }).color).toBe(
      over.color,
    );
  });

  it("falls back for ids it does not know instead of failing", () => {
    expect(weaponFeel("plasma.harpoon").id).toBe("plasma.assault-rifle");
    expect(weaponFeel("legend.not-shipped-yet").id).toBe(DEFAULT_WEAPON_FEEL);
    expect(weaponFeel(undefined).id).toBe(DEFAULT_WEAPON_FEEL);
    expect(weaponFeel("").id).toBe(DEFAULT_WEAPON_FEEL);
  });

  it("names a profile for each gun of today and none for tools and arcs", () => {
    for (const id of ["pistol", "smg", "rifle", "shotgun", "beam-rifle"])
      expect(weaponFeelId({ id })).toBeDefined();
    for (const id of ["stun-gun", "baton", "grenade", "wrench", "medgun"])
      expect(weaponFeelId({ id })).toBeUndefined();
    // One model, several weapons: the definition decides. The art's own profile wins over both.
    expect(weaponFeelId({ id: "rifle" }, "long-rifle")).toBe(
      "ballistic.sniper-rifle",
    );
    expect(
      weaponFeelId({ id: "rifle", fxProfile: "legend.x" }, "long-rifle"),
    ).toBe("legend.x");
    expect(CREW_ITEM_CATALOG).toBeDefined();
  });

  it("lets a legend change any part and keep the rest", () => {
    const base = weaponFeel("laser.sniper-rifle");
    const legend = defineLegend("legend.test", {
      base: base.id,
      over: {
        color: "#ff2244",
        light: {
          idle: [
            [0, 0.6],
            [1.4, 1.2],
            [2.8, 0.6],
          ],
        },
        clips: { idle: "orbit" },
        projectile: { widthM: 0.2 },
      },
    });
    expect(legend.id).toBe("legend.test");
    expect(legend.projectile.widthM).toBe(0.2);
    expect(legend.projectile.kind).toBe(base.projectile.kind);
    expect(legend.light.shot).toEqual(base.light.shot);
    expect(legend.clips).toEqual({ ...base.clips, idle: "orbit" });
    expect(base.projectile.widthM).not.toBe(0.2);
  });

  it("never shows a hit late: flight is capped at any distance", () => {
    for (const id of WEAPON_FEEL_IDS) {
      const p = weaponFeel(id).projectile;
      for (const metres of [0, 1, 8, 30, 400])
        expect(flightSeconds(p, metres), id).toBeLessThanOrEqual(0.17);
    }
  });

  it("samples light keys and rests at the last one", () => {
    const keys = [
      [0, 3],
      [0.1, 1],
    ] as const;
    expect(sampleLight(keys, 0)).toBe(3);
    expect(sampleLight(keys, 0.05)).toBeCloseTo(2);
    expect(sampleLight(keys, 9)).toBe(1);
    expect(sampleLight([], 1)).toBe(1);
  });
});
