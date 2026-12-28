import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  PREFAB_SHIPS,
  prefabById,
  SHIP_PLANS,
} from "@sidereal/content/prefabs";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { shipWearsStructure } from "@sidereal/content/ship-structure-paint";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import {
  COVER_HEIGHT_M,
  drawnGroups,
  sortTriangles,
} from "../interior-scope/triangle-rooms";
import { createRoomMap } from "../interior-scope/room-map";
import { hasShipFinishes } from "../prefab-ship/ship-finishes";
import { darkCover } from "../prefab-ship/remote-dark";
import { pressureLights } from "../prefab-ship/pressure-light";
import { playback } from "../orbital-motion";
import { decalInk } from "../prefab-ship/decals";
import { buildStructure } from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { structureDecals } from "./marks";
import { shipBuffers } from "./ship-buffers";
import { byInstallation, type Message } from "./work";
import { createShipStructure, planShipStructure } from "./ship";
import {
  configureShipStructure,
  replacedByStructure,
  shipHasStructure,
  usesShipStructure,
} from "./switch";

const engines: NullEngine[] = [],
  catalog = defaultPrefabComponentCatalog(),
  wren = prefabById("fed.s.wren")!;
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});
function makeScene() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return scene;
}
const build = (view: "deck" | "flight", doc = wren, scene = makeScene()) => ({
  scene,
  made: createShipStructure(
    scene,
    new TransformNode("bank", scene),
    doc,
    catalog,
    view,
    { controls: playback() },
  ),
});
const kinds = (meshes: readonly Mesh[]) =>
  Object.fromEntries(meshes.map((m) => [m.metadata.shipStructure, m]));

describe("the switch for structure built from layers", () => {
  it("is on only for the ships the owner has said yes to", () => {
    const scene = makeScene(),
      yes = [
        "au.s.lumen",
        "au.s.lumen-plan",
        "fed.s.wren-plan",
        "fed.s.shuttle-plan",
        "fed.m.wayfarer-plan",
        "fed.s.petrel-plan",
        "fed.m.crest-plan",
        "fed.l.kestrel-plan",
        "fed.l.bastion-plan",
        "ind.m.mule-plan",
        "cry.m.shard-plan",
        "au.m.crescent-plan",
        "au.l.cathedral-plan",
        "cw.s.patrol-plan",
        "cw.m.cutter-plan",
        "fed.m.heron-plan",
        "fed.l.albatross-plan",
        "rj.s.jackal-plan",
        "rj.m.marauder-plan",
        "rj.l.maw-plan",
        "au.s.shuttle-plan",
        "rj.s.shuttle-plan",
        "cw.s.shuttle-plan",
        "ind.s.shuttle-plan",
        "cry.s.shuttle-plan",
        "fed.xs.fighter-plan",
        "rj.xs.fighter-plan",
        "au.xs.fighter-plan",
        "cw.xs.fighter-plan",
        "ind.xs.fighter-plan",
        "cry.xs.fighter-plan",
      ];
    for (const doc of [...PREFAB_SHIPS, ...SHIP_PLANS]) {
      expect(shipWearsStructure(doc.id), doc.id).toBe(yes.includes(doc.id));
      expect(usesShipStructure(scene, doc), doc.id).toBe(yes.includes(doc.id));
    }
  });
  it("can be turned on for one scene, but never for the authored Wayfarer", () => {
    const [on, off] = [makeScene(), makeScene()];
    configureShipStructure(on, new URLSearchParams({ shipStructure: "new" }));
    configureShipStructure(off, new URLSearchParams({ shipStructure: "x" }));
    expect(usesShipStructure(on, wren)).toBe(true);
    expect(usesShipStructure(off, wren)).toBe(false);
    expect(shipHasStructure({ id: "fed.m.wayfarer" })).toBe(false);
    expect(usesShipStructure(on, { id: "fed.m.wayfarer" })).toBe(false);
  });
  it("replaces hull, walls and doors of the kit and nothing else", () => {
    const row = (role: string, object = "a", piece = "b") =>
      replacedByStructure({ role, object, piece });
    expect(row("roof")).toBe(true);
    expect(row("equipment", "access:airlock")).toBe(true);
    expect(row("equipment", "radar")).toBe(false);
  });
});

