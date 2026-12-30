import "@babylonjs/core/Meshes/thinInstanceMesh";
import legacyWayfarer from "@sidereal/content/wayfarer-prefab.v1.json";
import {
  readShipPrefab,
  SINGLE_DOOR_JAMB_M,
} from "@sidereal/content/ship-prefab";
import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  DOOR_TRAVEL_S,
  airlockOuterTarget,
  createPrefabDoors,
  exteriorDoorSpecs,
  interiorLeafM,
  prefabDoorSpecs,
  stepDoor,
  withoutAirlockLeaves,
} from "./doors";
import type { GlbGeometry } from "./glb-library";

const catalog = defaultPrefabComponentCatalog();
const wren = prefabById("fed.s.wren")!;

describe("prefab door specs", () => {
  it("finds the Wren's exterior airlock at its EVA hatch and its interior doors", () => {
    const specs = prefabDoorSpecs(wren, catalog);
    const airlock = specs.find((d) => d.airlock)!;
    expect(airlock).toMatchObject({
      id: "airlock",
      exterior: true,
      center: [3.5, 0],
      normal: [1, 0],
      span: 2,
    });
    expect(specs.filter((d) => !d.exterior).length).toBeGreaterThanOrEqual(3);
  });

  it("gives every airlock-equipped prefab a closed exterior door", () => {
    for (const doc of PREFAB_SHIPS.filter((doc) =>
      doc.mounts.some((mount) => mount.component.startsWith("airlock.")),
    )) {
      const specs = prefabDoorSpecs(doc, catalog);
      expect(
        specs.some((d) => d.airlock),
        doc.id,
      ).toBe(true);
      for (const d of specs) {
        expect(Math.hypot(...d.along)).toBeCloseTo(1, 6);
        expect(Math.hypot(...d.normal)).toBeCloseTo(1, 6);
      }
    }
  });

  it("keeps the same exterior leaves for every ship without laying out its rooms", () => {
    for (const doc of PREFAB_SHIPS) {
      const expected = prefabDoorSpecs(doc, catalog).filter(
        (spec) => spec.exterior,
      );
      const rooms = new Proxy(doc.rooms, {
        get() {
          throw Error("A remote hatch should not read cabin cells");
        },
      });
      expect(exteriorDoorSpecs({ ...doc, rooms }, catalog), doc.id).toEqual(
        expected,
      );
    }
  });

  it("does not invent an exterior hatch for the authored Wayfarer cutaway", () => {
    expect(prefabDoorSpecs(readShipPrefab(legacyWayfarer), catalog)).toEqual(
      [],
    );
  });
});

describe("airlock outer door timing", () => {
  const cycle = (direction: string) => ({
    airlockId: "airlock",
    direction,
    startedMicros: 0n,
    endsMicros: 6_000_000n,
  });
  it("stays closed without a cycle", () => {
    expect(airlockOuterTarget(null, 0)).toBe(0);
  });
  it("cycling out: sealed while depressurising, open at the end, then closes", () => {
    expect(airlockOuterTarget(cycle("out"), 1_000_000)).toBe(0);
    expect(airlockOuterTarget(cycle("out"), 3_000_000)).toBe(0);
    expect(airlockOuterTarget(cycle("out"), 4_000_000)).toBe(1);
    expect(airlockOuterTarget(cycle("out"), 6_500_000)).toBe(1);
    expect(airlockOuterTarget(cycle("out"), 8_000_000)).toBe(0);
  });
  it("cycling in: open while the spacewalker steps in, then sealed", () => {
    expect(airlockOuterTarget(cycle("in"), 500_000)).toBe(1);
    expect(airlockOuterTarget(cycle("in"), 3_000_000)).toBe(0);
    expect(airlockOuterTarget(cycle("in"), 6_000_000)).toBe(0);
  });
  it("eases at a fixed stroke time", () => {
    expect(stepDoor(0, 1, DOOR_TRAVEL_S / 2)).toBeCloseTo(0.5, 6);
    expect(stepDoor(0.5, 0, 10)).toBe(0);
    expect(stepDoor(1, 1, 0.1)).toBe(1);
  });
});

