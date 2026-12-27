import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it } from "vitest";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationSigns } from "@sidereal/content/station-wayfinding";
import { stationThingId } from "@sidereal/content/station-things";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { hostedStation } from "@sidereal/sim/station-structure";
import { createStationDockingView } from "../station-docking";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { createShopGoods, loadGood } from "../station-shops/goods";
import { wornModel } from "@sidereal/content/item-models";
import "@babylonjs/loaders/glTF";
import { createStationView } from "./station-view";

const KEYSTONE = { id: "keystone", planId: "keystone", planRevision: 3 };
const ASSETS = resolve(process.cwd(), "assets/runtime");

function setup() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const root = new TransformNode("station", scene);
  return { engine, scene, root };
}

function withDiskAssets<T>(
  run: (requested: Set<string>) => Promise<T>,
): Promise<T> {
  const requested = new Set<string>();
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/assets/")) {
      requested.add(url);
      const bytes = readFileSync(resolve(ASSETS, url.slice("/assets/".length)));
      return new Response(bytes, { status: 200 });
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  return run(requested).finally(() => {
    globalThis.fetch = original;
  });
}

describe("station inspect rest (#742)", () => {
  it("picks and builds outline geometry for shop goods even after #1170 per-room batching hides source instances", async () => {
    await withDiskAssets(async (requested) => {
      const { engine, scene, root } = setup();
      try {
        const view = createStationView(scene, root, KEYSTONE, {
          passages: () => ({ doors: new Set() }),
        });
        // Pick a real packed uniform so this exercises both the garment cut and the
        // batch geometry. A stand-in would never request the equipped model.
        const uniforms = (layout: NonNullable<ReturnType<typeof shopLayout>>) =>
          layout.displays.filter((d) => {
            if (d.hold === "worn") return false;
            const item = inventoryDefinition(d.definitionId);
            return (
              item.equipSlot === "uniform" &&
              wornModel(item)?.url.endsWith(".pack")
            );
          });
        const layout = STATION_SHOPS.filter((s) => s.planId === KEYSTONE.planId)
          .map((s) => shopLayout(view.station, s))
          .find((l) => l && uniforms(l).length >= 2)!;
        expect(layout).toBeDefined();
        const pickedDisplay = uniforms(layout)[0]!;
        const goods = createShopGoods(scene);
        const shown = goods.show(layout, root, { pieces: false });
        shown.look(pickedDisplay.at, true);
        await shown.ready();
        expect(requested).toContain(
          wornModel(inventoryDefinition(pickedDisplay.definitionId))!.url,
        );

        // Confirm #1170 batching hid the batched InstancedMesh sources behind a shop-batch mesh.
        const children = shown.root.getChildMeshes(false);
        expect(children.some((m) => m.name.startsWith("shop-batch:"))).toBe(
          true,
        );
        expect(
          children.some((m) => m.name.startsWith("shop-good:") && !m.isVisible),
        ).toBe(true);

        // Ray aimed directly through the display still picks the batched good and builds geometry.
        const origin = new Vector3(
          pickedDisplay.at[0],
          pickedDisplay.heightM + 0.08,
          -pickedDisplay.at[1] - 0.35,
        );
        const hit = shown.pick(new Ray(origin, new Vector3(0, 0, 1), 1), 1);
        expect(hit?.displayId).toBe(pickedDisplay.id);
        const model = shown.displayModel(pickedDisplay.id, Matrix.Identity());
        expect(model).toBeDefined();
        expect(model!.parts.length).toBeGreaterThan(0);

        // Moving far away hides the display so it is no longer pickable.
        shown.look(
          [pickedDisplay.at[0] + 100, pickedDisplay.at[1] + 100],
          false,
        );
        expect(
          shown.pick(new Ray(origin, new Vector3(0, 0, 1), 1), 1),
        ).toBeUndefined();

        shown.dispose();
        goods.dispose();
        view.dispose();
      } finally {
        scene.dispose();
        engine.dispose();
      }
    });
  });

  it("bakes the tank, light and camera models even outside the fleet kit", async () => {
    await withDiskAssets(async () => {
      const { engine, scene } = setup();
      try {
        const finishes = {
          lit: new PBRMaterial("lit", scene),
          glow: new PBRMaterial("glow", scene),
        };
        for (const id of [
          "part.quantum-tank.md",
          "part.front-light.sm",
          "part.outside-camera.sm",
        ]) {
          const good = await loadGood(
            scene,
            inventoryDefinition(id),
            finishes,
            () => false,
          );
          expect(good?.parts.length, id).toBeGreaterThan(0);
        }
      } finally {
        scene.dispose();
        engine.dispose();
      }
    });
  });

  it("makes visible hanging signs and route boards pickable while keeping unseen rooms unselectable", () => {
    const { engine, scene, root } = setup();
    try {
      const view = createStationView(scene, root, KEYSTONE, {
        passages: () => ({ doors: new Set() }),
      });
      view.update({
        deck: 2,
        player: [134, 117],
        toCamera: [0, -1],
        people: [{ deck: 2, x: 134, y: 117 }],
        dt: Infinity,
      });

      const arrivalsSign = stationSigns(view.station.plan).find(
        (s) => s.room === "arrivals",
      )!;
      const seenSign = view.thing(stationThingId("sign", arrivalsSign.id));
      expect(seenSign).toBeDefined();
      expect(seenSign!.shape.indices.length).toBeGreaterThan(0);

      const arrivalsMap = view.station.plan.fixtures.find(
        (f) => f.kind === "route-map" && view.rooms.visible.has(f.room),
      );
      if (arrivalsMap) {
        const seenMap = view.thing(stationThingId("fixture", arrivalsMap.id));
        expect(seenMap).toBeDefined();
        expect(seenMap!.shape.indices.length).toBeGreaterThan(0);
      }

      // Signs in unseen rooms behind closed doors cannot be selected.
      const unseenSign = stationSigns(view.station.plan).find(
        (s) => !view.rooms.visible.has(s.room),
      )!;
      expect(view.thing(stationThingId("sign", unseenSign.id))).toBeUndefined();

      view.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("exposes outside station guns and shield pylons only in space/EVA and never while walking inside", () => {
    const { engine, scene } = setup();
    try {
      const docks = createStationDockingView(scene, () =>
        Promise.resolve(undefined),
      );
      const basePlan = hostedStation({
        stationId: "keystone-1",
        planId: "keystone",
        planRevision: 3,
      })!.plan;
      const plan = {
        ...basePlan,
        outside: [
          ...(basePlan.outside ?? []),
          {
            id: "pylon-north",
            kind: "shield-pylon" as const,
            at: [120, 140] as [number, number],
            rotationDeg: 0,
          },
        ],
      };
      const state = {
        stationId: "keystone-1",
        plan,
        factionId: "federation",
        pose: { x: 0, y: 0, heading: 0 },
        ships: [],
        revision: "1",
        traffic: { taken: new Set<string>(), closed: new Set<string>() },
        inside: false,
      };
      // In space ("all"): outside guns and shield pylons are selectable.
      docks.update(state, { x: 0, y: 0 }, 0, false, "all");
      const targets = docks.outsideTargets();
      expect(
        targets.some((t) => t.id.startsWith("station:gun:keystone-1/")),
      ).toBe(true);
      expect(
        targets.some((t) => t.id.startsWith("station:pylon:keystone-1/")),
      ).toBe(true);

      // Walking inside ("docked"): exterior guns & pylons are not drawn and not selectable.
      docks.update(state, { x: 0, y: 0 }, 1, false, "docked");
      expect(docks.outsideTargets()).toEqual([]);

      docks.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
