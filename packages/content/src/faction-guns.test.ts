import { describe, expect, it } from "vitest";
import {
  FACTION_GUNS,
  GUN_KINDS,
  gunCarriers,
  type GunFaction,
} from "./faction-guns";
import { UNIQUE_FACTIONS } from "./faction-uniques";
import {
  GUN_SKINS,
  gunLookKey,
  gunSkins,
  isGunLook,
  readGunLook,
  splitLook,
  withLook,
} from "./gun-looks";
import { LEGENDARY_GUNS } from "./legendary-guns";
import { MILITARY_GUNS } from "./military-guns";

const factions = Object.keys(FACTION_GUNS) as GunFaction[];
const kindOf = new Map(
  MILITARY_GUNS.map((g) => [g.id, g.fxProfile!.split(".")[1]]),
);

describe("faction guns", () => {
  it("gives each of the twelve factions one existing gun of all eight kinds", () => {
    expect(factions).toHaveLength(12);
    for (const faction of factions) {
      expect(Object.keys(FACTION_GUNS[faction])).toEqual([...GUN_KINDS]);
      for (const kind of GUN_KINDS)
        expect(
          kindOf.get(FACTION_GUNS[faction][kind]),
          `${faction} ${kind}`,
        ).toBe(kind);
    }
  });
  it("is the table the faction Uniques are made from", () => {
    expect(Object.keys(UNIQUE_FACTIONS).sort()).toEqual([...factions].sort());
    for (const faction of factions)
      expect(
        Object.keys(UNIQUE_FACTIONS[faction].guns)
          .map((gun) => `${gun}-ballistic`)
          .sort(),
        faction,
      ).toEqual(Object.values(FACTION_GUNS[faction]).sort());
  });
  it("uses every military gun, and no two factions carry the same set", () => {
    for (const { id } of MILITARY_GUNS)
      expect(gunCarriers(id), id).not.toHaveLength(0);
    expect(
      new Set(factions.map((f) => Object.values(FACTION_GUNS[f]).join())).size,
    ).toBe(12);
  });
});

describe("gun looks", () => {
  it("gives a gun the skins of the factions that carry it", () => {
    expect(gunSkins("escarp-ballistic")).toEqual(["federation", "aurelian"]);
    expect(gunSkins("bastion-ballistic")).toEqual([
      "helix",
      "verdant",
      "covert",
    ]);
    expect([...GUN_SKINS].sort()).toEqual([...factions].sort());
    for (const { id } of MILITARY_GUNS)
      expect(gunSkins(id), id).not.toHaveLength(0);
    for (const { id } of LEGENDARY_GUNS) expect(gunSkins(id)).toEqual([]);
  });
  it("accepts only marks and skins that exist for that gun", () => {
    const ok = (mark: number, skin: string, id = "escarp-ballistic") =>
      isGunLook(id, { mark, skin });
    expect(ok(0, "")).toBe(true);
    expect(ok(4, "aurelian")).toBe(true);
    expect(ok(5, "")).toBe(false);
    expect(ok(2, "riftjack")).toBe(false);
    expect(ok(2, "covert")).toBe(false);
    expect(ok(2, "covert", "traverse-ballistic")).toBe(true);
    expect(ok(2, "", "medkit")).toBe(false);
  });
  it("writes a look into the id of a drawn item and reads it back", () => {
    expect(gunLookKey({ mark: 0, skin: "" })).toBe("");
    expect(gunLookKey({ mark: 3, skin: "" })).toBe("");
    expect(gunLookKey({ mark: 0, skin: "helix" })).toBe("3.helix");
    const id = withLook("escarp-ballistic", gunLookKey({ mark: 2, skin: "" }));
    expect(id).toBe("escarp-ballistic~2.");
    expect(splitLook(id)).toEqual(["escarp-ballistic", "2."]);
    expect(readGunLook("2.")).toEqual({ mark: 2, skin: "" });
    expect(splitLook("medkit")).toEqual(["medkit"]);
  });
});