describe("airlock GLB leaf strip", () => {
  const tri = (x: number, y: number, z: number) => [
    x,
    y,
    z,
    x + 0.01,
    y,
    z,
    x,
    y + 0.01,
    z,
  ];
  const prim = (material: string, ...tris: number[][]) => {
    const positions = Float32Array.from(tris.flat());
    return {
      material,
      positions,
      normals: new Float32Array(positions.length),
      indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i),
      triangles: tris.length,
      bounds: [0, 0, 0, 0, 0, 0] as [
        number,
        number,
        number,
        number,
        number,
        number,
      ],
    };
  };
  const geom = (url: string): GlbGeometry => ({
    url,
    bounds: [-1, -1.2, 0, 1, 1.2, 0.4],
    triangles: 5,
    primitives: [
      // leaf front (z 0.125) and a jamb seam outside the opening
      prim("slot1_secondary", tri(0.2, 0, 0.125), tri(0.8, 0, 0.125)),
      prim("slot8_glass", tri(-0.3, 0.3, 0.19), tri(0.85, 0.3, 0.19)),
      // the dark recess stays whatever its depth
      prim("slot5_dark", tri(0.1, 0, 0.0625)),
    ],
  });
  it("removes only the leaf-plane secondary/glass/metal triangles of the exterior airlock", () => {
    const out = withoutAirlockLeaves(
      geom("/assets/ship-components/r004/airlock.exterior.md.glb"),
    );
    expect(out.primitives.map((p) => p.triangles)).toEqual([1, 1, 1]);
    expect(out.triangles).toBe(3);
  });
  it("drops complete tagged airlock leaves including lights but keeps all stationary jambs", () => {
    const frame = geom("module.airlock.exterior.md.glb");
    const result = withoutAirlockLeaves({
      ...frame,
      primitives: [
        ...frame.primitives,
        prim("primary~doorL", tri(0.7, 0, 0.23)),
        prim("emit_a~doorR", tri(0.4, 0, 0.26)),
      ],
    });
    expect(result.primitives).toEqual(frame.primitives);
    expect(result.triangles).toBe(frame.triangles);
  });
  it("leaves every other component untouched", () => {
    const g = geom("/assets/ship-components/r004/cargo-door.2m.glb");
    expect(withoutAirlockLeaves(g)).toBe(g);
  });
});