describe("structure of a ship in the game", () => {
  it("is a few meshes with ranges that cover every triangle", () => {
    for (const view of ["deck", "flight"] as const) {
      const { made } = build(view);
      expect(Object.keys(kinds(made.meshes)).sort()).toEqual(
        view === "deck"
          ? ["emit_a", "emit_b", "floor", "glass", "hull", "walls"]
          : expect.arrayContaining(["emit_a", "glass", "hull"]),
      );
      for (const mesh of made.meshes) {
        let next = 0;
        for (const r of mesh.metadata.authoredStudy.placementRanges) {
          expect(r.indexStart).toBe(next);
          next += r.indexCount;
        }
        expect(next).toBe(mesh.getTotalIndices());
      }
    }
  });
  it("carries its paint in the vertices and the lamps where others look for them", () => {
    const { made } = build("deck"),
      { hull, walls, floor, emit_a, emit_b, glass } = kinds(made.meshes);
    for (const mesh of [hull, walls, floor]) {
      expect(mesh!.material).toBe(hull!.material);
      expect(mesh!.isVerticesDataPresent("color")).toBe(true);
      expect(mesh!.hasVertexAlpha).toBe(false);
    }
    expect(hasShipFinishes(hull!.material as PBRMaterial)).toBe(true);
    expect(darkCover(emit_a!)).toBe("lamp");
    expect(darkCover(emit_b!)).toBe("lamp");
    expect(darkCover(glass!)).toBe("glass");
    expect(darkCover(hull!)).toBeUndefined();
    expect(made.lamps).toHaveLength(2);
    for (const lamp of [emit_a, emit_b]) expect(made.lamps).toContain(lamp);
    expect(made.cabinLamps.length).toBeGreaterThan(0);
  });
  it("changes its colours with the theme and keeps its shape", () => {
    const { made } = build("flight"),
      { hull, emit_a } = kinds(made.meshes),
      before = Float32Array.from(hull!.getVerticesData("color")!),
      triangles = hull!.getTotalIndices();
    made.setTheme("riftjack");
    expect(hull!.getTotalIndices()).toBe(triangles);
    expect(hull!.getVerticesData("color")).not.toEqual(before);
    expect((emit_a!.material as PBRMaterial).emissiveColor.asArray()).toEqual([
      ...SHIP_THEMES.riftjack.slots.emit_a.colour,
    ]);
  });
  it("warns in the room without air only", () => {
    const { made } = build("deck"),
      { walls } = kinds(made.meshes),
      weights = () => walls!.getVerticesData("cabinWeights")!,
      low = () =>
        Array.from(weights() as Float32Array).filter(
          (n, i) => i % 4 === 3 && n < 0,
        ).length,
      warn = pressureLights(made.meshes);
    expect(low()).toBe(0);
    expect(warn([wren.rooms[0]!.id])).toBe(true);
    expect(low()).toBeGreaterThan(0);
    expect(low()).toBeLessThan(weights().length / 4);
    warn([]);
    expect(low()).toBe(0);
  });
  it("leaves nothing behind", () => {
    const { scene, made } = build("deck");
    made.dispose();
    expect(scene.meshes).toEqual([]);
    expect(scene.materials).toEqual([]);
  });
});

it("leaves no piece of an inner wall standing over rooms a visitor may not see", () => {
  for (const id of [
    "fed.s.wren",
    "ind.m.mule",
    "au.m.crescent",
    "fed.l.albatross-plan",
  ]) {
    const doc = prefabById(id)!,
      { made } = build("deck", doc),
      { walls } = kinds(made.meshes),
      [ox, oy] = prefabOrigin(doc),
      rooms = doc.rooms
        .filter((r) => r.deck === 0)
        .map(({ id, rect: [x0, y0, x1, y1] }) => {
          const polygon = [
              [oy - y0, x0 - ox],
              [oy - y0, x1 - ox],
              [oy - y1, x1 - ox],
              [oy - y1, x0 - ox],
            ] as [number, number][],
            xs = polygon.map((p) => p[0]),
            ys = polygon.map((p) => p[1]);
          return {
            roomId: id,
            polygons: [polygon],
            minX: Math.min(...xs),
            maxX: Math.max(...xs),
            minY: Math.min(...ys),
            maxY: Math.max(...ys),
          };
        }),
      map = createRoomMap(
        rooms as unknown as Parameters<typeof createRoomMap>[0],
      ),
      index = walls!.getIndices()!,
      at = walls!.getVerticesData("position")!,
      ranges = walls!.metadata.authoredStudy.placementRanges as {
        indexStart: number;
        indexCount: number;
        role: string;
        inner?: true;
      }[],
      sorted = sortTriangles(
        map,
        index,
        at,
        ranges.map((r) => ({
          first: r.indexStart / 3,
          count: r.indexCount / 3,
          role: r.role,
          placed: true,
          inner: r.inner,
        })),
        { normals: walls!.getVerticesData("normal") },
      ),
      // With every room hidden only the lining of the hull stays.
      drawn = drawnGroups(sorted, () => false),
      left = sorted.runs.filter((run) => drawn[run.group]),
      inner = ranges.filter((r) => r.inner);
    expect(inner.length, id).toBeGreaterThan(0);
    let high = 0;
    for (const { first, count } of left)
      for (let t = first; t < first + count; t++)
        if (
          inner.some(
            (r) => t * 3 >= r.indexStart && t * 3 < r.indexStart + r.indexCount,
          ) &&
          [0, 1, 2].some((k) => at[index[t * 3 + k]! * 3 + 1]! > COVER_HEIGHT_M)
        )
          high++;
    expect(high, id).toBe(0);
  }
});

