/** The reactor in five technologies: every one a machine of its own, that turns, glows and warns. */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { prefabComponentCatalogAt } from "@sidereal/content/ship-prefab-catalog";
import {
  SHIP_BUILD_CATALOG_REVISION,
  SHIP_TECHNOLOGY_CATALOG_REVISION,
} from "@sidereal/content/ship-components-source";
import {
  TECHNOLOGIES,
  technologyPartId,
  type Technology,
} from "@sidereal/content/technology";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { authoredTemplatePropulsion } from "./authored-template-propulsion";
import { shownPart } from "./part-looks";
import { fleetModel, fleetUrl } from "./fleet-components";
import { MachineState } from "../machine-state";
import { playback } from "../orbital-motion";
import { manifest } from "./orbital-kit";

const SIZES = ["sm", "md", "lg", "xl", "xxl"],
  levels = SIZES.flatMap((size) =>
    TECHNOLOGIES.map((t) => ({
      ...{ size, t },
      id: technologyPartId(`reactor.${size}`, t),
    })),
  );

it("has a model and a picture of its own for every size and technology", () => {
  const models = levels.map(({ id }) => fleetModel(id)!.sha256);
  expect(new Set(models).size).toBe(25);

  const { parts } = JSON.parse(
    readFileSync(
      new URL(
        "../../../content/src/ship-part-icons.catalog.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  for (const { id } of levels)
    expect(parts[id]?.model, id).toBe(fleetModel(id)!.sha256);
});

const source = () =>
  gunzipSync(
    readFileSync(
      new URL(
        "../../../../assets/source/ship-kit/orbital-r001/orbital.kit.gz",
        import.meta.url,
      ),
    ),
  );
const surfaceBytes = 512 * 512 * 4 * 3;
it("requests just the small reactor on a stand and falls back to the deck model on a bad digest", async () => {
  const archive = source(),
    available = new Map<string, Uint8Array>();
  let at = surfaceBytes;
  for (const pin of manifest.pieces) {
    if (pin.id.endsWith("reactor.t3.md") || pin.id.endsWith("reactor.t4.md"))
      available.set(fleetUrl(pin.sha256), archive.subarray(at, at + pin.bytes));
    at += pin.bytes;
  }
  const request = vi.fn(
    async (url: string) =>
      new Response(Uint8Array.from(available.get(url) ?? [])),
  );
  vi.stubGlobal("fetch", request);
  try {
    const shelf = manifest.pieces.find((p) => p.id === "far.reactor.t3.md")!;
    expect((await shownPart("reactor.t3.md", true)).sha256).toBe(shelf.sha256);
    expect(request).toHaveBeenCalledTimes(1);
    expect((await shownPart("reactor.t3.md")).sha256).toBe(
      fleetModel("reactor.t3.md")!.sha256,
    );
    const missing = manifest.pieces.find((p) => p.id === "far.reactor.t4.md")!;
    available.set(fleetUrl(missing.sha256), new Uint8Array(missing.bytes));
    expect((await shownPart("reactor.t4.md", true)).sha256).toBe(
      fleetModel("reactor.t4.md")!.sha256,
    );
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps both meshes in budget and drives every size and level through all eight states", () => {
  const kit = source();
  let at = surfaceBytes;
  const names = new Map<string, string[]>();
  for (const { id, bytes, triangles } of manifest.pieces) {
    if (/^(?:far\.)?reactor\./.test(id)) {
      const json = kit.subarray(at + 20, at + 20 + kit.readUInt32LE(at + 12));
      const glb = JSON.parse(json.toString());
      const slots = new Set<string>();
      let indices = 0;
      for (const mesh of glb.meshes)
        for (const primitive of mesh.primitives) {
          const count = glb.accessors[primitive.indices].count;
          if (count)
            slots.add(glb.materials[primitive.material].name.split("@")[0]);
          indices += count;
        }
      expect(indices / 3, id).toBe(triangles);
      names.set(id, [...slots].sort());
    }
    at += bytes;
  }
  for (const { id, size } of levels) {
    const original = fleetModel("reactor." + size)!;
    const near = fleetModel(id)!;
    const far = manifest.pieces.find((pin) => pin.id === "far." + id)!;
    expect(near.triangles, id).toBeLessThanOrEqual(original.triangles);
    expect(far.triangles, id).toBeLessThan(near.triangles * 0.86);
    const shelf = manifest.pieces.find(
      (pin) => pin.id === "far.reactor." + size,
    )!;
    expect(far.triangles, id).toBeLessThanOrEqual(shelf.triangles);
    expect(far.bytes, id).toBeLessThan(near.bytes);
    expect(names.get(far.id), id).toEqual(names.get(id));
    expect(names.get(id), id).toEqual(
      expect.arrayContaining([
        ...[0, 1, 2, 3].flatMap((n) => [`core.${n}`, `trace.${n}`]),
        ...["rotor", "alarm", "primary", "secondary"],
        // The second drum turns round its own axis.
        ...(size === "xxl" ? ["rotor~1"] : []),
      ]),
    );
    // Every level uses the same rig. Exercise the inputs in the order in which a
    // player sees them, including a repair without replacing the mount.
    const machine = new MachineState(),
      controls = playback(),
      phases: string[] = [];
    const sample = () => {
      machine.advance(controls, id, 0.1, true);
      phases.push(machine.phase);
    };
    controls.generating = false;
    sample();
    controls.generating = true;
    controls.load = 0;
    sample();
    for (let n = 0; n < 25; n++) machine.advance(controls, id, 0.1, true);
    sample();
    controls.load = 0.7;
    sample();
    controls.state = "overload";
    sample();
    controls.state = "running";
    controls.damage = new Map([[id, 0.4]]);
    sample();
    controls.damage = new Map([[id, 1]]);
    sample();
    controls.damage = undefined;
    sample();
    expect(phases, id).toEqual([
      "off",
      "starting",
      "idle",
      "working",
      "overloaded",
      "damaged",
      "broken",
      "repaired",
    ]);
  }
});

it("draws the better reactor in a ship where the plain one stood", () => {
  const kit = new Map(
      manifest.pieces.map((p) => [p.id, { ...p, bytes: new Uint8Array() }]),
    ),
    placed = (t: Technology) => {
      const ship = structuredClone(WREN_PLAN),
        reactor = ship.mounts.find((m) => m.id === "reactor")!,
        catalog = prefabComponentCatalogAt(
          t > 1
            ? SHIP_TECHNOLOGY_CATALOG_REVISION
            : SHIP_BUILD_CATALOG_REVISION,
        );
      reactor.component = technologyPartId(reactor.component, t);
      return authoredTemplatePropulsion(
        dressShip(ship, { catalog }),
        new Map(),
        catalog,
        kit,
      ).instances.find((row) => row.piece.startsWith("reactor."))!;
    };
  const plain = placed(1),
    better = placed(3);
  expect(plain.piece).toBe("reactor.md");
  expect(better).toEqual({ ...plain, piece: "reactor.t3.md" });
});
