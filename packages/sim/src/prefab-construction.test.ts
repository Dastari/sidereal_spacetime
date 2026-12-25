import { describe, expect, it } from "vitest";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  WAYFARER_PLAN,
  prefabById,
} from "@sidereal/content/prefabs";
import { every } from "@sidereal/content/test-every";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compileConstruction,
  readConstructionDraft,
  PINNED_FLOOR_KIT,
} from "./construction-transactions";
import { WAYFARER_ACCESS_SOURCE } from "@sidereal/content/wayfarer-access-profile";
import { inside, stableStringify } from "./layout-geometry";
import { transformInterfacePoint } from "./tileset-fit";
import { compileLayout } from "./layout-compiler";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
  prefabLayout,
} from "./prefab-construction";
import { planConstructionInstance } from "./construction-instance";
import {
  canOccupyDeck,
  compileDeckCollision,
  resolveDeckCollision,
  sweepDeckCircle,
} from "./construction-collision";
import { prefabWalkRoute } from "./prefab-construction";
import { prefabFlightModel } from "./prefab-flight";
import { prefabPilotPose } from "./construction-pilot";
import { prefabConstructionObstacles } from "./prefab-deck-objects";
import {
  prefabOrigin,
  prefabStats,
  validateShipPrefab,
  validateShipPrefabDraft,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

const catalog = defaultPrefabComponentCatalog();

describe("prefab construction documents", () => {
  // Every plan compiles twice here, which is slow on a loaded CI machine.
  it(
    "publishes every ship through the construction compiler",
    () =>
      every([...PREFAB_SHIPS, ...SHIP_PLANS], (prefab) => {
        const doc = prefabConstructionDocument(prefab, catalog);
        const layout = compileLayout(doc.layout);
        const errors = layout.diagnostics.filter((d) => d.severity === "error");
        expect(
          errors.map((d) => `${d.code}:${d.ids?.join?.(",") ?? ""}`),
        ).toEqual([]);
        if (!prefab.authoredGameplay)
          expect(doc.layout.openings.length).toBeGreaterThan(0);
        // Authored source openings are exact convex prop/partition gaps, not grammar edges.
        const snapshot = compileConstruction(JSON.stringify(doc));
        expect(snapshot.readiness.geometry).toBe(true);
        // The same ship always gives the same document; one of each kind tells.
        if (prefab === PREFAB_SHIPS[0] || prefab === SHIP_PLANS[0])
          expect(
            readConstructionDraft(
              JSON.stringify(prefabConstructionDocument(prefab, catalog)),
            ).sha256,
          ).toBe(snapshot.sha256);
      }),
    180_000,
  );

  it("rejects a layout that drifts from the grammar derivation", () => {
    const doc = prefabConstructionDocument(PREFAB_SHIPS[0], catalog);
    doc.layout.partitions.pop();
    expect(() => readConstructionDraft(JSON.stringify(doc))).toThrow(
      /derivation/,
    );
  });

  it("qualifies six exact source-backed half strips without changing the generic kit", () => {
    const kitBefore = stableStringify(PINNED_FLOOR_KIT);
    const doc = prefabConstructionDocument(WAYFARER_ACCESS_SOURCE, catalog);
    const clips = doc.floors.filter((floor) => floor.nativeSupportClip);
    expect(clips).toHaveLength(6);
    for (const floor of clips) {
      const backing = PINNED_FLOOR_KIT.parts.find(
        (part) => part.id === floor.partId,
      )!;
      const polygon = backing.footprint.map((p) =>
        transformInterfacePoint(p, floor),
      );
      const tile = doc.layout.tiles.find((tile) => tile.id === floor.id)!;
      expect(tile.vertices.every((p) => inside(p, polygon))).toBe(true);
      const xs = tile.vertices.map((p) => p[0]),
        ys = tile.vertices.map((p) => p[1]);
      expect(
        (Math.max(...xs) - Math.min(...xs)) *
          (Math.max(...ys) - Math.min(...ys)),
      ).toBe(32 * 16);
    }
    expect(
      compileConstruction(JSON.stringify(doc)).readiness.nativeFloors,
    ).toBe(true);
    expect(stableStringify(PINNED_FLOOR_KIT)).toBe(kitBefore);
    expect(
      PINNED_FLOOR_KIT.parts.some((part) => part.id.includes("support")),
    ).toBe(false);
  });

  it("rejects every forgery of a native support clip", () =>
    every(
      [
        "no-prefab",
        "profile1",
        "spoofed-source",
        "arbitrary-floor",
        "missing-fragment",
        "outside-backing",
        "moved-backing",
        "arbitrary-clip",
      ],
      (kind) => {
        const doc = prefabConstructionDocument(WAYFARER_ACCESS_SOURCE, catalog);
        const clip = doc.floors.find((floor) => floor.nativeSupportClip)!;
        const tile = doc.layout.tiles.find((tile) => tile.id === clip.id)!;
        if (kind === "no-prefab") delete (doc as Partial<typeof doc>).prefab;
        else if (kind === "profile1")
          doc.prefab.document.authoredGameplay!.revision = 1;
        else if (kind === "spoofed-source")
          doc.prefab.document.description += " altered";
        else if (kind === "arbitrary-floor")
          doc.floors.find(
            (floor) => !floor.nativeSupportClip,
          )!.nativeSupportClip = { ...clip.nativeSupportClip! };
        else if (kind === "missing-fragment") delete clip.nativeSupportClip;
        else if (kind === "outside-backing")
          tile.vertices.forEach((p) => (p[0] += 64));
        else if (kind === "moved-backing") clip.origin[0] += 16;
        else Object.assign(clip.nativeSupportClip!, { width: 2 });
        // Internal derivation mode is not a bypass for untrusted support metadata.
        expect(() =>
          readConstructionDraft(JSON.stringify(doc), {
            prefabDerivation: true,
          }),
        ).toThrow(/support clip|support fragment/i);
      },
    ));

  it("rejects an invalid prefab and an unknown catalog revision", () => {
    const doc = prefabConstructionDocument(PREFAB_SHIPS[0], catalog);
    const bad = structuredClone(doc);
    bad.prefab.catalog = "ship-components-v0@0";
    expect(() => readConstructionDraft(JSON.stringify(bad))).toThrow(/catalog/);
    const broken = structuredClone(doc);
    broken.prefab.document.rooms = [];
    expect(() => readConstructionDraft(JSON.stringify(broken))).toThrow();
  });

  it("maps the prefab frame onto the layout frame (bow toward +y, port toward -x)", () => {
    const prefab = PREFAB_SHIPS[0];
    const layout = prefabLayout(prefab, catalog);
    const ys = layout.tiles.flatMap((t) => t.vertices.map((v) => v[1]));
    const xs = layout.tiles.flatMap((t) => t.vertices.map((v) => v[0]));
    // The bridge (fore) is at larger layout y than the engine room (aft).
    const bridge = layout.rooms.find((r) => r.type === "bridge")!;
    const engine = layout.rooms.find((r) => r.type === "engineering")!;
    expect(bridge.seed[1]).toBeGreaterThan(engine.seed[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(
      Math.max(...xs) - Math.min(...xs),
    );
  });
});

describe("prefab instances", () => {
  const uuid = (n: number) =>
    `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
  for (const id of [
    "fed.s.wren-plan",
    "rj.s.jackal",
    "au.s.lumen",
    "fed.m.crest",
  ])
    it(`${id} spawns a walkable instance whose document still admits`, () => {
      const prefab = PREFAB_SHIPS.find((p) => p.id === id)!;
      const snapshot = compileConstruction(
        JSON.stringify(prefabConstructionDocument(prefab, catalog)),
      );
      let n = 0;
      const plan = planConstructionInstance(
        snapshot,
        {
          blueprintRevisionId: `trusted-prefab:${id}`,
          expectedBlueprintSha256: snapshot.sha256,
          sourceDeckId: PREFAB_DECK_ID,
          bodyRadiusM: 0.3,
          bodyHeightM: 1.8,
          perimeterHalfWidthM: 0,
          partitionHalfWidthM: 0,
          objectCollisionBindings: [],
        },
        () => uuid(++n),
      );
      const json = JSON.stringify(plan.document);
      // The spawned (UUID-remapped) instance still re-derives from its grammar data.
      expect(() => readConstructionDraft(json)).not.toThrow();
      expect(() => compileConstruction(json)).not.toThrow();
      const tampered = JSON.parse(json);
      tampered.layout.partitions.pop();
      expect(() => readConstructionDraft(JSON.stringify(tampered))).toThrow();
      const frame = resolveDeckCollision(
        compileDeckCollision(plan.document.layout, plan.spawn.deckId, {
          shipId: plan.instanceId,
          perimeterHalfWidthM: 0,
          partitionHalfWidthM: 0,
        }),
        [],
      );
      expect(
        canOccupyDeck(
          frame,
          {
            shipId: plan.instanceId,
            deckId: plan.spawn.deckId,
            position: plan.spawn.positionM,
          },
          0.3,
        ),
      ).toBe(true);
      // Walk from the spawn to the pilot approach through door passages and sit down.
      const model = prefabFlightModel(prefab, catalog);
      const pose = prefabPilotPose(model.station!);
      let at: [number, number] = [
        plan.spawn.positionM[0],
        plan.spawn.positionM[1],
      ];
      for (const target of [
        ...prefabWalkRoute(prefab, catalog, at, pose.approach),
        [pose.position[0], pose.position[1]] as [number, number],
      ]) {
        const swept = sweepDeckCircle(
          frame,
          { shipId: plan.instanceId, deckId: plan.spawn.deckId, position: at },
          [target[0] - at[0], target[1] - at[1]],
          0.3,
        );
        expect(
          Math.hypot(
            swept.position[0] - target[0],
            swept.position[1] - target[1],
          ),
        ).toBeLessThan(1e-5);
        at = target;
      }
    });
});

function makeTwoDeckShip(): ShipPrefabDocumentV1 {
  const base = structuredClone(prefabById("fed.s.wren")!);
  const deck0Hull = base.volumes.find(
    (v) => v.kind === "hull" && v.deck === 0,
  )!;
  const deck0Rooms = base.rooms.filter((r) => r.deck === 0);
  const deck0Edges = base.edges.filter((e) => e.deck === 0);
  return {
    ...base,
    id: "test.s.twodeck",
    name: "Two Deck Test",
    // Keep roof mounts / mountTiles / skylights clear of the full-length upper deck.
    mounts: base.mounts.filter((m) => m.attach !== "top"),
    mountTiles: [],
    skylights: [],
    decks: [
      { index: 0, name: "Main deck" },
      { index: 1, name: "Upper deck" },
    ],
    volumes: [
      ...base.volumes,
      {
        ...structuredClone(deck0Hull),
        id: "hull-d2",
        deck: 1,
        spine: false,
        logo: false,
      },
    ],
    rooms: [
      ...base.rooms,
      ...deck0Rooms.map((r) => ({
        ...structuredClone(r),
        id: `${r.id}-d2`,
        deck: 1,
        type: r.type === "bridge" ? ("quarters" as const) : r.type,
      })),
    ],
    edges: [
      ...base.edges,
      ...deck0Edges
        .filter((e) => e.type !== "canopy")
        .map((e) => ({
          ...structuredClone(e),
          id: `${e.id}-d2`,
          deck: 1,
        })),
    ],
  };
}

describe("multi-deck prefab ship validation and compilation (#188)", () => {
  const uuid = (n: number) =>
    `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

  it("keeps decks.launch blocking launch validation while validating upper decks cleanly in draft mode", () => {
    const multi = makeTwoDeckShip();
    const launchCodes = validateShipPrefab(multi, catalog)
      .filter((i) => i.severity === "error")
      .map((i) => i.code);
    expect(launchCodes).toEqual(["decks.launch"]);

    const draftErrors = validateShipPrefabDraft(multi, catalog).filter(
      (i) => i.severity === "error",
    );
    expect(draftErrors).toEqual([]);

    const singleStats = prefabStats(prefabById("fed.s.wren")!, catalog);
    const multiStats = prefabStats(multi, catalog);
    expect(multiStats.deckAreaM2).toBeGreaterThan(singleStats.deckAreaM2);
    expect(multiStats.structureMassKg).toBeGreaterThan(
      singleStats.structureMassKg,
    );
  });

  it("rejects invalid multi-deck drafts (non-contiguous, floating deck, upper-deck room overlap, undeclared deck)", () => {
    const base = makeTwoDeckShip();

    const gapped = structuredClone(base);
    gapped.decks[1].index = 2;
    expect(
      validateShipPrefabDraft(gapped, catalog).map((i) => i.code),
    ).toContain("decks.contiguous");

    const floating = structuredClone(base);
    const upperVol = floating.volumes.find((v) => v.deck === 1)!;
    upperVol.tiles = upperVol.tiles.map((t) => ({ ...t, x: t.x + 25 }));
    expect(
      validateShipPrefabDraft(floating, catalog).map((i) => i.code),
    ).toContain("deck.unsupported");

    const overlapping = structuredClone(base);
    const upperRoom = overlapping.rooms.find((r) => r.deck === 1)!;
    overlapping.rooms.push({
      ...structuredClone(upperRoom),
      id: "overlap-d2",
      label: "Overlap",
    });
    expect(
      validateShipPrefabDraft(overlapping, catalog).map((i) => i.code),
    ).toContain("room.overlap");

    const badEdge = structuredClone(base);
    badEdge.edges.push({
      id: "orphan-edge",
      deck: 3,
      a: [0, 0],
      b: [2, 0],
      type: "door.standard",
    });
    expect(
      validateShipPrefabDraft(badEdge, catalog).map((i) => i.code),
    ).toContain("edge.deck");

    // Roof mount / mountTile / skylight clearance under upper deck is enforced.
    const wren = structuredClone(prefabById("fed.s.wren")!);
    const roofBlocked = structuredClone(base);
    roofBlocked.mounts = wren.mounts;
    roofBlocked.mountTiles = wren.mountTiles;
    roofBlocked.skylights = wren.skylights;
    const blockedCodes = validateShipPrefabDraft(roofBlocked, catalog).map(
      (i) => i.code,
    );
    expect(blockedCodes.some((c) => c.endsWith(".roof-blocked"))).toBe(true);

    // Origin stays anchored to deck 0 even when upper deck shifts asymmetrically.
    const shiftedUpper = structuredClone(base);
    const shiftedVol = shiftedUpper.volumes.find((v) => v.deck === 1)!;
    shiftedVol.tiles = shiftedVol.tiles.map((t) => ({ ...t, x: t.x + 2 }));
    expect(prefabOrigin(shiftedUpper)).toEqual(prefabOrigin(wren));
  });

  it("compiles, binds native floors, and spawns multi-deck instances with deck-isolated obstacles", () => {
    const multi = makeTwoDeckShip();
    const doc = prefabConstructionDocument(multi, catalog, {
      allowMultiDeck: true,
    });
    expect(
      doc.layout.decks.map((d) => [d.id, d.elevation, d.ceiling, d.roof]),
    ).toEqual([
      [PREFAB_DECK_ID, 0, 96, false],
      ["deck-1", 88, 88, true],
    ]);
    const deck1Floors = doc.floors.filter((f) => f.deckId === "deck-1");
    expect(deck1Floors.length).toBeGreaterThan(0);
    expect(deck1Floors.every((f) => f.origin[2] === 88)).toBe(true);

    const snapshot = compileConstruction(JSON.stringify(doc));
    expect(snapshot.readiness.geometry).toBe(true);
    expect(snapshot.readiness.nativeFloors).toBe(true);

    let n = 0;
    const plan = planConstructionInstance(
      snapshot,
      {
        blueprintRevisionId: "bp-multi",
        expectedBlueprintSha256: snapshot.sha256,
        sourceDeckId: "deck-1",
        bodyRadiusM: 0.3,
        bodyHeightM: 1.8,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        objectCollisionBindings: [],
      },
      () => uuid(++n),
    );
    expect(plan.document.layout.decks).toHaveLength(2);
    expect(plan.spawn.sourceDeckId).toBe("deck-1");
    expect(plan.spawn.walkingElevationM).toBeCloseTo((88 + 6) / 32, 6);
    expect(() =>
      readConstructionDraft(JSON.stringify(plan.document)),
    ).not.toThrow();

    const deck0Obstacles = prefabConstructionObstacles(
      plan.document,
      undefined,
      plan.document.layout.decks[0].id,
    )!;
    const deck1Obstacles = prefabConstructionObstacles(
      plan.document,
      undefined,
      plan.document.layout.decks[1].id,
    )!;
    expect(deck0Obstacles.some((o) => o.id.includes("mount:"))).toBe(true);
    expect(deck1Obstacles.some((o) => o.id.includes("mount:"))).toBe(false);
  });
});

it("lets one person through a single door", () => {
  const wren = prefabById("fed.s.wren")!;
  const doc: ShipPrefabDocumentV1 = {
    ...wren,
    edges: wren.edges.map((e) =>
      e.id === "d-bunks" ? { ...e, b: [6, 4] } : e,
    ),
  };
  expect(
    validateShipPrefab(doc, catalog).filter((i) => i.severity === "error"),
  ).toEqual([]);
  const [ox, oy] = prefabOrigin(doc);
  const local = (x: number, y: number): [number, number] => [-(y - oy), x - ox];
  const bunks = local(5.5, 4.9);
  const route = prefabWalkRoute(doc, catalog, local(5.5, 3), bunks);
  expect(route.at(-1)).toEqual(bunks);
});

it.each([
  [1, 0],
  [0, 1],
  [1, 1],
])(
  "a wall may end anywhere the plan check allows (%i m and %i m of new wall)",
  (first, last) => {
    // These walls end halfway along the merged floor tiles on both of their sides.
    const ship = structuredClone(WAYFARER_PLAN) as ShipPrefabDocumentV1;
    const lounge = ship.edges.find(({ id }) => id === "o-lounge")!;
    const [a, b] = [lounge.a, lounge.b];
    const along = [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
    Object.assign(lounge, {
      a: [a[0] + along[0] * first, a[1] + along[1] * first],
      b: [b[0] - along[0] * last, b[1] - along[1] * last],
    });
    const errors = <T extends { severity: string }>(found: readonly T[]) =>
      found.filter(({ severity }) => severity === "error");
    expect(errors(validateShipPrefab(ship, catalog))).toEqual([]);
    const layout = prefabLayout(ship, catalog);
    expect(errors(compileLayout(layout).diagnostics)).toEqual([]);
    const area = ({ tiles }: typeof layout) =>
      tiles.reduce((sum, { vertices: [p, , q] }) => {
        return sum + Math.abs((q[0] - p[0]) * (q[1] - p[1]));
      }, 0);
    expect(area(layout)).toBe(area(prefabLayout(WAYFARER_PLAN, catalog)));
  },
);
