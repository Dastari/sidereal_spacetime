import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { crewModelUrls, crewStudyItem, handTechnology } from "./crew-study";
import { gunLookKey, readGunLook, withLook } from "./gun-looks";
import { itemModel } from "./item-models";
import first from "./first-guns.catalog.json";

vi.mock("./technology-open", () => ({ OPEN_TECHNOLOGY: 5 }));

it("leaves the original look keys alone and gates just the supported weapon fits", () => {
  const look = { mark: 3, skin: "riftjack", silenced: true };
  expect(gunLookKey({ ...look, technology: 1 })).toBe("3.riftjack.quiet");
  expect(readGunLook("3.riftjack.quiet")).toEqual(look);
  const key = gunLookKey({ ...look, technology: 4 });
  expect(readGunLook(key)).toEqual({ ...look, technology: 4 });
  expect(handTechnology("rifle", key, 3)).toBeUndefined();
  expect(handTechnology("rifle", key, 4)).toBe(4);
  expect(handTechnology("beam-rifle", "3...t6")).toBeUndefined();
  expect(handTechnology("smg", key, 4)).toBe(4);
  expect(handTechnology("cargo-box", key, 4)).toBeUndefined();
  expect(crewStudyItem({ id: "rifle" })?.files).toEqual(
    first.items["item.rifle"].files,
  );
});

it("keeps both original models published for the first guns and their aliases", () => {
  const published = new Set(crewModelUrls());
  for (const [id, file] of Object.entries({
    pistol: "pistol",
    "compact-pistol": "pistol",
    "heavy-handgun": "pistol",
    rifle: "rifle",
    "long-rifle": "rifle",
    shotgun: "shotgun",
    "heavy-gun": "heavy_gun",
  })) {
    const gun = itemModel({ id })!;
    const path = `/assets/crew/${first.revision}/items/${file}`;
    expect(gun, id).toMatchObject({
      near: path + ".glb",
      far: path + ".lod1.glb",
    });
    expect(published.has(gun.near) && published.has(gun.far), id).toBe(true);
  }
});

