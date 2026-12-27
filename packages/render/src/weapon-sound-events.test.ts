import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CREW_ITEMS } from "@sidereal/content/crew-items";
import { gunItem } from "@sidereal/content/gun-items";
import {
  WEAPON_FEEL_IDS,
  weaponFeel,
  weaponFeelId,
} from "@sidereal/content/weapon-feel";
import { weaponCalibre } from "@sidereal/content/weapon-ammunition";
import { WEAPON_SOUNDS, weaponSound } from "@sidereal/content/weapon-sound";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import {
  soundProfile,
  weaponClips,
  weaponProfileOf,
  weaponSoundProfile,
} from "./weapon-sound-profiles";
import { every } from "@sidereal/content/test-every";

const bank: Record<string, { count: number }> = Object.assign(
  {},
  ...["r002", "r003"].map((rev) =>
    JSON.parse(
      readFileSync(`apps/client/public/audio/weapons/${rev}/bank.json`, "utf8"),
    ),
  ),
);
const recorded = (profile: string, id: string) => {
  for (const clip of weaponClips(profile))
    expect(bank[clip]?.count, `${id}: ${clip}`).toBeGreaterThan(1);
};

it("has a recorded shot for every firing look", () => {
  for (const id of WEAPON_FEEL_IDS)
    expect(bank[weaponSoundProfile(id).key], id).toBeTruthy();
});

it("names a sound for every released weapon, and for nothing else", () => {
  expect(Object.keys(WEAPON_SOUNDS).sort()).toEqual(
    Object.keys(LAB_WEAPONS).sort(),
  );
});

it("fires, reloads, clicks empty and is handled with fitting recordings, for every weapon", () =>
  every(Object.keys(LAB_WEAPONS), (id) => {
    const own = weaponSound(id);
    // No row would mean a guess from the name.
    expect(own, id).toBeTruthy();
    const profile = weaponProfileOf(id);
    const { key, damage, family, cylinder } = weaponSoundProfile(profile);
    const effect = weaponCalibre(id)!.effectKind;
    // A Unique gun borrows the ammunition of a class, and may fire something else to the eye and ear.
    const legend = /^(legend|unique)-/.test(id) ? gunItem(id) : undefined;
    expect(damage, effect).toBe(
      legend
        ? (legend.fxProfile ?? "laser").split(".")[0]
        : effect === "energy-beam"
          ? "laser"
          : /rail|arc/.test(effect)
            ? "plasma"
            : "ballistic",
    );
    if (legend?.silenced) expect(own!.suppressed).toBe(true);
    if (id === "legend-house-edge" || id === "legend-double-feature")
      expect(key).toBe(id.replace("legend-", "legend."));
    else if (!own!.suppressed) expect(key).toBe(`${damage}.${family}`);
    expect(key.startsWith("quiet.")).toBe(!!own!.suppressed);
    // Look and sound agree on the class, also when the look is the weapon's own.
    const item = CREW_ITEMS.find((i) => i.id === id) ?? { id };
    const look = weaponFeelId(item, id);
    if (look) {
      const feel = weaponFeel(look);
      expect(`${feel.damage}.${feel.family}`).toBe(own!.profile);
    }
    if (own!.reload) {
      const { out, in: home, ready } = own!.reload;
      expect(out).toBeLessThan(home);
      expect(home).toBeLessThan(ready);
      expect(ready * 1000).toBeLessThanOrEqual(LAB_WEAPONS[id].reloadMs!);
    }
    if (cylinder) expect(damage).toBe("ballistic");
    recorded(profile, id);
  }));

it("gives every suppressed weapon its own quiet shot", () =>
  every(
    [
      "pistol",
      "heavy-pistol",
      "smg",
      "carbine",
      "assault-rifle",
      "sniper-rifle",
      "shotgun",
      "heavy-gun",
    ] as const,
    (family) => {
      const loud = soundProfile({ profile: `ballistic.${family}` });
      const profile = soundProfile({
        profile: `ballistic.${family}`,
        suppressed: true,
        cylinder: true,
      });
      expect(weaponSoundProfile(profile)).toMatchObject({
        family,
        cylinder: true,
      });
      expect(weaponSoundProfile(profile).key).toMatch(/^quiet\./);
      expect(weaponSoundProfile(loud).key).toBe(loud);
      recorded(profile, family);
    },
  ));
