import { hostedStation } from "@sidereal/sim/station-structure";
import { stationGlassLookup } from "@sidereal/sim/breakable-glass";
import { describe, expect, it } from "vitest";
import { stationGlassOf } from "./breakable";
import { damageOf, type Impact } from "./from-server";

const station = hostedStation({
    stationId: "k",
    planId: "keystone",
    planRevision: 3,
  })!,
  panes = [...stationGlassLookup(station).byId.values()],
  of = (id: string) => stationGlassOf(station, "k", id),
  hitsOf = (hits: Partial<Impact>[]) =>
    damageOf(
      [
        {
          ...{ id: "r", shipId: "k", deckId: "d", marks: [] },
          panes: hits.map((hit) => ({
            ...{ targetId: "", kind: "glass", weaponId: "", atMs: 5 },
            ...{ x: 0, y: 0, z: 0, nx: 0, ny: -1, nz: 0, hits: 1 },
            ...{ expiresMs: 0, ...hit },
          })),
        },
      ],
      {
        floorOf: (_, deckId) =>
          deckId ? station.decks.get(2)!.elevationM : undefined,
        paneOf: (_, id) => of(id),
      },
    );

describe("the common list of glass that breaks", () => {
  it("has a picture for every pane that the rules know", () => {
    const rest = panes.filter(({ use }) => use !== "window");
    expect(rest.length).toBeGreaterThan(300);
    expect(rest.filter(({ id }) => !of(id)).map(({ id }) => id)).toEqual([]);
    for (const { id, a, b, deck } of rest) {
      const { half, middle, way } = of(id)!,
        [x, y] = [middle[0] - way[0] * half, -middle[2] + way[1] * half];
      expect(2 * half, id).toBeCloseTo(Math.hypot(b[0] - a[0], b[1] - a[1]), 1);
      expect(Math.hypot(x - a[0], y - a[1]), id).toBeLessThan(0.12);
      expect(Math.abs(middle[1] - station.decks.get(deck)!.elevationM)).toBe(0);
    }
  });

  it("puts the star of a leaning screen where the shot met it, and lets only a broken one fall", () => {
    const id = "screen:page:ship-hall",
      { a, b, low, high, leanDeg } = panes.find((p) => p.id === id)!,
      // A quarter from its left edge, three quarters up: behind its lower edge by the lean.
      back = (high - low) * 0.75 * Math.tan((leanDeg! * Math.PI) / 180),
      hit = {
        targetId: id,
        ...{ x: a[0] + (b[0] - a[0]) * 0.25, y: a[1] + back },
        z: low + (high - low) * 0.75,
      };
    const { screens, panes: loose, marks } = hitsOf([{ ...hit, hits: 2 }]);
    expect(loose).toEqual([]);
    expect(marks).toEqual([]);
    const { stage, u, v } = screens.get("page:ship-hall")!;
    expect(stage).toBe(2);
    expect(u).toBeCloseTo(0.25, 2);
    expect(v).toBeCloseTo(0.25, 2);
    expect(hitsOf([{ ...hit, hits: 3 }]).panes).toMatchObject([
      { id, stage: "broken", from: 1 },
    ]);
  });
});
