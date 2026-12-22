import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { WEAPON_FEEL_IDS } from "@sidereal/content/weapon-feel";
import { weaponSoundProfile } from "./weapon-sound-profiles";
it("has a recorded shot for every firing look", () => {
  const bank = JSON.parse(
    readFileSync("apps/client/public/audio/weapons/r002/bank.json", "utf8"),
  );
  for (const id of WEAPON_FEEL_IDS)
    expect(bank[weaponSoundProfile(id).key], id).toBeTruthy();
});