type Model = {
  nodes: {
    name: string;
    children?: number[];
    translation?: number[];
    rotation?: number[];
  }[];
  animations: {
    name: string;
    channels: { sampler: number; target: { node: number; path: string } }[];
    samplers: { input: number; output: number }[];
  }[];
  materials: { name: string }[];
  meshes: { primitives: { indices: number; material: number }[] }[];
  accessors: {
    bufferView: number;
    count: number;
    byteOffset?: number;
    type: string;
  }[];
  bufferViews: { byteOffset?: number; buffer: number; byteLength: number }[];
  buffers: { uri?: string; byteLength: number }[];
};
const assets = new Map<string, Buffer>();
const families = readdirSync("packages/content/src/hand-technology")
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.slice(0, -5));
for (const gun of families) {
  const archive = readFileSync(
    "assets/source/crew/technology/" + gun + ".kit.gz",
  );
  const manifest = JSON.parse(
    readFileSync(
      "packages/content/src/hand-technology/" + gun + ".json",
      "utf8",
    ),
  );
  const data = gunzipSync(archive);
  let offset = 0;
  for (const part of manifest.pieces) {
    const bytes = data.subarray(offset, offset + part.bytes);
    if (createHash("sha256").update(bytes).digest("hex") !== part.sha256)
      throw Error(part.file);
    assets.set(
      resolve("assets/runtime/crew/first-guns-r001/items/tech", part.file),
      bytes,
    );
    offset += part.bytes;
  }
}
const load = (path: string) => assets.get(path) ?? readFileSync(path);
function model(url: string) {
  const path = resolve("assets/runtime", url.slice("/assets/".length));
  const b = load(path);
  const end = 20 + b.readUInt32LE(12);
  const g: Model = JSON.parse(b.subarray(20, end).toString());
  const data = g.buffers.map(({ uri, byteLength }) => {
    const bytes = uri ? load(resolve(path, "..", uri)) : b.subarray(end + 8);
    expect(bytes.byteLength).toBe(byteLength);
    return bytes;
  });
  const keys = (idx: number) => {
    const a = g.accessors[idx]!,
      v = g.bufferViews[a.bufferView]!;
    const offset = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const stride = a.type === "VEC3" ? 3 : a.type === "VEC4" ? 4 : 1;
    return Array.from({ length: a.count * stride }, (_, i) =>
      Math.round(data[v.buffer]!.readFloatLE(offset + 4 * i) * 1e6),
    );
  };
  const clips = Object.fromEntries(
    g.animations.flatMap((clip) =>
      clip.channels.map(({ sampler, target }) => {
        const s = clip.samplers[sampler]!;
        return [
          [clip.name, g.nodes[target.node]!.name, target.path].join("/"),
          [keys(s.input), keys(s.output)],
        ];
      }),
    ),
  );
  const sockets = g.nodes
    .flatMap(({ name, translation, rotation }, index) =>
      /^(socket|part)\./.test(name)
        ? [
            [
              name,
              g.nodes
                .find((p) => p.children?.includes(index))
                ?.name.replace(/^item\..*/, "root"),
              translation,
              rotation,
            ],
          ]
        : [],
    )
    .sort();
  const count = g.meshes
    .flatMap((m) => m.primitives)
    .reduce((sum, p) => sum + g.accessors[p.indices]!.count / 3, 0);
  return {
    clips,
    sockets,
    count,
    accentTriangles: g.meshes
      .flatMap((m) => m.primitives)
      .filter((p) => g.materials[p.material]!.name.startsWith("slot:accent@"))
      .reduce((sum, p) => sum + g.accessors[p.indices]!.count / 3, 0),
    names: g.nodes.map((n) => n.name),
    common: g.buffers[1]?.uri,
  };
}
it.each(families)(
  "keeps %s rig, actions, shared buffers, triangle limits and inventory pictures",
  (id) => {
    const original = itemModel({ id, crewItemId: id })!;
    const published = new Set(crewModelUrls());
    for (const lod of ["near", "far"] as const) {
      const base = model(original[lod]);
      if (["rifle", "pistol", "shotgun"].includes(id) && lod === "far") {
        // The optional colour pass still has to fit the original rig. T1 ships the original.
        const fitted = model(
          `/assets/crew/${first.revision}/items/tech/${id}.t1.lod1.glb`,
        );
        expect(base.count).toBe(fitted.count);
        expect(base.sockets).toEqual(fitted.sockets);
        expect(base.clips).toEqual(fitted.clips);
        expect(fitted.accentTriangles).toBeGreaterThanOrEqual(
          id === "rifle" ? 20 : 10,
        );
      }
      const buffers = new Set<string | undefined>();
      for (const technology of [2, 3, 4, 5] as const) {
        const look = gunLookKey({ mark: 0, skin: "", technology });
        const item = itemModel({ id, crewItemId: withLook(id, look) })!;
        expect(published.has(item[lod])).toBe(true);
        expect(item[lod]).toContain(`.t${technology}.`);
        expect(item.icon).toContain(`.t${technology}.webp`);
        expect(
          readFileSync(resolve("assets/runtime", item.icon!.slice(8))).toString(
            "ascii",
            8,
            12,
          ),
        ).toBe("WEBP");
        const current = model(item[lod]);
        expect(current.sockets).toEqual(base.sockets);
        expect(current.clips).toEqual(base.clips);
        expect(current.count).toBeLessThanOrEqual(base.count);
        if (
          [
            "baton",
            "mining-drill",
            "utility-cutter",
            "repair-tool",
            "medgun",
            "stun-gun",
            "grapple",
            "multi-tool",
            "welder",
            "scanner",
            "sample-scanner",
          ].includes(id)
        )
          expect(current.names).toEqual(base.names);
        else expect(current.names).toContain("vent");
        if (id === "pistol" || id === "shotgun")
          expect(current.accentTriangles).toBeGreaterThanOrEqual(10);
        if (id === "rifle" && lod === "far")
          expect(current.accentTriangles).toBeGreaterThanOrEqual(20);
        if (lod === "near" && id === "rifle" && technology === 5)
          expect(current.names).toContain("rounds");
        buffers.add(current.common);
      }
      expect(buffers).toEqual(
        new Set([
          `${id.replace("-", "_")}${lod === "near" ? "" : ".lod1"}.bin`,
        ]),
      );
    }
  },
);
