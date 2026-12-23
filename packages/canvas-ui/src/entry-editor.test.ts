import { expect, it } from "vitest";
import { characterNameProblem } from "./character-name";
import {
  hairStyleName,
  OUTFIT_SCHEMES,
  PAINT_CHANNELS,
  randomLook,
} from "./entry-editor";
import { CHARACTER_HAIR_STYLES } from "@sidereal/content/character-components";
import { resolveCrewAppearance } from "@sidereal/render/crew/appearance";

it("explains names the server would refuse", () => {
  expect(characterNameProblem(" A ")).toMatch("2 to 40");
  expect(characterNameProblem("x".repeat(41))).toMatch("2 to 40");
  expect(characterNameProblem("Mara", ["mara "])).toMatch("already");
  expect(characterNameProblem("  Mara Venn ", ["Mara"])).toBe("");
});

it("only makes random looks that the game accepts, small enough to save", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const seen = new Set<string>();
  for (let i = 0; i < 300; i++) {
    const look = randomLook(random);
    const json = JSON.stringify(look);
    seen.add(json);
    expect(json.length).toBeLessThan(2048);
    expect(look.faceVariant).toMatch(
      look.bodyType === "female" ? /^f_/ : /^m_/,
    );
    if (look.bodyType === "female") expect(look.facialHair).toBe("none");
    for (const color of [look.skin, look.hair, look.eyes, look.suit])
      expect(color).toMatch(/^#[0-9a-f]{6}$/i);
    // Resolving replaces anything unknown, so an unchanged value was valid.
    expect(resolveCrewAppearance(look)).toMatchObject(look);
  }
  expect(seen.size).toBeGreaterThan(290);
  expect(() => randomLook(() => 1)).not.toThrow();
});

it("offers colour schemes that change paint only", () => {
  expect(OUTFIT_SCHEMES.length).toBeGreaterThan(1);
  const allowed = PAINT_CHANNELS.map(([key]) => key as string);
  for (const scheme of OUTFIT_SCHEMES)
    for (const key of Object.keys(scheme.paint)) expect(allowed).toContain(key);
});

it("names every hair style differently", () => {
  const names = CHARACTER_HAIR_STYLES.map(hairStyleName);
  expect(new Set(names).size).toBe(names.length);
});
