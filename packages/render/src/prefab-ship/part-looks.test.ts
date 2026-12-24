import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { componentWears } from "@sidereal/content/ship-component-paint";
import { buildShipComponentCatalog } from "@sidereal/content/ship-components-source";
import kit from "./orbital-kit.json";
import { partLooks } from "./part-looks";
import looks from "./part-looks.json";

const byId = new Map(
  buildShipComponentCatalog().components.map((c) => [c.id, c]),
);
const root = new URL("../../../../", import.meta.url);
const archive = gunzipSync(
  readFileSync(
    new URL("assets/source/ship-kit/orbital-r001/orbital.kit.gz", root),
  ),
);
/** Box, joints and surfaces of a model. */
function describeModel(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset),
    json = JSON.parse(
      new TextDecoder().decode(
        bytes.subarray(20, 20 + view.getUint32(12, true)),
      ),
    ),
    primitives = json.meshes[0].primitives as {
      material: number;
      attributes: Record<string, number>;
    }[],
    names = primitives.map((p) => json.materials[p.material].name as string),
    spans = primitives.map((p) => json.accessors[p.attributes.POSITION]);
  return {
    names,
    joints: new Set(names.flatMap((name) => name.split("~")[1] ?? [])),
    mapped: primitives.every((p) => p.attributes.TEXCOORD_0 !== undefined),
    low: [0, 1, 2].map((k) => Math.min(...spans.map((s) => s.min[k]))),
    high: [0, 1, 2].map((k) => Math.max(...spans.map((s) => s.max[k]))),
  };
}
let at = 512 * 512 * 12;
const old = new Map(
  kit.pieces.map((pin) => {
    const bytes = archive.subarray(at, (at += pin.bytes));
    return [pin.id, { pin, bytes }] as const;
  }),
);

it.each(looks.pieces.map((p) => [p.part, p] as const))(
  "%s fits where the old model stood",
  (part, look) => {
    const bytes = readFileSync(
      new URL(
        `assets/runtime/ship-components/${looks.revision}/${part}.glb`,
        root,
      ),
    );
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(look.sha256);
    const before = old.get(part)!,
      was = describeModel(before.bytes),
      now = describeModel(bytes);
    expect(look.triangles).toBeLessThanOrEqual(before.pin.triangles);
    // The box of the old model, or the whole place that the part has on the ship (glTF: Z is aft).
    const [low, high] = byId.get(part.replace(/^(drive|module)\./, ""))!.mount
        .envelopeM,
      place = [
        [low[0], low[2], -high[1]],
        [high[0], high[2], -low[1]],
      ] as const;
    for (let k = 0; k < 3; k++) {
      expect(now.low[k]).toBeGreaterThan(
        Math.min(was.low[k], place[0][k]!) - 0.03,
      );
      expect(now.high[k]).toBeLessThan(
        Math.max(was.high[k], place[1][k]!) + 0.03,
      );
    }
    // Exhaust leaves at the end of the model.
    const exits =
      ("exits" in look ? look.exits : undefined) ??
      ("exits" in before.pin ? before.pin.exits : undefined);
    for (const [, y] of exits ?? []) expect(-y!).toBeCloseTo(now.high[2]!, 2);
    expect(now.joints).toEqual(was.joints);
    expect(now.mapped).toBe(true);
    // Every surface is one of today's, a lamp, or names a paint of the ship.
    for (const name of now.names)
      expect(
        was.names.includes(name) ||
          name.startsWith("emit_") ||
          componentWears("riftjack", part, name),
        name,
      ).toBe(true);
  },
);

it("makes every small main engine about as long as it is wide", () => {
  const small = looks.pieces.filter((p) => "exits" in p && p.exits);
  expect(small.map((p) => p.part).sort()).toEqual(
    kit.pieces
      .flatMap((p) => ("exits" in p && p.exits ? [p.id] : []))
      .filter((id) => id.endsWith(".sm") && id !== "drive.rcs.sm")
      .sort(),
  );
  // Half a metre of the length is inside the hull.
  for (const { exits } of small) expect(-exits![0]![1]!).toBeLessThan(1.5);
});

it("leaves the model of the kit when a new one does not load", async () => {
  vi.stubGlobal("fetch", async () => ({ ok: false }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const piece = { sha256: "", triangles: 1, bytes: new Uint8Array() };
    const looks = await partLooks(new Map([["module.radiator.md", piece]]));
    expect(looks.size).toBe(0);
    expect(warn).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    warn.mockRestore();
  }
});
