import { expect, it } from "vitest";
import { crewItem } from "@sidereal/content/crew-items";
import { crewStudyItem } from "@sidereal/content/crew-study";
import { FACTION_GUNS } from "@sidereal/content/faction-guns";
import {
  GUN_SKIN_NAMES,
  GUN_SKINS,
  withLook,
} from "@sidereal/content/gun-looks";
import { factionFinishes } from "./faction-finishes";

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

it("paints guns in the faction colours that ships and armour have", () => {
  for (const id of GUN_SKINS) {
    const finish = factionFinishes.find((f) => f.id === id)!;
    expect(finish.name).toContain(GUN_SKIN_NAMES[id]);
    const gun = crewItem(withLook(FACTION_GUNS[id].pistol, `3.${id}`));
    const { palette } = crewStudyItem(gun)!;
    for (const slot of [
      "suit_primary",
      "suit_secondary",
      "accent",
      "metal",
      "dark",
    ]) {
      const near = Object.values(finish.dye).some((dye) =>
        rgb(dye).every((v, i) => Math.abs(v - rgb(palette[slot]!)[i]!) <= 2),
      );
      expect(near, `${id} ${slot} ${palette[slot]}`).toBe(true);
    }
  }
});
