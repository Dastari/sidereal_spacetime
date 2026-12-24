import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { componentWears } from "@sidereal/content/ship-component-paint";
import kit from "./orbital-kit.json";
import { partLooks } from "./part-looks";
import looks from "./part-looks.json";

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
    for (let k = 0; k < 3; k++) {
      expect(now.low[k]).toBeGreaterThan(was.low[k] - 0.03);
      expect(now.high[k]).toBeLessThan(was.high[k] + 0.03);
    }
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
