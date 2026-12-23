import { expect, it } from "vitest";
import looks from "../../content/src/gun-looks.catalog.json";
import { GUN_SKIN_NAMES } from "@sidereal/content/gun-looks";
import { factionFinishes } from "./faction-finishes";

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

it("paints guns in the faction colours that ships and armour have", () => {
  for (const [id, paint] of Object.entries(looks.skins)) {
    const finish = factionFinishes.find((f) => f.id === id)!;
    expect(finish.name).toContain(
      GUN_SKIN_NAMES[id as keyof typeof GUN_SKIN_NAMES],
    );
    for (const [slot, hex] of Object.entries(paint)) {
      const near = Object.values(finish.dye).some((dye) =>
        rgb(dye).every((v, i) => Math.abs(v - rgb(hex)[i]!) <= 2),
      );
      expect(near, `${id} ${slot} ${hex}`).toBe(true);
    }
  }
});
