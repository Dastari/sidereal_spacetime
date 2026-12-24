import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { FEDERATION_FLEET } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { ShipThemeId } from "@sidereal/content/ship-prefab";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { createFederationFleetAccessDoors } from "./federation-fleet-access";
import { fleetAsset } from "./fleet-test-assets";
import { configureShipBatches, type PaintSpan } from "./ship-palette";
import { createPrefabShipView } from "./ship-view";
import { PATTERN_ATTRIBUTE, PatternPaint } from "../surface-pattern";

const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
const PROBE = "paint-probe" as ShipThemeId;
/** Marks with a meaning, machine state lights, screens, and things nobody paints. */
const SAME =
  /^(SR_|alarm|core|ion|trace|emit_[cgrw]|scr_blue|hazard|yellow|rubber|plate$|cargo deck|fabric_white|leaf|soil|x_lounge_(can|leaf|mug)|x_quarters_(bronze|gold|mattress|pot)|x_wr_(kale|label|orange|stem)|med_[0-9a-f]{6}|access\.(amber|cyan|hazard|rubber|paint)|.*:contact-shadows)/;
const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
  delete (SHIP_THEMES as Partial<typeof SHIP_THEMES>)[PROBE];
  vi.unstubAllGlobals();
});

function setup() {
  vi.stubGlobal("fetch", async (url: unknown) => {
    const name = String(url);
    if (name.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(name);
    const path = join(runtime, name.slice(8));
    if (!name.startsWith("/assets/") || !existsSync(path)) return { ok: false };
    const b = readFileSync(path);
    return {
      ok: true,
      json: async () => JSON.parse(b.toString()),
      arrayBuffer: async () =>
        b.buffer.slice(b.byteOffset, b.byteOffset + b.length),
    };
  });
  const stub: object = new Proxy(() => stub, {
    get: (_, key) =>
      key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : stub,
    apply: () => stub,
  });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext() {
        return stub;
      }
    },
  );
  const { modelPaint: _, ...federation } = SHIP_THEMES.federation;
  const slots = structuredClone(federation.slots);
  for (const [i, slot] of Object.values(slots).entries())
    slot.colour = [0.9 - i * 0.05, 0.31 + i * 0.03, 0.02 + i * 0.07];
  SHIP_THEMES[PROBE] = {
    ...federation,
    id: PROBE,
    slots,
    inkOnDark: [0.2, 0.7, 0.1],
    inkOnLight: [0.1, 0.02, 0.3],
    pattern: {
      kind: "checker",
      a: [1, 0.5, 0],
      b: [0, 0.5, 1],
      rows: 2,
      cell: { ship: 0.5, drone: 0.04, crew: 0.0625, station: 0.25 },
    },
  };
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  configureShipBatches(scene);
  return scene;
}

/** Every colour on the ship: one row for each painted range or material. */
function colours(root: TransformNode) {
  const rows: { name: string; colour: string }[] = [];
  for (const mesh of root.getChildMeshes()) {
    const m = mesh.material;
    const spans = mesh.metadata?.paintSpans as PaintSpan[] | undefined;
    const c = spans && mesh.getVerticesData("color");
    if (c)
      for (const [i, s] of spans.entries()) {
        if ((spans[i + 1]?.start ?? c.length / 4) > s.start)
          rows.push({
            name: s.name,
            colour: String([...c.slice(4 * s.start, 4 * s.start + 3)]),
          });
      }
    else if (m instanceof PBRMaterial)
      rows.push({
        name: m.name,
        colour: String([
          ...m.albedoColor.asArray(),
          ...m.emissiveColor.asArray(),
        ]),
      });
  }
  return rows;
}

/** For each painted material with pattern marks: whether its two colours are shown now. */
function patterns(root: TransformNode) {
  const shown = new Map<string, boolean>();
  for (const mesh of root.getChildMeshes()) {
    const marks = mesh.getVerticesData(PATTERN_ATTRIBUTE);
    const paint =
      mesh.material?.pluginManager?.getPlugin<PatternPaint>("PatternPaint");
    if (paint && marks?.some((v, i) => i % 3 === 2 && v > 0))
      shown.set(mesh.material!.name, !!paint.getPattern());
  }
  return [...shown.values()];
}

it.each(FEDERATION_FLEET.map((doc) => [doc.name, doc] as const))(
  "a faction table repaints all of %s under its pattern, and Federation comes back exactly",
  async (_, doc) => {
    const scene = setup();
    const view = await createPrefabShipView(scene, doc, {
      catalog: defaultPrefabComponentCatalog(),
      view: "deck",
    });
    const before = colours(view.root);
    view.setTheme(PROBE);
    const after = colours(view.root);
    expect(after.length).toBe(before.length);
    const same = after.filter((row, i) => row.colour === before[i].colour);
    expect([
      ...new Set(same.map((r) => r.name).filter((name) => !SAME.test(name))),
    ]).toEqual([]);
    expect(patterns(view.root)).toContain(true);
    view.setTheme("federation");
    expect(colours(view.root)).toEqual(before);
    expect(patterns(view.root)).not.toContain(true);
    view.dispose();
  },
  60000,
);

it("airlock doors take the faction paint and keep their lamps", async () => {
  const scene = setup();
  const doc = FEDERATION_FLEET[0];
  const load = async (theme?: ShipThemeId) => {
    const root = new TransformNode("ship", scene);
    await createFederationFleetAccessDoors(
      scene,
      root,
      doc,
      defaultPrefabComponentCatalog(),
      async (piece) =>
        new Uint8Array(
          readFileSync(join(runtime, "wayfarer-access/r002", piece.file)),
        ),
      { theme },
    );
    return root.getChildMeshes().flatMap((mesh) => {
      const m = mesh.material;
      if (!(m instanceof PBRMaterial)) return [];
      const c = mesh.getVerticesData("color");
      return [
        {
          name: m.name.replace(/^prefab-(federation|paint-probe)-/, "slot-"),
          vertices: mesh.getTotalVertices(),
          colours: c
            ? [
                ...new Set(
                  Array.from(c, (_, i) =>
                    i % 4 ? "" : String([...c.slice(i, i + 3)]),
                  ),
                ),
              ].filter(Boolean)
            : [String(m.albedoColor.asArray())],
        },
      ];
    });
  };
  const federation = await load();
  const probe = await load(PROBE);
  // Loading another faction first must not change a ship that comes after it.
  expect(await load("federation")).toEqual(federation);
  expect(probe.map((r) => [r.name, r.vertices])).toEqual(
    federation.map((r) => [r.name, r.vertices]),
  );
  const painted = federation.findIndex((r) => r.name === "access.paint");
  expect(painted).toBeGreaterThanOrEqual(0);
  // Safety yellow is the only colour of the merged paint that both ships share.
  expect(
    probe[painted].colours.filter((c) =>
      federation[painted].colours.includes(c),
    ).length,
  ).toBeLessThanOrEqual(1);
  for (const [i, row] of federation.entries())
    if (/amber|cyan|rubber/.test(row.name))
      expect(probe[i].colours).toEqual(row.colours);
    else if (row.name !== "access.paint")
      expect(probe[i].colours).not.toEqual(row.colours);
});