it("the badge on a white plate is dark, and clear of the band of checks", () => {
  const ink = (id: string) => {
    const doc = prefabById(id)!,
      badges = structureDecals(
        buildStructure(structureOfShip(doc, catalog)),
      ).filter((d) => d.accent);
    expect(badges, id).not.toHaveLength(0);
    // The roof is 8 m wide, the band ends 13/16 m from its side.
    if (id === "cw.s.patrol-plan")
      for (const { corners } of badges)
        for (const [, y] of corners)
          expect(Math.abs(y)).toBeLessThan(4 - 13 / 16);
    return badges.map((d) => decalInk(doc.theme, d, true, true));
  };
  const { inkOnLight, inkOnDark } = SHIP_THEMES.security;
  expect(inkOnLight).not.toEqual(inkOnDark);
  expect(ink("cw.s.patrol-plan")).toEqual([inkOnLight, inkOnLight]);
  // Red plates keep the bright badge.
  for (const seen of ink("rj.s.jackal-plan"))
    expect(seen).toEqual(SHIP_THEMES.riftjack.inkOnDark);
});

it("a Watch ship shows its number large on the left fin, upright with the bow to the right", () => {
  const large = (id: string) =>
    buildStructure(structureOfShip(prefabById(id)!, catalog)).names.filter(
      ({ what, flat, w }) => what === "number" && flat && w > 2.5,
    );
  // The letters fill most of the board: 2.8 m and 4.4 m on the ships of before.
  for (const [id, wide] of [
    ["cw.s.patrol-plan", 2.6],
    ["cw.m.cutter-plan", 4.3],
  ] as const) {
    const seen = large(id);
    expect(seen, id).toHaveLength(1);
    expect(seen[0]!.turn, id).toBe(0);
    expect(seen[0]!.w * 0.92, id).toBeGreaterThan(wide);
  }
});

it.each(["flight", "deck"] as const)(
  "transferred %s buffers preserve placement, geometry and cabin light",
  async (view) => {
    const scene = makeScene(),
      planned = planShipStructure(scene, wren, catalog, view, {}),
      built = planned.build();
    const messages: string[] = [];
    class TestWorker {
      onmessage!: (e: unknown) => void;
      terminate() {}
      postMessage(message: Message) {
        const { id, request } = structuredClone(message);
        messages.push(request.kind);
        if (request.kind !== "ship" && request.kind !== "plan")
          throw Error("Unexpected work");
        const value =
          request.kind === "ship"
            ? { ship: shipBuffers(request.task) }
            : { built: buildStructure(request.input) };
        queueMicrotask(() =>
          this.onmessage({ data: { id, value: structuredClone(value) } }),
        );
      }
    }
    vi.stubGlobal("location", { search: "?structureWorker=1" });
    vi.stubGlobal("Worker", TestWorker);
    try {
      const batch = view === "deck" ? await planned.buildAhead() : undefined;
      const requested = planned.prepare(batch);
      const preparedNow = byInstallation(requested);
      expect(preparedNow()).toBeUndefined();
      const prepared = await requested;
      expect(preparedNow()).toBe(prepared);
      expect(messages).toEqual(view === "deck" ? ["plan", "ship"] : ["ship"]);
      expect(prepared).toBeDefined();
      if (view === "flight") {
        const again = await planned.prepare();
        expect(messages).toEqual(["ship"]);
        expect(again!.parts.get("hull")!.indices.buffer).not.toBe(
          prepared!.parts.get("hull")!.indices.buffer,
        );
        await planned.prepare(undefined, false);
        expect(messages).toEqual(["ship", "ship"]);
      }
      const make = (warm: boolean) =>
        createShipStructure(
          scene,
          new TransformNode("bank", scene),
          wren,
          catalog,
          view,
          {
            planned,
            controls: playback(),
            decals: [],
            ...(warm ? { prepared } : { built }),
          },
        );
      const old = make(false),
        fresh = make(true);
      expect(fresh.decals).toEqual(old.decals);
      expect(fresh.cabinLamps).toEqual(old.cabinLamps);
      expect(fresh.meshes.length).toBe(old.meshes.length);
      fresh.meshes.forEach((m, i) => {
        const prior = old.meshes[i]!;
        expect(m.metadata.authoredStudy.placementRanges).toEqual(
          prior.metadata.authoredStudy.placementRanges,
        );
        expect(m.getIndices()).toEqual(prior.getIndices());
        expect(m.getVerticesDataKinds()).toEqual(prior.getVerticesDataKinds());
        for (const kind of prior.getVerticesDataKinds())
          expect(m.getVerticesData(kind)).toEqual(prior.getVerticesData(kind));
      });
      old.dispose();
      fresh.dispose();
    } finally {
      scene.dispose();
      vi.unstubAllGlobals();
    }
  },
  30000,
);