describe("door leaves", () => {
  it("fills the opening of a door one tile wide, and slides out of it completely (#893)", () => {
    // Its one leaf closes the clear width people walk through.
    expect(2 * interiorLeafM(1)).toBeCloseTo(1 - 2 * SINGLE_DOOR_JAMB_M);
    expect(2 * interiorLeafM(2)).toBeCloseTo(1.25);
    const narrow = structuredClone(wren);
    const door = prefabDoorSpecs(wren, catalog).find((s) => !s.exterior)!;
    for (const edges of [narrow.edges])
      for (const edge of edges)
        if (edge.id === door.id)
          edge.b = [(edge.a[0] + edge.b[0]) / 2, (edge.a[1] + edge.b[1]) / 2];
    const spec = prefabDoorSpecs(narrow, catalog).find(
      (s) => s.id === door.id,
    )!;
    expect(spec.span).toBe(1);
    expect(spec.slide).toBeDefined();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const doors = createPrefabDoors(
      scene,
      new TransformNode("root", scene),
      narrow,
      catalog,
      narrow.theme,
      true,
      new Set(
        prefabDoorSpecs(narrow, catalog)
          .filter((s) => s.id !== spec.id)
          .map((s) => s.id),
      ),
    );
    const reach = () => {
      let out = 0;
      for (const mesh of doors.meshes())
        if (mesh.isEnabled())
          for (const { m } of mesh.thinInstanceGetWorldMatrices())
            out = Math.max(
              out,
              Math.abs(
                (m[12] - spec.center[0]) * spec.along[0] +
                  (-m[14] - spec.center[1]) * spec.along[1],
              ) +
                Math.hypot(m[0], m[2]) / 2,
            );
      return out;
    };
    expect(reach()).toBeCloseTo(0.5 - SINGLE_DOOR_JAMB_M, 1);
    doors.update({
      nowMs: 0,
      dt: DOOR_TRAVEL_S,
      actors: [],
      logic: new Map([[spec.id, true]]),
    });
    expect(doors.instances()).toBe(0);
    scene.dispose();
    engine.dispose();
  });
  it("keeps both faces and all trim inside each Wren aperture through opening, reversal and closing", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const root = new TransformNode("root", scene);
    const specs = prefabDoorSpecs(wren, catalog);
    const interior = specs.filter((s) => !s.exterior);
    expect(new Set(interior.map((s) => Math.abs(s.along[0]))).size).toBe(2);
    for (const spec of interior) {
      const doors = createPrefabDoors(
        scene,
        root,
        wren,
        catalog,
        wren.theme,
        true,
        new Set(specs.filter((s) => s.id !== spec.id).map((s) => s.id)),
      );
      const half = (spec.span - 0.75) / 2;
      const check = () => {
        const open = doors.doors()[0].open;
        let count = 0;
        for (const mesh of doors.meshes()) {
          if (!mesh.isEnabled()) continue;
          for (const { m } of mesh.thinInstanceGetWorldMatrices()) {
            const x = m[12] - spec.center[0],
              y = -m[14] - spec.center[1];
            const u = Math.abs(x * spec.along[0] + y * spec.along[1]);
            const depth = Math.abs(x * spec.normal[0] + y * spec.normal[1]);
            const radius = Math.hypot(m[0], m[2]) / 2;
            expect(u + radius).toBeLessThanOrEqual(half + 1e-6);
            expect(u - radius).toBeGreaterThanOrEqual(half * open - 1e-6);
            expect(depth + Math.hypot(m[8], m[10]) / 2).toBeLessThan(0.125);
            count++;
          }
        }
        expect(count).toBe(doors.instances());
        if (open === 1) expect(count).toBe(0);
        if (open === 0) expect(count).toBe(10);
      };
      check();
      for (const [target, steps] of [
        [true, 3],
        [false, 2],
        [true, 8],
        [false, 9],
      ] as const)
        for (let i = 0; i < steps; i++) {
          doors.update({
            nowMs: 0,
            dt: DOOR_TRAVEL_S / 8,
            actors: [],
            logic: new Map([[spec.id, target]]),
          });
          check();
        }
      doors.dispose();
    }
    scene.dispose();
    engine.dispose();
  });
  it("draws closed leaves in the deck view, only airlock leaves in flight, and slides them", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const root = new TransformNode("root", scene);
    const doors = createPrefabDoors(scene, root, wren, catalog);
    const count = () => doors.instances();
    // all leaves share one box mesh per material slot
    expect(doors.meshes().length).toBeLessThanOrEqual(5);
    const deck = count();
    // two leaves per door, at least the leaf body per leaf
    expect(deck).toBeGreaterThanOrEqual(
      prefabDoorSpecs(wren, catalog).length * 2,
    );
    expect(doors.doors().every((d) => d.open === 0)).toBe(true);
    // a character at the bunks door opens it; nobody opens the airlock
    for (let i = 0; i < 20; i++)
      doors.update({ nowMs: 0, dt: 0.1, actors: [{ x: -0.5, y: 0.2 }] });
    const state = Object.fromEntries(doors.doors().map((d) => [d.id, d.open]));
    expect(state["d-bunks"]).toBe(1);
    expect(state.airlock).toBe(0);
    // the own cycle out opens the outer door near its end
    const now = 10_000;
    for (let i = 0; i < 20; i++)
      doors.update({
        nowMs: now,
        dt: 0.1,
        actors: [],
        cycle: {
          airlockId: "airlock",
          direction: "out",
          startedMicros: now * 1000 - 5_000_000,
          endsMicros: now * 1000 + 1_000_000,
        },
      });
    expect(doors.doors().find((d) => d.id === "airlock")!.open).toBe(1);
    // A replicated interlock always wins over proximity and old cycle timing.
    for (const [inner, outer] of [
      [true, false],
      [false, false],
      [false, true],
    ]) {
      for (let i = 0; i < 20; i++)
        doors.update({
          nowMs: now,
          dt: 0.1,
          actors: [{ x: 1.5, y: 0 }],
          logic: new Map([
            ["d-hold", inner],
            ["airlock", outer],
          ]),
        });
      expect(doors.doors().find((d) => d.id === "d-hold")!.open).toBe(
        Number(inner),
      );
      expect(doors.doors().find((d) => d.id === "airlock")!.open).toBe(
        Number(outer),
      );
    }
    const outside = doors.meshes().filter((m) => m.metadata.flightDoor);
    doors.setView("flight");
    expect(outside.length).toBeGreaterThan(0);
    expect(doors.meshes().filter((m) => m.isEnabled())).toEqual(outside);
    expect(count()).toBe(6); // airlock: 2 leaves x (body, window, kick rail)
    doors.dispose();
    scene.dispose();
    engine.dispose();
  });
});

