import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { hostedStation } from "@sidereal/sim/station-structure";
import { stationGlassLookup } from "@sidereal/sim/breakable-glass";
import { describe, expect, it } from "vitest";
import { createStationVessel } from "../station/vessel";
import { stationGlassOf } from "./breakable";
import { damageOf, type Impact } from "./from-server";
import {
  createBreakingPanes,
  paneHoles,
  PANES_DRAWN,
  PANES_LOOSE,
  type PaneNow,
} from "./panes";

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

  it("cuts the hole of a door, a stair or a lift out of the glass that hangs with them", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      root = new TransformNode("station", scene),
      vessel = createStationVessel(scene, root, {
        ...{ id: "k", planId: "keystone", planRevision: 3 },
        factionId: "concord",
      }),
      clear = new PBRMaterial("glass", scene),
      [side, wall] = ["side", "wall"].map((name) => CreateBox(name, {}, scene));
    clear.alpha = 0.3;
    side!.material = clear;
    wall!.material = new PBRMaterial("paint", scene);
    side!.parent = wall!.parent = scene.getTransformNodeByName(
      "station ways deck 2",
    )!;
    const { middle, half } = of(panes.find(({ use }) => use === "lift")!.id)!,
      near = vessel.meshesNear(middle, half);
    expect(near).toContain(side);
    expect(near).not.toContain(wall);
    engine.dispose();
  });

  it("opens every part of bent glass, and keeps no more panes than there are places for their holes", () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      node = new TransformNode("station", scene),
      loose = createBreakingPanes(scene, { most: 20 }),
      bent = panes.find(({ faces }) => faces?.length)!,
      now = (id: string, atMs: number): PaneNow => ({
        ...{ ...of(id)!, atMs, stage: "broken" },
        ...{ hit: [0, 0.5], from: 1 },
      }),
      holes = () => [...loose.holes()].map(({ pane }) => pane.id),
      ids = (use: string) =>
        panes.filter((p) => p.use === use).map(({ id }) => id),
      rails = ids("rail").slice(0, PANES_DRAWN + 5);
    // The top of the case lies flat, and as far behind its front as it does in the model.
    const cut = paneHoles(of(bent.id)!);
    expect(cut).toHaveLength(bent.faces!.length);
    expect(cut.at(-1)!.cos).toBeCloseTo(0);
    expect(cut.at(-1)!.tall * 2).toBeCloseTo(bent.faces!.at(-1)!.back!, 1);
    // The screens broke last, and still take no place from the rails.
    const list = [
      ...rails.map((id, i) => now(id, 1000 + i)),
      ...ids("screen").map((id) => now(id, 5000)),
    ];
    const fill = (all: PaneNow[]) => {
      loose.show(all, () => node);
      for (let i = 0; i < 200; i++) loose.update(6000);
    };
    fill(list);
    expect(holes()).toHaveLength(PANES_DRAWN);
    expect(loose.meshes).toHaveLength(PANES_DRAWN + PANES_LOOSE);
    fill([now(bent.id, 7000), ...list]);
    expect(holes()).toHaveLength(PANES_DRAWN - cut.length + 1);
    // Another quality makes new pieces of the same panes: those that were swept away for the last dozen stay away.
    const swept = () =>
      loose.meshes.filter(
        (m) => m.subMeshes[0]!.indexCount < m.getTotalIndices(),
      ).length;
    loose.update(12_000);
    const [before, told] = [swept(), loose.holesRev];
    expect(before).toBeGreaterThan(30);
    loose.setMost(30);
    loose.update(12_000);
    expect(swept()).toBe(before);
    expect(loose.holesRev).toBeGreaterThan(told);
    engine.dispose();
  });
});
