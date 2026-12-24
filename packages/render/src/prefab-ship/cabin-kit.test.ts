import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { CABIN_FURNITURE } from "@sidereal/content/cabin-furniture";
import { hullPaint } from "@sidereal/content/ship-hull-paint";
import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import kit from "./cabin-kit.json";
import { TEMPLATE_OBJECT_PIECES } from "./authored-template-objects";
import { cabinProps, fleetFixtures } from "./fleet-components";

const packed = readFileSync(
  new URL(
    "../../../../assets/source/ship-kit/cabin-r001/cabin.kit.gz",
    import.meta.url,
  ),
);
type Gltf = {
  materials: { name: string }[];
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { min: number[]; max: number[] }[];
};
const models = new Map<string, Gltf>();
{
  const data = gunzipSync(packed);
  let at = 0;
  for (const { id, bytes, sha256 } of kit.pieces) {
    const block = data.subarray(at, (at += bytes));
    expect(createHash("sha256").update(block).digest("hex"), id).toBe(sha256);
    models.set(
      id,
      JSON.parse(block.toString("utf8", 20, 20 + block.readUInt32LE(12))),
    );
  }
  expect(at).toBe(data.length);
}

test("the archive is the pinned one and has every piece of furniture", () => {
  expect(createHash("sha256").update(packed).digest("hex")).toBe(kit.sha256);
  expect([...models.keys()]).toEqual(
    CABIN_FURNITURE.map(({ id }) => TEMPLATE_OBJECT_PIECES[id]),
  );
  expect(cabinProps().map(({ id }) => id)).toEqual([...models.keys()]);
});

test("a model stands on the deck and in its footprint", () => {
  for (const { id, texels } of CABIN_FURNITURE) {
    const model = models.get("prop." + id)!,
      parts = model.meshes[0]!.primitives.map(
        ({ attributes }) => model.accessors[attributes.POSITION]!,
      );
    // GLB: Y up, Z out of the front.
    const low = [0, 1, 2].map((i) =>
        Math.min(...parts.map(({ min }) => min[i]!)),
      ),
      high = [0, 1, 2].map((i) => Math.max(...parts.map(({ max }) => max[i]!))),
      [w, d, h] = texels.map((v) => v / 16) as [number, number, number];
    // Knobs may stand out a little.
    const knob = 0.07;
    expect(low[1], id).toBeGreaterThan(-0.005);
    // What lies on a table stands above its top.
    expect(high[1], id).toBeLessThan(h + (id === "cabin.table" ? 0.25 : 0.02));
    expect(Math.max(-low[0]!, high[0]!), id).toBeLessThan(w / 2 + knob);
    expect(Math.max(-low[2]!, high[2]!), id).toBeLessThan(d / 2 + knob);
  }
});

test("every faction paints every surface that is in its colours", () => {
  const names = new Set(
    [...models.values()].flatMap(({ materials }) =>
      materials.map(({ name }) => name),
    ),
  );
  for (const name of names) {
    expect(name).toMatch(
      /^(cab_(primary|secondary|accent|trim|metal|dark)_\d+|fix_[0-9a-f]{6}|glass_cab|emit_[abc]@low-cab(-[a-z]+)?|(trace|core)\.\d|ion)$/,
    );
    for (const theme of Object.values(SHIP_THEMES)) {
      const colour = hullPaint(theme, name);
      if (name.startsWith("cab_"))
        expect(colour, theme.id + " " + name).toHaveLength(3);
      else expect(colour, theme.id + " " + name).toBeUndefined();
    }
  }
  // A cushion on a bench is told from its box in every faction.
  for (const theme of Object.values(SHIP_THEMES))
    expect(hullPaint(theme, "cab_accent_100"), theme.id).not.toEqual(
      hullPaint(theme, "cab_primary_100"),
    );
});

test("only furniture that is aboard is loaded", async () => {
  expect((await fleetFixtures([{ piece: "prop.unknown" }])).size).toBe(0);
});
