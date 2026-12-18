import { describe, it, expect } from "vitest";
import { evaTethersForScene } from "./eva-tether-scene";
const frame = {
  id: "wren",
  x: 1e10,
  y: -1e10,
  heading: Math.PI / 2,
  omega: 0,
  vx: 0,
  vy: 0,
};
const local = {
  systemId: "home",
  sourceCharacterId: "A",
  targetKind: "ship_anchor",
  targetId: frame.id,
  mode: "slack",
  revision: 1n,
  anchorLocalX: 2,
  anchorLocalY: 3,
  maxLengthM: 20,
};
const remote = { ...local, targetId: "other" };
describe("EVA links in deck coordinates", () => {
  it("keeps the newest source link once without reading unrelated ship poses", () => {
    const links = evaTethersForScene(
      frame,
      "home",
      [local],
      [{ ...local, revision: 2n, mode: "reel_in" }],
      {
        [Symbol.iterator]() {
          throw Error("unneeded");
        },
      },
    );
    expect(links).toMatchObject([
      { mode: "reel_in", anchor: { localX: 2, localY: 3 } },
    ]);
  });
  it("projects a second rotating hull to the current ship", () => {
    const result = evaTethersForScene(
      frame,
      "home",
      [remote],
      [],
      [
        {
          ...frame,
          x: frame.x + 10,
          y: frame.y + 4,
          heading: Math.PI,
          shipId: "other",
          systemId: "home",
        },
      ],
    );
    expect(result[0].anchor?.localX).toBeCloseTo(1);
    expect(result[0].anchor?.localY).toBeCloseTo(-8);
  });
  it("drops unknown, hidden or cross-system endpoints and preserves body identities", () => {
    const rescue = {
      ...local,
      sourceCharacterId: "B",
      targetKind: "eva_body",
      targetId: "C",
    };
    const rows = [
      remote,
      rescue,
      { ...local, systemId: "away", sourceCharacterId: "D" },
      { ...local, sourceCharacterId: "E", targetKind: "unknown" },
    ];
    for (const motions of [
      [],
      [{ ...frame, systemId: "away", shipId: "other" }],
    ]) {
      expect(evaTethersForScene(frame, "home", rows, [], motions)).toEqual([
        {
          sourceCharacterId: "B",
          targetKind: "eva_body",
          targetId: "C",
          mode: "slack",
          maxLengthM: 20,
        },
      ]);
    }
  });
});