it("seals the full Bastion airlock in both views and pockets all its moving hardware", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const root = new TransformNode("root", scene);
    const doc = prefabById("fed.l.bastion")!;
    const spec = prefabDoorSpecs(doc, catalog).find((d) => d.airlock)!;
    const doors = createPrefabDoors(
      scene,
      root,
      doc,
      catalog,
      doc.theme,
      true,
      new Set(),
      true,
    );
    const move = (open: boolean, amount: number) =>
      doors.update({
        actors: [],
        dt: DOOR_TRAVEL_S * amount,
        nowMs: 0,
        logic: new Map([[spec.id, open]]),
      });
    const pieces = () =>
      doors
        .meshes()
        .filter((m) => m.isEnabled())
        .flatMap((m) => m.thinInstanceGetWorldMatrices())
        .map(({ m }) => {
          const center =
            (m[12] - spec.center[0]) * spec.along[0] +
            (-m[14] - spec.center[1]) * spec.along[1];
          const radius = Math.hypot(m[0], m[2]) / 2;
          return {
            left: center - radius,
            right: center + radius,
            depth: Math.hypot(m[8], m[10]),
            bottom: m[13] - m[5] / 2,
            top: m[13] + m[5] / 2,
          };
        });
    for (const view of ["deck", "flight"] as const) {
      doors.setView(view);
      expect(doors.meshes()).toHaveLength(5);
      const half = view === "flight" ? 0.79 : 0.625;
      const closed = pieces();
      const slabs = closed.filter(
        (p) =>
          p.bottom < 0.1875 && p.top >= (view === "flight" ? 2.3125 : 1.75),
      );
      expect(slabs).toHaveLength(2);
      expect(slabs[0].left).toBeLessThan(-half);
      expect(slabs[0].right).toBeCloseTo(0, 5);
      expect(slabs[1].left).toBeCloseTo(0, 5);
      expect(slabs[1].right).toBeGreaterThan(half);
      expect(slabs.every((p) => p.depth > 0.16)).toBe(true);
      move(true, 0.5);
      for (const p of pieces()) {
        expect(p.right <= -half / 2 || p.left >= half / 2).toBe(true);
        expect(p.left).toBeGreaterThanOrEqual(slabs[0].left - 1e-6);
        expect(p.right).toBeLessThanOrEqual(slabs[1].right + 1e-6);
      }
      move(true, 0.5);
      expect(pieces()).toHaveLength(0);
      move(false, 1);
      expect(pieces()).toEqual(closed);
    }
    doors.dispose();
    scene.dispose();
  } finally {
    engine.dispose();
  }
});
